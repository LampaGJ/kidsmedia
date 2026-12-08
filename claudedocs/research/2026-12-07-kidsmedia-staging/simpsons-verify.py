#!/usr/bin/env python3
# @pocTriage: becomes a tools/ labelling-check step if more multi-language box-set releases are staged
"""Verify the Simpsons file-number -> aired-episode mapping by matching English subtitle text to TVmaze episodes.

Deterministic check: extracts each source file's English subtitle stream (cached under /tmp/simpsons-subs),
then per season matches subtitle text to TVmaze title+summary with TF-IDF cosine similarity and a one-to-one assignment
(scipy linear_sum_assignment). Compares the result with the number-based mapping in simpsons-map.tsv.
Writes simpsons-verify.tsv: file, mapped_aired, best_aired, score, margin, agree.
Run: uv run --with numpy --with scipy --with scikit-learn python simpsons-verify.py
Progress: reports/.progress/simpsons-verify.json in the working directory.
"""
import json, re, subprocess, sys, time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
import numpy as np
from scipy.optimize import linear_sum_assignment
from sklearn.feature_extraction.text import TfidfVectorizer

HERE = Path(__file__).resolve().parent
SRC = Path("/Volumes/Hypnotoad/Media to Process/TV Shows/The Simpsons (S01-S33)(1989-2021)(Complete)(HD)(720p)(WebDl)(x264)(AAC 2.0-Multi 8-11 lang)(MultiSub) PHDTeam")
CACHE = Path("/tmp/simpsons-subs"); CACHE.mkdir(exist_ok=True)
PROG = Path("reports/.progress"); PROG.mkdir(parents=True, exist_ok=True)
EPS = json.loads((HERE / "simpsons-tvmaze-83-episodes.json").read_text())
rows = [l.rstrip("\n").split("\t") for l in (HERE / "simpsons-map.tsv").read_text().splitlines()]
SHIFT = {3: 1}  # release season 3 starts at aired episode 2 (same rule as simpsons-encode.py)
_fn = lambda r: re.search(r"S(\d\d)E(\d\d)", r[0])
files = [(r[0], int(_fn(r).group(1)), int(_fn(r).group(2)) + SHIFT.get(int(_fn(r).group(1)), 0)) for r in rows]  # name, season, number-based aired

def beat(done, total):
    (PROG / "simpsons-verify.json").write_text(json.dumps({"ts": int(time.time() * 1000), "job": "simpsons-verify", "done": done, "total": total, "pct": int(100 * done / total)}) + "\n")

def subs(name):
    s = int(re.search(r"S(\d\d)E", name).group(1))
    out = CACHE / (name + ".txt")
    if not out.exists() or out.stat().st_size == 0:
        r = subprocess.run(["nice", "-n", "10", "ffmpeg", "-hide_banner", "-loglevel", "error", "-nostdin", "-i", str(SRC / f"S{s:02d}" / name),
                            "-map", "0:s:m:language:eng", "-f", "srt", "-"], capture_output=True, text=True)
        txt = re.sub(r"<[^>]+>|\d+\n\d\d:\d\d:\d\d,\d+ --> .*\n|\{[^}]*\}", " ", r.stdout)
        out.write_text(txt)
    return out.read_text()

done = 0
def job(item):
    global done
    t = subs(item[0]); done += 1
    if done % 10 == 0: beat(done, len(files))
    return t
with ThreadPoolExecutor(3) as ex: texts = list(ex.map(job, files))
beat(len(files), len(files))
empty = [f[0] for f, t in zip(files, texts) if len(t.split()) < 50]
print("files", len(files), "empty-subs", len(empty))

out = ["file\tmapped_aired\tbest_aired\tscore\tmargin\tagree\n"]
agree = total = 0
for s in sorted({f[1] for f in files}):
    idx = [i for i, f in enumerate(files) if f[1] == s]
    eps = sorted([e for e in EPS if e["season"] == s], key=lambda e: e["number"])
    docs = [re.sub(r"<[^>]+>", " ", (e["name"] + " ") * 3 + (e.get("summary") or "")) for e in eps]
    vec = TfidfVectorizer(sublinear_tf=True, stop_words="english", min_df=1, max_df=0.6, token_pattern=r"[A-Za-z']{3,}")
    vec.fit([texts[i] for i in idx] + docs)
    A = vec.transform([texts[i] for i in idx]); B = vec.transform(docs)
    sim = (A @ B.T).toarray()
    r, c = linear_sum_assignment(-sim)
    for ri, ci in zip(r, c):
        i = idx[ri]; row = sim[ri]; srt = np.sort(row)[::-1]
        best = eps[ci]["number"]; mapped = files[i][2]
        ok = best == mapped; agree += ok; total += 1
        out.append(f"{files[i][0]}\t{mapped}\t{best}\t{row[ci]:.3f}\t{srt[0]-srt[1]:.3f}\t{int(ok)}\n")
(HERE / "simpsons-verify.tsv").write_text("".join(out))
print(f"agree {agree}/{total}")
for l in out[1:]:
    p = l.split("\t")
    if p[5].strip() == "0": print("DISAGREE", p[0][:50], "mapped", p[1], "best", p[2], "score", p[3], "margin", p[4])
