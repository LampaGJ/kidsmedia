#!/usr/bin/env python3
"""Match Teen Titans rip files to DVD-order episodes.

Inputs (all captured, committed): reference.json (TVDB DVD order + overviews + Wikipedia summaries),
transcripts/<id>.txt (whisper-turbo, first 6 min), embeddings.json (nomic-embed-text cache).
Deterministic given those files: cosine similarity matrix -> one-to-one assignment (scipy
linear_sum_assignment) -> map.tsv with score + margin + flags. Embedding calls are cached by sha256 of
the text, so a rerun with the cache present makes no model call.
Run:  uv run --with numpy --with scipy python3 match-titans.py
"""
import hashlib, json, re, subprocess, urllib.request
from pathlib import Path
import numpy as np
from scipy.optimize import linear_sum_assignment

HERE = Path(__file__).parent
SRC = Path("/Volumes/Media/Rips/Teen Titans")
ref = json.loads((HERE / "reference.json").read_text())
cache_p = HERE / "embeddings.json"
cache = json.loads(cache_p.read_text()) if cache_p.exists() else {}

PROGRESS = Path("reports/.progress"); PROGRESS.mkdir(parents=True, exist_ok=True)   # pollable: reports/.progress/match-titans.json

def progress(done, total, **kw):
    (PROGRESS / "match-titans.json").write_text(json.dumps({"job": "match-titans", "done": done, "total": total, **kw}))

def embed(texts):
    need = [t for t in texts if hashlib.sha256(t.encode()).hexdigest() not in cache]
    for i in range(0, len(need), 16):
        batch = need[i:i + 16]
        progress(i, len(need), stage="embedding")
        req = urllib.request.Request("http://localhost:11434/api/embed", headers={"Content-Type": "application/json"},
                                     data=json.dumps({"model": "nomic-embed-text", "input": batch}).encode())
        out = json.load(urllib.request.urlopen(req, timeout=300))["embeddings"]
        for t, v in zip(batch, out): cache[hashlib.sha256(t.encode()).hexdigest()] = v
    cache_p.write_text(json.dumps(cache))
    return np.array([cache[hashlib.sha256(t.encode()).hexdigest()] for t in texts])

def duration(p):
    return float(subprocess.run(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", str(p)],
                                capture_output=True, text=True).stdout.strip() or 0) / 60

files = []
for d in sorted(SRC.glob("Teen Titans - Season *")):
    disc = int(d.name.split()[-1])
    for f in sorted(d.glob("*.mkv")):
        tx = HERE / "transcripts" / f"d{disc}_{f.stem}.txt"
        files.append({"id": f"d{disc}_{f.stem}", "disc": disc, "track": int(re.search(r"_t(\d+)$", f.stem).group(1)),
                      "dur": round(duration(f), 1), "text": tx.read_text() if tx.exists() else ""})
eps_files = [f for f in files if 18 <= f["dur"] <= 26.5 and f["text"].strip()]
extras = [f for f in files if f not in eps_files]

docs = [f'{e["title"]}. {e["tvdb_overview"]} {e["wiki_summary"]}'.strip() for e in ref]
D = embed(["search_document: " + d[:6000] for d in docs])
Q = embed(["search_query: " + f["text"][:6000] for f in eps_files])
D /= np.linalg.norm(D, axis=1, keepdims=True); Q /= np.linalg.norm(Q, axis=1, keepdims=True)
S = Q @ D.T                                     # files x episodes

r, c = linear_sum_assignment(-S)                # one-to-one, maximise total similarity
assigned = {int(i): int(j) for i, j in zip(r, c)}
rows = []
for i, f in enumerate(eps_files):
    srt = np.argsort(-S[i]); top, second = int(srt[0]), int(srt[1])
    j = assigned.get(i)
    rows.append({**f, "ep": j, "score": float(S[i, j]) if j is not None else None,
                 "margin": float(S[i, j] - max(S[i, k] for k in range(len(ref)) if k != j)) if j is not None else None,
                 "argmax": top})
def lab(j): return f'S{ref[j]["season"]:02d}E{ref[j]["episode"]:02d} {ref[j]["title"]}' if j is not None else "-"
with open(HERE / "map.tsv", "w") as out:
    out.write("disc\ttrack\tfile_id\tdur_min\tassigned\tscore\tmargin\targmax_agrees\tflag\n")
    for f in sorted(rows, key=lambda x: (x["disc"], x["track"])):
        agree = f["ep"] == f["argmax"]
        flag = "" if (f["ep"] is not None and agree and (f["margin"] or 0) >= 0.02) else "REVIEW"
        out.write(f'{f["disc"]}\t{f["track"]}\t{f["id"]}\t{f["dur"]}\t{lab(f["ep"])}\t'
                  f'{(f["score"] or 0):.3f}\t{(f["margin"] or 0):.3f}\t{agree}\t{flag}\n')
unassigned = [f["id"] for i, f in enumerate(eps_files) if i not in assigned]
missing = [lab(j) for j in range(len(ref)) if j not in set(assigned.values())]
n_review = sum(1 for f in rows if not (f["ep"] == f["argmax"] and (f["margin"] or 0) >= 0.02))
print(f"files={len(files)} episode_length={len(eps_files)} extras={len(extras)} episodes={len(ref)}")
print(f"assigned={len(assigned)} unassigned_files={len(unassigned)} (duplicate candidates) episodes_without_file={len(missing)} review={n_review}")
print("unassigned:", unassigned)
print("missing episodes:", missing)
print("extras:", [(f["id"], f["dur"]) for f in extras])
