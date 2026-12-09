# @pocTriage: deterministic driver for the full-library episode-still run (issue #25). CPU extraction in 4 workers overlaps the GPU capture step
# (model_server.py, a separate process). It builds listwise jobs when a show-season is extracted, set-level jobs when its listwise captures are
# complete, and runs the code guard plus render when its set-level captures are complete. State is the artifacts themselves (end markers).
# Run:  nice -n 15 /Volumes/Models/venvs/qwen4-mlxvlm/bin/python -I drive.py [--only <show id>:<season> ...] [--mode key] [--workers 4]
import argparse, glob, json, os, sys, time, traceback
from concurrent.futures import ThreadPoolExecutor
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from common import *
import extract_lib, jobs_lib, select_lib

QUEUE, CAPS, SEL, STATE = FR + "/queue", FR + "/captures", FR + "/selection", FR + "/state.json"
CAND, FRAMES = SCRATCH + "/cand", SCRATCH + "/frames"

def load_caps(d):
    out = {}
    for f in glob.glob(d + "/*.json"):
        try: c = json.load(open(f))
        except Exception: continue
        if c.get("end", {}).get("complete"): out[c["jobId"]] = c
    return out

def queue_atomic(name, jobs):
    p = f"{QUEUE}/{name}.jsonl"; tmp = p + ".tmp"
    open(tmp, "w").write("\n".join(json.dumps(j) for j in jobs) + "\n"); os.replace(tmp, p)

def extract_one(ep, mode):
    cp = f"{CAND}/{ep['id']}.json"
    if is_complete(cp): return
    t0 = time.time()
    try:
        r = extract_lib.process(ep, mode, FRAMES)
    except Exception as e:
        r = {"id": ep["id"], "mode": mode, "durationS": ep.get("durationS"), "keptCount": 0, "candidates": [], "error": repr(e), "trace": traceback.format_exc()[-600:]}
    r["startedAt"], r["finishedAt"] = round(t0, 1), round(time.time(), 1)
    write_artifact(cp, r, 1, r["keptCount"])

def save_state(stage, rnd, done, extra=None):
    try: cur = json.load(open(STATE))
    except Exception: cur = {}
    cur.update({"stage": stage, "round": rnd, "baseSha": BASE, **(extra or {})})
    cur["doneGroups"] = sorted(set(cur.get("doneGroups", [])) | set(done))      # merge: other keys (batches, groups, override record) are kept
    json.dump(cur, open(STATE, "w"), indent=1)

def main():
    global BASE
    ap = argparse.ArgumentParser(); ap.add_argument("--only", nargs="*", default=None); ap.add_argument("--mode", default="key")
    ap.add_argument("--workers", type=int, default=4); ap.add_argument("--round", type=int, default=0)
    ap.add_argument("--exclude", nargs="*", default=[]); ap.add_argument("--prio", action="store_true", help="queue names sort first (calibration unit)"); a = ap.parse_args()
    import subprocess
    BASE = subprocess.run(["git", "-C", REPO, "rev-parse", "HEAD"], capture_output=True, text=True).stdout.strip()
    for d in (CAND, FRAMES, QUEUE, CAPS, SEL, OUTDIR): os.makedirs(d, exist_ok=True)
    allep = [e for e in json.load(open(FR + "/episodes.json"))["episodes"] if e["status"] == "ok"]
    units_all = []
    for e in allep:
        u = (e["show"], e["season"])
        if u not in units_all: units_all.append(u)
    rank = {u: i for i, u in enumerate(units_all)}
    want = [u for u in units_all if (not a.only or f"{u[0]}:{u[1]}" in a.only) and f"{u[0]}:{u[1]}" not in a.exclude]
    pil = {i["id"]: i for i in json.load(open(PILOT_DIR + "/stills.json"))["items"]}
    ueps = {u: [e for e in allep if (e["show"], e["season"]) == u] for u in want}
    total = sum(len(v) for v in ueps.values()); P = Progress("episode-stills-full-driver" + ("-calib" if a.prio else ""), total)
    done_units = [unit_slug(*u) for u in want if is_complete(f"{SEL}/{unit_slug(*u)}.json")]
    save_state("running", a.round, done_units)
    pool = ThreadPoolExecutor(a.workers); futs = []
    for u in want:                                   # extraction runs ahead in unit order (cheapest show first)
        if unit_slug(*u) in done_units: continue
        for e in ueps[u]:
            if not is_complete(f"{CAND}/{e['id']}.json"): futs.append(pool.submit(extract_one, e, a.mode))
    t_start = time.time()
    while True:
        # heartbeat counts: episodes extracted + units finished
        n_ext = sum(1 for u in want for e in ueps[u] if is_complete(f"{CAND}/{e['id']}.json"))
        pending = [u for u in want if unit_slug(*u) not in done_units]
        for u in pending:
            slug = unit_slug(*u); eps = ueps[u]; r = rank[u]
            if not all(is_complete(f"{CAND}/{e['id']}.json") for e in eps): continue
            cand = {e["id"]: json.load(open(f"{CAND}/{e['id']}.json")) for e in eps}
            pre = "000" if a.prio else f"{r:03d}"; lname, sname = f"{pre}_{slug}__list", f"{pre}_{slug}__set"
            if not os.path.exists(f"{QUEUE}/{lname}.jsonl"):
                queue_atomic(lname, jobs_lib.list_jobs(eps, cand)); continue
            lj = [json.loads(l)["id"] for l in open(f"{QUEUE}/{lname}.jsonl") if l.strip()]
            lc = load_caps(f"{CAPS}/{lname}")
            if not all(j in lc for j in lj): continue
            if not os.path.exists(f"{QUEUE}/{sname}.jsonl"):
                sj, _ = jobs_lib.set_jobs(slug, eps, cand, lc); queue_atomic(sname, sj); continue
            sj = [json.loads(l)["id"] for l in open(f"{QUEUE}/{sname}.jsonl") if l.strip()]
            sc = load_caps(f"{CAPS}/{sname}")
            if not all(j in sc for j in sj): continue
            t0 = time.time()
            res = select_lib.run_unit(slug, eps, cand, lc, sc, pil, OUTDIR)
            res["unitTiming"] = {"selectRenderS": round(time.time() - t0, 1)}
            write_artifact(f"{SEL}/{slug}.json", res, 3, len(res["items"]))
            done_units.append(slug); save_state("running", a.round, done_units)
            print(slug, "done:", res["metrics"], flush=True)
        n_done = sum(len(ueps[u]) for u in want if unit_slug(*u) in done_units)
        P.tick(n_done, extracted=n_ext, unitsDone=len(done_units), unitsTotal=len(want), phase="run")
        if len(done_units) == len(want): break
        if os.path.exists(QUEUE + "/STOP"): print("queue/STOP present: safety stop", flush=True); sys.exit(3)
        time.sleep(5)
    pool.shutdown(wait=True)
    if not a.only and not a.exclude: open(QUEUE + "/STOP", "w").write("done\n")
    P.finish(unitsDone=len(done_units), wallS=round(time.time() - t_start))
    save_state("done" if not (a.only or a.exclude) else "partial", a.round, done_units, {"wallS": round(time.time() - t_start)})

if __name__ == "__main__":
    main()
