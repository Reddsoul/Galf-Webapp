## 1. Home Screen

The Home screen is your dashboard. It's the **center tab** in the tab bar.

### Settings Button

A small **⚙ Settings** button sits in the bottom corner of the handicap hero card. Tap it to open the [Settings](#9-settings) page — theme, handicap rules, scorecard scanning, and this manual all live there.

### Handicap Index

The large number at the top is your **WHS Handicap Index**, calculated from your serious solo rounds following USGA rules. Front and back 9-hole rounds are paired into 18-hole entries. Simulator rounds don't count unless you turn on **Count simulator rounds** under [Settings](#9-settings).

- Needs **three serious solo 18-hole rounds** (a front 9 + back 9 pair counts as one). Until then it tells you exactly what's missing, e.g. _"2 more serious solo rounds to establish"_, plus _"1 nine waiting for a partner"_ when a 9-hole round has no matching half yet, and a reminder when sim rounds are being left out
- After your first or second eligible round it shows a **provisional** estimate (`~14.2`, labelled _"Provisional · 1 of 3 rounds"_): your lowest differential minus 2.0. It's a guide, not an official index
- **Net double bogey:** each hole counts for at most **par + 2 + the handicap strokes you get on that hole** (WHS adjusted gross score), so one blow-up hole can't wreck your index. Before you have an index the cap is **par + 5**. Strokes come from your index as it stood before that round and the course's hole handicaps (see [5.3](#53-adding-or-editing-a-course)); a course with no HCP row spreads the strokes evenly
- If the server can't be reached or errors, the Home screen shows an error card with **Retry** instead of blank numbers
- Once established, the number updates automatically every time you save a new round
- Shown to one decimal place (e.g. `12.3`)
- Tap the handicap number to jump straight to the [Statistics](#6-statistics) Overview
- 9-hole rounds (Front 9 / Back 9) are paired automatically: a front-9 and back-9 from the same course and tee are combined into a virtual 18-hole differential when calculating your index

### Best Round Card

Below the handicap, Galf shows a single card for your best round. If you have both IRL and simulator rounds, **IRL** and **Sim** toggle buttons appear on the card so you can switch between the two bests.

"Best" means lowest score vs. par. Full 18-hole rounds always take priority — a 9-hole round is only shown when you have no 18-hole rounds in that category (IRL or Sim).

Each card shows:

- Course name and date
- Tee color stripe on the left edge
- Total score and score vs. par (e.g. `+8` in red, `-1` in green, `E` in black)
- A mini scorecard with every hole's score, color-coded (see [Score Color Coding](#8-score-color-coding))

Tap the card to open the full scorecard.

### Stat Row

Two elements sit below the best-round card:

| Element | What it shows |
|---|---|
| **Logged** | Total number of rounds ever logged |
| **GIR card** | Overall Greens in Regulation percentage plus bar charts for par 3, par 4, and par 5. Needs strokes-to-green data — Detailed rounds or quick-mode simulator rounds — and shows `—` until you have one. |

If stroke leaks are detected in your game, a **Priority Practice** card appears below the stat row. It shows the highest-priority drill category with suggested drills and a link to the full Analysis screen.

### Activity Heatmap

An 18-week calendar grid above the best-round card shows every day you played a round, completed a practice session, or both. Each cell is one day, aligned Monday–Sunday. Colors:

| Color | Meaning |
|---|---|
| **Light accent tint** | Round played or practice session on that day |
| **Full accent** | Round and practice session both logged on the same day |
| **Empty** | No activity |

A legend below the grid labels the filled states. The accent color follows the theme chosen in [Settings](#9-settings).

### New Session Button

The **New Session** button floats just above the tab bar. Tap it to choose:

| Option | What it starts |
|---|---|
| **Log a Round** | The round setup flow |
| **Practice Session** | An adaptive drill session based on your bag |

---

## 2. Logging a Round

Logging a round is a three-step flow: **Setup ▶ Entry ▶ Review & Save**.

---

### 2.1 Round Setup

The setup screen collects everything Galf needs before you start entering scores.

#### Course

A single **Course** field showing the club (with **★ Home** for your home club), the course, holes and par. When you start a new round it is **preselected**: the course you last used, otherwise your most recently played course at your home club, otherwise your most recently played course. Tap it to open the **course picker**, which works club first, then course:

- A search box is pinned at the top: type any part of a club or course name to get a flat list labelled club / course.
- **Home Club** — your home club as a highlighted card, always on top.
- **Recent** — your three most recently played courses, one tap to pick.
- **Clubs** — every other club as a card with its course count and when you last played there, most recent first.

Tap a club card to see its courses (each with holes, par, tee colors and last played), then tap a course. A club with only one course is picked straight from its card. **‹ Clubs** goes back. A checkmark marks the current selection; **Cancel** closes without changing it.

> When you reach this screen by editing a round from [Review & Save](#25-review-save), the sheet is **locked to the facility you started on** and lists only that facility's courses. That still lets you fix a wrong course at a multi-nine club (a 27-hole facility has three 18-hole combinations), and the nine you already played carries its scores over.

#### Tee Box

Colored pill buttons appear once a course is selected, one per tee box. Each pill shows the **color name** and the **Course Rating / Slope** (e.g. `72.1 / 128`). Tap the tee color you played from.

#### Holes

Choose how many holes you played:

| Option | When to use |
|---|---|
| **18 Holes** | Full round, holes 1–18 |
| **Front 9** | Only played holes 1–9 |
| **Back 9** | Only played holes 10–18 |

#### Date

Defaults to today. Tap to change. Useful when logging a round you played yesterday.

#### Options (collapsible)

Round Type, Serious, Simulator, and Entry Mode are grouped under a collapsible **Options** row. Tap it to expand or collapse. A one-line summary — e.g. _Solo · Handicap · IRL · Quick_ — shows the current settings at a glance without expanding.

**Round Type**

| Option | Effect |
|---|---|
| **Solo** | Your own ball, normal stroke play |
| **Scramble** | Team format — automatically marks the round as Casual and excludes it from handicap |

**Serious Round checkbox** — when checked, the round counts toward your Handicap Index. Scramble rounds disable this automatically.

**Simulator Round checkbox** — marks the round as a simulator round, tracked separately. Sim rounds stay out of your Handicap Index unless **Count simulator rounds** is on in [Settings](#9-settings).

**Entry Mode**

| Mode | What you enter per hole |
|---|---|
| **Quick** | Score only — just a number (on simulator rounds: strokes to green, putts auto-rolled) |
| **Detailed** | Clubs used + putts — score is calculated automatically from the clubs you tap |

Detailed mode is what unlocks the Performance and Analysis stats screens (quick-mode simulator rounds also contribute GIR / strokes-to-green data). Quick mode is faster and good for casual rounds.

> Your last-used mode is remembered and pre-selected next time.

#### Start Entering Scores

Tap **▶ Start Entering Scores** when everything is set. You will be taken to the entry screen.

---

### 2.2 Quick Entry Mode

The Quick entry screen shows one hole at a time.

#### Top Bar

Shows the current **Hole number**, **Course name**, **Par**, **Yardage** (if entered for this course and tee), **Tee color**, and a **hole counter** (e.g. `2/9`) so you always know how far through the round you are.

A thin **progress bar** runs below the top bar and fills as you advance through holes.

The small word **Hole** above the number is replaced by a counter such as `2/9` when you are filling in a subset of the round — see [Filling In Missing Holes](#filling-in-missing-holes).

#### Score Display

The large number in the center is your running score for the current hole. It shows `–` until you enter something. Beside or below it you will see your score vs. par (`E`, `+1`, `–2`, etc.).

#### Navigation

- **◀** — go back to the previous hole to correct a score. On hole 1, tapping ◀ exits the round without saving and returns to the Home screen. While filling in missing holes, ◀ on the first of them returns to **Review & Save** instead of leaving the round.
- **▶** — the single advance control. It moves to the next hole, or — on milestone holes — opens the round-flow dialogs (see [Advancing & Finishing](#24-advancing-finishing) below).

#### Numpad

Buttons 1–9 are individual digit taps. For scores of 10 or above, tap two digits in a row (e.g. tap `1` then `0` to enter 10). If the running total exceeds 20, the score resets to that last digit.

| Button | What it does |
|---|---|
| **1–9** | Sets / appends a digit to the current hole score |
| **0** | Appends a zero (e.g. `1` then `0` = score of 10) — centered under the keypad |

There is no Forfeit or Next button on the numpad. Advancing between holes and finishing the round are both driven by the top **▶** arrow. Any holes left blank are forfeited (recorded as par+2) when you finish — see [Advancing & Finishing](#24-advancing-finishing).

#### Simulator Rounds in Quick Mode

If you checked **Simulator Round** in setup, the number you tap is your **strokes to green** (everything before the putts). Galf rolls a putt count for the hole using the same odds as Detailed mode (see [Simulator Auto-Putts](#simulator-auto-putts)) and adds it on top. The big number shows the full hole score, with a line underneath like _"3 to green + 2 sim putts"_. Strokes to green are saved with the round, so quick sim rounds still feed the GIR stats. Forfeited holes are a flat par+2 with no putts added.

---

### 2.3 Detailed Entry Mode

Detailed mode works differently — **your score is the number of clubs you tap**, including putts. You do not enter a number.

#### Top Bar

Same as Quick mode: hole number, course, par, yardage, tee.

#### Score Display

Shows the clubs tapped so far in sequence (e.g. `D ▶ 7i ▶ P`). A club currently being cycled through multi-tap appears in brackets (e.g. `D ▶ 7i ▶ [9i]`) until committed. The count of all clubs — including any pending — is your running score. Score vs. par updates in real time.

#### Club Suggestion

If yardages are entered for this course and tee, and you have clubs in your bag, Galf shows a **Suggested** club sequence for the hole yardage:

> _Suggested: D ▶ 9i_

The hole yardage is measured tee-to-center-of-green, so the goal is to land the final shot at the pin in the **fewest shots**. Galf solves this exactly (a shortest-path search): it finds the sequence with the fewest shots that lands within ~6 yards of the pin, then breaks ties by preferring **full swings over partial swings**, then by which option ends closest. Clubs may repeat (e.g. `250yd = 2 × 125`). The **Driver** is only ever used as the very first shot. Partial-wedge distances you entered in the Clubs tab are included as extra options, so a suggestion may end in a partial swing such as `SW ¾` — but only when a full club can't do better.

The sequence is shown longest shot first, since the ball advances down the hole. This is a starting point — not a prescription. You still tap whatever you actually hit.

#### Simulator Auto-Putts

If you checked **Simulator Round** in setup, Galf rolls a random putt count for each hole when you first arrive at it:

- 1 putt — 2.2% of holes
- 2 putts — 57.8% of holes
- 3 putts — 40% of holes

The rolled count appears as _"Sim putts: 2"_ on screen. If you tap the Putter button yourself, your taps override the auto-roll entirely (it will show _"(overridden)"_). If you tap no putts, the auto-rolled count is used when saving.

#### Club Keypad

Clubs are arranged in a **fixed grid** — 9 club cells across three rows, plus a fixed action row at the bottom. The layout never changes regardless of which clubs are in your bag.

```
Driver      │ Woods      │ Hybrids
Long (2i–4i)│ Mid (5i–7i)│ Short (8i–9i, PW)
Wedges 1    │ Wedges 2   │ Wedges 3
────────────┼────────────┼────────────
+1 Penalty  │ Putter     │ ◀ Undo
```

**Layout rules:**
- If you carry no hybrids, your woods are split evenly across the two top-row cells.
- The 5-iron sits in the Mid cell (5i–7i), not Long. The **pitching wedge (PW)** lives in the Short cell with the 8i/9i, sorted last (highest loft).
- Your remaining wedges (GW, SW, LW) are pooled, sorted longest carry first, and split as evenly as possible across the **three** wedge cells in row 3 (extra wedges go to the longer-carry cells first).

Cells that group more than one club (e.g. **3w · 5w**) use **Nokia-style multi-tap**: tap the cell once to select the first club, tap again before the timer fires to cycle to the next, and so on. After ~0.9 seconds of no input the selection is committed automatically. **Cells with only one club commit immediately** — no wait needed.

While a cell is cycling, the active club is displayed larger and the others are dimmed — you can always see all options in the cell at once.

Tap clubs in the order you hit them on the hole. The sequence appears in the score display as `D ▶ 7i ▶ [9i]` — brackets indicate a multi-tap selection that hasn't committed yet.

#### Action Row (always at the bottom)

| Button | What it does |
|---|---|
| **+1 Penalty** | Adds a penalty stroke. Multi-tap to cycle the type — **Water/Penalty Area**, **OB/Lost Ball**, **Unplayable**. See [Penalty Strokes](#penalty-strokes) below. |
| **Putter** | Adds a putt. Tinted green. (The putter is always present even if it isn't in your bag.) |
| **◀ Undo** | If a multi-tap is in progress, cancels it. Otherwise removes the last committed club/putt/penalty. |

There is no Forfeit button. Advancing and finishing are driven by the top **▶** arrow (see [Advancing & Finishing](#24-advancing-finishing)); blank holes are forfeited at finish.

#### Penalty Strokes

The **+1 Penalty** button records a penalty stroke. Multi-tap it to choose the type:

| Type | Use for |
|---|---|
| **Water / Penalty Area** | Ball in a water hazard or marked penalty area |
| **OB / Lost Ball** | Out of bounds or a lost ball |
| **Unplayable** | Declared unplayable lie |

Every penalty costs **+1** and counts toward your score and strokes-to-green just like a shot — it shows in the sequence as `+Wtr`, `+OB`, or `+Unp`. Penalties are **not** counted as real club hits, so they are excluded from club usage and the club-suggestion algorithm. The type breakdown feeds the **Penalties** card on the Performance stats screen.

---

### 2.4 Advancing & Finishing

Both entry modes use the top **▶** arrow as the single control for moving through the round. What it does depends on where you are:

| Situation | What ▶ does |
|---|---|
| Any normal hole | Steps to the next hole |
| **18-hole round, leaving hole 9** with the back 9 still untouched | Opens a **Front 9 Complete** summary (your front-9 score, diff, and birdie/par/bogey tally) with: **Continue to Back 9 ▶** or **Finish — 9 Holes** (saves just the front 9) |
| **9-hole round, last hole** on a course that has 18 holes of data | Opens a **Round Complete** summary with: **Finish & Review** or **Add Back 9 / Add Front 9 (play 18)** — extending appends the holes you haven't played and keeps going |
| **Last hole** otherwise | Goes to finish (Review & Save) |
| **Filling in missing holes** after an edit | Plain step-through — no Front 9 or extend dialogs. On the last missing hole, ▶ goes straight back to Review & Save with the whole round intact. |

When you finish, any holes still blank are not blocked — Galf shows a **Forfeit Empty Holes?** prompt listing them and, on confirm, records each as par+2 (double bogey) before moving to Review. This replaces the old per-hole Forfeit button.

---

### 2.5 Review & Save

After the last hole, you land on the **Review & Save** screen. Nothing is written to your history until you tap **Save Round**, so this is the place to fix anything that went in wrong.

- A full scorecard is shown with your scores, pars, and totals — same layout as the Scorecard Viewer
- The tee-colored header shows the course name, date, total score, and score vs. par
- Pills show: hole selection (18 Holes / Front 9 / Back 9), round type, Casual (if not serious), Sim (if simulator), and tee color

A hint line under the scorecard sums up the two edit gestures: _"Tap the header to change settings · tap the scorecard to edit scores"_.

#### Editing Round Settings

Tap the **header card** to go back to [Round Setup](#21-round-setup) with everything you entered still in hand. The title reads **Round Settings** and the back button reads **‹ Review**. Change the course, tee, date, holes, round type, or the Serious checkbox, then tap **✓ Update Round** to return to Review.

Two fields are locked while editing, because they change what the numbers you already tapped *mean*:

| Locked field | Why |
|---|---|
| **Entry Mode** | A Quick score is one number; a Detailed score is a list of clubs. They aren't interchangeable. |
| **Simulator Round** | On a sim round, what you entered is strokes to green with auto-rolled putts added. Flipping it would re-interpret every hole. |

The course picker is locked to the **facility** you started on. Sibling courses at that facility stay selectable, which is what makes a wrong-combo fix possible at a 27-hole club.

#### How Scores Survive an Edit

Your entered scores are remapped onto the new hole set, never thrown away:

| Edit | What happens to your scores |
|---|---|
| Tee, date, round type, Serious | Nothing — scores are untouched |
| 18 Holes ↔ Front 9 / Back 9 | Holes are matched **by hole number**. Shrinking drops the holes you no longer count; growing leaves the new holes empty. |
| Swap to a sibling course at the same facility | Galf matches the two courses' **nines**: a nine whose nine pars are identical carries its scores over. When both old nines have the same pars, per-hole yardages for your tee break the tie. A nine with no match starts empty. |

This is what "fixing the course" looks like in practice: you played the wrong combo (say you logged *Lakes/Pines* but actually played *Lakes/Ridge*), you swap the course from Review, the Lakes nine you already played keeps every score, and the Ridge nine comes back empty and ready to play.

#### Filling In Missing Holes

When an edit leaves some — but not all — holes empty, Review shows an orange banner above the hint line:

> **9 holes not played yet** — Holes 10–18 on Ridge Course · **Play ▶**

Tapping the banner (or the scorecard) drops you into the entry screen **restricted to just those holes**. In this mode:

- The label above the hole number becomes a counter (`1/9`, `2/9`, …) over the missing holes only
- **▶** steps through them and, on the last one, returns to Review with both nines in place — no Front 9 or extend dialogs fire
- **◀** on the first missing hole backs out to Review instead of leaving the round
- Holes you already played are skipped entirely

When no holes are missing, tapping the scorecard walks the whole round again from hole 1, as before.

The fill list is saved with the round draft, so closing the app mid-fill and resuming later puts you back on the same short walk.

#### Notes

An optional text field at the bottom. Use it to jot down anything about the round — conditions, what clicked, what didn't. Notes appear on the saved scorecard.

#### Save Round

Tap **Save Round** to write the round to your history. Your Handicap Index updates immediately. You are taken to the Rounds screen.

If any hole still has no score, Galf will not save silently. A **Holes Not Played** prompt lists them and offers **Forfeit & Save**, which records each as par+2 (double bogey) and then saves. Cancel instead if you meant to play them — your typed notes are kept either way.

---

## 3. Logbook

**Tab bar position:** left tab (logbook icon).

The Logbook is a date-sorted table of every round and practice session you have logged.

### Columns (rounds)

| Column | What it shows |
|---|---|
| **Date** | Date played (YYYY-MM-DD) |
| **Course** | Course name (truncated at 18 characters) |
| **Score** | Total strokes |
| **+/−** | Score vs. par — red for over, green for under, black for even |
| **Holes** | `18`, `F9` (Front 9), or `B9` (Back 9) |

Practice session rows show the session date, "Practice", and a completion percentage (drills completed out of total).

### Filter

Five buttons at the top filter the list:

| Filter | Shows |
|---|---|
| **All** | Rounds and practice sessions interleaved, most recent first |
| **Solo** | Only rounds logged as Solo |
| **Scramble** | Only rounds logged as Scramble |
| **Sim** | Only simulator rounds |
| **Practice** | Only practice sessions |

Rows are sorted **most recent first** in all views.

### Viewing a Round

Tap a round row to open that round's [Scorecard Viewer](#4-scorecard-viewer).

### Viewing a Practice Session

Tap a practice session row to expand it inline and see the drill results. Tap again to collapse.

---

## 4. Scorecard Viewer

The Scorecard Viewer shows a full breakdown of a saved round. The card column is capped at a readable width and centered, so it sits in the middle of the screen on an iPad or desktop instead of stretching edge to edge.

### Header Card

The header is tinted in the tee box color you played from:

- **Course name** and club/facility
- **Date** played and total yardage (if available)
- **Total score** and score vs. par in large type
- **Target score** — your par-plus-handicap target, and how you performed against it (e.g. `Target 80 (+3)`)
- **Net and course handicap** — e.g. `Net 78 · CH 12`, when you had a Handicap Index when the round was saved

#### Pills

Small tags below the header show round metadata:

| Pill | Meaning |
|---|---|
| `18 Holes` / `Front 9` / `Back 9` | Which holes were played |
| `Solo` / `Scramble` | Round type |
| `Casual` | Round was not marked serious — not in handicap |
| `Sim` | Simulator round |
| colored dot + color name | Tee box played |

### Scorecard Grid

The traditional hole-by-hole grid appears for the front 9 and back 9 separately. Each grid shows:

- **Hole numbers** across the top
- **Yardage** row (if entered for this course and tee)
- **Par** row — par 3s in green, par 5s in the app's accent color, par 4s in the default
- **HCP** row — each hole's handicap (stroke index; 1 = hardest), when the course has one. Show or hide it with **Show hole handicaps** in [Settings](#9-settings)
- **ST** row (strokes) — each score is color-coded (see [Score Color Coding](#8-score-color-coding)). A small **dot** in the corner marks a hole where your course handicap gives you a stroke (two dots = two strokes)

For 18-hole rounds, a **Totals row** appears between the two grids showing OUT (front 9), IN (back 9), TOTAL, PAR, and +/−.

### Notes

If you wrote notes when saving the round, they appear below the scorecard.

### Delete

Tap **Delete** at the bottom to permanently remove the round. A confirmation prompt appears. **This cannot be undone.** Your handicap recalculates automatically after deletion.

---

## 5. Courses

**Tab bar position:** right tab (golf course icon).

---

### 5.1 Course List

Courses are grouped by **Club / Facility** name, sorted alphabetically, with your **home club** first and marked **★ Home**. Each course row shows:

- Course name
- Number of holes and total par
- Small colored dots for each tee box

Tap a course to open its [Course Detail](#52-course-detail) screen.

Tap **+ Add New Course** in the top-right to add a new one.

---

### 5.2 Course Detail

A read-only view of a course with everything Galf knows about it.

#### Header

Shows course name, facility name, and three stats: Holes, Par, and total Yards (for the currently selected tee).

**☆ Set as home club** marks this course's club as your home club; every course with the same Club / Facility name becomes a home course (★ Home), pinned first in the course picker and preselected when you log a round. Tap it again (**★ Home club · Unset**) to clear it. You can also clear it in [Settings](#9-settings). Renaming the club on every one of its courses moves the home club with it.

#### Tee Pills

Tap a tee color to switch the yardage display. The selected tee's detail card shows:

| Field | What it is |
|---|---|
| **Rating** | Course Rating for this tee (e.g. `72.1`) |
| **Slope** | Slope Rating (e.g. `128`) |
| **Yards** | Total yardage for all holes combined |
| **Rating − Par** | How much harder than par this tee plays (rating minus par). Sets your target score |

#### Hole Grid

A table with one row per hole showing hole number, par, hole handicap (**HCP**, if entered), and yardage. Par 3s are green, par 5s are the accent color. Front 9 subtotal (OUT), back 9 subtotal (IN), and a grand total (TOT) appear at the bottom.

#### Edit and Delete

- Tap **Edit Course** to open the editor
- Tap **Delete** to permanently remove the course. **Cannot be undone.**

---

### 5.3 Adding or Editing a Course

The Course Editor is used for both adding and editing. All fields work the same either way.

> **Shortcut:** tap **Scan Card** at the top of the form to fill it from a photo of the scorecard — see [5.4 Scanning a Physical Scorecard](#54-scanning-a-physical-scorecard). It works on a blank form and on a course you've already started or saved; it only fills what's empty.

#### Course Information

| Field | What to enter |
|---|---|
| **Course Name** | The name of the specific course (e.g. `North Course`) |
| **Club / Facility** | The name of the golf club or facility (e.g. `Torrey Pines`). Courses are grouped by this in the list and the Log Round setup. |

#### Tee Boxes

Each tee box has three fields:

| Field | Where to find it |
|---|---|
| **Color** | The tee color name (e.g. `White`, `Blue`, `Red`). Any color name works — the app renders it visually. Names are stored in Title Case automatically (`red` becomes `Red`, `dark blue` becomes `Dark Blue`), so a round logged on `red` and a tee saved as `Red` always match. |
| **Rating** | Course Rating for this tee (on the scorecard, e.g. `72.1`) |
| **Slope** | Slope Rating (on the scorecard, e.g. `128`) |

Tap **+ Add Tee** to add another tee box. Tap the **✕** button on a tee card to remove it. You need at least one tee box to save. A tee without a rating or slope can't be saved: Save names those tees and asks before leaving them out.

#### Hole Pars, Handicaps & Yardages

**Hole Pars & Handicaps** has a par stepper and an **HCP** box per hole. HCP is the hole's handicap (stroke index) printed on the card, usually the **HCP** or **HDCP** row: 1 is the hardest hole, 18 the easiest (9-hole cards often use only odd or only even numbers). It's optional, but under WHS it decides which holes you get handicap strokes on, which drives the net double bogey cap on your handicap and the stroke dots and net score on scorecards. Either fill every hole (no repeats, 1–18) or leave them all blank; Save names any hole that's missing or repeated. Scanning a card fills empty HCP boxes too.

**Yardages by Tee** is a hole-by-hole grid of yardages.

- Tap a tee color pill at the top to edit yardages for that specific tee — each tee has its own distances
- Par values are shared across all tees
- Yardages are optional — the app works without them, but they power the club suggestions during Detailed entry

Default par is 4 for all holes. Change any hole's par using the number input.

#### Save and Cancel

Tap **Save Course** to write changes. Tap **Cancel** to discard and go back.

---

### 5.4 Scanning a Physical Scorecard

Instead of entering course data by hand, you can photograph a real scorecard and let Galf read it: course name, club, pars, hole handicaps, every tee box, ratings, slopes, and yardages.

#### One-Time Setup

Scanning sends the photo to a **vision LLM** (an AI model that can read images) running on another machine — Galf has no built-in scanner and **no default server**. Before the first scan:

1. Open [Settings](#9-settings) → **Scan LLM**.
2. Enter the server's **Base URL** and **Model** (plus an **API Key** if your server needs one).
3. Tap **Test Connection**. When it reports *Connected — settings saved*, scanning is ready.

If you tap **Scan Card** before this is done, Galf shows **Set Up Scanning** with an **Open Settings** button instead of the scan screen.

#### Starting a Scan

Tap **+ Add New Course** (or **Edit Course** on an existing one), then tap the **Scan Card** button at the top of the form. The Scan Scorecard screen opens.

> The **Scan Card** button only appears when **Scorecard scanning (OCR)** is on in [Settings](#9-settings). Turn the setting off to hide the button entirely.

You can fill in some fields first (say, the course name and the tees you care about) and then scan — the scan only fills what you've left empty. Tapping **◀ Add Course** / **◀ Edit Course** on the scan screen returns to the form exactly as you left it.

#### Upload Step

Two buttons let you supply the image:

| Button | What it does |
|---|---|
| **Take Photo** | Opens the camera directly — point at the scorecard |
| **Choose File** | Opens the photo library or file browser |

You can also drag an image onto the upload area. A preview appears; tap **Scan This Card** to send it, or **✕** to pick a different photo. A scan usually takes 5–30 seconds.

> **Best results:**
> - Get the **whole card** in frame — including the rows at the bottom (forward/ladies tees are often printed below the Par row) and any ratings/slopes table on the side or back.
> - Lay the card flat, use even light, avoid glare, and shoot straight down rather than at an angle.
> - If the front and back nine are on different panels, make sure both are visible, or scan them as separate 9-hole photos.

#### 9-Hole Card Detected

If the scan finds only 9 holes of par values, Galf asks which 9 holes the card covers:

| Choice | Effect |
|---|---|
| **Front 9 — Holes 1–9** | Fills holes 1–9; holes 10–18 are left as they are |
| **Back 9 — Holes 10–18** | Fills holes 10–18; holes 1–9 are left as they are |
| **It's actually a full 18-hole card** | Uses the values as read (on a blank form this makes a 9-hole course) |

If the course on the form is already a 9-hole course, the 9 scanned holes go straight into holes 1–9 whichever you pick.

#### What Gets Filled

The scan **never overwrites anything you entered** — it only fills gaps:

| Field | Filled when… |
|---|---|
| **Course Name / Club** | the field is empty |
| **Hole count** | the form is a new, untouched course — it then matches the card (9 or 18 holes) |
| **Par (per hole)** | you haven't changed that hole's par yet. On a saved course, all pars count as yours and are kept |
| **Tee boxes** | a tee on the card isn't on the form yet — it's added. Tees are matched by name, ignoring case (`blue` = `Blue`) |
| **Rating / Slope** | the box is empty |
| **HCP (per hole)** | that hole's HCP box is empty. If the card has separate men's and ladies' handicap rows, the men's row is used |
| **Yardage (per hole, per tee)** | that hole's yardage is empty or 0 |

A few details:

- The starting **White 72.0 / 113** tee on a new course is a placeholder. If you haven't touched it, the scan fills its rating and slope from the card, or removes it if the card has no White tee.
- Tee names come from the card. When two tees share a color — e.g. **Championship** and **Black**, or a **Blue/White** combo next to **Blue** — each keeps its printed name so they stay separate tee boxes.
- Holes the scanner couldn't read are left blank rather than guessed, so later holes never shift out of place.
- On a 9-hole card, hole handicaps follow your Front 9 / Back 9 choice like pars and yardages. If some HCP boxes end up blank or repeated, Save will name them — fill them in or clear them all.

#### Reviewing and Saving

When the scan finishes you're back on the course form with a **Scan Complete** message, e.g. *Filled 74 fields from the scorecard. Kept 3 values you'd already entered.* "Kept" counts places where the card disagreed with what you'd typed — your value stayed. If the message says *Nothing new to fill*, everything the scan could read was already filled in.

Nothing is saved yet. Check the pars and each tee's yardages (tap the tee pills under **Yardages by Tee**), fix anything misread, then tap **Save Course**.

#### If a Scan Fails

| Message | What to do |
|---|---|
| **Set Up Scanning** | Scanning isn't configured — open Settings → Scan LLM and pass **Test Connection** |
| **Scan Failed** — *Could not get a result from the vision LLM…* | The LLM server is off, unreachable, or returned something unusable. Check it's running, re-run **Test Connection**, and try again |
| **Scan Failed** — *Try better lighting or a flatter angle* | The image couldn't be read — retake the photo |
| **Network Error** | Galf itself couldn't be reached — check your connection |

Manual entry always works, scan or no scan.

---

## 6. Statistics

The Statistics screen is reached by tapping the **Handicap Index** number on the Home screen. It has four sub-tabs.

---

### 6.1 Overview

A summary of your overall game.

**Handicap Index** — shown large at the top, to one decimal place (e.g. `12.3`). Color: green under 15, accent 15–25, orange 25+.

Below the handicap, four quick-stat cells:

| Cell | What it means |
|---|---|
| **Total IRL** | Number of real (non-simulator) rounds logged |
| **Total Sim** | Number of simulator rounds logged |
| **Avg Score (9h)** | Average total score across serious 9-hole rounds only |
| **Avg Score (18h)** | Average total score across serious 18-hole rounds only |

Below the quick numbers, a list of your **top 8 score differentials** sorted best to worst. Each row shows the course, date, raw score, and the computed differential. The top 3 are highlighted green — these are the rounds carrying the most weight in your handicap. Paired 9-hole rounds appear with a combined label: e.g. _Pebble Beach (F9 41 + B9 43)_.

---

### 6.2 Performance

**Requires strokes-to-green data.** Shows nothing until you have at least one Detailed round (or one quick-mode simulator round, which records strokes to green). Putting, scramble, club usage, and penalty stats still need Detailed rounds.

#### Greens in Regulation (GIR)

A circular ring chart showing what percentage of holes you reached the green in regulation. Ring color:

- Green — 30% or above (amateur target)
- Orange — 20–29%
- Red — below 20%

Below the ring, GIR is broken down by par 3, par 4, and par 5.

#### Putting

Average putts per hole. Color:

- Green — 2.0 or below
- Accent — 2.0–2.5
- Red — above 2.5

Also shows 1-putt, 2-putt, and 3-putt rates. Tour average is ~1.8. A high 3-putt rate (above 25%) is highlighted red.

#### Scramble Rate

Percentage of holes where you missed the green in regulation but still made **par or better**. Shown as a smaller ring.

- Green — 30% or above
- Orange — 15–29%
- Red — below 15%

#### Rounds (IRL / Sim)

Beside the scramble ring, a cell shows your round counts as **IRL / Sim** with the total holes played across all rounds beneath. A quick at-a-glance count of how much you've logged.

#### Penalties

Total penalty strokes across your detailed rounds, with the per-round average. Color:

- Green — zero penalties
- Orange — under 1 per round
- Red — 1 or more per round

A three-column breakdown below the total splits penalties into **Water**, **OB / Lost**, and **Unplayable** — the types you tagged with the **+1 Penalty** button during detailed entry.

> GIR and strokes-to-green include simulator rounds (the approach shots are your real input — only putts are auto-rolled). Putting and scramble rates use real rounds only, since they depend on the auto-rolled putts.

---

### 6.3 Clubs

Your bag with distance and usage data.

#### My Bag List

Each club appears as a row with:

- **Club name**
- **Bar** — horizontal bar showing relative carry distance (or usage frequency if you have detailed rounds)
- **Carry distance** in yards
- **Usage %** — what percentage of all logged shots were with this club (only shown once you have detailed rounds)

The bag sorts by **usage frequency** once you have detailed rounds, so your most-used clubs rise to the top. Before any detailed rounds it sorts by distance, longest to shortest. The putter is always last.

#### Editing a Club

Tap any club row to expand it. You can:

- Change the **carry distance** (labeled **Full**) and tap the save icon to write the new distance
- For wedge clubs (PW, GW, SW, LW), set optional partial swing distances — **¾ swing**, **½ swing**, and **¼ swing** — in yards. Leave any blank if you don't use that partial. These values feed the partial-swing fallback in Detailed mode club suggestions.
- Tap **Out of Bag** to mark the club as not currently in your bag. Out-of-bag clubs are hidden from the entry keypad, club suggestions, and the wedge matrix — but are **not** deleted. Their usage history is preserved. The button becomes **Back in Bag** to reverse the change.
- Tap **Remove** to permanently delete the club from your bag (confirmation required)
- Tap **Cancel** to collapse without changes

Out-of-bag clubs appear dimmed at the bottom of the Clubs list with an **out** badge.

#### Adding a Club

Tap **+ Add Club** at the bottom of the list. A new panel appears:

1. Select the club name from the dropdown (only clubs not already in your bag appear)
2. Enter the carry distance in yards
3. Tap **Add to Bag**

Once all standard clubs are added, the **+ Add Club** button disappears.

---

### 6.4 Analysis

**Requires Detailed entry mode.** Shows areas where you are losing the most strokes.

Galf calculates **stroke leaks** — parts of your game that are costing you more shots than average. Each leak appears as a card with:

- **Priority badge** — 🔴 High Priority or 🟡 Medium Priority
- **Description** of the issue (e.g. _"Your 3-putt rate is 42% — significantly above average"_)
- **Tip** — a specific practice suggestion for that area

#### Leak areas Galf tracks

| Area | What triggers it |
|---|---|
| Putting / 3-putts | High 3-putt rate or high avg putts |
| Tee shots on par 3 | Frequently missing the green from the tee on par 3s |
| Approach shots | Consistently too many strokes to reach the green on par 4s |
| GIR | Low green-in-regulation percentage overall |

If no significant leaks are found, the screen shows a celebration message instead.

> Focus on one area at a time. Track progress over multiple rounds — single-round improvements are noise, trends over 5–10 rounds are signal.

---

## 7. Practice Sessions

Start a practice session from the **New Session** button on the Home screen → **Practice Session**.

Galf builds a drill template automatically from the clubs in your bag. No bag configured = only the always-included categories appear.

---

### 7.1 Drill Categories

| Category | Always shown? | Condition |
|---|---|---|
| **Range Warm-Up** | Yes | — |
| **Putting** | Yes | — |
| **Chipping** | No | You have GW, SW, or LW in your bag |
| **Wedge Matrix** | No | You have any wedge (PW, GW, SW, or LW) in your bag |
| **Irons** | No | You have any iron or hybrid |
| **Woods** | No | You have Driver or any fairway wood |

Irons are listed short-to-long (9i first). Woods are listed short-to-long (7w first, Driver last).

---

### 7.2 Drill Types

| Type | How you record it |
|---|---|
| **Check** | Tap the circle to mark done |
| **Streak** | Enter your best consecutive streak with the number field |
| **Count** | Tap **+** / **−** to count makes or reps; auto-marks done when target is reached |
| **Wedge Matrix** | Tap each swing-length button (Full / ¾ / ½ / ¼) per wedge; enter how many of 10 balls carried within ±5 yards of your stored distance. See [7.3 Wedge Matrix](#73-wedge-matrix) |

Tap the circle on any drill to toggle it done/not-done regardless of type.

---

### 7.3 Wedge Matrix

The Wedge Matrix is a dedicated calibration drill for all your wedges. It appears once per session and covers every wedge in your bag (PW, GW, SW, LW) across four swing lengths: **Full**, **¾**, **½**, and **¼**.

**How it works:**

1. Tap a swing-length button for a wedge (e.g. **¾ SW**). The button shows your stored carry distance for that swing.
2. Hit 10 balls trying to match that distance.
3. Enter how many carried within ±5 yards of the target.
4. Repeat for each swing length and club.

If you consistently hit more balls in range than your stored distance reflects, tap **Update** next to the result — this queues a distance update. When you tap **Save Session**, all queued updates are written back to your club bag automatically. Your partial distances are now current without ever opening the Clubs tab.

> Buttons with no stored distance are dimmed. To activate them, go to the Clubs tab, tap a wedge, and enter distances for the partial swings you want to track.

---

### 7.4 Saving a Session

Tap **Save Session** at the bottom of the drill list. The session is stored with its date, drill results, and any notes you add at the top.

If the session included a Wedge Matrix drill, any distance updates you queued are saved to your club bag at the same time.

Completed sessions appear in the [Logbook](#3-logbook) under the **Practice** filter and in the **All** view.

---

## 8. Score Color Coding

Every score in the app — on scorecards, the home best-round card, and the log entry screen — uses the same color system:

| Visual style | Color | Name | Score vs. Par |
|---|---|---|---|
| Score in a **double circle** | Yellow | Eagle or better | −2 or better |
| Score in a **circle** | Green | Birdie | −1 |
| Plain score | Default text | Par | Even |
| Score in a **square** | Red | Bogey | +1 |
| Score in a **double square** | Red | Double bogey or worse | +2 or worse |

---

## 9. Settings

Open from the **⚙ Settings** button on the Home hero card. Settings are remembered on the server, so they follow you across devices. Most save the moment you change them; **Scan LLM** saves only when **Test Connection** succeeds.

### Appearance

Two themes, each with its own light and dark variant (dark follows your system setting):

| Theme | Palette |
|---|---|
| **Royal Green** | Fairway green accent on a pale sage ground — the default |
| **Burgundy** | Deep red accent (`#8C282A`), darker burgundy for depth (`#5A1E1A`), slate blue (`#5B6493`) for the hero gradient and sim heatmap, on a pale slate ground |

Score colors (green birdies, red bogeys) stay the same in both themes so a scorecard always reads the same way.

### Handicap

| Setting | What it does |
|---|---|
| **Count simulator rounds** | Off (default): real rounds only, per WHS. On: serious sim rounds also feed the Handicap Index and the rounds-to-establish counter. |
| **Show hole handicaps** | On (default): scorecards show the HCP (stroke index) row. The only place this toggle lives. |

### Home Club

Shows your home club (★) or _Not set_. Set it from any course's detail page; **Clear** removes it here.

### Courses

| Setting | What it does |
|---|---|
| **Scorecard scanning (OCR)** | Shows or hides the **Scan Card** button on the course form. |

#### Scan LLM

Where [scorecard scanning](#54-scanning-a-physical-scorecard) sends photos. There are no defaults — scanning stays off until this is set up.

| Field | What it is |
|---|---|
| **Base URL** | The vision LLM server. Either an OpenAI-compatible endpoint ending in `/v1` (e.g. `http://host:port/v1` — vLLM, LiteLLM, llama.cpp, LM Studio) or an Ollama server (`http://host:11434/api/chat`). Must start with `http://` or `https://`. |
| **Model** | The name of a vision-capable model on that server. |
| **API Key** | Optional — only if your server requires one. Once saved it's never shown again: the field reads *saved — type to replace*. Leave it blank to keep the saved key, type a new one to replace it, or tap **Remove** to delete it. |

**Test Connection** checks the server with whatever is typed in the fields right now, and **saves them only if the test passes**. Editing a field shows *Not saved — tap Test Connection to save* until you do.

| Result | Meaning |
|---|---|
| **Connected — settings saved. Scanning is ready.** | The server answered and lists your model. Saved. |
| **Server is up, but model "…" is not listed.** | Wrong model name. The message lists the models the server has — copy one exactly. |
| **Unreachable: …** | No answer at that URL — check the address and port, that the server is running, and that this Galf server can reach it on the network (e.g. over Tailscale). |
| **HTTP 401 / 403** | The server wants an API key, or the key is wrong. |
| **Enter both a Base URL and a model.** | One of the two fields is empty. |

A failed test changes nothing: your previous working settings stay in place and scanning keeps using them. Removing a key only takes effect after the next successful test.

### Help

**Manual** opens this reference as a full page. The front page lists every section — tap one to read it, or type in the search field to find a section, heading, or phrase. Inside a section, the chips under the title jump to each part; **Previous / Next** at the bottom step through sections in order; **‹ Manual** returns to the list. Content is served live from the app's `MANUAL.md`, so it always matches the version you are running.

---

*That covers every screen and every option in Galf. If something behaves unexpectedly, check that you have at least one course added and that Detailed entry mode was used for the rounds you want performance stats from.*
