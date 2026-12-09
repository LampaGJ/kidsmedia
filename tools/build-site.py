#!/usr/bin/env python3
"""Build the KidsMedia web-UI data bundle from one or more library trees.

@pocTriage: this is the committed, deterministic data-bundle step for the web UI
(in: library tree(s) + optional artwork dirs; out: library.json + art/ + art/hi/).

    python3 -I tools/build-site.py [ROOT] [--root DIR ...] [--artwork DIR] [--hires DIR]
                                   [--ratings FILE] [--scores FILE] [--stills DIR] [--out DIR] [--workers N]

ROOT, --root  library root laid out as Movies/<Title>/<file> and
         TV Shows/<Show>/[Season N/]<episode>. --root may repeat: the library is the
         union of all roots (same relative paths), so the bundle builds without the T7
         mounted, from the Mac's copies. Default when none is given: /Volumes/KidsMedia.
--out    where the bundle goes. Default /tmp/kidsmedia-web-build (never the drive unless
         you say so: --out /Volumes/KidsMedia/.kidsmedia).
--artwork  optional dir with <Movies|TV Shows>/<folder name>.jpg posters and an
         optional manifest.json (used only as a year fallback).
--hires  optional dir of high-resolution posters, same layout as --artwork (written by
         claudedocs/research/2026-12-08-web-ui-coverflow/capture-hires.py). Preferred over
         --artwork for both tiers, so the card and the big poster show the same art.

--ratings  optional ratings.json (capture-ratings.py): adds rating (movies, shows) and year
         (shows; episodes fall back to it when the file has no date tag). Omitted when unknown.

--stills   optional dir with stills.json and episode still jpgs (capture-stills.py): adds `still`
         ('art/ep/<id>.jpg?v=<hash>') to the matching episodes (show id, season, episode) and copies the file.
--scores   optional scores.json (capture-scores.py): adds score (0 to 10, one decimal), scoreSource
         ('imdb' or 'tvmaze') and votes to movies, shows and episodes, and rt (Rotten Tomatoes %, movies).
         Absent when unknown.

Writes OUT/library.json, OUT/art/<id>.jpg (300 px card), OUT/art/hi/<id>.jpg (up to 1500 px
tall, progressive, aimed at <= 250 KB) and OUT/cache.json. Deterministic: the same trees
give byte-identical library.json (the "generated" field is the newest video mtime, not the
wall clock). Stdlib only; needs ffprobe and ffmpeg, and uses jpegtran (progressive JPEG)
when it is installed. Schema: docs/web-ui.md.
"""
import argparse
import concurrent.futures as cf
import hashlib
import json
import os
import re
import shutil
import subprocess
import sys
import time
import unicodedata

VERSION = 1
VIDEO_EXT = (".mp4", ".m4v")
THUMB_W = 300
THUMB_MAX = 40 * 1024
JPEG_Q = (4, 6, 8, 10, 13, 16, 20, 25)  # ffmpeg -q:v ladder, best first
ART_REV = "r2"  # bump to force thumbnails to regenerate
HI_HEIGHTS = (1500, 1200, 1000)   # px tall, tried in order until the file fits HI_MAX
HI_MAX = 250 * 1024               # aim; the validator hard-fails above HI_HARD
HI_HARD = 300 * 1024
STILL_MAX = 60 * 1024               # episode stills are aimed at 40 KB; 60 KB is the hard limit
HI_MIN_SRC_H = 600                # a poster shorter than this gets no hi tier (the card is enough)
HI_Q = (3, 5, 7, 9, 12, 15, 19, 24)
DEFAULT_OUT = "/tmp/kidsmedia-web-build"
JPEGTRAN = shutil.which("jpegtran")
PROGRESS_DIR = "reports/.progress"  # same contract as ~/.claude/lib/progress.mjs
JOB = "build-site"


# ------------------------------------------------------------------ progress
class Progress:
    def __init__(self, total=None):
        os.makedirs(PROGRESS_DIR, exist_ok=True)
        self.latest = os.path.join(PROGRESS_DIR, JOB + ".json")
        self.hist = os.path.join(PROGRESS_DIR, JOB + ".jsonl")
        self.start = time.time()
        self.last = 0.0
        self.total = total

    def write(self, done, **extra):
        now = time.time()
        rate = done / max(now - self.start, 0.001)
        rec = {"ts": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime(now)), "job": JOB,
               "done": done, "total": self.total,
               "pct": round(done / self.total * 100, 1) if self.total else None,
               "rate_per_s": round(rate, 2),
               "elapsed_s": round(now - self.start)}
        rec.update(extra)
        line = json.dumps(rec)
        with open(self.latest, "w") as f:
            f.write(line + "\n")
        with open(self.hist, "a") as f:
            f.write(line + "\n")

    def tick(self, done, **extra):
        if time.time() - self.last >= 3:
            self.last = time.time()
            self.write(done, **extra)


