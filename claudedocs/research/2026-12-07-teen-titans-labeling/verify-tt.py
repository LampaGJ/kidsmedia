#!/usr/bin/env python3
"""Measure (ffprobe) every staged Teen Titans output against map-final.tsv: exists, tags show/season/episode/title/media_type,
attached_pic, video codec h264, duration within 1% of the source. Writes verify-report.tsv; prints counts."""
import csv, json, re, subprocess
from pathlib import Path
HERE = Path(__file__).resolve().parent
OUT = Path("/Volumes/Media/KidsMedia/Videos/TV Shows/Teen Titans")
SRC = Path("/Volumes/Media/Rips/Teen Titans")
def clean(t): return re.sub(r"\s+", " ", re.sub(r'[:/\\?*"<>|]', "", t.replace(":", " -"))).strip()
def probe(p):
    return json.loads(subprocess.run(["ffprobe", "-v", "error", "-show_format", "-show_streams", "-of", "json", str(p)], capture_output=True, text=True).stdout or "{}")
rows = [r for r in csv.DictReader(open(HERE / "map-final.tsv"), delimiter="\t") if r["tier"] in ("A", "B")]
rep = []; c = dict(exists=0, tags=0, art=0, h264=0, dur=0)
for r in rows:
    s, e = int(r["aired_season"]), int(r["aired_episode"]); name = f"Teen Titans - S{s:02d}E{e:02d} - {clean(r['title'])}.mp4"
    p = OUT / f"Season {s}" / name
    rec = {"file": name, "src": r["file"]}
    if not p.exists(): rep.append({**rec, "exists": 0}); continue
    j = probe(p); t = {k.lower(): v for k, v in j.get("format", {}).get("tags", {}).items()}
    st = j.get("streams", [])
    ok_tags = (t.get("show") == "Teen Titans" and t.get("season_number") == str(s) and t.get("episode_sort") == str(e)
               and t.get("title") == clean(r["title"]) and t.get("media_type") == "10" and t.get("episode_id") == f"S{s:02d}E{e:02d}")
    art = any(x.get("disposition", {}).get("attached_pic") == 1 for x in st)
    h264 = any(x.get("codec_name") == "h264" and x.get("disposition", {}).get("attached_pic") == 0 for x in st)
    sp = SRC / f"Teen Titans - Season {r['disc']}" / f"{r['file'].split('_', 1)[1]}.mkv"
    sd = float(probe(sp)["format"]["duration"]); od = float(j["format"]["duration"]); dur = abs(od - sd) / sd < 0.01
    c["exists"] += 1; c["tags"] += ok_tags; c["art"] += art; c["h264"] += h264; c["dur"] += dur
    rep.append({**rec, "exists": 1, "tags_ok": int(ok_tags), "attached_pic": int(art), "h264": int(h264), "dur_ok": int(dur), "show": t.get("show"), "season": t.get("season_number"), "episode": t.get("episode_sort"), "title": t.get("title")})
cols = ["file", "src", "exists", "tags_ok", "attached_pic", "h264", "dur_ok", "show", "season", "episode", "title"]
(HERE / "verify-report.tsv").write_text("\n".join(["\t".join(cols)] + ["\t".join(str(x.get(k, "")) for k in cols) for x in rep]) + "\n")
print("expected", len(rows), c)
