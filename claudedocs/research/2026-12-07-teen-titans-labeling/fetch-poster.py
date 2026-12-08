#!/usr/bin/env python3
"""Capture step: one portrait poster for Teen Titans (2003) from TVDB v4 -> artwork/TV Shows/Teen Titans.jpg + manifest key.
Secrets from env THETVDB_KEY (never printed). Records candidate list in poster-candidates.json."""
import hashlib, json, os, subprocess, urllib.parse, urllib.request
from pathlib import Path
HERE = Path(__file__).resolve().parent
ART = Path("/Volumes/Media/KidsMedia/artwork")
def http(url, headers=None, data=None):
    return urllib.request.urlopen(urllib.request.Request(url, data=data, headers={"User-Agent": "kidsmedia-art/1.0", **(headers or {})}), timeout=40).read()
tok = json.loads(http("https://api4.thetvdb.com/v4/login", {"Content-Type": "application/json"}, json.dumps({"apikey": os.environ["THETVDB_KEY"]}).encode()))["data"]["token"]
H = {"Authorization": f"Bearer {tok}"}
res = json.loads(http("https://api4.thetvdb.com/v4/search?" + urllib.parse.urlencode({"query": "Teen Titans", "type": "series", "limit": 15}), H))["data"]
cands = [{k: r.get(k) for k in ("tvdb_id", "name", "year", "first_air_time", "image_url", "overview")} for r in res]
(HERE / "poster-candidates.json").write_text(json.dumps(cands, indent=1))
pick = [r for r in res if r.get("name") == "Teen Titans" and str(r.get("year")) == "2003"]
assert len(pick) == 1, [(r.get("name"), r.get("year")) for r in res]
hit = pick[0]; sid = hit["tvdb_id"]
ext = json.loads(http(f"https://api4.thetvdb.com/v4/series/{sid}/extended", H))["data"]
posters = [a for a in ext.get("artworks", []) if a.get("type") == 2 and a.get("language") in ("eng", None)]   # type 2 = series poster
posters.sort(key=lambda a: -(a.get("score") or 0))
url = (posters[0]["image"] if posters else hit["image_url"])
data = http(url)
out = ART / "TV Shows" / "Teen Titans.jpg"; out.write_bytes(data)
wh = subprocess.run(["ffprobe", "-v", "error", "-show_entries", "stream=width,height", "-of", "csv=p=0", str(out)], capture_output=True, text=True).stdout.strip().split(",")
w, h = int(wh[0]), int(wh[1]); assert h > w
mp = ART / "manifest.json"; m = json.loads(mp.read_text())      # read-modify-write immediately
m["TV Shows/Teen Titans"] = {"query": "Teen Titans", "year": "2003", "source": "tvdb", "match": "exact", "matched_name": hit["name"], "matched_year": str(hit["year"]),
                             "id": str(sid), "url": url, "sha256": hashlib.sha256(data).hexdigest(), "width": w, "height": h}
tmp = mp.with_suffix(".tt.tmp"); tmp.write_text(json.dumps(m, indent=1, sort_keys=True, ensure_ascii=False) + "\n"); os.replace(tmp, mp)
print("poster", sid, hit["name"], hit["year"], w, h, url, "candidates", len(posters), "manifest keys", len(m))
