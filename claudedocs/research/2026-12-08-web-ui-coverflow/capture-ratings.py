#!/usr/bin/env python3
"""Capture a US content rating and a year per KidsMedia title, with a replayable manifest.

@pocTriage: deterministic capture step (in: manifest.json from capture-hires.py, which holds the pinned TVDB/IMDb ids;
THETVDB_KEY and OMDB_KEY from env; out: ratings.json next to it). Not a model call. Keys and tokens are never printed
or written. Identity is never re-guessed: only the ids already pinned in manifest.json are used.

    python3 -I capture-ratings.py --ids claudedocs/research/2026-12-08-web-ui-coverflow/manifest.json \
        --out claudedocs/research/2026-12-08-web-ui-coverflow/ratings.json

Rules (decided 2026-12-08): series take the TVDB content rating for country "usa", else OMDb "Rated";
movies take OMDb "Rated", else the TVDB movie content rating for "usa". Unknown values (N/A, Not Rated, Unrated,
NR, empty) are omitted, never guessed. Year: TVDB firstAired (series) / OMDb Year (movies); the folder name's year
still wins in build-site.py. Each record carries ratingSource.
"""
import argparse, concurrent.futures as cf, json, os, re, time, urllib.error, urllib.parse, urllib.request

API = "https://api4.thetvdb.com/v4"
UNKNOWN = {"", "n/a", "not rated", "unrated", "nr", "not specified", "unknown", "passed", "approved"}
# TVDB has no Road Runner series; the pinned umbrella "Looney Tunes" (1929) would print a wrong year on every episode.
YEAR_OMIT = {"TV Shows/Wile E. Coyote and Road Runner"}
PROGRESS = "reports/.progress/capture-ratings.json"


def http(url, headers=None, data=None, tries=3):
    last = "request failed"
    for n in range(tries):
        try:
            req = urllib.request.Request(url, data=data, headers={"User-Agent": "kidsmedia-ratings/1.0", **(headers or {})})
            with urllib.request.urlopen(req, timeout=45) as r:
                return r.read()
        except urllib.error.HTTPError as e:
            last = "HTTP %d" % e.code
            if e.code in (400, 401, 403, 404):
                break
        except (urllib.error.URLError, TimeoutError, ConnectionError) as e:
            last = type(e).__name__
        time.sleep(1.5 * (n + 1))
    raise RuntimeError(last)          # never echo the URL: the OMDb URL carries a key


def clean(r):
    r = (r or "").strip()
    return None if r.lower() in UNKNOWN else r


def year4(s):
    m = re.match(r"(\d{4})", str(s or ""))
    return int(m.group(1)) if m and 1880 < int(m.group(1)) < 2200 else None


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--ids", required=True)
    ap.add_argument("--out", required=True)
    a = ap.parse_args()
    ids = json.load(open(a.ids))
    tok = json.loads(http(API + "/login", {"Content-Type": "application/json"},
                          json.dumps({"apikey": os.environ["THETVDB_KEY"]}).encode()))["data"]["token"]
    H = {"Authorization": "Bearer " + tok}
    okey = os.environ.get("OMDB_KEY", "")
    os.makedirs(os.path.dirname(PROGRESS), exist_ok=True)
    state = {"done": 0, "t": 0.0}

    def tvdb(kind, tid):
        d = json.loads(http("%s/%s/%d/extended" % (API, "movies" if kind == "movie" else "series", tid), H))["data"]
        rating = None
        for c in d.get("contentRatings") or []:
            if (c.get("country") or "").lower() == "usa" and clean(c.get("name")):
                rating = clean(c["name"]); break
        return rating, year4(d.get("firstAired") or d.get("year"))

    def omdb(imdb):
        if not (imdb and okey):
            return None, None
        d = json.loads(http("http://www.omdbapi.com/?" + urllib.parse.urlencode({"i": imdb, "apikey": okey})))
        return (clean(d.get("Rated")), year4(d.get("Year"))) if d.get("Response") == "True" else (None, None)

    def work(key):
        rec = ids[key]
        kind, tid, imdb = rec["tvdbKind"], rec.get("tvdbId"), rec.get("imdbId")
        out = {"tvdbId": tid, "imdbId": imdb}
        order = ("tvdb", "omdb") if kind == "series" else ("omdb", "tvdb")
        rating = year = src = None
        for s in order:
            try:
                r, y = tvdb(kind, tid) if (s == "tvdb" and tid) else omdb(imdb) if s == "omdb" else (None, None)
            except RuntimeError:
                r = y = None
            year = year or y
            if r and not rating:
                rating, src = r, s
        if rating:
            out["rating"], out["ratingSource"] = rating, src
        if year and key not in YEAR_OMIT:
            out["year"] = year
        state["done"] += 1
        if time.time() - state["t"] > 3:
            state["t"] = time.time()
            open(PROGRESS, "w").write(json.dumps({"job": "capture-ratings", "done": state["done"], "total": len(ids)}) + "\n")
        return key, out

    with cf.ThreadPoolExecutor(max_workers=4) as ex:
        res = dict(ex.map(work, sorted(ids)))
    open(a.out, "w").write(json.dumps(res, indent=1, sort_keys=True) + "\n")
    n = sum(1 for v in res.values() if "rating" in v)
    print("titles=%d with_rating=%d with_year=%d" % (len(res), n, sum(1 for v in res.values() if "year" in v)))


if __name__ == "__main__":
    main()