# ------------------------------------------------------------------- helpers
def natkey(s):
    return [(0, int(t), "") if t.isdigit() else (1, 0, t.casefold())
            for t in re.split(r"(\d+)", s) if t != ""]


def sort_title_key(title):
    t = re.sub(r"^(the|a|an)\s+", "", title, flags=re.I)
    return natkey(t)


def slugify(text):
    t = unicodedata.normalize("NFKD", text)
    t = "".join(c for c in t if not unicodedata.combining(c))
    t = re.sub(r"[^a-z0-9]+", "-", t.casefold()).strip("-")
    return t or "untitled"


def display_title(name):
    """Folder name -> display title and year ('_ ' was ': '; trailing '_' was '.')."""
    t = name.replace("_ ", ": ")
    t = re.sub(r"_$", ".", t)
    year = None
    m = re.search(r"\s*\((\d{4})\)\s*$", t)
    if m:
        year = int(m.group(1))
        t = t[:m.start()]
    return t.strip(), year


def is_video(name):
    if name.startswith("."):  # dotfiles and ._* AppleDouble
        return False
    low = name.lower()
    if ".part." in low or ".tmp." in low:  # *.part.mp4, *.art.tmp.mp4, *.hq.tmp.mp4 ...
        return False
    return low.endswith(VIDEO_EXT)


def list_dir(path):
    try:
        with os.scandir(path) as it:
            ents = [e for e in it if not e.name.startswith(".")]
    except OSError:
        return []
    return sorted(ents, key=lambda e: natkey(e.name))


QUALITY_TAIL = re.compile(r"\s*\((?:\d{3,4}p|HD|SD|4K|UHD)[^)]*\)\s*$", re.I)
SXXEXX = re.compile(r"S(\d+)\s*E(\d+)(?:\s*-?\s*E(\d+))?", re.I)
LEADNUM = re.compile(r"^(\d+)\s*[-.]?\s+(\S.*)$")


def parse_filename(stem):
    """-> (season, episode, episode_end, title) any may be None."""
    stem = QUALITY_TAIL.sub("", stem)
    m = SXXEXX.search(stem)
    if m:
        rest = stem[m.end():].strip(" -._")
        return (int(m.group(1)), int(m.group(2)),
                int(m.group(3)) if m.group(3) else None, rest or None)
    m = LEADNUM.match(stem)
    if m:
        return None, int(m.group(1)), None, m.group(2).strip()
    return None, None, None, stem.strip() or None


def to_int(v):
    try:
        return int(str(v).split("/")[0])
    except (TypeError, ValueError):
        return None


# -------------------------------------------------------------------- probes
def run(cmd, timeout=120):
    return subprocess.run(cmd, capture_output=True, timeout=timeout)


def probe(path):
    """ffprobe one file -> dict, or None when unreadable/unfinished."""
    r = run(["ffprobe", "-v", "error", "-print_format", "json", "-show_entries",
             "format=duration,bit_rate,size:format_tags=title,season_number,episode_sort,date"
             ":stream=index,codec_type:stream_disposition=attached_pic", path])
    if r.returncode != 0:
        return None
    try:
        d = json.loads(r.stdout)
        fmt = d["format"]
        dur = float(fmt["duration"])
    except (KeyError, ValueError, TypeError, json.JSONDecodeError):
        return None
    if dur <= 0:
        return None
    size = int(fmt.get("size") or 0)
    br = int(fmt["bit_rate"]) if fmt.get("bit_rate") else (size * 8 / dur if size else 0)
    tags = {k.lower(): v for k, v in (fmt.get("tags") or {}).items()}
    pic = None
    for s in d.get("streams", []):
        if s.get("codec_type") == "video" and (s.get("disposition") or {}).get("attached_pic"):
            pic = s["index"]
            break
    ym = re.match(r"(\d{4})", str(tags.get("date") or ""))
    year = int(ym.group(1)) if ym and 1880 < int(ym.group(1)) < 2200 else None
    return {"duration": dur, "bitrate": br, "title": tags.get("title"), "year": year,
            "season": to_int(tags.get("season_number")),
            "episode": to_int(tags.get("episode_sort")), "pic": pic}


def make_thumb(src, out, stream=None):
    """Scale to THUMB_W wide JPEG, <= THUMB_MAX bytes. True on success."""
    tmp = out + ".tmp"
    for q in JPEG_Q:
        cmd = ["ffmpeg", "-v", "error", "-y", "-i", src]
        if stream is not None:
            cmd += ["-map", "0:%d" % stream]
        cmd += ["-frames:v", "1", "-vf", "scale=%d:-2:flags=lanczos,format=yuvj420p" % THUMB_W,
                "-q:v", str(q), "-f", "image2", "-update", "1", tmp]
        r = run(cmd, 180)
        if r.returncode != 0 or not os.path.exists(tmp):
            if os.path.exists(tmp):
                os.remove(tmp)
            return False
        if os.path.getsize(tmp) <= THUMB_MAX:
            os.replace(tmp, out)
            return True
    os.remove(tmp)
    return False


