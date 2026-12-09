#!/usr/bin/env python3
"""@pocTriage spike: ink bounds and ink centroid (y) of every top-row glyph from the element screenshots align.mjs saved, against the row's centre line (stdlib plus ImageMagick `magick` to decode).

    python3 -I align.py <outdir> <dpr>

For each state: the sort icon and the arrow (dark ink on the teal pill), the magnifying glass (dark ink on the white disc) and the Play triangle (yellow ink on the black notch). The ink is
found inside the glyph's own svg rect (from rects.json) grown by 4 css px. Centroids are in page css px; the common line is the sort control's centre. Prints a table; writes table.json.
"""
import json, subprocess, sys
out, dpr = sys.argv[1], float(sys.argv[2])
rects = json.load(open(out + '/rects.json'))
def ink(png, box, mode, thr, disc=0, host=None):
    W, H = map(int, subprocess.run(["magick", "identify", "-format", "%w %h", png], capture_output=True, check=True).stdout.split())
    raw = subprocess.run(["magick", png, "-colorspace", "Gray", "-depth", "8", "gray:-"], capture_output=True, check=True).stdout
    g = 4
    x0, x1 = int(max(0, (box['x'] - g) * dpr)), int(min(W, (box['x'] + box['w'] + g) * dpr))
    y0, y1 = int(max(0, (box['y'] - g) * dpr)), int(min(H, (box['y'] + box['h'] + g) * dpr))
    sy = sx = n = 0; ymin = 10**9; ymax = -1; xmin = 10**9; xmax = -1
    for y in range(y0, y1):
        row = raw[y * W:(y + 1) * W]
        for x in range(x0, x1):
            v = row[x]
            if disc and ((x + .5) / dpr - host['w'] / 2) ** 2 + ((y + .5) / dpr - host['h'] / 2) ** 2 > disc ** 2: continue   # inside the face only: the ring and the shadow outside it are not ink
            if (v < thr) if mode == 'dark' else (v > thr):
                sy += y + .5; sx += x + .5; n += 1; ymin = min(ymin, y); ymax = max(ymax, y); xmin = min(xmin, x); xmax = max(xmax, x)
    return None if not n else dict(cy=sy / n / dpr, cx=sx / n / dpr, top=ymin / dpr, bottom=(ymax + 1) / dpr, left=xmin / dpr, right=(xmax + 1) / dpr, px=n)
rows = []
for name, r in rects.items():
    line = r['line']
    def local(el, host):   # the svg rect in the host element's own pixels
        return dict(x=el['l'] - host['l'], y=el['t'] - host['t'], w=el['w'], h=el['h'])
    items = [('sort icon', f"{out}/{name}-sort.png", r['seg'], r['icon'], 'dark', 90), ('arrow', f"{out}/{name}-sort.png", r['seg'], r['arrow'], 'dark', 90),
             ('magnifier', f"{out}/{name}-search.png", r['search'], r['searchSvg'], 'dark', 110)]
    if r.get('play') and r.get('playSvg'): items.append(('play triangle', f"{out}/{name}-play.png", r['play'], r['playSvg'], 'light', 110))
    for gname, png, host, el, mode, thr in items:
        try: m = ink(png, local(el, host), mode, thr, 34 if gname == 'magnifier' else 0, host)
        except Exception as e: m = None
        if not m: continue
        page_cy = host['t'] + m['cy']
        ln = host['t'] + host['h'] / 2 if gname == 'play triangle' else line   # the Play triangle is centred on its own button, which is on the row line when the notch sits in the top row (iPad) and on the notch row under it on a phone in portrait
        rows.append(dict(state=name, glyph=gname, inkTop=round(host['t'] + m['top'], 2), inkBottom=round(host['t'] + m['bottom'], 2), centroidY=round(page_cy, 2), line=round(ln, 2), shift=round(ln - page_cy, 2)))
json.dump(rows, open(out + '/table.json', 'w'), indent=1)
print(f"{'state':14} {'glyph':14} {'inkTop':>7} {'inkBot':>7} {'centroid':>8} {'line':>6} {'shift':>6}")
for r in rows: print(f"{r['state']:14} {r['glyph']:14} {r['inkTop']:7.2f} {r['inkBottom']:7.2f} {r['centroidY']:8.2f} {r['line']:6.2f} {r['shift']:+6.2f}")
