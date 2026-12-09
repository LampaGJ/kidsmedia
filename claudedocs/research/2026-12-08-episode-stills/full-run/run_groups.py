# @pocTriage: runs the remaining show-seasons in groups of about 150 episodes, cheapest shows first (issue #25). It only moves queued job files out of
# queue-hold/, starts drive.py for the group, and records per-group numbers in state.json. The model call is model_server.py (already running); no model runs here.
# Safety: watch.sh (swapouts > 50,000 pages in 60 s, available < 4 GB, REFUSED in model.log) writes queue/STOP, which stops drive.py and the model server;
# between groups this script also reads vm_stat and stops on available < 4 GB or REFUSED. No retry after a stop.
import glob, json, os, subprocess, sys, time
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from common import *
HOLD, QUEUE, CAPS, SEL = FR + "/queue-hold", FR + "/queue", FR + "/captures", FR + "/selection"
LOG = SCRATCH + "/model.log"
GROUP_TARGET = 140

def vm():
    out = subprocess.run(["vm_stat"], capture_output=True, text=True).stdout; d = {}
    for ln in out.splitlines():
        if ":" in ln:
            k, v = ln.split(":", 1); v = v.strip().rstrip(".")
            if v.isdigit(): d[k.strip()] = int(v)
    pages = sum(d.get(k, 0) for k in ("Pages free", "Pages inactive", "Pages speculative", "Pages purgeable"))
    return d.get("Swapouts", 0), pages * 16384 / 1e9

def main():
    eps = [e for e in json.load(open(FR + "/episodes.json"))["episodes"] if e["status"] == "ok"]
    units = []
    for e in eps:
        u = (e["show"], e["season"])
        if u not in units: units.append(u)
    todo = [u for u in units if not is_complete(f"{SEL}/{unit_slug(*u)}.json")]
    n_of = {u: sum(1 for e in eps if (e["show"], e["season"]) == u) for u in units}
    groups, cur, n = [], [], 0
    for u in todo:
        cur.append(u); n += n_of[u]
        if n >= GROUP_TARGET: groups.append(cur); cur, n = [], 0
    if cur: groups.append(cur)
    P = Progress("episode-stills-full-groups", len(groups))
    st = json.load(open(FR + "/state.json")); st.setdefault("groups", [])
    for gi, g in enumerate(groups):
        so0, _ = vm(); t0 = time.time(); slugs = [unit_slug(*u) for u in g]
        for f in glob.glob(HOLD + "/*.jsonl"):
            if any(f"_{s}__" in os.path.basename(f) for s in slugs): os.replace(f, QUEUE + "/" + os.path.basename(f))
        args = [PYTHON, "-I", FR + "/drive.py", "--only"] + [f"{u[0]}:{u[1]}" for u in g] + ["--round", str(10 + gi)]
        subprocess.run(["nice", "-n", "15"] + args, stdout=open(SCRATCH + f"/drive-g{gi}.log", "w"), stderr=subprocess.STDOUT)
        wall = time.time() - t0
        caps = [json.load(open(f)) for s in slugs for f in glob.glob(f"{CAPS}/*_{s}__*/*.json")]
        n_ep = sum(n_of[u] for u in g); mw = sum(c["wallS"] for c in caps)
        ok = all(is_complete(f"{SEL}/{s}.json") for s in slugs)
        _, av = vm(); so1, _ = vm()
        nxt = [unit_slug(*u) for u in (groups[gi + 1] if gi + 1 < len(groups) else [])]
        st["groups"].append({"group": gi, "units": slugs, "episodes": n_ep, "complete": ok, "wallS": round(wall), "wallSPerEpisode": round(wall / n_ep, 2),
                             "modelCallSPerEpisode": round(mw / n_ep, 2), "calls": len(caps), "peakGB": max((c["peakGB"] for c in caps), default=None),
                             "swapoutsDelta": so1 - so0, "availableGBAfter": round(av, 1), "nextGroup": nxt})
        st["stage"] = f"group {gi} done"; st["doneGroups"] = [os.path.basename(f)[:-5] for f in sorted(glob.glob(SEL + "/*.json")) if is_complete(f)]
        json.dump(st, open(FR + "/state.json", "w"), indent=1); P.tick(gi + 1, group=gi)
        if not ok: print("group incomplete, stopping"); break
        so, av2 = vm()
        if os.path.exists(QUEUE + "/STOP") or av2 < 4 or (os.path.exists(LOG) and "REFUSED" in open(LOG).read()):
            open(QUEUE + "/STOP", "w").write("run_groups safety stop\n"); print("SAFETY STOP"); break
    else:
        open(QUEUE + "/STOP", "w").write("all groups done\n")
    P.finish()

if __name__ == "__main__":
    main()