def dims(src, stream=None):
    cmd = ["ffprobe", "-v", "error", "-select_streams", "v:0" if stream is None else str(stream),
           "-show_entries", "stream=width,height", "-of", "csv=p=0", src]
    r = run(cmd, 60)
    try:
        w, h = r.stdout.decode().strip().split("\n")[0].split(",")[:2]
        return int(w), int(h)
    except ValueError:
        return 0, 0


def make_hi(src, out, stream=None):
    """Big poster: <= HI_HEIGHTS[0] px tall (never upscaled), progressive when jpegtran exists.
    Steps quality, then height, until <= HI_MAX. Returns True on success."""
    tmp, tmp2 = out + ".tmp", out + ".tmp2"
    best = None
    for hgt in HI_HEIGHTS:
        for q in HI_Q:
            cmd = ["ffmpeg", "-v", "error", "-y", "-i", src]
            if stream is not None:
                cmd += ["-map", "0:%d" % stream]
            cmd += ["-frames:v", "1", "-vf", "scale=w=-2:h='min(%d,ih)':flags=lanczos,format=yuvj420p" % hgt,
                    "-q:v", str(q), "-f", "image2", "-update", "1", tmp]
            r = run(cmd, 180)
            if r.returncode != 0 or not os.path.exists(tmp):
                return False
            cur = tmp
            if JPEGTRAN:
                r = run([JPEGTRAN, "-progressive", "-optimize", "-copy", "none", "-outfile", tmp2, tmp], 120)
                if r.returncode == 0 and os.path.exists(tmp2):
                    cur = tmp2
            size = os.path.getsize(cur)
            if best is None or size < best[0]:
                best = (size, cur)
                os.replace(cur, out + ".best")
            if size <= HI_MAX:
                os.replace(out + ".best", out)
                for t in (tmp, tmp2):
                    if os.path.exists(t):
                        os.remove(t)
                return True
    # nothing fit: keep the smallest attempt if it is under the hard cap
    ok = best is not None and best[0] <= HI_HARD
    if ok:
        os.replace(out + ".best", out)
    for t in (tmp, tmp2, out + ".best"):
        if os.path.exists(t):
            os.remove(t)
    return ok


def dominant_color(path):
    """Vivid dominant colour of a poster as '#rrggbb' (weighted hue histogram of an 8x12 downscale)."""
    r = run(["ffmpeg", "-v", "error", "-i", path, "-vf", "scale=8:12:flags=area,format=rgb24",
             "-frames:v", "1", "-f", "rawvideo", "pipe:1"], 60)
    raw = r.stdout
    if r.returncode != 0 or len(raw) != 8 * 12 * 3:
        return None
    bins = [[0.0, 0.0, 0.0, 0.0] for _ in range(12)]   # weight, r, g, b
    tot = [0.0, 0.0, 0.0, 0.0]
    for i in range(0, len(raw), 3):
        rr, gg, bb = raw[i] / 255, raw[i + 1] / 255, raw[i + 2] / 255
        mx, mn = max(rr, gg, bb), min(rr, gg, bb)
        v, d = mx, mx - mn
        sat = d / mx if mx else 0.0
        if d == 0:
            hh = 0.0
        elif mx == rr:
            hh = ((gg - bb) / d) % 6
        elif mx == gg:
            hh = (bb - rr) / d + 2
        else:
            hh = (rr - gg) / d + 4
        w = sat * v * v + 1e-6
        b = bins[int(hh * 2) % 12]
        for k, val in enumerate((w, rr * w, gg * w, bb * w)):
            b[k] += val
            tot[k] += val
    best = max(bins, key=lambda b: b[0])
    src = best if best[0] > 0.05 * tot[0] else tot
    return "#%02x%02x%02x" % tuple(int(round(255 * src[k] / src[0])) for k in (1, 2, 3))


# --------------------------------------------------------------------- scan
class Item:
    """One video file (cache key = relpath + size + mtime)."""
    def __init__(self, root, rel, st):
        # the T7 is exFAT and stores names composed (NFC); macOS lists them decomposed (NFD). library.json
        # carries the NFC form the Pi's drive uses, so a name with an accent resolves there; abs keeps the real one.
        self.rel, self.abs = unicodedata.normalize("NFC", rel), os.path.join(root, rel)
        self.size, self.mtime = st.st_size, int(st.st_mtime)
        self.info = None


def scan_one(root):
    """Return (movie_dirs, show_dirs): [(name, [Item] | {season_folder: [Item]})] for one root."""
    def items_in(folder_rel):
        out = []
        for e in list_dir(os.path.join(root, folder_rel)):
            if e.is_file() and is_video(e.name):
                out.append(Item(root, folder_rel + "/" + e.name, e.stat()))
        return out

    movies = []
    for e in list_dir(os.path.join(root, "Movies")):
        if e.is_dir():
            files = items_in("Movies/" + e.name)
            if files:
                movies.append((e.name, files))
    shows = []
    for e in list_dir(os.path.join(root, "TV Shows")):
        if not e.is_dir():
            continue
        base = "TV Shows/" + e.name
        groups = []  # (season_folder_name or None, [Item])
        loose = items_in(base)
        if loose:
            groups.append((None, loose))
        for s in list_dir(os.path.join(root, base)):
            if s.is_dir():
                files = items_in(base + "/" + s.name)
                if files:
                    groups.append((s.name, files))
        if groups:
            shows.append((e.name, groups))
    return movies, shows


