#!/usr/bin/env python3
"""Planned KidsMedia library listing: one row per movie, one row per TV show (no episode lists, no sizes).

Planned = what the library will hold when every queued job finishes. Sources (all local, deterministic):
  staged now        STAGING (finished .mp4/.m4v only)
  ipadify queue     /tmp/kidsmedia-ipadify/links2/{Movies,TV Shows}   (symlink trees the queue converts)
  rips encode       titles listed in /tmp/kidsmedia-ipadify/rips-encode.sh
  Media/Movies picks /tmp/kidsmedia-ipadify/picks.txt  (copied as-is)
  Pete & Pete       /Volumes/Media/TV Shows/The Adventures of Pete & Pete  (copied as-is)
  Teen Titans       tvmaze-765-episodes.json (65 aired episodes, 5 seasons; classification pending)
Usage: python3 -I library-listing.py <out.md>
"""
import json, re, sys
from pathlib import Path
from datetime import datetime

STAGING = Path("/Volumes/Media/KidsMedia/Videos")
T7 = Path("/Volumes/KidsMedia")
LINKS = Path("/tmp/kidsmedia-ipadify/links2")
EXTRA_LINKS = [Path("/tmp/kidsmedia-ipadify/links3"), Path("/tmp/kidsmedia-ipadify/links4")]
OVERFLOW = Path("/Volumes/Process/KidsMedia-overflow/Videos")   # staged outside the main volume for space; synced to the T7
SIMPSONS_MAP = Path("/Volumes/Local Files/Projects/kidsmedia/claudedocs/research/2026-12-07-kidsmedia-staging/simpsons-map.tsv")
FOREIGN_CLASSICS = ["Like Stars on Earth (2007)", "Children of Heaven (1997)"]   # built by foreign-classics.sh (subtitled)
RIPS_SH = Path("/tmp/kidsmedia-ipadify/rips-encode.sh")
PICKS = Path("/tmp/kidsmedia-ipadify/picks.txt")
PETE = Path("/Volumes/Media/TV Shows/The Adventures of Pete & Pete")
TT_JSON = Path("/Volumes/Local Files/Projects/kidsmedia/claudedocs/research/2026-12-07-teen-titans-labeling/tvmaze-765-episodes.json")
out = Path(sys.argv[1])

def is_video(p: Path):
    n = p.name
    return (p.suffix.lower() in (".mp4", ".m4v", ".mkv", ".avi") and not n.startswith(".")
            and not n.endswith(".part.mp4") and not n.endswith(".art.tmp.mp4"))

def finished(p: Path):           # staged outputs are mp4/m4v only
    return is_video(p) and p.suffix.lower() in (".mp4", ".m4v")

def pretty(name):
    s = name.replace("_ ", ": ")
    return s[:-1] + "." if s.endswith("_") else s

def sortkey(s): return re.sub(r"^(the|a|an) ", "", pretty(s).lower())

def seasons_and_eps(d: Path, pred):
    files = sorted(p for p in d.rglob("*") if (p.is_file() or p.is_symlink()) and pred(p))
    seasons = set()
    for f in files:
        rel = f.relative_to(d).parts
        m = re.match(r"(?i)season\s*(\d+)", rel[0]) if len(rel) > 1 else None
        if m: seasons.add(int(m.group(1)))
    return (len(seasons) or (1 if files else 0)), len(files)

# ---------------- TV: planned vs staged
tv = {}   # name -> {"seasons":n, "eps":n, "staged":n}
def tv_entry(name): return tv.setdefault(name, {"seasons": 0, "eps": 0, "staged": 0})

for tv_root in (STAGING / "TV Shows", OVERFLOW / "TV Shows"):
    for d in (sorted(tv_root.iterdir()) if tv_root.is_dir() else []):
        if d.is_dir() and not d.name.startswith("."):
            s, e = seasons_and_eps(d, finished)
            t = tv_entry(d.name); t["staged"] += e; t["seasons"] = max(t["seasons"], s); t["eps"] = max(t["eps"], t["staged"])
