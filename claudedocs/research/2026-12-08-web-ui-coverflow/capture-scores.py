#!/usr/bin/env python3
"""Capture per-episode, per-movie and per-show scores (IMDb bulk datasets, TVmaze fallback, OMDb Rotten Tomatoes).

@pocTriage: deterministic capture step (in: library.json from build-site.py, manifest.json from capture-hires.py,
the two IMDb dataset files already downloaded into --imdb-dir, TVmaze and OMDb over HTTP, OMDB_KEY from env;
out: scores.json and imdb-files.json). Not a model call. The OMDb key is never printed or written.

    python3 -I capture-scores.py --library /tmp/kidsmedia-web-build/library.json \
        --ids claudedocs/research/2026-12-08-web-ui-coverflow/manifest.json --imdb-dir /tmp/kidsmedia-imdb \
        --out claudedocs/research/2026-12-08-web-ui-coverflow/scores.json \
        --files-manifest claudedocs/research/2026-12-08-web-ui-coverflow/imdb-files.json

IMDb data: https://datasets.imdbws.com/ (title.ratings.tsv.gz, title.episode.tsv.gz), personal non-commercial use only
(see https://developer.imdb.com/non-commercial-datasets/). Rotten Tomatoes has no public API and no episode scores;
the RT percent for a movie is what OMDb returns in its Ratings array.

Episode matching (the library labels follow aired order, but some shows were relabelled and sources differ between
production and air order):
  1. IMDb row for (season, episode) -> rating. It is accepted only when TVmaze's episode at the same (season, episode)
     has a title that agrees with the library title (normalised similarity >= SIM). method "number".
  2. When that title disagrees (or TVmaze has no episode at that number) the show's TVmaze episodes are searched for the
     library title. A hit gives the true (season, episode) in the sources' numbering, and the IMDb rating of that row.
     method "title".
  3. When IMDb has no row, or fewer than MIN_VOTES votes, the TVmaze rating.average of the corroborated episode is used.
     method "tvmaze".
  4. Neither number nor title agrees, or there is no TVmaze data to corroborate: no score. method "none".
Air year: when steps 1 or 2 corroborate an episode, TVmaze's `airdate` year of that episode is recorded as `airYear`
(`airMethod` number or title), whether or not a score was found. IMDb's datasets carry no per-episode air date.
IMDb's title.episode has no titles, so TVmaze is the title oracle; a show with no TVmaze record gets no episode scores.
"""
import argparse, concurrent.futures as cf, difflib, gzip, hashlib, json, os, re, time, unicodedata
import urllib.error, urllib.parse, urllib.request

MIN_VOTES = 20       # an IMDb average with fewer votes is recorded as unrated (see docs/web-ui.md for the data behind it)
SIM = 0.75
PROGRESS = "reports/.progress/capture-scores.json"
FILES = {"title.ratings.tsv.gz": "https://datasets.imdbws.com/title.ratings.tsv.gz",
         "title.episode.tsv.gz": "https://datasets.imdbws.com/title.episode.tsv.gz"}


def http(url, tries=3):
    last = "request failed"
    for n in range(tries):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": "kidsmedia-scores/1.0"})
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


def norm(s):
    s = unicodedata.normalize("NFKD", str(s or "")).encode("ascii", "ignore").decode().lower()
    s = re.sub(r"\([^)]*\)", " ", s)
    s = re.sub(r"[^a-z0-9]+", " ", s).strip()
    return re.sub(r"^(the|a|an) ", "", s)


def sim(a, b):
    a, b = norm(a), norm(b)
    if not a or not b:
        return 0.0
    if min(len(a), len(b)) >= 4 and (a in b or b in a):
        return 0.9
    return difflib.SequenceMatcher(None, a, b).ratio()


def tsv(path, beat=None):
    with gzip.open(path, "rt", encoding="utf-8") as f:
        next(f)
        for n, line in enumerate(f):
            yield line.rstrip("\n").split("\t")
            if beat and n % 1000000 == 0:
                beat(n)