def scan(roots):
    """Union of several roots. The same relative path in two roots counts once (first root wins);
    a title present in several roots is merged."""
    movies, shows, seen = {}, {}, set()
    for root in roots:
        ms, ss = scan_one(root)
        for name, files in ms:
            keep = [f for f in files if f.rel not in seen]
            seen.update(f.rel for f in keep)
            if keep:
                movies.setdefault(name, []).extend(keep)
        for name, groups in ss:
            for folder, files in groups:
                keep = [f for f in files if f.rel not in seen]
                seen.update(f.rel for f in keep)
                if keep:
                    shows.setdefault(name, []).append((folder, keep))
    key = lambda kv: natkey(kv[0])
    return sorted(movies.items(), key=key), sorted(shows.items(), key=key)


# -------------------------------------------------------------------- build
YEAR_TAG_MAX_GAP = 5      # a file date tag more than this far from the show's reference year is not trusted


def resolve_year(tag, show_year, air, ref_year):
    """Episode year -> (year or None, source). Order: the episode's TVmaze air year; the show's first-air year (when
    TVmaze has no match for the episode); the file's date tag last, never when it is more than YEAR_TAG_MAX_GAP years
    from the reference year (the show's first-air year, else the earliest air year TVmaze gave for the show), because
    a tag often holds a DVD release year. No reference at all: the tag is accepted."""
    if air:
        return air, "tvmaze"
    if show_year:
        return show_year, "show"
    if tag:
        if ref_year and abs(tag - ref_year) > YEAR_TAG_MAX_GAP:
            return None, "omitted"
        return tag, "tag"
    return None, "none"


YEAR_LOG = []              # (path, year, source, old_year, tag, air) per TV episode, for --years-manifest


def episode_record(it, season_hint, show_year=None, air=None, ref_year=None):
    """Compute (season_number, episode dict) for one probed item."""
    stem = os.path.splitext(os.path.basename(it.rel))[0]
    fs, fe, fe_end, ftitle = parse_filename(stem)
    info = it.info
    tag_title = info["title"]
    if tag_title:
        tag_title = re.sub(r"^E\d+\s*-\s*", "", tag_title).strip()
    season = season_hint if season_hint is not None else (
        info["season"] if info["season"] is not None else fs)
    number = info["episode"] if info["episode"] is not None else fe
    # Filename titles win: they are the labelled ones (some tags carry the
    # wrong episode's title on combined files).
    title = ftitle or tag_title or stem
    ep = {"path": it.rel, "title": title, "episode": number,
          "durationMin": max(1, round(info["duration"] / 60)),
          "bitrateMbps": round(info["bitrate"] / 1e6, 1)}
    year, ysrc = resolve_year(info.get("year"), show_year, air, ref_year)
    YEAR_LOG.append((it.rel, year, ysrc, info.get("year") or show_year, info.get("year"), air))
    if year:
        ep["year"] = year
    if fe_end and number is not None and fe_end != number:
        ep["episodeEnd"] = fe_end
    return season, ep


def season_from_folder(name):
    if name is None:
        return None, None
    m = re.match(r"^season\s*(\d+)$", name, re.I)
    if m:
        return int(m.group(1)), None
    return None, name


