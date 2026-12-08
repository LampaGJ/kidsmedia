# @pocTriage: deterministic candidate-frame extraction for the full run (issue #25). No model runs here.
# Per episode: shot-change times (mode "key": the encoder's own keyframes read from packet flags, no decode; mode "scene": the pilot's
# ffmpeg scene filter, which decodes every frame), plus 24 even samples; 16:9 centre-crop at 448x252; the pilot's cheap rejects,
# near-duplicate drop (histogram intersection > 0.93) and farthest-point pick of 12 starting at the frame nearest 35% of runtime.
# CLI test:  extract_lib.py --mode key|scene --ids <episode id>... [--out DIR]
import argparse, json, os, re, subprocess, sys, time
import cv2, numpy as np
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from common import *
cv2.setNumThreads(1)

N_EVEN, N_KEEP, TRIM = 24, 12, 0.08
MAX_KEY = 40                    # at most this many keyframe times enter the pool (thinned evenly)
KEY_OFFSET, SCENE_OFFSET = 0.3, 0.7
W, H = 448, 252
# crop to 16:9 in display geometry (sar applied), then scale; the same filter makes the final 640x360 stills
CROP = "crop=w='trunc(min(iw,ih*16/9/sar)/2)*2':h='trunc(min(ih,iw*sar*9/16)/2)*2'"
def vf(w, h): return "%s,scale=%d:%d:flags=lanczos,setsar=1" % (CROP, w, h)

def sh(cmd): return subprocess.run(cmd, capture_output=True, text=True)

def key_times(path, a, b):
    r = sh(["ffprobe", "-v", "error", "-select_streams", "v:0", "-show_entries", "packet=pts_time,flags", "-of", "csv=p=0", path])
    ts = []
    for ln in r.stdout.splitlines():
        p = ln.split(",")
        if len(p) >= 2 and "K" in p[1]:
            try: t = float(p[0])
            except ValueError: continue
            if a <= t <= b: ts.append(t + KEY_OFFSET)
    ts.sort()
    if len(ts) > MAX_KEY:
        ts = [ts[int(i * (len(ts) - 1) / (MAX_KEY - 1))] for i in range(MAX_KEY)]
    return ts

def scene_times(path, a, b):
    r = sh(["ffmpeg", "-hide_banner", "-nostats", "-ss", f"{a:.2f}", "-t", f"{b-a:.2f}", "-i", path, "-an",
            "-vf", "fps=3,scale=192:-2,select=gt(scene\\,0.3),showinfo", "-f", "null", "-"])
    return [a + float(m) + SCENE_OFFSET for m in re.findall(r"pts_time:([0-9.]+)", r.stderr)]

def grab(path, t, out, w=W, h=H):
    if not (os.path.exists(out) and os.path.getsize(out) > 0):
        sh(["ffmpeg", "-hide_banner", "-loglevel", "error", "-ss", f"{t:.2f}", "-i", path, "-frames:v", "1", "-vf", vf(w, h), "-q:v", "2", "-y", out])
    return os.path.exists(out) and os.path.getsize(out) > 0

