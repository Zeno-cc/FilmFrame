#!/usr/bin/env python3
"""Insert a single-tag Exif APP1 segment (Orientation) right after SOI.

Usage: exif_tag.py <src.jpg> <out.jpg> <orientation>
"""
import pathlib
import struct
import sys


def exif_app1(orientation: int) -> bytes:
    # TIFF header, little-endian, IFD0 at offset 8 (relative to the TIFF header).
    tiff = b"II" + struct.pack("<H", 42) + struct.pack("<I", 8)
    # One IFD entry: tag 0x0112 SHORT count 1 value <orientation>.
    entry = struct.pack("<HHI", 0x0112, 3, 1) + struct.pack("<H", orientation) + b"\x00\x00"
    ifd = struct.pack("<H", 1) + entry + struct.pack("<I", 0)
    payload = b"Exif\x00\x00" + tiff + ifd
    return b"\xff\xe1" + struct.pack(">H", len(payload) + 2) + payload


def parse_orientation(data: bytes) -> int | None:
    """Independent re-parse of the first APP1 segment to verify the write."""
    i = 2
    while i + 4 <= len(data):
        if data[i] != 0xFF:
            return None
        marker = data[i + 1]
        if marker == 0xDA:  # start of scan
            return None
        length = struct.unpack(">H", data[i + 2:i + 4])[0]
        segment = data[i + 4:i + 2 + length]
        i += 2 + length
        if marker == 0xE1 and segment.startswith(b"Exif\x00\x00"):
            tiff = segment[6:]
            endian = "<" if tiff[:2] == b"II" else ">"
            ifd_offset = struct.unpack(endian + "I", tiff[4:8])[0]
            count = struct.unpack(endian + "H", tiff[ifd_offset:ifd_offset + 2])[0]
            for n in range(count):
                base = ifd_offset + 2 + n * 12
                tag, typ, cnt = struct.unpack(endian + "HHI", tiff[base:base + 8])
                if tag == 0x0112 and typ == 3 and cnt == 1:
                    return struct.unpack(endian + "H", tiff[base + 8:base + 10])[0]
    return None


def main() -> int:
    src, out, orientation = sys.argv[1], sys.argv[2], int(sys.argv[3])
    data = pathlib.Path(src).read_bytes()
    if data[:2] != b"\xff\xd8":
        print("not a JPEG", file=sys.stderr)
        return 1
    result = data[:2] + exif_app1(orientation) + data[2:]
    pathlib.Path(out).write_bytes(result)
    print(f"wrote {out}: orientation={parse_orientation(result)} bytes={len(result)}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
