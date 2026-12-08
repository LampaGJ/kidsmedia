#!/usr/bin/env python3
"""Poster overrides: titles TVDB cannot match by folder name, pinned to a chosen TVDB id.

@pocTriage deterministic capture step: downloads the TVDB poster for each pinned id into the artwork store
and merges the record (source, id, url, sha256, size) into manifest.json. Secrets come from env, never printed.
Decisions (2026-12-07): 'Minions and Monsters (2026)' is TVDB movie 358273 titled 'Minions & Monsters';
'Wile E. Coyote and Road Runner' has no TVDB series, so it uses the umbrella series 'Looney Tunes' (72514).
Added 2026-12-08: the Dragons short is TVDB movie 2708 (the search image URL failed to download); Clone Wars Volumes 1 and 2 are the 2003 micro-series (72244).
Corrected 2026-12-08 after a user report: the name search matched the wrong titles. 'Bluey' returned the 1976 police
drama (TVDB 303603), so it is pinned to 'Bluey (2018)', the Australian cartoon (353546). 'The Lion King' returned the 2019
remake, but the file is the 1994 film (88 min, date tag 1994), so it is pinned to TVDB movie 377.
Usage: python3 -I poster-overrides.py [key-substring ...]   (no argument pins every title; arguments pin only matching keys)
"""
import hashlib, json, os, struct, sys, urllib.request
from pathlib import Path
ART = Path("/Volumes/Media/KidsMedia/artwork")
PINS = [("movie", "Movies/Minions and Monsters (2026)", 358273),
        ("series", "TV Shows/Wile E. Coyote and Road Runner", 72514),
        ("movie", "Movies/Dragons_ Dawn of the Dragon Racers", 2708),
        ("series", "Movies/Star Wars_ Clone Wars_ Volume 1", 72244),
        ("series", "Movies/Star Wars_ Clone Wars_ Volume 2", 72244),
        ("series", "TV Shows/Bluey", 353546),
        ("movie", "Movies/The Lion King", 377)]
ONLY = sys.argv[1:]
if ONLY: PINS = [p for p in PINS if any(o in p[1] for o in ONLY)]
def http(url, h=None, d=None):
    r = urllib.request.Request(url, data=d, headers={"User-Agent": "kidsmedia-art/1.0", **(h or {})})
    return urllib.request.urlopen(r, timeout=40).read()
tok = json.loads(http("https://api4.thetvdb.com/v4/login", {"Content-Type": "application/json"},
                      json.dumps({"apikey": os.environ["THETVDB_KEY"]}).encode()))["data"]["token"]
H = {"Authorization": f"Bearer {tok}"}
man_path = ART / "manifest.json"; man = json.loads(man_path.read_text())
for kind, key, tvdb_id in PINS:
    d = json.loads(http(f"https://api4.thetvdb.com/v4/{'movies' if kind == 'movie' else 'series'}/{tvdb_id}", H))["data"]
    url = d["image"]; img = http(url)
    out = ART / f"{key}.jpg"; out.write_bytes(img)
    w, h = (0, 0)
    if img[:2] == b"\xff\xd8":                      # JPEG: walk to the SOF marker for the size
        i = 2
        while i < len(img):
            if img[i] != 0xFF: i += 1; continue
            m = img[i + 1]
            if m in (0xC0, 0xC1, 0xC2): h, w = struct.unpack(">HH", img[i + 5:i + 9]); break
            i += 2 + struct.unpack(">H", img[i + 2:i + 4])[0]
    man[key] = {"source": "tvdb-pinned", "match": "override", "tvdb_id": tvdb_id, "name": d.get("name"),
                "url": url, "sha256": hashlib.sha256(img).hexdigest(), "width": w, "height": h}
    print(f"{key}: {d.get('name')} {w}x{h} {len(img)//1024} KB")
man_path.write_text(json.dumps(man, indent=1, sort_keys=True) + "\n")
print("manifest keys:", len(man))
