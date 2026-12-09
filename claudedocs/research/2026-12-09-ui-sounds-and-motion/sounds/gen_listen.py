#!/usr/bin/env python3 -I
"""Writes listen.html (static, no script dependencies) from events.json and measurements.json."""
import html, json, os
HERE = os.path.dirname(os.path.abspath(__file__))
REL = "../../../../web/audio/sfx/"
ev = json.load(open(HERE + "/events.json"))["events"]
ms = {m["file"]: m for m in json.load(open(HERE + "/measurements.json"))["clips"]}
h = html.escape

def row(file, c, tag):
    m = ms[file]
    name = c["src"].rsplit("/", 1)[-1].split("#", 1)[0]
    meta = "%s  |  trim %.3f s + %.2f s%s  |  %.1f LUFS, %.1f dBTP, %d B" % (
        name, c["start"], c["dur"], ", reversed" if c["reverse"] else "", m["integrated_lufs"], m["true_peak_dbtp"], m["bytes"])
    return ('<div class="clip %s"><button type="button" onclick="play(this)">%s</button>'
            '<audio preload="none" controls src="%s%s"></audio>'
            '<div class="meta"><b>%s</b><br>%s<br><span class="why">%s</span></div></div>'
            % (tag, "Play" if tag == "pick" else "Play alt", REL, h(file), "Pick" if tag == "pick" else "Alternate",
               h(meta), h(c["reason"])))

out = ["""<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>KidsMedia UI sounds: listening sheet</title><style>
body{font:16px/1.4 -apple-system,system-ui,sans-serif;margin:0;padding:16px;background:#fffaf0;color:#222;max-width:900px}
h1{margin:.2em 0}h2{margin:1.4em 0 .2em;font-size:1.15em}.sub{color:#666;font-weight:400;font-size:.85em}
.clip{display:flex;flex-wrap:wrap;align-items:center;gap:10px;padding:8px 10px;border-radius:12px;margin:6px 0;background:#fff;border:2px solid #eee}
.clip.pick{border-color:#f5a623;background:#fff4de}
button{font:inherit;font-weight:700;padding:12px 18px;border:0;border-radius:999px;background:#ff7a59;color:#fff;min-width:96px}
.alternate button{background:#6c8cff}audio{height:32px}.meta{flex:1 1 260px;font-size:.82em;color:#444}.why{color:#777}
.top button{background:#2e9e6a}</style></head><body>
<h1>KidsMedia UI sounds</h1>
<p>One block per event. The orange row is the pick, the blue rows are alternates. Turn the volume to a normal tablet level first; every clip is matched to about -20 LUFS, so they should feel equally loud.
Short clips (a key typed, a tap) are meant to be heard many times in a row: tap one a few times quickly.</p>
<p class="top"><button type="button" onclick="playAll()">Play all picks in order</button></p>
"""]
for e in ev:
    out.append('<h2>%s <span class="sub">%s</span></h2>' % (h(e["label"]), h(e["event"])))
    out.append(row(e["file"], e["choice"], "pick"))
    for a in e["alternates"]:
        out.append(row(a["file"], a, "alternate"))
out.append("""<script>
function play(b){var a=b.parentNode.querySelector('audio');document.querySelectorAll('audio').forEach(function(x){x.pause()});a.currentTime=0;a.play();}
function playAll(){var l=[].slice.call(document.querySelectorAll('.pick audio')),i=0;
 (function next(){if(i>=l.length)return;var a=l[i++];a.currentTime=0;a.onended=function(){setTimeout(next,350)};a.play();})();}
</script></body></html>""")
open(HERE + "/listen.html", "w").write("\n".join(out))
print("rows:", sum(1 for _ in out))
