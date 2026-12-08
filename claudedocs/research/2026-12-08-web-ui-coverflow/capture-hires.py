#!/usr/bin/env python3
"""Capture one high-resolution 2:3 poster per KidsMedia title, with a replayable manifest.

@pocTriage: deterministic capture step (in: artwork store manifest.json + THETVDB_KEY/OMDB_KEY from env;
out: <out>/{Movies,TV Shows}/<folder>.jpg + <out>/manifest.json). Not a model call. Secrets are read from the
environment and never printed or written (manifest URLs carry no key).

    python3 -I capture-hires.py --artwork /Volumes/Media/KidsMedia/artwork \
        --out /Volumes/Media/KidsMedia/artwork-hires [--manifest-copy DIR] [--only SUBSTR ...]

Selection per title (documented decision, 2026-12-08):
  1. The title's identity is whatever the artwork store already pinned (tvdb id, or imdb id for the OMDb entries).
     Identity is never re-guessed here, because the name search matched wrong titles before (Bluey, The Lion King).
  2. Candidates: every TVDB v4 poster for that id (type 2 series / 14 movie, language eng or none, aspect 0.60-0.72),
     the OMDb Poster API image for the title's IMDb id (native size, capped by IMDb's own file), and the pinned
     store image itself.
  3. Walk candidates by pixel count, most first. A candidate wins when it is the pinned image, or when it is larger
     and 2:3 and either shows the same artwork (mean absolute difference of a 24x36 grey thumbnail below
     SAME_ART_MAX) or, under --art-policy prefer-large (the default), is at least MIN_LARGE_H px tall.
     Under --art-policy same-art only a bigger copy of the pinned poster is ever taken.
  4. The pinned image is the floor. Its pixels are recorded as they are; nothing is upscaled.
     The manifest marks every title whose poster differs from the pinned one with artChanged: true.
     TVDB itself tops out at 680x1000 for every title probed, so any larger image comes from the OMDb Poster API.
Order of ties: pinned first, then OMDb, then TVDB by score.
"""
import argparse
import concurrent.futures as cf
import hashlib
import json
import os
import subprocess
import sys
import time
import urllib.error
import urllib.parse
import urllib.request

API = "https://api4.thetvdb.com/v4"
OMDB_IMG = "http://img.omdbapi.com/"
SAME_ART_MAX = 22.0       # mean abs diff (0-255) on a 24x36 grey thumbnail; calibrated in the run log
MIN_LARGE_H = 1000        # prefer-large only swaps in a different poster when it is at least this tall
MAX_TRIES = 6             # downloads per title before falling back to the pinned image
PROGRESS = "reports/.progress/capture-hires.json"
SERIES_OVERRIDE = {"Movies/Star Wars_ Clone Wars_ Volume 1", "Movies/Star Wars_ Clone Wars_ Volume 2"}


def http(url, headers=None, data=None, timeout=45, tries=3):
    last = None
    for n in range(tries):
        try:
            req = urllib.request.Request(url, data=data, headers={"User-Agent": "kidsmedia-art/1.0", **(headers or {})})
            with urllib.request.urlopen(req, timeout=timeout) as r:
                return r.read()
        except urllib.error.HTTPError as e:
            last = "HTTP %d" % e.code
            if e.code in (400, 401, 403, 404):
                break
        except (urllib.error.URLError, TimeoutError, ConnectionError) as e:
            last = type(e).__name__
        time.sleep(1.5 * (n + 1))
    raise RuntimeError(last or "request failed")  # never echo the URL: OMDb URLs carry a key


def jpeg_size(b):
    if b[:2] != b"\xff\xd8":
        return None
    i = 2
    while i + 9 < len(b):
        if b[i] != 0xFF:
            i += 1
            continue
        m = b[i + 1]
        if m in (0xD8, 0x01) or 0xD0 <= m <= 0xD7:
            i += 2
            continue
        ln = int.from_bytes(b[i + 2:i + 4], "big")
        if m in (0xC0, 0xC1, 0xC2, 0xC3, 0xC5, 0xC6, 0xC7, 0xC9, 0xCA, 0xCB, 0xCD, 0xCE, 0xCF):
            return int.from_bytes(b[i + 7:i + 9], "big"), int.from_bytes(b[i + 5:i + 7], "big")
        i += 2 + ln
    return None


