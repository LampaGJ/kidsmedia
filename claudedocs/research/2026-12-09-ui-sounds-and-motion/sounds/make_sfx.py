#!/usr/bin/env python3 -I
"""Regenerates every UI sound clip from events.json (byte for byte with the same ffmpeg build).

Per clip: verify the source sha256, trim, mono 48 kHz, optional reverse, 5 ms fade in and 20 ms fade out,
gain to -20 LUFS integrated (measured on the clip padded with silence, because a clip under 400 ms is
shorter than one EBU R128 block), limiter so true peak stays at or under -3 dBFS, then AAC 64 kbit/s.
Writes web/audio/sfx/<event>.m4a, web/audio/sfx/alt/<event>-N.m4a and measurements.json.
"""
import hashlib, json, os, re, shutil, subprocess, sys, tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(HERE, "../../../.."))
OUT = os.path.join(ROOT, "web/audio/sfx")
PROG = os.path.join(ROOT, "reports/.progress")
TARGET_LUFS = -20.0
TP_MAX = -3.0
spec = json.load(open(os.path.join(HERE, "events.json")))
LIB = spec["library"]

def run(args):
    r = subprocess.run(["ffmpeg", "-hide_banner", "-nostats", "-y"] + args, capture_output=True, text=True)
    if r.returncode:
        sys.exit("ffmpeg failed: %s\n%s" % (args, r.stderr[-800:]))
    return r.stderr

def measure(path):
    """Integrated LUFS and true peak dBTP of a file, padded with 1 s of silence each side."""
    err = run(["-i", path, "-af", "adelay=1000:all=1,apad=pad_dur=1,ebur128=peak=true", "-f", "null", "-"])
    tail = err[err.rindex("Summary:"):]
    i = float(re.search(r"I:\s+(-?[\d.]+) LUFS", tail).group(1))
    tp = float(re.search(r"Peak:\s+(-?[\d.]+) dBFS", tail).group(1))
    return i, tp

def src_duration(path):
    r = subprocess.run(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", path],
                       capture_output=True, text=True)
    return float(r.stdout)

def sha256(path):
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for c in iter(lambda: f.read(1 << 20), b""):
            h.update(c)
    return h.hexdigest()

def build(c, out_path, tmp):
    if "copy_of" in c:                      # pool member that is a byte-for-byte copy of an already rendered clip
        shutil.copyfile(os.path.join(OUT, c["copy_of"]), out_path)
        i, tp = measure(out_path)
        return dict(file=os.path.relpath(out_path, OUT), integrated_lufs=i, true_peak_dbtp=tp,
                    duration_s=round(src_duration(out_path), 3), bytes=os.path.getsize(out_path),
                    sha256=sha256(out_path), copy_of=c["copy_of"])
    src = LIB + c["src"]
    if sha256(src) != c["sha256"]:
        sys.exit("source hash mismatch: " + src)
    dur = min(c["dur"], round(src_duration(src) - c["start"], 3))
    fo = c.get("fade_out", 0.020)           # optional per-clip fade-out (s); default 20 ms
    fade_out = max(0.0, dur - fo)
    chain = ["aresample=48000"] + (["areverse"] if c["reverse"] else []) + \
            ["afade=t=in:d=0.005", "afade=t=out:st=%.3f:d=%.3f" % (fade_out, fo)]
    base = os.path.join(tmp, "base.wav")
    run(["-ss", "%.3f" % c["start"], "-t", "%.3f" % dur, "-i", src, "-ac", "1", "-af", ",".join(chain),
         "-c:a", "pcm_f32le", base])
    limit_db = -3.6
    for _ in range(4):                       # lower the limiter ceiling if the AAC decode overshoots -3 dBTP
        i0, _tp0 = measure(base)
        gain = TARGET_LUFS - i0
        for _ in range(4):                   # re-aim the gain when the limiter takes away loudness
            lim = 10 ** (limit_db / 20)
            lev = os.path.join(tmp, "lev.wav")
            run(["-i", base, "-af", "volume=%.3fdB,alimiter=limit=%.4f:attack=1:release=20:level=0" % (gain, lim),
                 "-c:a", "pcm_f32le", lev])
            i1, _ = measure(lev)
            if abs(i1 - TARGET_LUFS) <= 0.15:
                break
            gain += TARGET_LUFS - i1
        run(["-i", lev, "-c:a", "aac", "-b:a", "64k", "-ar", "48000", "-ac", "1", "-fflags", "+bitexact",
             "-flags:a", "+bitexact", "-map_metadata", "-1", "-movflags", "+faststart", out_path])
        i2, tp2 = measure(out_path)
        if tp2 <= TP_MAX:
            break
        limit_db -= (tp2 - TP_MAX) + 0.1
    return dict(file=os.path.relpath(out_path, OUT), integrated_lufs=i2, true_peak_dbtp=tp2,
                duration_s=round(src_duration(out_path), 3), bytes=os.path.getsize(out_path),
                sha256=sha256(out_path))

