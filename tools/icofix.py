#!/usr/bin/env python3
"""Rewrites an .ico so every size below 256 is stored as a plain bitmap (BMP/DIB) and only the
256 px one stays PNG. Windows' taskbar and Explorer can show a blank icon for small sizes kept
as PNG. Usage: python3 tools/icofix.py in.ico out.ico"""
import io, struct, sys
from PIL import Image

def dib(img):
    img = img.convert("RGBA")
    w, h = img.size
    px = img.tobytes("raw", "BGRA")
    rows = [px[y * w * 4:(y + 1) * w * 4] for y in range(h)][::-1]  # bottom-up
    mask_row = ((w + 31) // 32) * 4
    head = struct.pack("<IiiHHIIiiII", 40, w, h * 2, 1, 32, 0, w * h * 4 + mask_row * h, 0, 0, 0, 0)
    return head + b"".join(rows) + b"\0" * (mask_row * h)

def main(src, dst):
    b = open(src, "rb").read()
    n = struct.unpack("<HHH", b[:6])[2]
    out = []
    for i in range(n):
        w, h, cc, _, pl, bpp, size, off = struct.unpack("<BBBBHHII", b[6 + i * 16:22 + i * 16])
        data = b[off:off + size]
        real = w or 256
        if real < 256 and data[:4] == b"\x89PNG":
            data = dib(Image.open(io.BytesIO(data)))
        out.append((w, h, data))
    head = struct.pack("<HHH", 0, 1, len(out))
    off = 6 + 16 * len(out)
    dirs, blobs = b"", b""
    for w, h, data in out:
        dirs += struct.pack("<BBBBHHII", w, h, 0, 0, 1, 32, len(data), off + len(blobs))
        blobs += data
    open(dst, "wb").write(head + dirs + blobs)

if __name__ == "__main__":
    main(sys.argv[1], sys.argv[2])