def grey_sig(img):
    r = subprocess.run(["ffmpeg", "-v", "error", "-i", "pipe:0", "-vf", "scale=24:36:flags=area,format=gray",
                        "-frames:v", "1", "-f", "rawvideo", "pipe:1"], input=img, capture_output=True, timeout=60)
    return r.stdout if r.returncode == 0 and len(r.stdout) == 24 * 36 else None


def diff(a, b):
    return sum(abs(x - y) for x, y in zip(a, b)) / len(a)


class Beat:
    def __init__(self, total):
        os.makedirs(os.path.dirname(PROGRESS), exist_ok=True)
        self.total, self.done, self.t0, self.last = total, 0, time.time(), 0.0

    def tick(self, **extra):
        self.done += 1
        if time.time() - self.last >= 3 or self.done == self.total:
            self.last = time.time()
            rec = {"job": "capture-hires", "done": self.done, "total": self.total,
                   "pct": round(100 * self.done / self.total, 1), "elapsed_s": round(time.time() - self.t0)}
            rec.update(extra)
            with open(PROGRESS, "w") as f:
                f.write(json.dumps(rec) + "\n")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--artwork", required=True)
    ap.add_argument("--out", required=True)
    ap.add_argument("--manifest-copy", default=None, help="also write manifest.json into this (tracked) dir")
    ap.add_argument("--only", nargs="*", default=[])
    ap.add_argument("--workers", type=int, default=4)
    ap.add_argument("--art-policy", choices=("prefer-large", "same-art"), default="prefer-large",
                    help="prefer-large: take the biggest 2:3 poster (>= %d px tall) even when it is a different "
                         "poster than the pinned one; same-art: only a bigger copy of the pinned poster" % MIN_LARGE_H)
    a = ap.parse_args()

    store = json.load(open(os.path.join(a.artwork, "manifest.json")))
    keys = sorted(k for k in store if not a.only or any(o in k for o in a.only))
    tok = json.loads(http(API + "/login", {"Content-Type": "application/json"},
                          json.dumps({"apikey": os.environ["THETVDB_KEY"]}).encode()))["data"]["token"]
    H = {"Authorization": "Bearer " + tok}
    omdb_key = os.environ.get("OMDB_KEY", "")
    beat = Beat(len(keys))

    def tvdb_ref(key, rec):
        """-> (kind 'movie'|'series', tvdb id or None, imdb id or None)."""
        kind = "series" if key.startswith("TV Shows/") or key in SERIES_OVERRIDE else "movie"
        if rec.get("source") == "omdb":
            return kind, None, rec["id"]
        tid = rec.get("tvdb_id") or rec.get("id")
        return kind, int(tid), None

    def work(key):
        rec = store[key]
        kind, tid, imdb = tvdb_ref(key, rec)
        pinned_path = os.path.join(a.artwork, key + ".jpg")
        pinned = open(pinned_path, "rb").read()
        pinned_sig = grey_sig(pinned)
        cands = []   # dicts: src, url, w, h, score, load()
        pw, ph = jpeg_size(pinned) or (0, 0)
        cands.append({"src": "pinned", "url": rec["url"], "w": pw, "h": ph, "score": 1e9, "bytes": pinned})
        tvdb_title = None
        if tid:
            try:
                d = json.loads(http("%s/%s/%d/extended" % (API, "movies" if kind == "movie" else "series", tid), H))["data"]
            except RuntimeError as e:
                d = {}
            tvdb_title = d.get("name")
            for r in d.get("remoteIds") or []:
                if r.get("sourceName", "").lower() == "imdb" or r.get("type") == 2:
                    imdb = imdb or r.get("id")
            want_type = 2 if kind == "series" else 14
            for r in d.get("artworks") or []:
                if r.get("type") != want_type or r.get("language") not in ("eng", None, ""):
                    continue
                w, h = r.get("width") or 0, r.get("height") or 0
                if not h or not (0.60 <= w / h <= 0.72):
                    continue
                cands.append({"src": "tvdb", "url": r["image"], "w": w, "h": h, "score": r.get("score") or 0})
        if imdb and omdb_key:
            cands.append({"src": "omdb", "url": "%s?%s" % (OMDB_IMG, urllib.parse.urlencode({"i": imdb, "h": 3000})),
                          "w": 0, "h": 3000, "score": 5e8, "secret": omdb_key})
        order = {"pinned": 0, "omdb": 1, "tvdb": 2}
        # pixel counts for listed candidates are claimed; OMDb is measured on download, so try it first
        cands.sort(key=lambda c: (-(c["w"] * c["h"]) if c["src"] != "omdb" else -10 ** 9, order[c["src"]], -c["score"], c["url"]))
        seen, tried, chosen, log = set(), 0, None, []
        for c in cands:
            if c["url"] in seen:
                continue
            seen.add(c["url"])
            if c["src"] == "pinned":
                chosen = dict(c, diff=0.0, data=pinned)
                break
            if tried >= MAX_TRIES:
                continue
            tried += 1
            try:
                url = c["url"] + ("&apikey=" + c["secret"] if c.get("secret") else "")
                img = http(url)
            except RuntimeError as e:
                log.append("%s fetch failed (%s)" % (c["src"], e))
                continue
            sz = jpeg_size(img)
            if not sz:
                log.append("%s not a jpeg" % c["src"])
                continue
            w, h = sz
            sig = grey_sig(img)
            dd = diff(sig, pinned_sig) if sig and pinned_sig else 999.0
            log.append("%s %dx%d diff=%.1f" % (c["src"], w, h, dd))
            if w * h <= pw * ph:         # not an improvement over the pinned image
                continue
            aspect_ok = 0.6 <= w / h <= 0.72
            big_enough = h >= MIN_LARGE_H or a.art_policy == "same-art"
            if aspect_ok and big_enough and (dd <= SAME_ART_MAX or a.art_policy == "prefer-large"):
                chosen = dict(c, w=w, h=h, diff=round(dd, 2), data=img)
                break
        if chosen is None:
            chosen = dict(cands[0], diff=0.0, data=pinned)
        dest = os.path.join(a.out, key + ".jpg")
        os.makedirs(os.path.dirname(dest), exist_ok=True)
        sha = hashlib.sha256(chosen["data"]).hexdigest()
        if not (os.path.exists(dest) and hashlib.sha256(open(dest, "rb").read()).hexdigest() == sha):
            tmp = dest + ".tmp"
            with open(tmp, "wb") as f:
                f.write(chosen["data"])
            os.replace(tmp, dest)
        out = {"source": chosen["src"], "sourceUrl": chosen["url"], "tvdbKind": kind, "tvdbId": tid,
               "imdbId": imdb, "tvdbTitle": tvdb_title, "width": chosen["w"], "height": chosen["h"],
               "bytes": len(chosen["data"]), "sha256": sha, "sameArtDiff": chosen["diff"], "artChanged": chosen["src"] != "pinned" and chosen["diff"] > SAME_ART_MAX,
               "pinnedWidth": pw, "pinnedHeight": ph, "tried": log}
        beat.tick(last=key)
        return key, out

    man = {}
    with cf.ThreadPoolExecutor(max_workers=a.workers) as ex:
        for key, rec in ex.map(work, keys):
            man[key] = rec
    if a.only:   # partial run: merge into the existing manifest
        mp = os.path.join(a.out, "manifest.json")
        if os.path.exists(mp):
            old = json.load(open(mp))
            old.update(man)
            man = old
    body = json.dumps(man, indent=1, sort_keys=True, ensure_ascii=False) + "\n"
    for d in filter(None, [a.out, a.manifest_copy]):
        os.makedirs(d, exist_ok=True)
        with open(os.path.join(d, "manifest.json"), "w") as f:
            f.write(body)
    by = {}
    for v in man.values():
        by[v["source"]] = by.get(v["source"], 0) + 1
    print("titles=%d sources=%s" % (len(man), by))


if __name__ == "__main__":
    main()
