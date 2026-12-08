# @pocTriage: spike. Reads a screenshot and measures whether the 2 px ring around each search-result row is drawn all the way round.
# Not a data step: no ingest, no output files, no network. Run with a Python that has Pillow: python3.14 -I tools/check-ring.py <png> --expect after|before
"""Pixel check for the search-result rows (issue #21).

A row is a rounded rectangle filled with #2c1a6b and ringed by a 2 px translucent white line. When the ring is painted OUTSIDE
the row and the row sits in a scroller whose edge equals the row's edge, the scroller clips the ring (and the shadow) along the
sides and the top. This script finds each row in a screenshot, then samples the 21 px band (about 7 CSS px at 3x) across each edge along its straight
part (corner arcs excluded) and asks, at every sample, whether the band holds a line lighter than both the fill and the
background beyond it. It prints the share of samples with a ring for the top, left, right and bottom edges of each row.

  --expect after   every edge of every measured row must have a ring in at least 98% of the samples (exit 0, else 1)
  --expect before  the left and right edges of every row, and the top edge of the first row, must have a ring in at most 5% of the samples (the clipped look); exit 0 if so
  --dpr N          screenshot pixels per CSS pixel (default 3)
"""
import argparse
import json
import os
import sys
import time

from PIL import Image

FILL = (44, 26, 107)          # .hit background #2c1a6b
TOL = 6


def progress(done, total, **extra):
    """Heartbeat for the pollable-progress contract: reports/.progress/check-ring.json (latest) and .jsonl (history)."""
    d = os.path.join('reports', '.progress')
    os.makedirs(d, exist_ok=True)
    rec = dict(job='check-ring', done=done, total=total, ts=int(time.time()), **extra)
    with open(os.path.join(d, 'check-ring.json'), 'w') as f:
        json.dump(rec, f)
    with open(os.path.join(d, 'check-ring.jsonl'), 'a') as f:
        f.write(json.dumps(rec) + '\n')


def lum(p):
    return 0.299 * p[0] + 0.587 * p[1] + 0.114 * p[2]


def near_fill(p, tol=TOL):
    return all(abs(a - b) <= tol for a, b in zip(p, FILL))


def find_rows(img):
    """Row y-ranges: bands where a wide share of the right 55% of the picture is the fill colour."""
    w, h = img.size
    px = img.load()
    x0, x1 = int(w * 0.45), int(w * 0.9)
    hits = []
    for y in range(h):
        if y % 400 == 0:
            progress(y, h)
        n = sum(1 for x in range(x0, x1, 3) if near_fill(px[x, y], 16))      # loose: the search bar's shadow dims the first row's top
        hits.append(n / ((x1 - x0) / 3) > 0.35)
    rows, start, gap = [], None, 0
    for y, ok in enumerate(hits):
        if ok:
            if start is None:
                start = y
            gap = 0
        elif start is not None:
            gap += 1
            if gap > 12:
                rows.append((start, y - gap))
                start = None
    if start is not None:
        rows.append((start, h - 1))
    return [r for r in rows if r[1] - r[0] > 120]          # a row is at least 40 CSS px tall


def edge_x(img, y, from_left):
    w = img.size[0]
    px = img.load()
    rng = range(0, w) if from_left else range(w - 1, -1, -1)
    for x in rng:
        if near_fill(px[x, y]):
            return x
    return None


RING_IN = (82, 67, 134)       # rgba(255,255,255,.18) over the fill: what an inset ring looks like


def ring_in_band(px, pts, d):
    """pts: the 21 sample points along the normal at one position (inside -> outside). A ring is present when either
    (a) 3 or more consecutive points have the colour of the 2 px ring over the fill (an inset ring), or
    (b) a point is lighter than the points 4 px to either side of it by more than 8 levels (an outer ring over a darker background).
    A clipped edge is a plain step from the fill to what lies beyond: neither. (a) does not depend on what shows through the gap
    between two rows, which can be a bright poster."""
    run = 0
    for p in pts:
        run = run + 1 if all(abs(a - b) <= 12 for a, b in zip(px[p], RING_IN)) else 0
        if run >= 3:
            return True
    ls = [lum(px[p]) for p in pts]
    return any(ls[i] - max(ls[i - 4], ls[i + 4]) > 8 for i in range(4, len(ls) - 4))


def measure(img, row, dpr):
    px = img.load()
    y0, y1 = row
    ymid = (y0 + y1) // 2
    xl, xr = edge_x(img, ymid, True), edge_x(img, ymid, False)
    if xl is None or xr is None:
        return None
    corner = int(36 * dpr)                                 # a corner arc is 28 CSS px: stay clear of it
    out = {}
    # left and right edges: walk down the straight part
    for name, xb, sign in (('left', xl, -1), ('right', xr, 1)):
        n = ok = 0
        for y in range(y0 + corner, y1 - corner, 3):
            pts = [(xb - sign * 10 + sign * i, y) for i in range(0, 21)]          # inside -> outside
            pts = [(min(max(x, 0), img.size[0] - 1), yy) for x, yy in pts]
            n += 1
            ok += ring_in_band(px, pts, 5)
        out[name] = ok / n if n else 0
    for name, yb, sign in (('top', y0, -1), ('bottom', y1, 1)):
        n = ok = 0
        for x in range(xl + corner, xr - corner, 3):
            pts = [(x, yb - sign * 10 + sign * i) for i in range(0, 21)]
            pts = [(xx, min(max(y, 0), img.size[1] - 1)) for xx, y in pts]
            n += 1
            ok += ring_in_band(px, pts, 5)
        out[name] = ok / n if n else 0
    out['box'] = (xl, y0, xr, y1)
    return out


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('png')
    ap.add_argument('--expect', choices=['after', 'before'], required=True)
    ap.add_argument('--dpr', type=float, default=3)
    ap.add_argument('--rows', type=int, default=2, help='how many rows (from the top) to measure')
    a = ap.parse_args()
    img = Image.open(a.png).convert('RGB')
    rows = find_rows(img)[: a.rows]
    if not rows:
        print('FAIL: no search rows found in', a.png)
        return 2
    bad = 0
    for i, r in enumerate(rows):
        m = measure(img, r, a.dpr)
        if m is None:
            print('row', i, 'FAIL: edges not found')
            bad += 1
            continue
        print('row %d box=%s  top %.0f%%  left %.0f%%  right %.0f%%  bottom %.0f%%' % (i, m['box'], m['top'] * 100, m['left'] * 100, m['right'] * 100, m['bottom'] * 100))
        if a.expect == 'after':
            bad += sum(1 for k in ('top', 'left', 'right', 'bottom') if m[k] < 0.98)
        else:
            bad += sum(1 for k in ('left', 'right') if m[k] > 0.05) + (1 if i == 0 and m['top'] > 0.05 else 0)
    progress(1, 1, expect=a.expect, bad=bad)
    print('expect', a.expect, '->', 'PASS' if bad == 0 else 'FAIL (%d edges off)' % bad)
    return 0 if bad == 0 else 1


if __name__ == '__main__':
    sys.exit(main())