def main():
    os.makedirs(os.path.join(OUT, "alt"), exist_ok=True)
    os.makedirs(os.path.join(OUT, "shake"), exist_ok=True)
    os.makedirs(PROG, exist_ok=True)
    only = set(sys.argv[1:])                # optional: build only these events and merge into measurements.json
    jobs = []
    for e in spec["events"]:
        if only and e["event"] not in only:
            continue
        jobs.append((e["event"], e["file"], e["choice"]))
        for a in e["alternates"]:
            jobs.append((e["event"], a["file"], a))
        for m in e.get("pool", []):          # pool members (copies come after the clips they copy)
            jobs.append((e["event"], m["file"], m))
    results = []
    with tempfile.TemporaryDirectory() as tmp:
        for n, (ev, fn, c) in enumerate(jobs, 1):
            m = build(c, os.path.join(OUT, fn), tmp)
            m["event"] = ev
            results.append(m)
            json.dump(dict(job="ui-sfx", done=n, total=len(jobs), last=fn), open(os.path.join(PROG, "ui-sfx.json"), "w"))
    if only:                                 # keep the stored measurements of the clips not rebuilt
        old = json.load(open(os.path.join(HERE, "measurements.json")))["clips"]
        results = [m for m in old if m["event"] not in only] + results
    results.sort(key=lambda m: m["file"])
    pool_clips = [m for m in results if m["file"].startswith("shake/")]
    main_clips = [m for m in results if "/" not in m["file"]]
    summary = dict(
        main_clips=len(main_clips), alt_clips=sum(1 for m in results if m["file"].startswith("alt/")),
        pool_clips=len(pool_clips), pool_bytes=sum(m["bytes"] for m in pool_clips),
        main_bytes=sum(m["bytes"] for m in main_clips), total_bytes=sum(m["bytes"] for m in results),
        main_lufs_min=min(m["integrated_lufs"] for m in main_clips), main_lufs_max=max(m["integrated_lufs"] for m in main_clips),
        main_tp_max=max(m["true_peak_dbtp"] for m in main_clips),
        all_lufs_min=min(m["integrated_lufs"] for m in results), all_lufs_max=max(m["integrated_lufs"] for m in results),
        all_tp_max=max(m["true_peak_dbtp"] for m in results),
        max_duration_s=max(m["duration_s"] for m in results))
    json.dump(dict(summary=summary, clips=results), open(os.path.join(HERE, "measurements.json"), "w"), indent=1)
    if pool_clips:                           # the app reads this list; it ends with the completion marker
        pool_clips.sort(key=lambda m: m["file"])
        json.dump(dict(files=[os.path.basename(m["file"]) for m in pool_clips], count=len(pool_clips),
                       lufs={os.path.basename(m["file"]): m["integrated_lufs"] for m in pool_clips},
                       true_peak_dbtp={os.path.basename(m["file"]): m["true_peak_dbtp"] for m in pool_clips},
                       complete=True, stage=1), open(os.path.join(OUT, "shake/pool.json"), "w"), indent=1)
    print(json.dumps(summary, indent=1))

main()
