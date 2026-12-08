#!/usr/bin/env python3
"""Stage 2 (deterministic, no model calls): assign every episode-length rip file to one episode and label it in AIRED order.
Inputs (captured, hashed in map-final.json): transcripts-full/*.txt (whisper-turbo), scripts-ss/*.json (fan transcripts),
ss-identity.json (stage 1: which episode each fan script is), tvmaze-765-episodes.json (aired order + titles).
Method: TF-IDF (1-2 grams, sublinear tf) cosine file x script; Hungarian one-to-one assignment (66 files x 65 episodes,
one file left over = surplus); tiers from row/column margins. Writes score-matrix.json, map-final.tsv, map-final.json.
Run: uv run --with numpy --with scipy --with scikit-learn python3 tt-match.py"""
import hashlib, json, re, sys
from pathlib import Path
import numpy as np
from scipy.optimize import linear_sum_assignment
from sklearn.feature_extraction.text import TfidfVectorizer
HERE = Path(__file__).resolve().parent
SRC = Path("/Volumes/Media/Rips/Teen Titans")
PROG = HERE / "reports/.progress"; PROG.mkdir(parents=True, exist_ok=True)

def sha(b): return hashlib.sha256(b).hexdigest()
def norm_title(s):
    s = s.lower().replace("&", "and").replace("...", " ")
    return re.sub(r"[^a-z0-9]+", " ", s).strip()
def clean(t):
    t = t.replace("\x00", "").replace("ÿþ3 ", "")
    t = re.sub(r"\[[^\]]*\]", " ", t)
    t = t.lower().replace("’", "").replace("'", "")
    return re.sub(r"\s+", " ", t)

tv = json.loads((HERE / "tvmaze-765-episodes.json").read_text())
aired = {norm_title(e["name"]): (e["season"], e["number"], e["name"]) for e in tv}
assert len(aired) == 65
ident = json.loads((HERE / "ss-identity.json").read_text())
codes = sorted(ident)
# identity of each script = its TVDB DVD-order slot (pos_title); synopsis assignment is the cross-check
def tv_key(title):
    k = norm_title(title)
    if k in aired: return k
    for a in aired:                                      # TVDB "Go!" vs TVmaze "Go"; "Bunny Raven...or..." variants
        if a.startswith(k) or k.startswith(a) or a.replace(" ", "") == k.replace(" ", ""): return a
    raise KeyError(title)
