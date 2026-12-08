#!/usr/bin/env python3
"""Encode The Simpsons seasons 3-13 into the KidsMedia staging library.

@pocTriage deterministic transform: committed code, pinned inputs (source mkv files + simpsons-tvmaze-83-episodes.json),
resumable (finished outputs are skipped), output replayable from the map written to simpsons-map.tsv.

Source: /Volumes/Hypnotoad/Media to Process/TV Shows/The Simpsons (S01-S33)... (720p x264, 8-11 audio languages, Czech titles).
Per file: video h264_videotoolbox 720p at VIDEO_K kbit/s, the English audio track copied, subtitles/chapters/source tags dropped,
iTunes-style TV tags set from the TVmaze capture (show, season_number, episode_sort, title, episode_id, media_type=10).
Numbering: labels use AIRED order. The release omits the aired S03E01 (Stark Raving Dad), so its season 3 files are shifted by one.
Verify: output duration within 3 s of the source and one English audio stream, else the output is discarded and retried once.
Progress: reports/.progress/simpsons-encode.json (+ .jsonl) in the working directory.
Usage: python3 -I simpsons-encode.py [--dry-run]
"""
import json, os, re, subprocess, sys, time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

SRC = Path("/Volumes/Hypnotoad/Media to Process/TV Shows/The Simpsons (S01-S33)(1989-2021)(Complete)(HD)(720p)(WebDl)(x264)(AAC 2.0-Multi 8-11 lang)(MultiSub) PHDTeam")
OUT = Path("/Volumes/Media/KidsMedia/Videos/TV Shows/The Simpsons")
HERE = Path(__file__).resolve().parent
EPS = json.loads((HERE / "simpsons-tvmaze-83-episodes.json").read_text())
SEASONS = range(3, 14)
VIDEO_K = 1800
WORKERS = 2
PROG = Path("reports/.progress"); PROG.mkdir(parents=True, exist_ok=True)
SHIFT = {3: 1}  # release season 3 starts at aired episode 2

title_of = {(e["season"], e["number"]): e["name"] for e in EPS}

# Verified overrides: simpsons-verify.py matched English subtitles to TVmaze; where the match disagrees with the
# file number (score >= 0.05, so empty-subtitle files keep their number label) the verified aired number wins.
OVR = {}
_vt = HERE / "simpsons-verify.tsv"
if _vt.exists():
    for _l in _vt.read_text().splitlines()[1:]:
        _p = _l.split("\t")
        if len(_p) == 6 and _p[5].strip() == "0" and float(_p[3]) >= 0.05: OVR[_p[0]] = int(_p[2])

def safe(s):
    s = s.replace(":", "_").replace("/", "-")
    return re.sub(r'[?"*<>|\\]', "", s).strip()

def probe_dur(p):
    r = subprocess.run(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "default=nw=1:nk=1", str(p)],
                       capture_output=True, text=True)
    try: return float(r.stdout.strip())
    except ValueError: return 0.0

def has_eng_audio(p):
    r = subprocess.run(["ffprobe", "-v", "error", "-select_streams", "a", "-show_entries", "stream_tags=language",
                        "-of", "csv=p=0", str(p)], capture_output=True, text=True)
    return r.stdout.split().count("eng") >= 1

jobs = []
for s in SEASONS:
    sdir = SRC / f"S{s:02d}"
    for f in sorted(sdir.glob("*.mkv")):
        if f.name.startswith("._"): continue
        m = re.search(r"S(\d\d)E(\d\d)", f.name)
        if not m or int(m.group(1)) != s: continue
        aired = OVR.get(f.name, int(m.group(2)) + SHIFT.get(s, 0))
        t = title_of.get((s, aired))
        if t is None: print("NO TITLE", f.name); continue
        out = OUT / f"Season {s}" / f"The Simpsons - S{s:02d}E{aired:02d} - {safe(t)}.mp4"
        jobs.append((f, out, s, aired, t))

(HERE / "simpsons-map.tsv").write_text("".join(f"{f.name}\t{o.relative_to(OUT.parent.parent)}\tS{s:02d}E{a:02d}\t{t}\n" for f, o, s, a, t in jobs))
print(f"jobs={len(jobs)} workers={WORKERS} video={VIDEO_K}k")
if "--dry-run" in sys.argv: sys.exit(0)

state = {"done": 0, "ok": 0, "skipped": 0, "failed": 0, "current": ""}
total = len(jobs); t0 = time.time()
def emit():
    snap = {"ts": int(time.time() * 1000), "job": "simpsons-encode", "total": total, "pct": int(100 * state["done"] / max(total, 1)), **state}
    line = json.dumps(snap)
    (PROG / "simpsons-encode.json").write_text(line + "\n")
    with open(PROG / "simpsons-encode.jsonl", "a") as fh: fh.write(line + "\n")

def encode(job):
    f, out, s, aired, t = job
    if out.exists() and out.stat().st_size > 0:
        state["skipped"] += 1; state["done"] += 1; emit(); return
    out.parent.mkdir(parents=True, exist_ok=True)
    part = out.with_name(out.stem + ".part.mp4")
    state["current"] = out.name
    for attempt in (1, 2):
        cmd = ["ffmpeg", "-hide_banner", "-loglevel", "error", "-nostdin", "-y", "-i", str(f),
               "-map", "0:v:0", "-map", "0:a:m:language:eng", "-sn", "-dn", "-map_metadata", "-1", "-map_chapters", "-1",
               "-c:v", "h264_videotoolbox", "-b:v", f"{VIDEO_K}k", "-profile:v", "high", "-c:a", "copy",
               "-metadata:s:a:0", "language=eng",  # -map_metadata -1 drops the stream tag; set it back
               "-metadata", f"title={t}", "-metadata", "show=The Simpsons", "-metadata", f"season_number={s}",
               "-metadata", f"episode_sort={aired}", "-metadata", f"episode_id=S{s:02d}E{aired:02d}", "-metadata", "media_type=10",
               "-movflags", "+faststart", str(part)]
        r = subprocess.run(cmd, capture_output=True, text=True)
        ok = r.returncode == 0 and abs(probe_dur(f) - probe_dur(part)) < 3 and has_eng_audio(part)
        if ok:
            os.replace(part, out); state["ok"] += 1; break
        part.unlink(missing_ok=True)
        if attempt == 2:
            state["failed"] += 1; print("FAILED", f.name, r.stderr[-200:], flush=True)
    state["done"] += 1; emit()

emit()
with ThreadPoolExecutor(WORKERS) as ex: list(ex.map(encode, jobs))
state["current"] = "complete"; emit()
print(f"SUMMARY ok={state['ok']} skipped={state['skipped']} failed={state['failed']} total={total} elapsed={int(time.time()-t0)}s")