for lroot in [LINKS] + EXTRA_LINKS:
    lt = lroot / "TV Shows"
    for d in (sorted(lt.iterdir()) if lt.is_dir() else []):
        if d.is_dir():
            s, e = seasons_and_eps(d, is_video)
            t = tv_entry(d.name); t["seasons"] = max(t["seasons"], s); t["eps"] = max(t["eps"], e)
if SIMPSONS_MAP.is_file():
    rows = [l.split("\t") for l in SIMPSONS_MAP.read_text().splitlines() if l.strip()]
    t = tv_entry("The Simpsons"); t["eps"] = max(t["eps"], len(rows)); t["seasons"] = max(t["seasons"], len({r[2][:3] for r in rows}))
if PETE.is_dir():
    s, e = seasons_and_eps(PETE, lambda p: p.suffix.lower() in (".m4v", ".mp4") and not p.name.startswith((".", "._")))
    t = tv_entry("The Adventures of Pete & Pete"); t["seasons"] = max(t["seasons"], s); t["eps"] = max(t["eps"], e)
if TT_JSON.is_file():
    eps = json.loads(TT_JSON.read_text())
    t = tv_entry("Teen Titans"); t["seasons"] = len({e["season"] for e in eps}); t["eps"] = max(t["eps"], len(eps))

# ---------------- Movies: planned vs staged
mv = {}   # name -> staged bool
mroot = STAGING / "Movies"
for d in (sorted(mroot.iterdir()) if mroot.is_dir() else []):
    if d.is_dir() and not d.name.startswith("."):
        mv[d.name] = any(finished(p) for p in d.rglob("*") if p.is_file())
for lroot in [LINKS] + EXTRA_LINKS:
    lm = lroot / "Movies"
    for d in (sorted(lm.iterdir()) if lm.is_dir() else []):
        if d.is_dir(): mv.setdefault(d.name, False)
for name in FOREIGN_CLASSICS: mv.setdefault(name, False)
if RIPS_SH.is_file():
    for m in re.finditer(r'^"[^|]+\|[^|]+\|([^"]+)"$', RIPS_SH.read_text(), re.M): mv.setdefault(m.group(1), False)
if PICKS.is_file():
    for l in PICKS.read_text().splitlines():
        if l.strip(): mv.setdefault(l.strip(), False)

shows = sorted(tv.items(), key=lambda kv: sortkey(kv[0]))
movies = sorted(mv.items(), key=lambda kv: sortkey(kv[0]))
tot_eps = sum(v["eps"] for _, v in shows); staged_eps = sum(min(v["staged"], v["eps"]) for _, v in shows)
staged_mv = sum(1 for _, s in movies if s)

L = []
L.append("# KidsMedia library listing (planned)\n")
L.append(f"Generated {datetime.now().strftime('%Y-%m-%d %H:%M')}. This is the planned library: everything staged plus everything queued, converting or copying. Episode counts are files, so a double-length episode counts once. The Simpsons are limited to seasons 3 to 13.\n")
L.append(f"**{len(movies)} movies · {len(shows)} TV shows ({tot_eps} episodes).** "
         f"Staged so far: {staged_mv} of {len(movies)} movies and {staged_eps} of {tot_eps} episodes.\n")
L.append("## TV shows\n")
L.append("| Show | Seasons | Episodes | Staged so far | On T7 |\n|---|---:|---:|---:|:---:|")
for name, v in shows:
    L.append(f"| {pretty(name)} | {v['seasons']} | {v['eps']} | {min(v['staged'], v['eps'])} | {'yes' if (T7 / 'TV Shows' / name).is_dir() else 'no'} |")
L.append("")
L.append("## Movies\n")
L.append("| Title | Staged | On T7 |\n|---|:---:|:---:|")
for name, staged in movies:
    L.append(f"| {pretty(name)} | {'yes' if staged else 'pending'} | {'yes' if (T7 / 'Movies' / name).is_dir() else 'no'} |")
L.append("")
out.write_text("\n".join(L) + "\n")
print(f"planned movies={len(movies)} shows={len(shows)} episodes={tot_eps}; staged movies={staged_mv} episodes={staged_eps}")
