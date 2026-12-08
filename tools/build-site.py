#!/usr/bin/env python3
"""Build the KidsMedia web-UI data bundle from a library tree.

@pocTriage: this is the committed, deterministic data-bundle step for the web UI
(in: library tree + optional artwork dir; out: .kidsmedia/library.json + art/).

    python3 -I tools/build-site.py [ROOT] [--artwork DIR] [--out DIR] [--workers N]

ROOT     library root laid out as Movies/<Title>/<file> and
         TV Shows/<Show>/[Season N/]<episode> (default /Volumes/KidsMedia).
--out    where the bundle goes (default ROOT/.kidsmedia). Use a /tmp path to
         avoid writing onto the drive.
--artwork  optional dir with <Movies|TV Shows>/<folder name>.jpg posters and an
         optional manifest.json (used only as a year fallback).

Writes OUT/library.json, OUT/art/<id>.jpg and OUT/cache.json. Deterministic:
the same tree gives byte-identical library.json (the "generated" field is the
newest video mtime, not the wall clock). Stdlib only; needs ffprobe and ffmpeg.
Schema: docs/web-ui.md.
"""
import argparse
import concurrent.futures as cf
import json
import os
import re
import subprocess
import sys
import time
import unicodedata

VERSION = 1
VIDEO_EXT = (".mp4", ".m4v")
THUMB_W = 300
THUMB_MAX = 40 * 1024
JPEG_Q = (4, 6, 8, 10, 13, 16, 20, 25)  # ffmpeg -q:v ladder, best first
ART_REV = "r1"  # bump to force thumbnails to regenerate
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
             "format=duration,bit_rate,size:format_tags=title,season_number,episode_sort"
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
    return {"duration": dur, "bitrate": br, "title": tags.get("title"),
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


# --------------------------------------------------------------------- scan
class Item:
    """One video file (cache key = relpath + size + mtime)."""
    def __init__(self, root, rel, st):
        self.rel, self.abs = rel, os.path.join(root, rel)
        self.size, self.mtime = st.st_size, int(st.st_mtime)
        self.info = None


def scan(root):
    """Return (movie_dirs, show_dirs): [(name, [Item] | {season_folder: [Item]})]."""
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


# -------------------------------------------------------------------- build
def episode_record(it, season_hint):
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


def build_library(root, artwork, out, workers, prog):
    movies_src, shows_src = scan(root)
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
        if hit and hit.get("key") == key:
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
        thumb_jobs.append((mid, "Movies", name, files))

    for name, groups in shows_src:
        by_season = {}  # key (number, name) -> [episode]
        pic_items = []
        for folder, files in groups:
            num, sname = season_from_folder(folder)
            for it in files:
                if not it.info:
                    continue
                season, ep = episode_record(it, num)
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
        shows.append({"id": sid, "title": title, "poster": None, "seasons": seasons})
        thumb_jobs.append((sid, "TV Shows", name, sorted(pic_items, key=lambda f: natkey(f.rel))))

    movies = sorted(movies, key=lambda m: sort_title_key(m["title"]))
    shows = sorted(shows, key=lambda s: sort_title_key(s["title"]))

    # thumbnails
    art_dir = os.path.join(out, "art")
    os.makedirs(art_dir, exist_ok=True)
    poster_of = {}
    new_acache = {}

    def do_thumb(job):
        jid, kind, dname, items = job
        dest = os.path.join(art_dir, jid + ".jpg")
        src_art = os.path.join(artwork, kind, dname + ".jpg") if artwork else None
        if src_art and os.path.exists(src_art):
            st = os.stat(src_art)
            sig = "%s|art|%d|%d" % (ART_REV, st.st_size, int(st.st_mtime))
            src, stream = src_art, None
        else:
            pick = next((i for i in items if i.info and i.info["pic"] is not None), None)
            if not pick:
                return jid, None, None
            sig = "%s|emb|%s|%d|%d|%d" % (ART_REV, pick.rel, pick.size, pick.mtime, pick.info["pic"])
            src, stream = pick.abs, pick.info["pic"]
        if os.path.exists(dest) and acache.get(jid) == sig:
            return jid, sig, True
        ok = make_thumb(src, dest, stream)
        if not ok and os.path.exists(dest):
            os.remove(dest)
        return jid, sig if ok else None, ok

    tdone = total
    with cf.ThreadPoolExecutor(max_workers=workers) as ex:
        for jid, sig, ok in ex.map(do_thumb, thumb_jobs):
            tdone += 1
            if ok:
                poster_of[jid] = "art/%s.jpg" % jid
                new_acache[jid] = sig
            prog.tick(min(tdone, prog.total), phase="thumbs")
    for rec in movies + shows:
        rec["poster"] = poster_of.get(rec["id"])

    # drop thumbnails nobody references
    keep = {os.path.basename(p) for p in poster_of.values()}
    for fn in os.listdir(art_dir):
        if fn not in keep:
            os.remove(os.path.join(art_dir, fn))

    newest = max([i.mtime for i in all_items if i.info] or [0])
    lib = {"version": VERSION,
           "generated": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime(newest)),
           "movies": movies, "shows": shows}
    return lib, {"probe": new_pcache, "art": new_acache}, skipped


