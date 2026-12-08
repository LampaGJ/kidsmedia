#!/usr/bin/env python3
"""Deterministic: map-final.tsv (tier A/B rows) -> scratch symlink tree for ipadify.
/tmp/tt-links/TV Shows/Teen Titans/Season N/Teen Titans - S0NE0M - <Title>.mkv -> rip file. Skips existing links."""
import csv, os, re
from pathlib import Path
HERE = Path(__file__).resolve().parent
SRC = Path("/Volumes/Media/Rips/Teen Titans")
ROOT = Path("/tmp/tt-links/TV Shows/Teen Titans")
def clean(t): return re.sub(r"\s+", " ", re.sub(r'[:/\\?*"<>|]', "", t.replace(":", " -"))).strip()
n = 0
for r in csv.DictReader(open(HERE / "map-final.tsv"), delimiter="\t"):
    if r["tier"] not in ("A", "B"): continue
    s, e = int(r["aired_season"]), int(r["aired_episode"])
    d = ROOT / f"Season {s}"; d.mkdir(parents=True, exist_ok=True)
    link = d / f"Teen Titans - S{s:02d}E{e:02d} - {clean(r['title'])}.mkv"
    tgt = SRC / f"Teen Titans - Season {r['disc']}" / f"{r['file'].split('_', 1)[1]}.mkv"
    assert tgt.exists(), tgt
    if link.is_symlink() or link.exists(): link.unlink()
    link.symlink_to(tgt); n += 1
print("links", n)