def build_library(roots, artwork, hires, ratings, scores, stills, out, workers, prog):
    movies_src, shows_src = scan(roots)
    all_items = [i for _, fs in movies_src for i in fs] + \
                [i for _, gs in shows_src for _, fs in gs for i in fs]
    total = len(all_items)
    prog.total = total * 2  # probes, then thumbnails (approx)
    prog.write(0, phase="scan", found=total)

    # cache
    cache_path = os.path.join(out, "cache.json")
    cache = {}
    if os.path.exists(cache_path):
        try:
            cache = json.load(open(cache_path))
        except (OSError, json.JSONDecodeError):
            cache = {}
    pcache = cache.get("probe", {})
    acache = cache.get("art", {})

    def do_probe(it):
        key = "%s|%d|%d" % (it.rel, it.size, it.mtime)
        hit = pcache.get(it.rel)
        if hit and hit.get("key") == key and "year" in hit["info"]:   # older caches lack the date tag
            return it, hit["info"], key
        return it, probe(it.abs), key

    skipped = []
    new_pcache = {}
    done = 0
    with cf.ThreadPoolExecutor(max_workers=workers) as ex:
        for it, info, key in ex.map(do_probe, all_items):
            done += 1
            it.info = info
            if info is None:
                skipped.append(it.rel)
            else:
                new_pcache[it.rel] = {"key": key, "info": info}
            prog.tick(done, phase="probe", skipped=len(skipped))

    # artwork manifest (year fallback only)
    years = {}
    if artwork and os.path.exists(os.path.join(artwork, "manifest.json")):
        try:
            man = json.load(open(os.path.join(artwork, "manifest.json")))
            for k, v in man.items():
                if v.get("match") == "exact" and str(v.get("matched_year", "")).isdigit():
                    years[k] = int(v["matched_year"])
        except (OSError, json.JSONDecodeError):
            pass

    rat = {}                      # "Movies/<folder>" -> {rating, year}; from capture-ratings.py
    if ratings:
        try:
            rat = json.load(open(ratings))
        except (OSError, json.JSONDecodeError):
            print("note: could not read " + ratings, file=sys.stderr)

    sc = {"movies": {}, "shows": {}}    # from capture-scores.py: IMDb / TVmaze scores, Rotten Tomatoes percent
    if scores:
        try:
            sc = json.load(open(scores))
        except (OSError, json.JSONDecodeError):
            print("note: could not read " + scores, file=sys.stderr)

    def put_score(rec, src):
        """Copy score fields that are present; nothing is invented."""
        if src.get("score") is not None:
            rec["score"] = src["score"]
            rec["scoreSource"] = src["scoreSource"]
            if src.get("votes") is not None:
                rec["votes"] = src["votes"]
        if src.get("rt") is not None:
            rec["rt"] = src["rt"]

    used_ids = set()

    def make_id(prefix, name):
        base = prefix + slugify(display_title(name)[0])
        cand, n = base, 2
        while cand in used_ids:
            cand = "%s-%d" % (base, n)
            n += 1
        used_ids.add(cand)
        return cand

    movies, shows = [], []
    thumb_jobs = []  # (id, kind, dirname, items)

    for name, files in movies_src:
        files = [f for f in files if f.info]
        if not files:
            continue
        title, year = display_title(name)
        if year is None:
            year = years.get("Movies/" + name)
        mid = make_id("m-", name)
        files = sorted(files, key=lambda f: natkey(f.rel))
        movies.append({"id": mid, "title": title, "year": year, "poster": None,
                       "files": [{"path": f.rel, "durationMin": max(1, round(f.info["duration"] / 60)),
                                  "bitrateMbps": round(f.info["bitrate"] / 1e6, 1)} for f in files]})
        put_score(movies[-1], sc["movies"].get("Movies/" + name, {}))
        if rat.get("Movies/" + name, {}).get("rating"):
            movies[-1]["rating"] = rat["Movies/" + name]["rating"]
        thumb_jobs.append((mid, "Movies", name, files))

    for name, groups in shows_src:
        srec = rat.get("TV Shows/" + name, {})
        by_season = {}  # key (number, name) -> [episode]
        pic_items = []
        for folder, files in groups:
            num, sname = season_from_folder(folder)
            for it in files:
                if not it.info:
                    continue
                srow = sc["shows"].get("TV Shows/" + name, {}).get("episodes", {})
                airs = [r["airYear"] for r in srow.values() if r.get("airYear")]
                season, ep = episode_record(it, num, srec.get("year"), srow.get(it.rel, {}).get("airYear"), min(airs) if airs else None)
                put_score(ep, srow.get(it.rel, {}))
                key = (season, sname) if (season is not None or sname) else (None, "Episodes")
                by_season.setdefault(key, []).append(ep)
                pic_items.append(it)
        if not by_season:
            continue
        seasons = []
        for (num, sname), eps in by_season.items():
            eps = sorted(eps, key=lambda e: (e["episode"] is None, e["episode"] or 0, natkey(e["title"])))
            s = {"number": num, "name": sname or ("Season %d" % num if num else "Specials"),
                 "episodes": eps}
            if num == 0:
                s["name"] = "Specials"
            seasons.append(s)
        seasons = sorted(seasons, key=lambda s: (s["number"] is None, s["number"] or 0, natkey(s["name"])))
        title, _ = display_title(name)
        sid = make_id("s-", name)
        show = {"id": sid, "title": title, "poster": None, "seasons": seasons}
        if srec.get("year"):
            show["year"] = srec["year"]
        if srec.get("rating"):
            show["rating"] = srec["rating"]
        put_score(show, sc["shows"].get("TV Shows/" + name, {}))
        shows.append(show)
        thumb_jobs.append((sid, "TV Shows", name, sorted(pic_items, key=lambda f: natkey(f.rel))))

    movies = sorted(movies, key=lambda m: sort_title_key(m["title"]))
    shows = sorted(shows, key=lambda s: sort_title_key(s["title"]))

    # thumbnails, big posters, colour hints
    art_dir = os.path.join(out, "art")
    hi_dir = os.path.join(art_dir, "hi")
    os.makedirs(hi_dir, exist_ok=True)
    poster_of, hi_of, color_of = {}, {}, {}
    new_acache, new_hcache, new_ccache = {}, {}, {}
    hcache, ccache = cache.get("hi", {}), cache.get("color", {})

    def do_thumb(job):
        jid, kind, dname, items = job
        dest = os.path.join(art_dir, jid + ".jpg")
        hdest = os.path.join(hi_dir, jid + ".jpg")
        src_hi = os.path.join(hires, kind, dname + ".jpg") if hires else None
        src_art = os.path.join(artwork, kind, dname + ".jpg") if artwork else None
        for tag, cand in (("hires", src_hi), ("art", src_art)):
            if cand and os.path.exists(cand):
                st = os.stat(cand)
                sig = "%s|%s|%d|%d" % (ART_REV, tag, st.st_size, int(st.st_mtime))
                src, stream = cand, None
                break
        else:
            pick = next((i for i in items if i.info and i.info["pic"] is not None), None)
            if not pick:
                return jid, None, None, None, None
            sig = "%s|emb|%s|%d|%d|%d" % (ART_REV, pick.rel, pick.size, pick.mtime, pick.info["pic"])
            src, stream = pick.abs, pick.info["pic"]
        if os.path.exists(dest) and acache.get(jid) == sig:
            ok = True
        else:
            ok = make_thumb(src, dest, stream)
            if not ok and os.path.exists(dest):
                os.remove(dest)
        if not ok:
            return jid, None, False, None, None
        hsig = sig + ("|prog" if JPEGTRAN else "|base")
        hi_ok = False
        if os.path.exists(hdest) and hcache.get(jid) == hsig:
            hi_ok = True
        else:
            w, h = dims(src, stream)
            if h >= HI_MIN_SRC_H:
                hi_ok = make_hi(src, hdest, stream)
            if not hi_ok and os.path.exists(hdest):
                os.remove(hdest)
        cc = ccache.get(jid)
        if not (cc and cc.get("sig") == sig):
            cc = {"sig": sig, "c": dominant_color(dest)}
        return jid, sig, True, hsig if hi_ok else None, cc

    tdone = total
    with cf.ThreadPoolExecutor(max_workers=workers) as ex:
        for jid, sig, ok, hsig, cc in ex.map(do_thumb, thumb_jobs):
            tdone += 1
            if ok:
                poster_of[jid] = "art/%s.jpg" % jid        # versioned by content below, once the bytes are final
                new_acache[jid] = sig
                if hsig:
                    hi_of[jid] = "art/hi/%s.jpg" % jid
                    new_hcache[jid] = hsig
                if cc and cc.get("c"):
                    color_of[jid] = cc["c"]
                    new_ccache[jid] = cc
            prog.tick(min(tdone, prog.total), phase="thumbs")
    def versioned(rel):
        """'art/x.jpg' -> 'art/x.jpg?v=<first 8 hex of the file's sha256>'. nginx serves the plain file and ignores the
        query; a changed picture gets a new URL, so a browser holding the old one under 'immutable' fetches it again."""
        return "%s?v=%s" % (rel, file_sha8(os.path.join(out, rel)))

    for rec in movies + shows:
        rec["poster"] = versioned(poster_of[rec["id"]]) if rec["id"] in poster_of else None
        if rec["id"] in hi_of:           # additive, optional fields (schema v1 readers ignore them)
            rec["posterHi"] = versioned(hi_of[rec["id"]])
        if rec["id"] in color_of:
            rec["color"] = color_of[rec["id"]]

    # episode stills (optional): <stills>/stills.json lists {id, show, season, episode, file, sha256}; each is matched to the
    # episode with that show id, season number and episode number, copied to art/ep/<id>.jpg and versioned by content.
    ep_dir = os.path.join(art_dir, "ep")
    still_files = set()
    unmapped = []
    if stills:
        sj = json.load(open(os.path.join(stills, "stills.json")))
        os.makedirs(ep_dir, exist_ok=True)
        by_key = {}
        for rec in shows:
            for se in rec["seasons"]:
                for e in se["episodes"]:
                    if e.get("episode") is not None and se.get("number") is not None:
                        by_key.setdefault((rec["id"], se["number"], e["episode"]), e)
        for it in sorted(sj["items"], key=lambda x: x["id"]):
            e = by_key.get((it["show"], it["season"], it["episode"]))
            src = os.path.join(stills, it["file"])
            if e is None or not os.path.exists(src):
                unmapped.append(it["id"])
                continue
            dest = os.path.join(ep_dir, it["id"] + ".jpg")
            if not (os.path.exists(dest) and file_sha8(dest) == file_sha8(src)):
                shutil.copyfile(src, dest)
            e["still"] = "art/ep/%s.jpg?v=%s" % (it["id"], file_sha8(dest))
            still_files.add(it["id"] + ".jpg")
        print("stills: %d mapped, %d unmapped%s" % (len(still_files), len(unmapped), (" (" + ", ".join(unmapped) + ")") if unmapped else ""), file=sys.stderr)
    if os.path.isdir(ep_dir):
        for fn in os.listdir(ep_dir):
            if fn not in still_files and os.path.isfile(os.path.join(ep_dir, fn)):
                os.remove(os.path.join(ep_dir, fn))
        if not still_files:
            os.rmdir(ep_dir)

    # drop images nobody references
    for d, keep in ((art_dir, {os.path.basename(p) for p in poster_of.values()}),
                    (hi_dir, {os.path.basename(p) for p in hi_of.values()})):
        for fn in os.listdir(d):
            if fn not in keep and os.path.isfile(os.path.join(d, fn)):
                os.remove(os.path.join(d, fn))

    newest = max([i.mtime for i in all_items if i.info] or [0])
    lib = {"version": VERSION,
           "generated": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime(newest)),
           "movies": movies, "shows": shows}
    return lib, {"probe": new_pcache, "art": new_acache, "hi": new_hcache, "color": new_ccache}, skipped


