# @pocTriage  deterministic: candidate frames per episode (scene-change + even sampling), cheap rejects, ~12 diverse survivors.
# Frames cache -> /tmp/kidsmedia-stills/frames/<key>/ (not committed). Output: candidates.json (manifest with metrics).
import json, os, re, subprocess, sys, hashlib
from concurrent.futures import ThreadPoolExecutor
import cv2, numpy as np
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from progress import Progress
HERE = os.path.dirname(os.path.abspath(__file__)); CACHE = "/tmp/kidsmedia-stills/frames"
N_EVEN, N_KEEP, TRIM, W = 24, 12, 0.08, 896

def sh(cmd): return subprocess.run(cmd, capture_output=True, text=True)

def scene_times(path, a, b):
    r = sh(["ffmpeg", "-hide_banner", "-nostats", "-ss", f"{a:.2f}", "-t", f"{b-a:.2f}", "-i", path, "-an",
            "-vf", "fps=3,scale=192:-2,select=gt(scene\\,0.3),showinfo", "-f", "null", "-"])
    return [a + float(m) + 0.7 for m in re.findall(r"pts_time:([0-9.]+)", r.stderr)]  # +0.7s: past the cut transition

def grab(path, t, out):
    if not os.path.exists(out):
        sh(["ffmpeg", "-hide_banner", "-loglevel", "error", "-ss", f"{t:.2f}", "-i", path, "-frames:v", "1",
            "-vf", f"scale='min({W},iw)':-2", "-q:v", "3", "-y", out])
    return os.path.exists(out) and os.path.getsize(out) > 0

def metrics(img):
    g = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY); small = cv2.resize(img, (96, 54))
    q = (small // 32).reshape(-1, 3); codes = q[:, 0] * 64 + q[:, 1] * 8 + q[:, 2]
    dom = np.bincount(codes).max() / len(codes)
    hsv = cv2.cvtColor(small, cv2.COLOR_BGR2HSV)
    hist = cv2.calcHist([hsv], [0, 1, 2], None, [8, 4, 4], [0, 180, 0, 256, 0, 256]).flatten(); hist /= hist.sum()
    edges = cv2.Canny(g, 100, 200)
    return {"lum": float(g.mean()), "lumStd": float(g.std()), "lap": float(cv2.Laplacian(g, cv2.CV_64F).var()),
            "dominantColor": float(dom), "edgeDensity": float((edges > 0).mean()), "_hist": hist}

def reject(m):
    if m["lum"] < 28: return "near-black"
    if m["lum"] > 232: return "near-white"
    if m["lumStd"] < 14: return "blank/flat"
    if m["dominantColor"] > 0.72: return "card-like (one dominant colour)"
    if m["lap"] < 8: return "blurry/no detail"
    return None

def process(ep):
    d = os.path.join(CACHE, ep["key"]); os.makedirs(d, exist_ok=True)
    dur = ep["durationS"]; a, b = dur * TRIM, dur * (1 - TRIM)
    ts = [round(t, 1) for t in scene_times(ep["path"], a, b)]
    even = [a + (b - a) * (i + 0.5) / N_EVEN for i in range(N_EVEN)]
    pool = sorted({round(t, 1) for t in ts + even if a <= t <= b})
    cands = []
    for t in pool:
        fp = os.path.join(d, f"t{int(t*10):06d}.jpg")
        if not grab(ep["path"], t, fp): continue
        img = cv2.imread(fp); m = metrics(img)
        cands.append({"t": t, "file": fp, "sceneCut": t in ts, "reject": reject(m), **{k: v for k, v in m.items() if k != "_hist"}, "_hist": m["_hist"]})
    ok = [c for c in cands if not c["reject"]]
    # drop near-duplicates (histogram intersection > 0.93) then farthest-point pick to N_KEEP; first pick = the 35% frame's nearest
    ok2 = []
    for c in ok:
        if all(np.minimum(c["_hist"], o["_hist"]).sum() < 0.93 for o in ok2): ok2.append(c)
    keep = []
    if ok2:
        start = min(ok2, key=lambda c: abs(c["t"] - dur * 0.35)); keep = [start]
        while len(keep) < min(N_KEEP, len(ok2)):
            rest = [c for c in ok2 if c not in keep]
            nxt = max(rest, key=lambda c: min(1 - np.minimum(c["_hist"], k["_hist"]).sum() for k in keep)); keep.append(nxt)
    keep = sorted(keep, key=lambda c: c["t"])
    base = os.path.join(d, "baseline35.jpg"); grab(ep["path"], dur * 0.35, base)
    for c in cands: c.pop("_hist")
    for i, c in enumerate(keep): c["id"] = f"c{i:02d}"
    kt = {c["t"] for c in keep}
    return {**ep, "pool": len(pool), "rejectCounts": {r: sum(1 for c in cands if c["reject"] == r) for r in {c["reject"] for c in cands if c["reject"]}},
            "dupDropped": len(ok) - len(ok2), "baseline35": base, "baselineT": round(dur * 0.35, 1),
            "candidates": [c for c in cands if c["t"] in kt]}

if __name__ == "__main__":
    eps = json.load(open(os.path.join(HERE, "pilot_manifest.json"))); P = Progress("episode-stills-extract", len(eps)); res = []
    with ThreadPoolExecutor(4) as ex:
        for i, r in enumerate(ex.map(process, eps)):
            res.append(r); P.tick(i + 1, key=r["key"], kept=len(r["candidates"]))
    json.dump(res, open(os.path.join(HERE, "candidates.json"), "w"), indent=1); P.finish()
    for r in res: print(r["key"], "pool", r["pool"], "kept", len(r["candidates"]), r["rejectCounts"], "dupDropped", r["dupDropped"])
