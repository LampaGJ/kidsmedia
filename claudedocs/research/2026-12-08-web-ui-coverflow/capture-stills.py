#!/usr/bin/env python3
"""Re-extract the pilot's chosen episode stills at tile size and write a replayable manifest.

@pocTriage: deterministic capture step (in: results/sel_final_<show>.json and pilot_manifest.json from the episode-stills
pilot (issue #7), the staging videos; out: <out-dir>/<episode-id>.jpg plus <out-dir>/stills.json and a tracked copy of that
manifest). No model call: the model's choice is read, never re-run. ffmpeg and ImageMagick only.

    python3 -I capture-stills.py --pilot claudedocs/research/2026-12-08-episode-stills \
        --out-dir /Volumes/Media/KidsMedia/artwork-stills --manifest claudedocs/research/2026-12-08-web-ui-coverflow/stills-manifest.json

Each chosen frame is cached as .../frames/<episode-id>/tNNNNNN.jpg. NNNNNN is the timestamp in TENTHS of a second
(02_extract_candidates.py:50 writes int(t * 10)), so t011220 is 1122.0 s. The frame is re-extracted from the video at that
time, 640 px wide, Lanczos, written as a progressive JPEG at quality 80, stepping the quality down by 5 (to a floor of 50)
until it is 40 KB or less. Episode ids look like s-bluey-s01e04: show id, season, episode.
"""
import argparse, hashlib, json, os, re, shutil, subprocess, sys, tempfile, time

WIDTH = 640
Q_START, Q_FLOOR, Q_STEP = 80, 50, 5
MAX_BYTES = 40 * 1024
PROGRESS = "reports/.progress/capture-stills.json"
ID_RE = re.compile(r"^(?P<show>s-.+)-s(?P<season>\d+)e(?P<episode>\d+)$")
FRAME_RE = re.compile(r"/frames/(?P<id>[^/]+)/t(?P<t>\d{6})\.jpg$")


def parse_id(eid):
    """'s-bluey-s01e04' -> ('s-bluey', 1, 4), or None."""
    m = ID_RE.match(eid)
    return (m["show"], int(m["season"]), int(m["episode"])) if m else None


def frame_time(path):
    """('/tmp/.../frames/s-bluey-s01e04/t001471.jpg') -> ('s-bluey-s01e04', 147.1); tenths of a second."""
    m = FRAME_RE.search(path)
    return (m["id"], int(m["t"]) / 10.0) if m else None


def sha256(path):
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def sh(cmd):
    return subprocess.run(cmd, check=True, capture_output=True, text=True).stdout


def make_still(video, t, dest):
    with tempfile.TemporaryDirectory() as tmp:
        png = os.path.join(tmp, "f.png")
        sh(["ffmpeg", "-hide_banner", "-loglevel", "error", "-ss", "%.2f" % t, "-i", video, "-frames:v", "1",
            "-vf", "scale=%d:-2:flags=lanczos" % WIDTH, "-y", png])
        for q in range(Q_START, Q_FLOOR - 1, -Q_STEP):
            sh(["magick", png, "-strip", "-interlace", "Plane", "-sampling-factor", "4:2:0", "-quality", str(q), dest])
            if os.path.getsize(dest) <= MAX_BYTES:
                return q
        return Q_FLOOR


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--pilot", required=True, help="the episode-stills pilot folder")
    ap.add_argument("--out-dir", required=True)
    ap.add_argument("--manifest", required=True, help="tracked copy of stills.json")
    a = ap.parse_args()
    os.makedirs(a.out_dir, exist_ok=True)
    os.makedirs(os.path.dirname(PROGRESS), exist_ok=True)

    pilot = {x["key"]: x for x in json.load(open(os.path.join(a.pilot, "pilot_manifest.json")))}
    sels = sorted(f for f in os.listdir(os.path.join(a.pilot, "results")) if re.fullmatch(r"sel_final_.+\.json", f))
    inputs = [os.path.join(a.pilot, "pilot_manifest.json")] + [os.path.join(a.pilot, "results", f) for f in sels]
    items, failed = [], []
    for f in sels:
        for it in json.load(open(os.path.join(a.pilot, "results", f)))["items"]:
            ft = frame_time(it["file"])
            pid = parse_id(ft[0]) if ft else None
            ep = pilot.get(ft[0]) if ft else None
            if not (ft and pid and ep and os.path.exists(ep["path"])):
                failed.append({"label": it.get("label"), "file": it.get("file"), "why": "unparsed id, not in pilot manifest, or video missing"})
                continue
            dest = os.path.join(a.out_dir, ft[0] + ".jpg")
            q = make_still(ep["path"], ft[1], dest)
            items.append({"id": ft[0], "show": pid[0], "season": pid[1], "episode": pid[2], "label": it["label"],
                          "video": ep["path"], "t": ft[1], "width": WIDTH, "quality": q,
                          "file": ft[0] + ".jpg", "bytes": os.path.getsize(dest), "sha256": sha256(dest)})
            open(PROGRESS, "w").write(json.dumps({"job": "capture-stills", "done": len(items)}) + "\n")
    items.sort(key=lambda x: x["id"])
    out = {"note": "stills for the episode-stills pilot (issue #7); t is in seconds (the cached frame name holds tenths)",
           "replay": {"inputHash": hashlib.sha256("".join(sha256(p) for p in inputs).encode()).hexdigest(),
                      "codeHash": sha256(__file__),
                      "outputHash": hashlib.sha256("".join(i["sha256"] for i in items).encode()).hexdigest(),
                      "ffmpeg": sh(["ffmpeg", "-version"]).splitlines()[0], "magick": sh(["magick", "-version"]).splitlines()[0]},
           "items": items, "failed": failed}
    for dest in (os.path.join(a.out_dir, "stills.json"), a.manifest):
        open(dest, "w").write(json.dumps(out, indent=1, sort_keys=True, ensure_ascii=False) + "\n")
    print("stills %d, failed %d, bytes total %d, max %d" % (len(items), len(failed), sum(i["bytes"] for i in items), max(i["bytes"] for i in items)))


if __name__ == "__main__":
    main()
