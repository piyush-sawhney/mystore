#!/usr/bin/env python3
"""Generate the PWA PNG icons with the standard library only.

The brand mark is the ₹ glyph in white on the deep slate-teal brand colour,
matching frontend/public/favicon.svg. Run from frontend/:

    python3 scripts/generate-icons.py

Writes public/icons/icon-192.png, icon-512.png, icon-maskable-512.png and
public/apple-touch-icon.png. Re-run after changing the mark or the brand colour.
"""

from __future__ import annotations

import math
import struct
import zlib
from collections.abc import Callable
from pathlib import Path

BRAND = (15, 92, 92, 255)  # #0f5c5c
WHITE = (255, 255, 255, 255)
CLEAR = (0, 0, 0, 0)

Color = tuple[int, int, int, int]


# ---------------------------------------------------------------------------
# Tiny SDF-style primitives in a 64 x 64 design space.
# ---------------------------------------------------------------------------
def rounded_rect(
    x: float, y: float, x0: float, y0: float, x1: float, y1: float, r: float
) -> bool:
    if x < x0 or x > x1 or y < y0 or y > y1:
        return False
    cx = min(max(x, x0 + r), x1 - r)
    cy = min(max(y, y0 + r), y1 - r)
    return (x - cx) ** 2 + (y - cy) ** 2 <= r * r


def capsule(
    x: float, y: float, ax: float, ay: float, bx: float, by: float, r: float
) -> bool:
    dx, dy = bx - ax, by - ay
    length = dx * dx + dy * dy
    if length == 0:
        return (x - ax) ** 2 + (y - ay) ** 2 <= r * r
    t = max(0.0, min(1.0, ((x - ax) * dx + (y - ay) * dy) / length))
    px, py = ax + t * dx, ay + t * dy
    return (x - px) ** 2 + (y - py) ** 2 <= r * r


def arc(
    x: float,
    y: float,
    cx: float,
    cy: float,
    radius: float,
    thickness: float,
    start: float,
    end: float,
) -> bool:
    dx, dy = x - cx, y - cy
    distance = math.hypot(dx, dy)
    if abs(distance - radius) > thickness / 2:
        return False
    angle = math.atan2(dy, dx)
    while angle < start:
        angle += 2 * math.pi
    return angle <= end


def glyph(x: float, y: float) -> bool:
    """A geometric ₹: two bars, a right bowl and a diagonal leg."""
    return (
        rounded_rect(x, y, 17, 14, 47, 19, 2.5)
        or rounded_rect(x, y, 17, 29, 39, 34, 2.5)
        or arc(x, y, 28, 24, 8, 5, -math.pi / 2, math.pi / 2)
        or capsule(x, y, 28, 33, 18, 51, 2.5)
    )


# ---------------------------------------------------------------------------
# PNG encoder + supersampled renderer.
# ---------------------------------------------------------------------------
def png_bytes(width: int, height: int, rows: list[bytes]) -> bytes:
    raw = b"".join(b"\x00" + row for row in rows)

    def chunk(tag: bytes, data: bytes) -> bytes:
        return (
            struct.pack(">I", len(data))
            + tag
            + data
            + struct.pack(">I", zlib.crc32(tag + data) & 0xFFFFFFFF)
        )

    header = struct.pack(">IIBBBBB", width, height, 8, 6, 0, 0, 0)
    return (
        b"\x89PNG\r\n\x1a\n"
        + chunk(b"IHDR", header)
        + chunk(b"IDAT", zlib.compress(raw, 9))
        + chunk(b"IEND", b"")
    )


def render(
    size: int,
    *,
    maskable: bool = False,
    background: Callable[[float, float], bool] | None = None,
) -> bytes:
    samples = 3 if size <= 256 else 2
    scale = size * samples / 64
    rows: list[bytes] = []
    for oy in range(size):
        row = bytearray()
        for ox in range(size):
            acc = [0, 0, 0, 0]
            for sy in range(samples):
                for sx in range(samples):
                    x = (ox * samples + sx + 0.5) / scale
                    y = (oy * samples + sy + 0.5) / scale
                    if maskable:
                        # Keep the mark inside the 80% maskable safe zone.
                        gx = (x - 32) / 0.75 + 32
                        gy = (y - 32) / 0.75 + 32
                        inside_background = True
                    else:
                        gx, gy = x, y
                        inside_background = (
                            background(x, y)
                            if background
                            else rounded_rect(x, y, 0.5, 0.5, 63.5, 63.5, 14)
                        )
                    if glyph(gx, gy):
                        color = WHITE
                    elif inside_background:
                        color = BRAND
                    else:
                        color = CLEAR
                    for index in range(4):
                        acc[index] += color[index]
            count = samples * samples
            row.extend(value // count for value in acc)
        rows.append(bytes(row))
    return png_bytes(size, size, rows)


def main() -> None:
    root = Path(__file__).resolve().parents[1]
    icons = root / "public" / "icons"
    icons.mkdir(parents=True, exist_ok=True)

    outputs = {
        icons / "icon-192.png": render(192),
        icons / "icon-512.png": render(512),
        icons / "icon-maskable-512.png": render(512, maskable=True),
        root / "public" / "apple-touch-icon.png": render(
            180, background=lambda x, y: True  # iOS applies its own mask
        ),
    }
    for path, payload in outputs.items():
        path.write_bytes(payload)
        print(f"wrote {path.relative_to(root)} ({len(payload)} bytes)")


if __name__ == "__main__":
    main()
