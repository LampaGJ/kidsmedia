#!/usr/bin/env python3
"""Stage 1 (deterministic): decide which episode each captured fan script (scripts-ss/*.json) really is.
The site's own SxxExx labels are NOT trusted (season-1 labels are in a different order than the content).
Method: TF-IDF cosine between the script text and the TVDB overview + Wikipedia summary + title (reference.json),
one-to-one assignment (Hungarian). Output: ss-identity.json  {ss_code: {title, ref_dvd_order, score, margin, ss_label_agrees}}
Run: uv run --with numpy --with scipy --with scikit-learn python3 tt-identity.py"""
import json, re, hashlib
from pathlib import Path
import numpy as np
from scipy.optimize import linear_sum_assignment
from sklearn.feature_extraction.text import TfidfVectorizer
HERE = Path(__file__).resolve().parent

def clean(t):
    t = t.replace("\x00", "").replace("ÿþ3 ", "")
    t = re.sub(r"\[[^\]]*\]", " ", t)           # [SOUND CUES]
    return re.sub(r"\s+", " ", t)

def norm_title(s):
    s = s.lower().replace("&", "and")
    s = re.sub(r"\.\.\.", " ", s)
    return re.sub(r"[^a-z0-9]+", " ", s).strip()

def main():
    ref = json.loads((HERE / "reference.json").read_text())
    scripts = {p.stem: json.loads(p.read_text()) for p in sorted((HERE / "scripts-ss").glob("*.json"))}
    codes = sorted(scripts)
    docs_s = [clean(scripts[c]["text"]) for c in codes]
    docs_r = [f'{r["title"]}. {r["tvdb_overview"]} {r.get("wiki_summary") or ""}' for r in ref]
    vec = TfidfVectorizer(lowercase=True, stop_words="english", sublinear_tf=True, ngram_range=(1, 1), min_df=1)
    vec.fit(docs_s + docs_r)
    S = (vec.transform(docs_s) @ vec.transform(docs_r).T).toarray()
    r_, c_ = linear_sum_assignment(-S)
    pos = {(r["season"], r["episode"]): r for r in ref}   # TVDB DVD-order slot; captured scripts follow this order
    out = {}
    for i, j in zip(r_, c_):
        srt = np.sort(S[i])[::-1]
        site = norm_title(scripts[codes[i]]["site_title"])
        out[codes[i]] = {"site_label_title": scripts[codes[i]]["site_title"], "title": ref[j]["title"], "ref_dvd_order": ref[j]["dvd_order"],
                         "pos_title": pos[(int(codes[i][1:3]), int(codes[i][4:6]))]["title"],
                         "pos_ref_dvd_order": pos[(int(codes[i][1:3]), int(codes[i][4:6]))]["dvd_order"],
                         "score": round(float(S[i, j]), 4), "margin": round(float(S[i, j] - np.sort(np.delete(S[i], j))[-1]), 4),
                         "argmax_agrees": bool(S[i].argmax() == j), "site_label_agrees": site == norm_title(ref[j]["title"]),
                         "pos_agrees_synopsis": pos[(int(codes[i][1:3]), int(codes[i][4:6]))]["title"] == ref[j]["title"]}
    (HERE / "ss-identity.json").write_text(json.dumps(out, indent=1))
    bad = [k for k, v in out.items() if not v["argmax_agrees"] or v["margin"] < 0.02]
    dis = [(k, v["site_label_title"], v["title"]) for k, v in out.items() if not v["site_label_agrees"]]
    print("scripts", len(out), "weak", bad, "site-label disagreements", len(dis))
    for d in dis: print(" ", d)

if __name__ == "__main__":
    main()
