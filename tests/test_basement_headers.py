# SPDX-License-Identifier: MPL-2.0
"""Synthetic PZBY headers. No game assets are required for these tests."""
from pathlib import Path
from struct import pack
from tempfile import TemporaryDirectory
from unittest import TestCase

import _paths  # noqa: F401
from basement_headers import footprint


def ints(*values):
    return pack(f"<{len(values)}i", *values)


def lot(refs=(0, 1), *, buildings=1, level=1, rect=(9, 2, 5, 3)):
    data = (b"PZBY" + ints(0, 1) + b"tile\n" + ints(2, 1, 2, 2)
            + b"room1\n" + ints(0, 2, 2, 1, 4, 5, 6, 4, 3, 3, 1, 7, 4, 4)
            + b"room2\n" + ints(level, 1, *rect, 0)
            + ints(buildings, len(refs), *refs))
    start = len(data) + 16
    return data + pack("<QQ", start, start + 8) + ints(-1, 128, -1, 128)


class BasementHeaders(TestCase):
    def setUp(self):
        self.path = Path(self.enterContext(TemporaryDirectory())) / "example.pzby"

    def test_room_bounds_over_multiple_levels(self):
        for refs, expected in [((0, 1), (12, 6)), ((0,), (7, 6)), ((1,), (5, 3))]:
            with self.subTest(refs=refs):
                data = lot(refs)
                self.path.write_bytes(data)
                self.assertEqual(footprint(self.path), expected)
                self.assertEqual(self.path.read_bytes(), data)

    def test_missing_file_and_invalid_header(self):
        with self.assertRaises(ValueError):
            footprint(self.path)
        data = lot()
        bad = [b"LOTH" + data[4:], b"PZBY" + ints(1) + data[8:],
               data[:8] + ints(2**31 - 1) + data[12:], data[:12] + b"x" * 512,
               data[:12] + b"\xff\n" + data[17:], data + b"x" * 1048576]
        self.reject(bad)

    def test_invalid_rooms_and_buildings(self):
        self.reject([lot(buildings=0), lot(buildings=2), lot(()), lot((2,)),
                     lot((1, 1)), lot((-1,)), lot(level=2), lot(level=-1),
                     lot(rect=(-1, 0, 1, 1)), lot(rect=(15, 7, 3, 2)), lot(rect=(1, 0, 0, 1))])

    def test_truncated_metadata_and_invalid_chunk_offsets(self):
        data = lot()
        self.reject([data[:end] for end in (0, 8, 16, 40, 72, 92, 118, -31, -14, -9, -1)]
                    + [data[:-32] + pack("<Q", 0) + data[-24:],
                       data[:-24] + pack("<Q", len(data) + 4) + data[-16:]])

    def reject(self, cases):
        for i, data in enumerate(cases):
            with self.subTest(case=i):
                self.path.write_bytes(data)
                with self.assertRaises(ValueError):
                    footprint(self.path)
