"""Emit Python reference outputs for server/pycompat.ts (run: python golden/py-oracle.py > test/fixtures/py-oracle.json)."""
import json, random, statistics
random.seed(1234)
out = {"round1": [], "round2": [], "round0": [], "mean": [], "repr": [], "fmt1": [], "fmt2": []}
edge = [0.05, 0.15, 0.25, 0.35, 2.675, 1.005, 2.5, 3.5, -2.5, -0.05, 12.25, 0.125, 1e16, 1e-5, 123456789.125, 7.45, 7.55, -7.45]
vals = edge + [random.uniform(-60, 60) for _ in range(3000)] + [round(random.uniform(-60, 60), 2) for _ in range(3000)] + [random.randint(-50, 50) / 4 for _ in range(500)]
for v in vals:
    out["round1"].append([v, round(v, 1)])
    out["round2"].append([v, round(v, 2)])
    out["round0"].append([v, round(v)])
    out["repr"].append([v, repr(v)])
    out["fmt1"].append([v, f"{v:.1f}"])
    out["fmt2"].append([v, f"{v:.2f}"])
for _ in range(2000):
    n = random.randint(1, 20)
    kind = random.choice(["int", "float", "diff", "mixed"])
    if kind == "int":
        xs = [random.randint(1, 5) for _ in range(n)]
    elif kind == "float":
        xs = [random.uniform(0, 40) for _ in range(n)]
    elif kind == "diff":
        xs = [round(random.uniform(-5, 40), 1) for _ in range(n)]
    else:
        xs = [random.randint(60, 110) for _ in range(n)] + [random.randint(60, 110) / 2 for _ in range(n)]
    m = statistics.mean(xs)
    out["mean"].append([[("f", x) if isinstance(x, float) else ("i", x) for x in xs], "f" if isinstance(m, float) else "i", repr(m)])
for extra in [100.0, 1e22, 1.5e-7, 0.0001, 0.001, 5e-324, 1.7976931348623157e308, -0.0, 1234567890123456.0, 12345678901234567.0]:
    out["repr"].append([extra, repr(extra)])
print(json.dumps(out))
