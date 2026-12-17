-- READ-ONLY. Lists rounds whose numbers disagree, i.e. the ones that produce
-- an absurd (often negative) score differential. Run against a COPY of the DB:
--   sqlite3 -readonly galf-copy.db < scripts/find-bad-rounds.sql
-- Never run against the live prod volume.
--
-- reason:
--   holes_vs_scores  hole scores cover a different number of holes than holes_played
--                    (e.g. a 9-hole total saved as 18 holes)
--   total_vs_sum     total_score is more than 5 off the sum of the hole scores
--                    (the app now leaves both kinds out of the handicap)
--   mixed_rating     9-hole (<50) and 18-hole (>=50) rating on the same course+tee
--                    (the old code summed them into a ~105 rating; now paired at the 18-hole rating)
-- est_diff is 113*(total-rating)/slope; rounds in the bad set usually show a
-- large negative est_diff.
WITH r AS (
  SELECT id, course_name, tee_color, date, total_score, tee_rating, tee_slope, holes_played, holes_choice,
         round_type, is_serious, is_sim,
         (SELECT count(*) FROM json_each(rounds.scores) WHERE type IN ('integer','real')) AS n_scored,
         (SELECT coalesce(sum(value),0) FROM json_each(rounds.scores) WHERE type IN ('integer','real')) AS sum_scores
  FROM rounds
)
SELECT id, date, course_name, tee_color, holes_choice, holes_played, n_scored, total_score, sum_scores,
       tee_rating, tee_slope,
       round(113.0 * (total_score - tee_rating) / tee_slope, 1) AS est_diff,
       CASE
         WHEN n_scored > 0 AND n_scored <> holes_played THEN 'holes_vs_scores'
         WHEN n_scored > 0 AND abs(total_score - sum_scores) > 5 THEN 'total_vs_sum'
       END AS reason
FROM r
WHERE (n_scored > 0 AND (n_scored <> holes_played OR abs(total_score - sum_scores) > 5))
UNION ALL
SELECT a.id, a.date, a.course_name, a.tee_color, a.holes_choice, a.holes_played, NULL, a.total_score, NULL,
       a.tee_rating, a.tee_slope, NULL, 'mixed_rating'
FROM rounds a JOIN rounds b
  ON a.course_name = b.course_name AND a.tee_color = b.tee_color AND a.user_id = b.user_id
 AND a.holes_played = 9 AND b.holes_played = 9 AND a.tee_rating < 50 AND b.tee_rating >= 50
ORDER BY 2;
