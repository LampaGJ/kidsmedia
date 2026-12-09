"""Assemble demo.html from demo.template.html and motion.css (so the proof page runs the very CSS the spec ships).

Two transforms, both deterministic:
 1. every ':active' in motion.css becomes ':is(:active, .is-pressed)', so a Replay button can hold a pressed state;
 2. the @media (prefers-reduced-motion: reduce) block is mirrored under ':root[data-rm]', so the page can preview reduced
    motion without the OS setting (the real media query stays in too, so the OS setting works as well).
Run: python3 -I build-demo.py   (reads and writes next to itself)
"""
import re, pathlib
here = pathlib.Path(__file__).resolve().parent
css = (here / "motion.css").read_text()
tpl = (here / "demo.template.html").read_text()

m = re.search(r"@media \(prefers-reduced-motion: reduce\) \{", css)
start = m.end(); depth = 1; i = start
while depth:
    c = css[i]; depth += (c == "{") - (c == "}"); i += 1
block = css[start:i - 1]
mirror = []
for sel, body in re.findall(r"([^{}]+)\{([^{}]*)\}", block):
    parts = [p.strip() for p in sel.split(",")]
    out = [(":root[data-rm]" + p[len(":root"):]) if p.startswith(":root") else (":root[data-rm] " + p) for p in parts]
    mirror.append(",\n".join(out) + " {" + body + "}")
full = css + "\n/* demo only: the reduced-motion block above, mirrored under :root[data-rm] for the preview checkbox */\n" + "\n".join(mirror) + "\n"
full = full.replace(":active", ":is(:active, .is-pressed)")
assert "/*@@MOTION@@*/" in tpl
(here / "demo.html").write_text(tpl.replace("/*@@MOTION@@*/", full))
print("demo.html written;", len(mirror), "reduced rules mirrored")
