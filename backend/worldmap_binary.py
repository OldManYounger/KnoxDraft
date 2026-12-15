# SPDX-License-Identifier: MPL-2.0
"""Write Alder Rest's single-cell B42 in-game map in IGMB v2 format."""

from pathlib import Path
from struct import pack


def write_binary(scene, path: Path) -> None:
    """Emit the road, parking area and cabin as cell-local rectangle polygons."""
    features = (
        ((0, scene.road_y, 256, scene.road_width), "highway", "primary"),
        (scene.parking, "highway", "service"),
        (scene.house, "building", "yes"),
    )
    if scene.cx == -1:
        raise ValueError("IGMB reserves cell X = -1 for an empty cell")

    # The binary grid is 256 squares, independent of legacy XML partitions.
    # The map dimensions count records. Each record has absolute cell indices.
    strings = ("Polygon", "highway", "primary", "service", "building", "yes")
    data = bytearray(pack("<4s5i", b"IGMB", 2, 256, 1, 1, len(strings)))
    for text in strings:
        raw = text.encode("utf-8")
        data += pack("<h", len(raw)) + raw
    data += pack("<iii", scene.cx, scene.cy, len(features))
    for (x, y, w, h), key, value in features:
        if not (0 <= x < x + w <= 256 and 0 <= y < y + h <= 256):
            raise ValueError(f"{key}={value} must fit inside the map cell")
        # One four-point exterior ring, followed by one indexed property.
        data += pack("<hBh", strings.index("Polygon"), 1, 4)
        data += pack("<8h", x, y, x + w, y, x + w, y + h, x, y + h)
        data += pack("<Bhh", 1, strings.index(key), strings.index(value))
    path.write_bytes(data)
