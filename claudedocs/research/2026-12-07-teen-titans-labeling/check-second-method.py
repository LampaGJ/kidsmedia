#!/usr/bin/env python3
"""Independent re-measure of map-final.tsv: (1) different text method (unigram TF-IDF + the FIRST-6-MIN whisper transcripts in transcripts/,
a different capture from the full transcripts) must pick the same script as the final map; (2) disc-order sanity: within a disc, the DVD-order
slots should run monotonic in track order (up or down). Run: uv run --with numpy --with scikit-learn python3 check-second-method.py"""
import csv, json, re
from pathlib import Path
import numpy as np
from sklearn.feature_extraction.text import TfidfVectorizer
HERE = Path(__file__).resolve().parent
rows = list(csv.DictReader(open(HERE / "map-final.tsv"), delimiter="\t"))
ident = json.loads((HERE / "ss-identity.json").read_text()); codes = sorted(ident)
clean = lambda t: re.sub(r"\s+", " ", re.sub(r"\[[^\]]*\]", " ", t.replace("\x00", "").replace("ÿþ3 ", "")).lower().replace("'", "").replace("’", ""))
scripts = [clean(json.loads((HERE / "scripts-ss" / f"{c}.json").read_text())["text"]) for c in codes]
v = TfidfVectorizer(stop_words="english", sublinear_tf=True, token_pattern=r"[a-z]{3,}").fit(scripts)
agree = tot = 0; bad = []
for r in rows:
    p = HERE / "transcripts" / f"{r['file']}.txt"
    if r["tier"] == "X" or not p.exists(): continue
    s = (v.transform([clean(p.read_text())]) @ v.transform(scripts).T).toarray()[0]
    best = codes[int(s.argmax())]; tot += 1
    want = [c for c in codes if ident[c]["pos_title"] == r["tvdb_dvd_title"]][0]
    if best == want: agree += 1
    else: bad.append((r["file"], r["title"], ident[best]["pos_title"], round(float(np.sort(s)[-1] - np.sort(s)[-2]), 3)))
print(f"first-6-min unigram method agrees with final map: {agree}/{tot}"); [print("  disagree", b) for b in bad]
dvdpos = {ident[c]["pos_title"]: ident[c]["pos_ref_dvd_order"] for c in codes}
for d in sorted({int(r["disc"]) for r in rows}):
    seq = [dvdpos[r["tvdb_dvd_title"]] for r in rows if int(r["disc"]) == d and r["tier"] != "X"]
    print("disc", d, seq)
