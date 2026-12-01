"""Handicap index / progress / differentials for every prefix of the dev DB's rounds.
Run with DATA_PATH pointing at a COPY of the dev DB:
  DATA_PATH=/tmp/x python golden/py-handicap-oracle.py > test/fixtures/handicap-oracle.json
"""
import json, sys, os
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
import app as galf
out = []
with galf.app.app_context():
    be = galf.backend
    rounds = be.get_rounds()
    for sim in (False, True):
        be.user_prefs["sim_in_handicap"] = sim
        for k in range(len(rounds) + 1):
            pre = rounds[:k]
            out.append({"sim": sim, "k": k,
                        "index": be.calculate_handicap_index(_rounds=pre),
                        "progress": be.handicap_progress(_rounds=pre),
                        "diffs": be.get_score_differentials(_rounds=pre),
                        "stats": be.get_statistics(_rounds=pre)})
print(galf.app.json.dumps(out))