# ----------------------------------------------------------------- validate
def validate(lib, root, out):
    """Raise ValueError on any schema violation (documented in docs/web-ui.md)."""
    errs = []

    def need(cond, msg):
        if not cond:
            errs.append(msg)

    def check_path(p, where):
        need(isinstance(p, str) and p and not p.startswith("/") and ".." not in p.split("/"),
             "%s: bad path %r" % (where, p))
        if isinstance(p, str):
            need(os.path.exists(os.path.join(root, p)), "%s: file missing %r" % (where, p))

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
                check_num(e["durationMin"], w + " durationMin")
                check_num(e["bitrateMbps"], w + " bitrateMbps")
    for rec in lib["movies"] + lib["shows"]:
        p = rec["poster"]
        if p is not None:
            full = os.path.join(out, p)
            need(p == "art/%s.jpg" % rec["id"] and os.path.exists(full), "%s: poster missing" % rec["id"])
            if os.path.exists(full):
                need(os.path.getsize(full) <= THUMB_MAX, "%s: poster too big" % rec["id"])
    if errs:
        raise ValueError("library.json failed validation:\n  " + "\n  ".join(errs[:20]))


def write_json(path, obj):
    tmp = path + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(obj, f, ensure_ascii=False, separators=(",", ":"))
        f.write("\n")
    os.replace(tmp, path)


def main():
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("root", nargs="?", default="/Volumes/KidsMedia")
    ap.add_argument("--artwork", default=None)
    ap.add_argument("--out", default=None)
    ap.add_argument("--workers", type=int, default=4)
    a = ap.parse_args()
    root = os.path.abspath(a.root)
    if not os.path.isdir(root):
        sys.exit("no such library root: " + root)
    out = os.path.abspath(a.out) if a.out else os.path.join(root, ".kidsmedia")
    os.makedirs(out, exist_ok=True)
    prog = Progress()
    lib, cache, skipped = build_library(root, a.artwork, out, max(1, a.workers), prog)
    validate(lib, root, out)
    write_json(os.path.join(out, "library.json"), lib)
    write_json(os.path.join(out, "cache.json"), cache)
    n_ep = sum(len(se["episodes"]) for s in lib["shows"] for se in s["seasons"])
    n_art = len(os.listdir(os.path.join(out, "art")))
    size = sum(os.path.getsize(os.path.join(dp, f)) for dp, _, fs in os.walk(out) for f in fs
               if f != "cache.json")
    prog.write(prog.total or 0, phase="done", movies=len(lib["movies"]), shows=len(lib["shows"]),
               episodes=n_ep, art=n_art)
    for s in skipped:
        print("skipped (unreadable/unfinished): " + s, file=sys.stderr)
    print("movies=%d shows=%d episodes=%d art=%d skipped=%d data_bytes=%d out=%s"
          % (len(lib["movies"]), len(lib["shows"]), n_ep, n_art, len(skipped), size, out))


if __name__ == "__main__":
    main()
