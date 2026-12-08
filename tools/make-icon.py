#!/usr/bin/env python3
"""Render the home-screen icons (full-bleed gradient + play triangle) into web/. Stdlib only.

@pocTriage: one-off asset generator, output committed; rerun gives identical bytes.

    python3 -I tools/make-icon.py [OUTDIR]     default web/

Writes apple-touch-icon.png (180), icon-192.png, icon-512.png and icon-maskable-512.png. The maskable icon
keeps the triangle inside the central 60% (the PWA safe zone is a circle of 40% of the side) so any mask
shape leaves it whole; the other icons keep the original proportions.
"""
import os
import struct
import sys
import zlib


def render(n, ss, tri_scale):
    def px(x, y):
        t = (x + y) / (2 * n)
        r, g, b = (255 + (138 - 255) * t, 122 + (92 - 122) * t, 89 + (255 - 89) * t)
        # triangle (12,9)-(24,16)-(12,23) in a 32-unit box scaled about the centre, nudged right for optical centre
        u = (x / n * 32 - 16) / tri_scale + 16 - 0.6
        v = (y / n * 32 - 16) / tri_scale + 16
        if 12 <= u <= 24 and abs(v - 16) <= 7 * (24 - u) / 12:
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
for name, n, ss, scale in (("apple-touch-icon.png", 180, 3, 1.0), ("icon-192.png", 192, 3, 1.0),
                           ("icon-512.png", 512, 2, 1.0), ("icon-maskable-512.png", 512, 2, 0.66)):
    with open(os.path.join(out, name), "wb") as f:
        f.write(render(n, ss, scale))
    print("wrote", name, n)
