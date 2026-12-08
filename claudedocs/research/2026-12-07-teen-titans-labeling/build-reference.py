#!/usr/bin/env python3
"""Deterministic: captured TVDB DVD-order html + Wikipedia season wikitext -> reference.json.
Order = DVD (disc) order from TVDB; summaries joined by normalized title from Wikipedia ShortSummary."""
import json, re, html, sys
from pathlib import Path
here = Path(__file__).parent
h = (here/"tvdb-dvd-order.html").read_text(encoding="utf-8", errors="ignore")
items = re.findall(r'episode-label">S(\d+)E(\d+)</span>\s*<a href="/series/teen-titans/episodes/(\d+)">\s*(.*?)\s*</a>(.*?)(?=episode-label">S|\Z)', h, re.S)
def norm(s): return re.sub(r"[^a-z0-9]+", " ", html.unescape(s).lower()).strip()
wiki = {}
for n in range(1, 6):
    t = json.loads((here/f"wiki-season-{n}.json").read_text())["parse"]["wikitext"]
    for blk in re.split(r"\{\{Episode list", t)[1:]:
        title = re.search(r"Title\s*=\s*(.*)", blk)
        summ = re.search(r"ShortSummary\s*=\s*(.*?)(?:\n\s*\||\n\}\})", blk, re.S)
        if title and summ:
            tt = re.sub(r"\[\[(?:[^|\]]*\|)?([^\]]*)\]\]", r"\1", title.group(1)).strip().strip('"')
            ss = re.sub(r"\[\[(?:[^|\]]*\|)?([^\]]*)\]\]", r"\1", summ.group(1))
            wiki[norm(tt)] = re.sub(r"\s+", " ", re.sub(r"<[^>]+>|\{\{[^}]*\}\}", "", ss)).strip()
out = []
for i, (s, e, tid, name, tail) in enumerate(items, 1):
    name = html.unescape(re.sub(r"\s+", " ", name)).strip()
    ov = re.search(r'list-group-item-text">\s*<div[^>]*>(.*?)</div>', tail, re.S)
    tvdb_ov = re.sub(r"\s+", " ", html.unescape(re.sub(r"<[^>]+>", " ", ov.group(1)))).strip() if ov else ""
    out.append({"dvd_order": i, "season": int(s), "episode": int(e), "title": name,
                "tvdb_overview": tvdb_ov, "wiki_summary": wiki.get(norm(name), "")})
Path(here/"reference.json").write_text(json.dumps(out, indent=1, ensure_ascii=False) + "\n")
print(f"episodes={len(out)} wiki_matched={sum(1 for o in out if o['wiki_summary'])} tvdb_overview={sum(1 for o in out if o['tvdb_overview'])}")
