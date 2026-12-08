#!/usr/bin/env python3
"""Fetch one portrait poster per KidsMedia title (TVDB v4, OMDb fallback).

Captures posters into <artwork-root>/{Movies,TV Shows}/<title>.jpg and writes manifest.json
with source ids/urls and sha256, so the embed step is replayable from the captured files.
Titles come from: staging dirs, the ipadify link tree, and the rips-encode.sh job list.
Secrets come from env (THETVDB_KEY, OMDB_KEY) and are never printed.
"""
import hashlib, json, os, re, subprocess, sys, urllib.parse, urllib.request
from pathlib import Path

STAGING = Path("/Volumes/Media/KidsMedia/Videos")
LINKS = Path("/tmp/kidsmedia-ipadify/links")
RIPS_SH = Path("/tmp/kidsmedia-ipadify/rips-encode.sh")
ART = Path("/Volumes/Media/KidsMedia/artwork")
PROG = Path("/tmp/kidsmedia-ipadify/reports/.progress"); PROG.mkdir(parents=True, exist_ok=True)

def http(url, headers=None, data=None, timeout=30):
    req = urllib.request.Request(url, data=data, headers={"User-Agent": "kidsmedia-art/1.0", **(headers or {})})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return r.read()

def jget(url, headers=None):
    return json.loads(http(url, headers))

def norm(s):
    s = re.sub(r"\(.*?\)", " ", s.lower())
    return re.sub(r"[^a-z0-9]+", " ", s).strip()

def search_name(dirname):
    """'Madagascar_ Escape 2 Africa' -> 'Madagascar: Escape 2 Africa'; strips '(Year)'/'(Cut)'."""
    s = re.sub(r"\s*\([^)]*\)\s*$", "", dirname).strip()
    s = s.replace("_ ", ": ")
    if s.endswith("_"): s = s[:-1] + "."
    return s

def year_of(dirname):
    m = re.search(r"\((19|20)\d{2}\)", dirname)
    return m.group(0)[1:-1] if m else None

# ---- title universe
titles = {}  # (kind, dirname)
for kind, sub in (("movie", "Movies"), ("series", "TV Shows")):
    for root in (STAGING / sub, LINKS / sub, Path("/Volumes/Process/KidsMedia-overflow/Videos") / sub):
        if root.is_dir():
            for d in root.iterdir():
                if d.is_dir() and not d.name.startswith("."): titles[(kind, d.name)] = None
if RIPS_SH.exists():
    for m in re.finditer(r'^"[^|]+\|[^|]+\|([^"]+)"$', RIPS_SH.read_text(), re.M):
        titles[("movie", m.group(1))] = None

# ---- TVDB
tok = json.loads(http("https://api4.thetvdb.com/v4/login", {"Content-Type": "application/json"},
                      json.dumps({"apikey": os.environ["THETVDB_KEY"]}).encode()))["data"]["token"]
H = {"Authorization": f"Bearer {tok}"}

def tvdb_pick(kind, name, year):
    q = urllib.parse.urlencode({"query": name, "type": kind, "limit": 10, **({"year": year} if year else {})})
    res = jget(f"https://api4.thetvdb.com/v4/search?{q}", H).get("data", [])
    want = norm(name)
    def ok(r): return r.get("image_url") and "/missing/" not in r["image_url"]
    exact = [r for r in res if ok(r) and norm(r.get("name", "")) == want]
    if year: exact = [r for r in exact if str(r.get("year")) == year] or exact
    if exact: return exact[0], "exact"
    near = [r for r in res if ok(r) and want and (want in norm(r.get("name", "")) or norm(r.get("name", "")) in want)]
    return (near[0], "near") if near else (None, "none")

def omdb_pick(name, year):
    q = {"t": name, "apikey": os.environ.get("OMDB_KEY", "")}
    if year: q["y"] = year
    r = json.loads(http("https://www.omdbapi.com/?" + urllib.parse.urlencode(q)))
    if r.get("Response") == "True" and r.get("Poster", "N/A") != "N/A":
        return {"name": r["Title"], "year": r.get("Year"), "image_url": r["Poster"], "id": r.get("imdbID")}
    return None

manifest_path = ART / "manifest.json"
manifest = json.loads(manifest_path.read_text()) if manifest_path.exists() else {}
total = len(titles); n = 0; new = 0; review = []
for (kind, dirname) in sorted(titles):
    n += 1
    sub = "Movies" if kind == "movie" else "TV Shows"
    out = ART / sub / f"{dirname}.jpg"
    key = f"{sub}/{dirname}"
    if out.exists() and out.stat().st_size > 0 and key in manifest:
        continue
    name, year = search_name(dirname), year_of(dirname)
    hit, conf = tvdb_pick(kind, name, year)
    src = "tvdb"
    if hit is None:
        o = omdb_pick(name, year)
        if o: hit, conf, src = o, "omdb", "omdb"
    if hit is None:
        review.append((key, "no poster found")); continue
    try:
        data = http(hit["image_url"])
    except Exception:
        o = omdb_pick(name, year) if src == "tvdb" else None
        try:
            data = http(o["image_url"]) if o else None
        except Exception:
            data = None
        if data is None:
            review.append((key, f"poster download failed ({hit.get('name')})")); continue
        hit, conf, src = o, "omdb", "omdb"
    out.parent.mkdir(parents=True, exist_ok=True); out.write_bytes(data)
    wh = subprocess.run(["ffprobe", "-v", "error", "-show_entries", "stream=width,height", "-of", "csv=p=0", str(out)],
                        capture_output=True, text=True).stdout.strip().split(",")
    w, h = (int(wh[0]), int(wh[1])) if len(wh) == 2 else (0, 0)
    manifest[key] = {"query": name, "year": year, "source": src, "match": conf, "matched_name": hit.get("name"),
                     "matched_year": hit.get("year"), "id": hit.get("tvdb_id") or hit.get("id"),
                     "url": hit["image_url"], "sha256": hashlib.sha256(data).hexdigest(), "width": w, "height": h}
    if conf != "exact" or h <= w or w < 300: review.append((key, f"{conf} {hit.get('name')} {w}x{h}"))
    new += 1
    (PROG / "fetch-art.json").write_text(json.dumps({"job": "fetch-art", "done": n, "total": total, "new": new}))
manifest_path.parent.mkdir(parents=True, exist_ok=True)
manifest_path.write_text(json.dumps(manifest, indent=1, sort_keys=True, ensure_ascii=False) + "\n")
print(f"titles={total} fetched_now={new} in_manifest={len(manifest)} review={len(review)}")
for k, why in review: print("  REVIEW", k, "->", why)
