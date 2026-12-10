#!/usr/bin/env python3
"""Render the home-screen icons (full-bleed gradient + play triangle) into web/. Stdlib only.

@pocTriage: one-off asset generator, output committed; rerun gives identical bytes.

    python3 -I tools/make-icon.py [OUTDIR]     default web/

Writes apple-touch-icon.png (180), icon-192.png, icon-512.png and icon-maskable-512.png. The maskable icon
keeps the triangle inside the PWA safe zone (a circle of radius 40% of the side, so the central 80%; asserted below) so any mask
shape leaves it whole. The triangle is placed by its centroid, see TRI_DX.
"""
import math
import os
import struct
import sys
import zlib


# The play triangle, in a 32-unit box. Its base is on the left, so its centre of mass (the centroid, one third of the way from the base) sits left of the
# middle of its bounding box. v5.3 (#34): bigger (TRI_S times the old 12 x 14), and placed by its CENTROID, which sits TRI_DX units left of the icon centre
# (the owner: the heavy base end felt too centred, so the whole shape moves left). Before #34: centroid 0.6 right of centre, bounding box 2.6 right.
# v5.44.0 (#78, the owner, 2026-12-10: every play icon "shifted by 20% of its own width and generally increased in size"): TRI_GROW makes the triangle 15% bigger, and TRI_SHIFT moves it a further 20% of its OWN width
# left of where #34 put it. Same rule as the in-app icon (web/lib.js PLAY_SHIFT, PLAY_GROW).
TRI_GROW = 1.15
TRI_SHIFT = 0.2
TRI_S = 1.3 * TRI_GROW
TRI_W, TRI_H = 12 * TRI_S, 14 * TRI_S
TRI_DX = -0.8 - TRI_SHIFT * TRI_W
TRI_CX = 16 + TRI_DX                                   # the centroid's x
TRI_BASE, TRI_TIP = TRI_CX - TRI_W / 3, TRI_CX + 2 * TRI_W / 3


def vertices():
    return [(TRI_BASE, 16 - TRI_H / 2), (TRI_TIP, 16), (TRI_BASE, 16 + TRI_H / 2)]


def render(n, ss, tri_scale):
    def px(x, y):
        t = (x + y) / (2 * n)
        r, g, b = (255 + (138 - 255) * t, 122 + (92 - 122) * t, 89 + (255 - 89) * t)
        u = (x / n * 32 - 16) / tri_scale + 16
        v = (y / n * 32 - 16) / tri_scale + 16
        if TRI_BASE <= u <= TRI_TIP and abs(v - 16) <= (TRI_H / 2) * (TRI_TIP - u) / TRI_W:
            r = g = b = 255
        return r, g, b

    rows = []
    for y in range(n):
        row = bytearray([0])
        for x in range(n):
            acc = [0, 0, 0]
            for sy in range(ss):
                for sx in range(ss):
                    c = px(x + (sx + .5) / ss, y + (sy + .5) / ss)
                    for i in range(3):
                        acc[i] += c[i]
            row += bytes(int(a / ss / ss) for a in acc)
        rows.append(bytes(row))

    def chunk(tag, data):
        return struct.pack(">I", len(data)) + tag + data + struct.pack(">I", zlib.crc32(tag + data) & 0xffffffff)

    return b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", n, n, 8, 2, 0, 0, 0)) + \
        chunk(b"IDAT", zlib.compress(b"".join(rows), 9)) + chunk(b"IEND", b"")


out = sys.argv[1] if len(sys.argv) > 1 else "web"
# the maskable safe zone is a circle of 40% of the side around the centre (12.8 of 32 units); the triangle, scaled by the icon's tri_scale, stays inside it
for vx, vy in vertices():
    assert math.hypot((vx - 16) * 0.66, (vy - 16) * 0.66) <= 12.8, "maskable triangle leaves the safe zone"
for name, n, ss, scale in (("apple-touch-icon.png", 180, 3, 1.0), ("icon-192.png", 192, 3, 1.0),
                           ("icon-512.png", 512, 2, 1.0), ("icon-maskable-512.png", 512, 2, 0.66)):
    with open(os.path.join(out, name), "wb") as f:
        f.write(render(n, ss, scale))
    print("wrote", name, n)