# ----------------------------------------------------------------- validate
def validate(lib, roots, out):
    """Raise ValueError on any schema violation (documented in docs/web-ui.md)."""
    errs = []

    def need(cond, msg):
        if not cond:
            errs.append(msg)

    def check_path(p, where):
        need(isinstance(p, str) and p and not p.startswith("/") and ".." not in p.split("/"),
             "%s: bad path %r" % (where, p))
        if isinstance(p, str):
            need(any(os.path.exists(os.path.join(r, p)) for r in roots), "%s: file missing %r" % (where, p))

    def check_num(v, where):
        need(isinstance(v, (int, float)) and not isinstance(v, bool) and v >= 0,
             "%s: bad number %r" % (where, v))

    need(lib.get("version") == VERSION, "version")
    need(isinstance(lib.get("generated"), str), "generated")
    ids = set()
    for kind in ("movies", "shows"):
        need(isinstance(lib.get(kind), list), kind + " not a list")
    for m in lib["movies"]:
        w = "movie %s" % m.get("id")
        need(m["id"] not in ids, w + ": duplicate id")
        ids.add(m["id"])
        need(isinstance(m["title"], str) and m["title"], w + ": title")
        need(m["year"] is None or (isinstance(m["year"], int) and 1880 < m["year"] < 2200), w + ": year")
        need(m["files"], w + ": no files")
        for f in m["files"]:
            check_path(f["path"], w)
            check_num(f["durationMin"], w + " durationMin")
            check_num(f["bitrateMbps"], w + " bitrateMbps")
    for s in lib["shows"]:
        w = "show %s" % s.get("id")
        need(s["id"] not in ids, w + ": duplicate id")
        ids.add(s["id"])
        need(isinstance(s["title"], str) and s["title"], w + ": title")
        need(s["seasons"], w + ": no seasons")
        for se in s["seasons"]:
            need(se["number"] is None or isinstance(se["number"], int), w + ": season number")
            need(isinstance(se["name"], str) and se["name"], w + ": season name")
            need(se["episodes"], w + ": empty season")
            for e in se["episodes"]:
                check_path(e["path"], w)
                need(isinstance(e["title"], str) and e["title"], w + ": episode title")
                need(e["episode"] is None or isinstance(e["episode"], int), w + ": episode number")
                need(e.get("year") is None or (isinstance(e["year"], int) and 1880 < e["year"] < 2200), w + ": episode year")
                check_num(e["durationMin"], w + " durationMin")
                check_num(e["bitrateMbps"], w + " bitrateMbps")
    def check_score(rec, where):
        if "score" in rec:
            need(isinstance(rec["score"], (int, float)) and not isinstance(rec["score"], bool) and 0 <= rec["score"] <= 10,
                 where + ": score")
            need(rec.get("scoreSource") in ("imdb", "tvmaze"), where + ": scoreSource")
        need(rec.get("votes") is None or (isinstance(rec["votes"], int) and rec["votes"] >= 0), where + ": votes")
        need(rec.get("rt") is None or (isinstance(rec["rt"], int) and 0 <= rec["rt"] <= 100), where + ": rt")

    for rec in lib["movies"] + lib["shows"]:
        check_score(rec, rec["id"])
        for se in rec.get("seasons", []):
            for e in se["episodes"]:
                check_score(e, rec["id"] + " episode")
                st = e.get("still")
                if st is not None:
                    base, _, ver = st.partition("?v=")
                    full = os.path.join(out, base)
                    need(re.fullmatch(r"art/ep/[a-z0-9-]+\.jpg", base) is not None and os.path.exists(full), "%s: still missing" % rec["id"])
                    need(os.path.exists(full) and ver == file_sha8(full), "%s: still ?v= is not the file hash" % rec["id"])
                    need(not os.path.exists(full) or os.path.getsize(full) <= STILL_MAX, "%s: still too big" % rec["id"])
        need(rec.get("rating") is None or (isinstance(rec["rating"], str) and rec["rating"]), "%s: rating" % rec["id"])
        if "year" in rec and rec["year"] is not None:
            need(isinstance(rec["year"], int) and 1880 < rec["year"] < 2200, "%s: year" % rec["id"])
        p = rec["poster"]
        if p is not None:
            full = os.path.join(out, p)
            base, _, ver = p.partition("?v=")
            full = os.path.join(out, base)
            need(base == "art/%s.jpg" % rec["id"] and os.path.exists(full), "%s: poster missing" % rec["id"])
            need(os.path.exists(full) and ver == file_sha8(full), "%s: poster ?v= is not the file hash" % rec["id"])
            if os.path.exists(full):
                need(os.path.getsize(full) <= THUMB_MAX, "%s: poster too big" % rec["id"])
        hi = rec.get("posterHi")
        if hi is not None:
            full = os.path.join(out, hi)
            base, _, ver = hi.partition("?v=")
            full = os.path.join(out, base)
            need(base == "art/hi/%s.jpg" % rec["id"] and os.path.exists(full), "%s: posterHi missing" % rec["id"])
            need(os.path.exists(full) and ver == file_sha8(full), "%s: posterHi ?v= is not the file hash" % rec["id"])
            if os.path.exists(full):
                need(os.path.getsize(full) <= HI_HARD, "%s: posterHi too big" % rec["id"])
        col = rec.get("color")
        need(col is None or (isinstance(col, str) and re.fullmatch(r"#[0-9a-f]{6}", col)), "%s: color" % rec["id"])
    if errs:
        raise ValueError("library.json failed validation:\n  " + "\n  ".join(errs[:20]))


