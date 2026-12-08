#!/usr/bin/env python3
# @pocTriage probe: print TVDB search candidates (name, year, id, has-image). Secrets from env, never printed.
import json, os, sys, urllib.parse, urllib.request
def http(url, h=None, d=None):
    r = urllib.request.Request(url, data=d, headers={"User-Agent": "kidsmedia-art/1.0", **(h or {})})
    return json.loads(urllib.request.urlopen(r, timeout=30).read())
tok = http("https://api4.thetvdb.com/v4/login", {"Content-Type": "application/json"}, json.dumps({"apikey": os.environ["THETVDB_KEY"]}).encode())["data"]["token"]
H = {"Authorization": f"Bearer {tok}"}
for kind, q in [("series","Looney Tunes"),("series","Wile E. Coyote and the Road Runner"),("series","Road Runner"),("series","The Looney Tunes Show"),("movie","Minions and Monsters"),("movie","Minions & Monsters"),("movie","Minions 3")]:
    res = http("https://api4.thetvdb.com/v4/search?" + urllib.parse.urlencode({"query": q, "type": kind, "limit": 6}), H).get("data", [])
    print(f"== {kind}: {q}")
    for r in res[:6]:
        print("  ", r.get("tvdb_id"), r.get("name"), r.get("year"), "IMG" if r.get("image_url") and "/missing/" not in r["image_url"] else "-")