def sha256(path):
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--library", required=True)
    ap.add_argument("--ids", required=True)
    ap.add_argument("--imdb-dir", required=True)
    ap.add_argument("--out", required=True)
    ap.add_argument("--files-manifest", required=True)
    a = ap.parse_args()
    lib = json.load(open(a.library))
    ids = json.load(open(a.ids))
    okey = os.environ.get("OMDB_KEY", "")
    os.makedirs(os.path.dirname(PROGRESS), exist_ok=True)

    def beat(**kw):
        open(PROGRESS, "w").write(json.dumps({"job": "capture-scores", **kw}) + "\n")

    # ---- the IMDb files: record sha256, size and date once; keep an existing date
    old = json.load(open(a.files_manifest))["files"] if os.path.exists(a.files_manifest) else {}
    fm = {}
    for name, url in FILES.items():
        p = os.path.join(a.imdb_dir, name)
        st = os.stat(p)
        sha = sha256(p)
        keep = old.get(name, {})
        fm[name] = {"url": url, "bytes": st.st_size, "sha256": sha,
                    "downloaded": keep["downloaded"] if keep.get("sha256") == sha else time.strftime("%Y-%m-%d", time.gmtime(st.st_mtime))}
    json.dump({"licence": "IMDb non-commercial datasets, personal non-commercial use only: https://developer.imdb.com/non-commercial-datasets/",
               "files": fm}, open(a.files_manifest, "w"), indent=1, sort_keys=True)
    open(a.files_manifest, "a").write("\n")

    # ---- what the library holds, keyed by folder (build-independent)
    movies = {}   # key -> imdb id
    shows = {}    # key -> {"imdb", "eps": [(path, season, episode, title)]}
    for m in lib["movies"]:
        key = "/".join(m["files"][0]["path"].split("/")[:2])
        movies[key] = (ids.get(key) or {}).get("imdbId")
    for s in lib["shows"]:
        key = "/".join(s["seasons"][0]["episodes"][0]["path"].split("/")[:2])
        eps = [(e["path"], se["number"], e.get("episode"), e["title"]) for se in s["seasons"] for e in se["episodes"]]
        shows[key] = {"imdb": (ids.get(key) or {}).get("imdbId"), "eps": eps}

    want = {v["imdb"] for v in shows.values() if v["imdb"]}
    # ---- IMDb episodes of those shows
    imdb_eps = {}   # parent -> {(season, ep): tconst}
    for n, (tc, parent, sn, en) in enumerate(tsv(os.path.join(a.imdb_dir, "title.episode.tsv.gz"), lambda n: beat(phase="episodes", rows=n))):
        if parent in want and sn != "\\N" and en != "\\N":
            imdb_eps.setdefault(parent, {})[(int(sn), int(en))] = tc
    need = set(want) | {v for v in movies.values() if v} | {tc for d in imdb_eps.values() for tc in d.values()}
    ratings = {}
    for tc, avg, votes in tsv(os.path.join(a.imdb_dir, "title.ratings.tsv.gz"), lambda n: beat(phase="ratings", rows=n)):
        if tc in need:
            ratings[tc] = (float(avg), int(votes))

    def imdb_score(tc):
        r = ratings.get(tc)
        return r if r and r[1] >= MIN_VOTES else None

    # ---- TVmaze (title oracle and fallback score), one lookup per show
    def tvmaze(imdb):
        try:
            sid = json.loads(http("https://api.tvmaze.com/lookup/shows?imdb=" + imdb))["id"]
            return [e for e in json.loads(http("https://api.tvmaze.com/shows/%d/episodes?specials=1" % sid))]
        except RuntimeError:
            return None

    tv = {k: (tvmaze(v["imdb"]) if v["imdb"] else None) for k, v in sorted(shows.items())}
    beat(phase="matching")

    out_shows, counts = {}, {}
    for key, v in sorted(shows.items()):
        tvl = tv[key]
        by_num = {(e["season"], e["number"]): e for e in (tvl or []) if e.get("number") is not None}
        rec = {"imdbId": v["imdb"], "episodes": {}}
        sc = imdb_score(v["imdb"]) if v["imdb"] else None
        if sc:
            rec.update(score=round(sc[0], 1), scoreSource="imdb", votes=sc[1])
        c = counts[key] = {"total": len(v["eps"]), "number": 0, "title": 0, "tvmaze": 0, "none": 0, "withScore": 0}
        for path, sn, en, title in v["eps"]:
            res = None
            air = None
            if tvl and sn is not None and en is not None:
                t = by_num.get((sn, en))
                target = (sn, en) if t and sim(title, t["name"]) >= SIM else None
                method = "number"
                if target is None:           # title disagrees: look for the title inside this show
                    best = max(((sim(title, e["name"]), e) for e in by_num.values()), key=lambda x: (x[0], -x[1]["season"], -x[1]["number"]), default=(0, None))
                    if best[0] >= SIM:
                        target, method = (best[1]["season"], best[1]["number"]), "title"
                if target is not None:
                    ad = by_num[target].get("airdate") or ""
                    if re.match(r"\d{4}-", ad):
                        air = (int(ad[:4]), method)
                    r = imdb_score(imdb_eps.get(v["imdb"], {}).get(target))
                    avg = (by_num[target].get("rating") or {}).get("average")
                    if r:
                        res = {"score": round(r[0], 1), "scoreSource": "imdb", "votes": r[1], "method": method}
                    elif avg:
                        res = {"score": round(float(avg), 1), "scoreSource": "tvmaze", "method": "tvmaze"}
            if res is None:
                res = {"method": "none"}
            if air:
                res["airYear"], res["airMethod"] = air
            c[res["method"]] += 1
            if "score" in res:
                c["withScore"] += 1
            rec["episodes"][path] = res
        out_shows[key] = rec

    # ---- movies: IMDb average + OMDb Rotten Tomatoes percent
    def movie(key):
        imdb = movies[key]
        out = {"imdbId": imdb}
        sc = imdb_score(imdb) if imdb else None
        if sc:
            out.update(score=round(sc[0], 1), scoreSource="imdb", votes=sc[1])
        if imdb and okey:
            try:
                d = json.loads(http("http://www.omdbapi.com/?" + urllib.parse.urlencode({"i": imdb, "apikey": okey})))
                for r in d.get("Ratings") or []:
                    m = re.fullmatch(r"(\d{1,3})%", r.get("Value", ""))
                    if r.get("Source") == "Rotten Tomatoes" and m and int(m.group(1)) <= 100:
                        out["rt"] = int(m.group(1))
            except RuntimeError:
                pass
        return key, out

    with cf.ThreadPoolExecutor(max_workers=4) as ex:
        out_movies = dict(ex.map(movie, sorted(movies)))

    # ---- the vote data behind MIN_VOTES, recorded so the threshold can be checked
    ev = sorted(r[1] for d in imdb_eps.values() for tc in d.values() if (r := ratings.get(tc)))
    stats = {"episodeRatingsFound": len(ev), "votesBelow20": sum(1 for x in ev if x < 20), "votesBelow50": sum(1 for x in ev if x < 50),
             "votesMedian": ev[len(ev) // 2] if ev else None, "minVotesUsed": MIN_VOTES}
    res = {"movies": out_movies, "shows": out_shows, "matchCounts": counts, "voteStats": stats}
    open(a.out, "w").write(json.dumps(res, indent=1, sort_keys=True, ensure_ascii=False) + "\n")
    print("movies with score %d/%d, with rt %d" % (sum(1 for m in out_movies.values() if "score" in m), len(out_movies), sum(1 for m in out_movies.values() if "rt" in m)))
    for k, c in counts.items():
        print("%-48s %s" % (k, c))
    print(stats)


if __name__ == "__main__":
    main()
