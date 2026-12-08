# @pocTriage: deterministic consumer of the model captures for one show-season unit (issue #25). No model call here.
# 1) read the set-level capture (else the listwise top pick, else the 35% frame) -> preferred frame per episode
# 2) code guard: veto avoid-listed frames; while two picks in the season are near-identical (colour-histogram intersection > T_GUARD), swap the one
#    whose alternative from its own top-3 lowers its worst similarity most. The guard spans the whole season, so chunk edges are covered.
#    Pilot stills (the 20 already shipped) are fixed members: they count in the similarity check and are never swapped.
# 3) render: re-extract each chosen frame from the video at 640x360, JPEG tuned to <= 40 KB (hard 60 KB).
import json, os, shutil, subprocess, sys, tempfile
import cv2, numpy as np
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from common import *
from extract_lib import vf, sh
from jobs_lib import parse_output, top3

T_GUARD = 0.55
SWAP_MARGIN = 0.05
MAX_PASSES = 6
TARGET_BYTES, HARD_BYTES, Q_MAX, Q_MIN = 40 * 1024, 60 * 1024, 90, 20

def render_still(video, t, dest):
    """640x360 progressive JPEG, quality = largest q in [Q_MIN, Q_MAX] with size <= TARGET (binary search); falls back to the smallest if still above."""
    with tempfile.TemporaryDirectory() as tmp:
        png = os.path.join(tmp, "f.png")
        sh(["ffmpeg", "-hide_banner", "-loglevel", "error", "-ss", "%.2f" % t, "-i", video, "-frames:v", "1", "-vf", vf(640, 360), "-y", png])
        if not os.path.exists(png): return None
        def enc(q):
            subprocess.run(["magick", png, "-strip", "-interlace", "Plane", "-sampling-factor", "4:2:0", "-quality", str(q), dest], check=True)
            return os.path.getsize(dest)
        lo, hi, best = Q_MIN, Q_MAX, None
        while lo <= hi:
            mid = (lo + hi) // 2
            if enc(mid) <= TARGET_BYTES: best = mid; lo = mid + 1
            else: hi = mid - 1
        q = best if best is not None else Q_MIN
        size = enc(q)
        return {"quality": q, "bytes": size, "overTarget": size > TARGET_BYTES, "overHard": size > HARD_BYTES}

def guard(order, choice, alts, H, fixed, stats):
    """order: episode ids; choice: id -> cid; alts: id -> [cid..] (top-3, model order); H: (id, cid) -> hist; fixed: id -> hist of a pilot still."""
    def worst(e, c, ch):
        others = [H[(o, ch[o])] for o in order if o != e and o in ch] + [h for o, h in fixed.items() if o != e]
        return max((hist_sim(H[(e, c)], h) for h in others), default=0.0)
    swaps = []
    for _ in range(2 * len(order) + 2):      # one swap per pass; bounded by the season size
        ch = dict(choice); cur = {e: worst(e, ch[e], ch) for e in order if e not in fixed}
        bad = sorted([e for e in cur if cur[e] > T_GUARD], key=lambda e: -cur[e])
        if not bad: break
        best = None   # (gain, episode, new cid)
        for e in bad:
            for c in alts[e]:
                if c == ch[e]: continue
                w = worst(e, c, ch)
                if cur[e] - w > SWAP_MARGIN and (best is None or cur[e] - w > best[0]): best = (cur[e] - w, e, c)
        if not best: break
        _, e, c = best; swaps.append({"episode": e, "from": choice[e], "to": c, "worstBefore": round(cur[e], 3)}); choice[e] = c
    stats["swaps"] = swaps
    stats["remainingAboveGuard"] = sum(1 for e in order if e not in fixed and worst(e, choice[e], choice) > T_GUARD)
    return choice

