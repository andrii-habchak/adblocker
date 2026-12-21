"""Draws the toolbar icons as PNGs, stdlib only: a red octagon with a white rim and "AD"."""
import math, struct, sys, zlib
from pathlib import Path

RED, WHITE = (211, 47, 47), (255, 255, 255)
SQRT2 = math.sqrt(2)

def octagon(x, y, h):
    x, y = abs(x - .5), abs(y - .5)
    return x <= h and y <= h and x + y <= h * SQRT2 * .97

def seg(px, py, ax, ay, bx, by):
    dx, dy = bx - ax, by - ay
    t = max(0, min(1, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy)))
    return math.hypot(px - ax - t * dx, py - ay - t * dy)

W = .085  # letter stroke width
SEGMENTS = [
    (.20, .675, .335, .325), (.335, .325, .47, .675), (.25, .56, .42, .56),  # A
    (.55, .325, .55, .675), (.55, .325, .62, .325), (.55, .675, .62, .675),   # D stem and bars
]

def letters(x, y):
    if any(seg(x, y, *s) <= W / 2 for s in SEGMENTS):
        return True
    # D bowl: right half of a ring
    return x >= .62 and abs(math.hypot(x - .62, y - .5) - .175) <= W / 2

def color(x, y):
    if not octagon(x, y, .48):
        return None
    if not octagon(x, y, .43):
        return WHITE
    return WHITE if letters(x, y) else RED

def png(size, ss=6):
    rows = []
    for py in range(size):
        row = bytearray([0])
        for px in range(size):
            acc, n = [0, 0, 0], 0
            for sy in range(ss):
                for sx in range(ss):
                    c = color((px + (sx + .5) / ss) / size, (py + (sy + .5) / ss) / size)
                    if c:
                        n += 1
                        for i in range(3):
                            acc[i] += c[i]
            rgb = [round(a / n) for a in acc] if n else [0, 0, 0]
            row += bytes(rgb + [round(255 * n / ss / ss)])
        rows.append(bytes(row))
    def chunk(t, d):
        return struct.pack('>I', len(d)) + t + d + struct.pack('>I', zlib.crc32(t + d) & 0xffffffff)
    return (b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', struct.pack('>IIBBBBB', size, size, 8, 6, 0, 0, 0))
            + chunk(b'IDAT', zlib.compress(b''.join(rows), 9)) + chunk(b'IEND', b''))

out = Path(sys.argv[1])
for s in (16, 32, 48, 128):
    (out / f'{s}.png').write_bytes(png(s))
