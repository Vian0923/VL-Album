"""Print the data URL used by --grain in the album stylesheet."""
from base64 import b64encode
from random import Random
from struct import pack
from zlib import compress, crc32

SIZE = 96
rng = Random(739417)
pixels = bytearray()
for _ in range(SIZE):
    pixels.append(0)  # PNG scanline filter: none.
    for _ in range(SIZE):
        alpha = rng.randrange(10) if rng.randrange(5) < 3 else 0
        pixels.extend((84, 74, 58, alpha))

def chunk(kind, data):
    return pack(">I", len(data)) + kind + data + pack(">I", crc32(kind + data))

header = pack(">IIBBBBB", SIZE, SIZE, 8, 6, 0, 0, 0)
png = b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", header)
png += chunk(b"IDAT", compress(pixels, level=9)) + chunk(b"IEND", b"")
print("data:image/png;base64," + b64encode(png).decode("ascii"))
