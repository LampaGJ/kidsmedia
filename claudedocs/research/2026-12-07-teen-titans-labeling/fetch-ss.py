#!/usr/bin/env python3
"""Capture step: fetch Springfield!Springfield fan transcripts for all 65 Teen Titans (2003) episodes.
Input: ss-index.html (captured index). Output: scripts-ss/sXXeYY.json {code, site_title, text, sha256}.
Resumable (skips existing). Progress: reports/.progress/fetch-ss.json"""
import hashlib, json, re, time, urllib.request, html
from pathlib import Path
HERE = Path(__file__).resolve().parent
OUT = HERE / "scripts-ss"; OUT.mkdir(exist_ok=True)
PROG = HERE / "reports/.progress"; PROG.mkdir(parents=True, exist_ok=True)
UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/17 Safari/605.1.15"
idx = (HERE / "ss-index.html").read_text()
eps = re.findall(r'episode=(s\d\de\d\d)" class="season-episode-title text-dark">([^<]*)<', idx)
for i, (code, title) in enumerate(eps, 1):
    f = OUT / f"{code}.json"
    if not f.exists():
        req = urllib.request.Request(f"https://www.springfieldspringfield.co.uk/view_episode_scripts.php?tv-show=teen-titans-2003&episode={code}", headers={"User-Agent": UA})
        h = urllib.request.urlopen(req, timeout=60).read().decode("utf-8", "replace")
        m = re.search(r'scrolling-script-container">(.*?)</div>', h, re.S)
        text = html.unescape(re.sub(r"<br\s*/?>", "\n", m.group(1))).strip() if m else ""
        text = re.sub(r"[ \t]+", " ", text)
        f.write_text(json.dumps({"code": code, "site_title": re.sub(r"^\d+\.\s*", "", html.unescape(title)), "text": text,
                                  "sha256": hashlib.sha256(text.encode()).hexdigest()}, indent=1))
        time.sleep(1.0)
    (PROG / "fetch-ss.json").write_text(json.dumps({"job": "fetch-ss", "done": i, "total": len(eps)}))
print("complete", len(list(OUT.glob("*.json"))), "/", len(eps))