def run_unit(unit, eps, cand, listcaps, setcaps, pilot_items, outdir):
    """eps: manifest rows of this unit with status ok, in air order. Returns the selection artifact (dict) after writing the jpgs to outdir."""
    order = [e["id"] for e in eps if e["id"] in cand and cand[e["id"]]["keptCount"] >= 1]
    byid = {e["id"]: e for e in eps}
    alts, source, reasons, choice = {}, {}, {}, {}
    for eid in order:
        alts[eid], _ = top3(eid, cand[eid], listcaps.get(f"list448_{eid}"))
        choice[eid], source[eid] = alts[eid][0], "list-top1" if listcaps.get(f"list448_{eid}") else "baseline-fallback"
    setcalls = 0
    for name, cap in sorted(setcaps.items()):
        p = parse_output(cap["output"]); m = cap["meta"]
        if not p or len(p.get("picks", [])) != len(m["episodes"]): continue
        setcalls += 1
        for it in p["picks"]:
            eid = m["episodes"][it["episode"] - 1]; ids = m["top3"][eid]; k = "ABC".index(it["choice"])
            if k < len(ids): choice[eid], source[eid], reasons[eid] = ids[k], "set-model", it["reason"]
    pre = dict(choice)
    fixed_ids = [e for e in order if e in pilot_items]
    H = {}
    for eid in order:
        for c in alts[eid]:
            H[(eid, c)] = hist_feature(cv2.imread([x["file"] for x in cand[eid]["candidates"] if x["cid"] == c][0]))
    fixed = {e: hist_feature(cv2.imread(os.path.join(PILOT_DIR, pilot_items[e]["file"]))) for e in fixed_ids}
    stats = {}
    choice = guard(order, choice, alts, H, fixed, stats)
    for s in stats["swaps"]: source[s["episode"]] = "guard-swap"
    items, failed = [], []
    for eid in order:
        e = byid[eid]; dest = os.path.join(outdir, eid + ".jpg")
        if eid in pilot_items:                                   # the pilot's pick stays, bytes and id unchanged
            shutil.copyfile(os.path.join(PILOT_DIR, pilot_items[eid]["file"]), dest)
            info = {"quality": pilot_items[eid].get("quality"), "bytes": os.path.getsize(dest)}; t = pilot_items[eid]["t"]; src = "pilot-fixed"; cid = None
            mine = [x for x in cand[eid]["candidates"] if x["cid"] == choice[eid]][0]["t"]
        else:
            c = [x for x in cand[eid]["candidates"] if x["cid"] == choice[eid]][0]; t = c["t"]; src = source[eid]; cid = choice[eid]
            info = render_still(e["path"], t, dest); mine = t
            if not info: failed.append({"id": eid, "why": "frame extraction failed"}); continue
        items.append({"id": eid, "show": e["show"], "season": e["season"], "episode": e["episode"], "file": eid + ".jpg", "sha256": sha256_file(dest),
                      "bytes": os.path.getsize(dest), "quality": info["quality"], "t": t, "cid": cid, "source": src, "keyed": e["keyed"],
                      "reason": reasons.get(eid), "preGuardCid": pre[eid], "modelPickIfNotPilot": mine, "label": "E%02d %s" % (e["episode"], e["title"])})
    # set-level metrics on the finished stills vs the 35% baseline frames (mean pairwise colour-histogram intersection, lower = more distinguishable)
    fh = [hist_feature(cv2.imread(os.path.join(outdir, i["file"]))) for i in items]
    bh = [hist_feature(cv2.imread(cand[i["id"]]["baseline35"])) for i in items]
    ph = [H[(i["id"], i["preGuardCid"])] for i in items if i["id"] not in pilot_items]
    metrics = {"episodes": len(items), "meanPairwiseHistFinal": mean_pairwise(fh), "meanPairwiseHistBaseline35": mean_pairwise(bh),
               "meanPairwiseHistPreGuardModelPicks": mean_pairwise(ph), "setCalls": setcalls, "swaps": len(stats["swaps"]),
               "remainingAboveGuard": stats["remainingAboveGuard"], "tGuard": T_GUARD,
               "sources": {s: sum(1 for i in items if i["source"] == s) for s in sorted({i["source"] for i in items})}}
    return {"unit": unit, "items": items, "failed": failed, "metrics": metrics, "guardSwaps": stats["swaps"]}
