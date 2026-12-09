#!/usr/bin/env python3
"""@pocTriage spike: ink bounds of the two glyphs of the closed sort control on each side of its divider, from the element's own screenshot (stdlib plus ImageMagick `magick`).

    python3 -I gaps.py <sortseg.png> <dpr> <bar-left-css-px> <bar-right-css-px>

Dark ink (gray below 90 of 255) left of the divider is the icon, right of it the arrow; prints each glyph's ink x-range in css px (from the element's left edge) and the
gap from each glyph's ink to the divider, so equal left and right gaps can be read off. The divider's own x range comes from the DOM rect (getBoundingClientRect).
"""
import subprocess, sys
png, dpr, bl, br = sys.argv[1], float(sys.argv[2]), float(sys.argv[3]), float(sys.argv[4])
W, H = map(int, subprocess.run(["magick", "identify", "-format", "%w %h", png], capture_output=True, check=True).stdout.split())
raw = subprocess.run(["magick", png, "-colorspace", "Gray", "-depth", "8", "gray:-"], capture_output=True, check=True).stdout
def bounds(x_lo, x_hi):
    xs = [i % W for i, v in enumerate(raw) if v < 90 and x_lo <= (i % W) < x_hi and 0.3 * H < i // W < 0.7 * H + 0]
    return (min(xs) / dpr, (max(xs) + 1) / dpr) if xs else None
# rows: the middle band only, so the rounded ends of the pill never count
mid = lambda i: 0.25 * H < i // W < 0.75 * H
def b2(x_lo, x_hi):
    xs = [i % W for i, v in enumerate(raw) if v < 90 and mid(i) and x_lo <= (i % W) < x_hi]
    return (min(xs) / dpr, (max(xs) + 1) / dpr) if xs else None
L = b2(int(6 * dpr), int(bl * dpr)); R = b2(int(br * dpr), int((W / dpr - 6) * dpr))
print(f"{png}: width {W/dpr:.1f} px; icon ink x {L[0]:.1f}..{L[1]:.1f}; arrow ink x {R[0]:.1f}..{R[1]:.1f}; divider {bl:.1f}..{br:.1f}")
print(f"gap icon-ink to divider {bl - L[1]:.2f}; gap divider to arrow-ink {R[0] - br:.2f}; outer gap left {L[0]:.2f}; outer gap right {W/dpr - R[1]:.2f}")
