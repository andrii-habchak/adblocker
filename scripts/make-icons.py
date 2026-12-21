"""Draws the toolbar icons (red circle with a white bar) as PNGs, stdlib only."""
import struct, sys, zlib
from pathlib import Path

def png(size):
    rows = []
    c = (size - 1) / 2
    r = size / 2
    for y in range(size):
        row = bytearray([0])
        for x in range(size):
            # 4x4 supersampling for smooth edges
            inside = bar = 0
            for sy in range(4):
                for sx in range(4):
                    px, py = x + (sx + .5) / 4 - .5, y + (sy + .5) / 4 - .5
                    if (px - c) ** 2 + (py - c) ** 2 <= r * r:
                        inside += 1
                        if abs(py - c) <= size * .11 and abs(px - c) <= size * .30:
                            bar += 1
            a = inside / 16
            w = bar / max(inside, 1)
            rgb = [round(198 + (255 - 198) * w), round(40 + 215 * w), round(40 + 215 * w)]
            row += bytes(rgb + [round(255 * a)])
        rows.append(bytes(row))
    def chunk(t, d):
        return struct.pack('>I', len(d)) + t + d + struct.pack('>I', zlib.crc32(t + d) & 0xffffffff)
    return (b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', struct.pack('>IIBBBBB', size, size, 8, 6, 0, 0, 0))
            + chunk(b'IDAT', zlib.compress(b''.join(rows), 9)) + chunk(b'IEND', b''))

out = Path(sys.argv[1])
for s in (16, 32, 48, 128):
    (out / f'{s}.png').write_bytes(png(s))
