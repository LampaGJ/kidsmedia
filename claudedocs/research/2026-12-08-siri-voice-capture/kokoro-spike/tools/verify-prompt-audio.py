#!/Volumes/Models/venvs/kokoro-tts/bin/python
# @pocTriage: read-only check of the committed prompt clips (issue #16); stays as the acceptance check for any new voice.
# Measures duration, codec/container, integrated loudness, sample peak, leading/trailing silence (< -45 dBFS) and hash uniqueness.
# Usage: /Volumes/Models/venvs/kokoro-tts/bin/python -I tools/verify-prompt-audio.py [audio-dir]   (default web/audio)
import hashlib, json, pathlib, re, subprocess, sys

import numpy as np

root = pathlib.Path(sys.argv[1]) if len(sys.argv) > 1 else pathlib.Path(__file__).resolve().parent.parent / "web" / "audio"
files = sorted((root / "voices").glob("*.m4a")) + [root / "search-prompt.m4a"]
THR = 10 ** (-45 / 20)
rows, hashes = [], {}
prog = pathlib.Path(__file__).resolve().parent.parent / "reports" / ".progress" / "verify-prompt-audio.json"  # pollable heartbeat
prog.parent.mkdir(parents=True, exist_ok=True)
for n, f in enumerate(files):
    prog.write_text(json.dumps({"job": "verify-prompt-audio", "total": len(files), "done": n}) + "\n")
    pr = json.loads(subprocess.run(["ffprobe", "-v", "error", "-show_format", "-show_streams", "-of", "json", str(f)], capture_output=True, text=True).stdout)
    s = pr["streams"][0]
    raw = subprocess.run(["ffmpeg", "-v", "error", "-i", str(f), "-f", "f32le", "-ac", "1", "-ar", "24000", "-"], capture_output=True).stdout
    x = np.frombuffer(raw, dtype=np.float32)
    idx = np.nonzero(np.abs(x) > THR)[0]
    lead, tail = idx[0] / 24, (len(x) - 1 - idx[-1]) / 24
    peak = 20 * np.log10(np.abs(x).max())
    e = subprocess.run(["ffmpeg", "-nostdin", "-hide_banner", "-i", str(f), "-af", "ebur128=peak=true", "-f", "null", "-"], capture_output=True, text=True).stderr
    lufs = float(re.findall(r"I:\s+(-?[\d.]+) LUFS", e)[-1])
    h = hashlib.sha256(f.read_bytes()).hexdigest()
    hashes.setdefault(h, []).append(f.name)
    rows.append((f.name, float(pr["format"]["duration"]), s["codec_name"], pr["format"]["format_name"], s["channels"], s["sample_rate"],
                 int(s.get("bit_rate", 0)) // 1000, lufs, peak, lead, tail))
print(f"{'file':26} {'dur_s':>5} codec {'container':18} ch rate  kbps   LUFS  peak_dBFS lead_ms tail_ms")
for r in rows:
    print(f"{r[0]:26} {r[1]:5.2f} {r[2]:5} {r[3]:18} {r[4]:2} {r[5]:5} {r[6]:4} {r[7]:6.1f} {r[8]:9.2f} {r[9]:7.0f} {r[10]:7.0f}")
dups = {h: n for h, n in hashes.items() if len(n) > 1}
print("identical-bytes groups (search-prompt.m4a duplicating its source is expected):", list(dups.values()))
prog.write_text(json.dumps({"job": "verify-prompt-audio", "total": len(files), "done": len(files), "complete": True}) + "\n")
