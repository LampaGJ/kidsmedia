# @pocTriage: dry run of the deterministic consumers (jobs_lib + select_lib) with SYNTHETIC captures, so the guard and render are exercised
# before any model output exists. The synthetic captures are not model output and are never written under captures/.
# Run: selftest.py <show id> <season> <out dir>
import json, os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from common import *
import jobs_lib, select_lib

show, season, out = sys.argv[1], int(sys.argv[2]), sys.argv[3]
os.makedirs(out, exist_ok=True)
eps = [e for e in json.load(open(FR + "/episodes.json"))["episodes"] if e["status"] == "ok" and e["show"] == show and e["season"] == season]
cand = {e["id"]: json.load(open(f"{SCRATCH}/cand/{e['id']}.json")) for e in eps}
lc = {}
for n, e in enumerate(eps):                      # synthetic listwise answer: three different images, one avoid entry
    k = [(n * 5) % 12 + 1, (n * 5 + 4) % 12 + 1, (n * 5 + 8) % 12 + 1]
    lc[f"list448_{e['id']}"] = {"output": json.dumps({"top3": [{"image": i, "reason": "synthetic"} for i in k], "avoid": [(n * 5 + 2) % 12 + 1]})}
sj, T = jobs_lib.set_jobs(unit_slug(show, season), eps, cand, lc)
sc = {}
for j in sj:                                     # synthetic set-level answer: always A (worst case for the guard: every pick is the listwise top-1)
    sc[j["id"]] = {"output": json.dumps({"picks": [{"episode": i + 1, "choice": "A", "reason": "synthetic"} for i in range(len(j["meta"]["episodes"]))]}), "meta": j["meta"]}
pil = {i["id"]: i for i in json.load(open(PILOT_DIR + "/stills.json"))["items"]}
res = select_lib.run_unit(unit_slug(show, season), eps, cand, lc, sc, pil, out)
print(json.dumps(res["metrics"], indent=1)); print("chunks", [len(j["meta"]["episodes"]) for j in sj], "images per set job", [len(j["images"]) for j in sj])
b = [i["bytes"] for i in res["items"]]; print("bytes min/max", min(b), max(b), "quality", sorted({i["quality"] for i in res["items"]})[:8], "failed", res["failed"])
print("swaps", res["guardSwaps"][:5])