def metrics(img):
    g = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY); small = cv2.resize(img, (96, 54), interpolation=cv2.INTER_AREA)
    q = (small // 32).reshape(-1, 3); codes = q[:, 0].astype(int) * 64 + q[:, 1].astype(int) * 8 + q[:, 2].astype(int)
    dom = np.bincount(codes).max() / len(codes)
    edges = cv2.Canny(g, 100, 200)
    return {"lum": float(g.mean()), "lumStd": float(g.std()), "lap": float(cv2.Laplacian(g, cv2.CV_64F).var()),
            "dominantColor": float(dom), "edgeDensity": float((edges > 0).mean())}

def reject(m, relaxed=False):
    if m["lum"] < (14 if relaxed else 28): return "near-black"
    if m["lum"] > 232: return "near-white"
    if m["lumStd"] < (8 if relaxed else 14): return "blank/flat"
    if m["dominantColor"] > (0.85 if relaxed else 0.72): return "card-like (one dominant colour)"
    if m["lap"] < (3 if relaxed else 8): return "blurry/no detail"
    return None

def pick(cands, hists, dur, relaxed):
    ok = [c for c in cands if not reject(c, relaxed)]
    ok2 = []
    for c in ok:
        if all(hist_sim(hists[c["t"]], hists[o["t"]]) < 0.93 for o in ok2): ok2.append(c)
    keep = []
    if ok2:
        keep = [min(ok2, key=lambda c: abs(c["t"] - dur * 0.35))]
        while len(keep) < min(N_KEEP, len(ok2)):
            rest = [c for c in ok2 if c not in keep]
            keep.append(max(rest, key=lambda c: min(1 - hist_sim(hists[c["t"]], hists[k["t"]]) for k in keep)))
    return ok, ok2, sorted(keep, key=lambda c: c["t"])

def process(ep, mode, frames_root):
    t0 = time.time(); d = os.path.join(frames_root, ep["id"]); os.makedirs(d, exist_ok=True)
    dur = ep["durationS"]; a, b = dur * TRIM, dur * (1 - TRIM); path = ep["path"]
    ts = key_times(path, a, b) if mode == "key" else scene_times(path, a, b)
    t_scene = time.time() - t0
    even = [a + (b - a) * (i + 0.5) / N_EVEN for i in range(N_EVEN)]
    pool = sorted({round(t, 1) for t in ts + even if a <= t <= b})
    cands, hists = [], {}
    for t in pool:
        fp = os.path.join(d, f"t{int(round(t*10)):06d}.jpg")
        if not grab(path, t, fp): continue
        img = cv2.imread(fp)
        if img is None: continue
        hists[round(t, 1)] = hist_feature(img)
        cands.append({"t": round(t, 1), "file": fp, "shotChange": t in ts, **metrics(img)})
    t_grab = time.time() - t0 - t_scene
    relaxed = False
    ok, ok2, keep = pick(cands, hists, dur, False)
    if len(keep) < 8:                                  # dark or flat episodes: loosen the rejects once (recorded)
        ok, ok2, keep = pick(cands, hists, dur, True); relaxed = True
    base = os.path.join(d, "baseline35.jpg"); grab(path, dur * 0.35, base)
    kt = {c["t"] for c in keep}
    for c in cands:
        if c["t"] not in kt and os.path.exists(c["file"]): os.remove(c["file"])
    for i, c in enumerate(keep): c["cid"] = f"c{i:02d}"
    rc = {}
    for c in cands:
        r = reject(c, relaxed)
        if r: rc[r] = rc.get(r, 0) + 1
    return {"id": ep["id"], "mode": mode, "durationS": dur, "pool": len(pool), "grabbed": len(cands), "relaxedRejects": relaxed,
            "rejectCounts": rc, "dupDropped": len(ok) - len(ok2), "baseline35": base, "baselineT": round(dur * 0.35, 1),
            "keptCount": len(keep), "candidates": [{k: (round(v, 3) if isinstance(v, float) else v) for k, v in c.items()} for c in keep],
            "timing": {"shotChangeS": round(t_scene, 2), "grabS": round(t_grab, 2), "totalS": round(time.time() - t0, 2)}}

if __name__ == "__main__":
    ap = argparse.ArgumentParser(); ap.add_argument("--mode", default="key"); ap.add_argument("--ids", nargs="+", required=True)
    ap.add_argument("--out", default=SCRATCH + "/test-frames"); a = ap.parse_args()
    E = {e["id"]: e for e in json.load(open(FR + "/episodes.json"))["episodes"] if e["id"]}
    for i in a.ids:
        r = process(E[i], a.mode, a.out)
        print(i, a.mode, "dur", round(r["durationS"]), "pool", r["pool"], "kept", r["keptCount"], "relaxed", r["relaxedRejects"], r["rejectCounts"], "dup", r["dupDropped"], r["timing"])
