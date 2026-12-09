#!/usr/bin/env python3
"""@pocTriage spike: ink centroid of a glyph inside an element, from the element's own screenshot (stdlib plus ImageMagick `magick` to decode).

    python3 -I ink.py <element.png> <dpr> <dark|light> [threshold 0-255 [radius css px [diameter-box css px]]]

The PNG is an element screenshot from shot.mjs, so its centre is the element's centre. `dark` counts pixels darker than the threshold (a dark glyph
on a white or light face); `light` counts pixels lighter (a white glyph on a gradient). With a radius only pixels within it of the centre count (the
round button's face; the page behind its corners is not ink). Prints the ink centroid, its offset from the centre in css px (negative = left / up),
the ink bounds and the bounding-box centre offset (what the eye of a box-centring layout sees).
"""
import subprocess, sys
png, dpr, mode = sys.argv[1], float(sys.argv[2]), sys.argv[3]
thr = int(sys.argv[4]) if len(sys.argv) > 4 else 128
R = float(sys.argv[5]) if len(sys.argv) > 5 else 0
info = subprocess.run(["magick", "identify", "-format", "%w %h", png], capture_output=True, check=True).stdout.split()
W, H = int(info[0]), int(info[1])
raw = subprocess.run(["magick", png, "-colorspace", "Gray", "-depth", "8", "gray:-"], capture_output=True, check=True).stdout
sx = sy = n = 0
x0 = y0 = 10**9; x1 = y1 = -1
for i, v in enumerate(raw):
    x, y = i % W, i // W
    if R and (x + .5 - W / 2) ** 2 + (y + .5 - H / 2) ** 2 > (R * dpr) ** 2:
        continue
    if (v < thr) if mode == "dark" else (v > thr):
        sx += x + .5; sy += y + .5; n += 1
        x0 = min(x0, x); x1 = max(x1, x); y0 = min(y0, y); y1 = max(y1, y)
w, h = W / dpr, H / dpr
cx, cy = sx / n / dpr, sy / n / dpr
print(f"{png}: ink px={n} centroid=({cx:.2f},{cy:.2f}) offset=({cx - w / 2:+.2f},{cy - h / 2:+.2f}) css px; bounds=({x0 / dpr:.1f},{y0 / dpr:.1f})-({(x1 + 1) / dpr:.1f},{(y1 + 1) / dpr:.1f}) bbox={(x1 + 1 - x0) / dpr:.1f}x{(y1 + 1 - y0) / dpr:.1f} bbox-centre-offset=({(x0 + x1 + 1) / 2 / dpr - w / 2:+.2f},{(y0 + y1 + 1) / 2 / dpr - h / 2:+.2f})")