def file_sha8(path):
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()[:8]


def write_years_manifest(path):
    rows = sorted(YEAR_LOG, key=lambda r: r[0])
    counts, changed, examples = {}, 0, []
    for rel, year, src, old, tag, air in rows:
        counts[src] = counts.get(src, 0) + 1
        if year != old:
            changed += 1
    doc = {"rule": "air year (TVmaze) > show first-air year (no TVmaze match) > file tag (never > %d years from the show's reference year)" % YEAR_TAG_MAX_GAP,
           "counts": counts, "changed": changed, "episodes": len(rows),
           "items": {rel: {"year": year, "source": src, "before": old, "tag": tag, "air": air} for rel, year, src, old, tag, air in rows}}
    with open(path, "w", encoding="utf-8") as f:
        json.dump(doc, f, ensure_ascii=False, indent=1, sort_keys=True)
        f.write("\n")


def write_json(path, obj):
    tmp = path + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(obj, f, ensure_ascii=False, separators=(",", ":"))
        f.write("\n")
    os.replace(tmp, path)


def main():
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("root", nargs="?", default=None)
    ap.add_argument("--root", dest="roots", action="append", default=[], help="library root; repeatable")
    ap.add_argument("--artwork", default=None)
    ap.add_argument("--hires", default=None)
    ap.add_argument("--ratings", default=None, help="ratings.json from capture-ratings.py (optional)")
    ap.add_argument("--scores", default=None, help="scores.json from capture-scores.py (optional)")
    ap.add_argument("--stills", default=None, help="dir holding stills.json and the episode still jpgs (capture-stills.py; optional)")
    ap.add_argument("--years-manifest", default=None, help="write the source of every episode year here (json, optional)")
    ap.add_argument("--out", default=DEFAULT_OUT)
    ap.add_argument("--workers", type=int, default=4)
    a = ap.parse_args()
    roots = [os.path.abspath(r) for r in ([a.root] if a.root else []) + a.roots] or ["/Volumes/KidsMedia"]
    for r in roots:
        if not os.path.isdir(r):
            sys.exit("no such library root: " + r)
    out = os.path.abspath(a.out)
    os.makedirs(out, exist_ok=True)
    if not JPEGTRAN:
        print("note: jpegtran not found; big posters are baseline JPEG, not progressive", file=sys.stderr)
    prog = Progress()
    lib, cache, skipped = build_library(roots, a.artwork, a.hires, a.ratings, a.scores, a.stills, out, max(1, a.workers), prog)
    validate(lib, roots, out)
    write_json(os.path.join(out, "library.json"), lib)
    if a.years_manifest:
        write_years_manifest(a.years_manifest)
    write_json(os.path.join(out, "cache.json"), cache)
    n_ep = sum(len(se["episodes"]) for s in lib["shows"] for se in s["seasons"])
    n_art = len([f for f in os.listdir(os.path.join(out, "art")) if f.endswith(".jpg")])
    n_hi = len(os.listdir(os.path.join(out, "art", "hi")))
    size = sum(os.path.getsize(os.path.join(dp, f)) for dp, _, fs in os.walk(out) for f in fs
               if f != "cache.json")
    prog.write(prog.total or 0, phase="done", movies=len(lib["movies"]), shows=len(lib["shows"]),
               episodes=n_ep, art=n_art, hi=n_hi)
    for s in skipped:
        print("skipped (unreadable/unfinished): " + s, file=sys.stderr)
    print("movies=%d shows=%d episodes=%d art=%d hi=%d skipped=%d data_bytes=%d out=%s"
          % (len(lib["movies"]), len(lib["shows"]), n_ep, n_art, n_hi, len(skipped), size, out))


if __name__ == "__main__":
    main()