col_key = [tv_key(ident[c]["pos_title"]) for c in codes]
assert len(set(col_key)) == 65, "identity not one-to-one"
scripts = [clean(json.loads((HERE / "scripts-ss" / f"{c}.json").read_text())["text"]) for c in codes]
files = sorted((HERE / "transcripts-full").glob("*.txt"))
fids = [f.stem for f in files]
texts = [clean(f.read_text()) for f in files]
vec = TfidfVectorizer(lowercase=False, stop_words="english", sublinear_tf=True, ngram_range=(1, 2), min_df=1, token_pattern=r"[a-z]{2,}")
vec.fit(scripts + texts)
S = (vec.transform(texts) @ vec.transform(scripts).T).toarray()
NOMATCH = 0.25                       # a file whose best script score is below this is not an episode (featurette/commentary)
S_aug = np.hstack([S, np.full((S.shape[0], S.shape[0]), NOMATCH)])
r_, c_ = linear_sum_assignment(-S_aug)
asg = {int(i): int(j) for i, j in zip(r_, c_) if j < S.shape[1]}
dur = {}
import subprocess
for f in files:
    disc, base = f.stem.split("_", 1)[0][1:], f.stem.split("_", 1)[1]
    dur[f.stem] = float(subprocess.run(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", str(SRC / f"Teen Titans - Season {disc}" / f"{base}.mkv")], capture_output=True, text=True).stdout.strip()) / 60
rows = []
for i, fid in enumerate(fids):
    srt = np.argsort(-S[i])
    best, second = int(srt[0]), int(srt[1])
    j = asg.get(i)
    colbest = int(np.argmax(S[:, j])) if j is not None else None
    colsrt = np.sort(S[:, j])[::-1] if j is not None else None
    rows.append({"file_id": fid, "disc": int(fid.split("_")[0][1:]), "track": int(fid.rsplit("_t", 1)[1]), "dur_min": round(dur[fid], 1),
                 "assigned": (int(j) if j is not None else None), "argmax": best, "row_score": float(S[i, best]), "row_margin": float(S[i, best] - S[i, second]),
                 "col_margin": float(colsrt[0] - colsrt[1]) if j is not None else None, "col_best_is_row": (colbest == i) if j is not None else None,
                 "top2": [(codes[int(k)], col_key[int(k)], round(float(S[i, int(k)]), 4)) for k in srt[:2]]})
used = {r["assigned"] for r in rows if r["assigned"] is not None}
missing = [col_key[k] for k in range(65) if k not in used]
(HERE / "score-matrix.json").write_text(json.dumps({"files": fids, "scripts": codes, "titles": col_key, "S": np.round(S, 4).tolist()}))
json.dump(rows, open(HERE / "match-rows.json", "w"), indent=1)
# ---- tiers and outputs
ref_by_tvkey = {}
for c, k in zip(codes, col_key): ref_by_tvkey[k] = c
def tier(r):
    j = r["assigned"]
    if j is None: return "X", "not an episode: best script score below 0.25 (featurette / commentary version)"
    strong = r["assigned"] == r["argmax"] and r["col_best_is_row"] and r["row_score"] >= 0.30 and r["row_margin"] >= 0.25 and r["col_margin"] >= 0.25
    if not strong: return "C", "weak or conflicting file<->script score"
    if not ident[codes[j]]["pos_agrees_synopsis"]: return "B", "strong script match; episode identity of this script rests on DVD-order slot (synopsis overlap inconclusive for this multi-part/near pair)"
    return "A", "strong script match; script identity confirmed by DVD slot and synopsis"
out = []
for r in rows:
    t, why = tier(r)
    j = r["assigned"]
    if j is not None:
        s_, e_, name = aired[col_key[j]]
        r_id = ident[codes[j]]
    out.append({"disc": r["disc"], "track": r["track"], "file": r["file_id"], "dur_min": r["dur_min"],
                "aired_season": s_ if j is not None else "", "aired_episode": e_ if j is not None else "", "title": name if j is not None else "",
                "tvdb_dvd_title": r_id["pos_title"] if j is not None else "", "tvmaze_title": name if j is not None else "",
                "method": "tfidf12(full whisper-turbo transcript vs SS fan script)+hungarian" if j is not None else "no-match(<0.25)",
                "score": round(r["row_score"], 4), "margin": round(r["row_margin"], 4), "tier": t, "note": why,
                "top2": "; ".join(f"{a[1]}={a[2]}" for a in r["top2"])})
out.sort(key=lambda x: (x["disc"], x["track"]))
cols = ["disc", "track", "file", "dur_min", "aired_season", "aired_episode", "title", "tvdb_dvd_title", "tvmaze_title", "method", "score", "margin", "tier", "note", "top2"]
tsv = "\n".join(["\t".join(cols)] + ["\t".join(str(o[c]) for c in cols) for o in out]) + "\n"
(HERE / "map-final.tsv").write_text(tsv)
inputs = {}
for d in ("transcripts-full", "scripts-ss"):
    for p in sorted((HERE / d).iterdir()): inputs[f"{d}/{p.name}"] = sha(p.read_bytes())
for n in ("ss-identity.json", "tvmaze-765-episodes.json", "reference.json"): inputs[n] = sha((HERE / n).read_bytes())
rec = {"inputHash": sha(json.dumps(inputs, sort_keys=True).encode()), "codeCommit": "none (uncommitted); script sha256 " + sha((HERE / "tt-match.py").read_bytes()),
       "outputHash": sha(tsv.encode()), "inputs": inputs,
       "counts": {t: sum(1 for o in out if o["tier"] == t) for t in ("A", "B", "C", "X")}, "episodes_without_file": missing, "rows": out}
(HERE / "map-final.json").write_text(json.dumps(rec, indent=1))
print("counts", rec["counts"])
print("files", len(fids), "assigned", len(used), "missing eps", missing)
