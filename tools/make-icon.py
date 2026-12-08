#!/usr/bin/env python3
"""Render web/apple-touch-icon.png (180x180, full-bleed gradient + play triangle). Stdlib only.

@pocTriage: one-off asset generator, output committed; rerun gives identical bytes.
"""
import struct
import sys
import zlib

N, SS = 180, 3  # size, supersampling


def px(x, y):
    t = (x + y) / (2 * N)
    r, g, b = (255 + (138 - 255) * t, 122 + (92 - 122) * t, 89 + (255 - 89) * t)
    # triangle (12,9)-(24,16)-(12,23) in a 32-unit box, nudged right for optical centre
    u, v = x / N * 32 - 0.6, y / N * 32
    if 12 <= u <= 24 and abs(v - 16) <= 7 * (24 - u) / 12:
        r = g = b = 255
    return r, g, b


rows = []
for y in range(N):
    row = bytearray([0])
    for x in range(N):
        acc = [0, 0, 0]
        for sy in range(SS):
            for sx in range(SS):
                c = px(x + (sx + .5) / SS, y + (sy + .5) / SS)
                for i in range(3):
                    acc[i] += c[i]
        row += bytes(int(a / SS / SS) for a in acc)
    rows.append(bytes(row))


def chunk(tag, data):
    return struct.pack(">I", len(data)) + tag + data + struct.pack(">I", zlib.crc32(tag + data) & 0xffffffff)


png = b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", N, N, 8, 2, 0, 0, 0)) + \
    chunk(b"IDAT", zlib.compress(b"".join(rows), 9)) + chunk(b"IEND", b"")
open(sys.argv[1] if len(sys.argv) > 1 else "web/apple-touch-icon.png", "wb").write(png)
