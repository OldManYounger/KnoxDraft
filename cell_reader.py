# SPDX-License-Identifier: MPL-2.0
"""Independent structural reader for B42 native 256-square map cells.

Positions use local square coordinates, except for heat, which uses local
chunk coordinates. The header can describe buildings spanning adjacent cells.
Reading here does not require a game install or execute Lua from the mod.
"""

from dataclasses import dataclass
from pathlib import Path
from struct import Struct, unpack_from


@dataclass(slots=True)
class Room:
    name: str
    z: int
    rects: list[tuple[int, int, int, int]]
    objects: list[tuple[int, int, int]]


@dataclass(slots=True)
class Cell:
    min_z: int
    max_z: int
    palette: list[str]
    rooms: list[Room]
    buildings: list[list[int]]
    heat: dict[tuple[int, int], int]
    flags: dict[tuple[int, int], int]
    tiles: dict[tuple[int, int, int], list[str]]


_INT = Struct("<i")
_RECORD = Struct("<ii")
_OFFSETS = Struct("<1024Q")


class _Reader:
    def __init__(self, path: Path):
        self.name = path.name
        self.data = path.read_bytes()
        self.pos = 0

    def error(self, reason: str) -> ValueError:
        return ValueError(f"{self.name} at byte {self.pos}: {reason}")

    def take(self, size: int) -> bytes:
        start = self.pos
        if start + size > len(self.data):
            raise self.error(f"truncated field, expected {size} bytes")
        self.pos += size
        return self.data[start:self.pos]

    def number(self) -> int:
        return _INT.unpack(self.take(4))[0]

    def count(self, field: str, min_bytes: int) -> int:
        value = self.number()
        if not 0 <= value <= (len(self.data) - self.pos) // min_bytes:
            raise self.error(f"invalid {field} count {value}")
        return value

    def line(self) -> str:
        end = self.data.find(b"\n", self.pos)
        if end == -1:
            raise self.error("unterminated name")
        try:
            value = self.data[self.pos:end].decode("utf-8")
        except UnicodeDecodeError as exc:
            raise self.error("invalid UTF-8 name") from exc
        if not value or "\0" in value or "\r" in value:
            raise self.error("invalid name")
        self.pos = end + 1
        return value

    def signature(self, magic: bytes) -> None:
        if self.take(4) != magic or self.number() != 1:
            raise self.error(f"expected {magic.decode()} version 1")

    def finish(self) -> None:
        if self.pos != len(self.data):
            raise self.error(f"{len(self.data) - self.pos} trailing bytes")


def _header(reader: _Reader) -> Cell:
    reader.signature(b"LOTH")
    palette = [reader.line() for _ in range(reader.count("tile", 2))]
    if (reader.number(), reader.number()) != (8, 8):
        raise reader.error("expected 8 by 8 chunks")
    low, high = reader.number(), reader.number()
    if not -32 <= low <= high <= 31:
        raise reader.error(f"invalid level range {low} through {high}")
    rooms = []
    for _ in range(reader.count("room", 14)):
        name, z = reader.line(), reader.number()
        # Adjacent sections of the same building can extend beyond the cell
        # and beyond the range of floors physically stored in this lotpack.
        if not -32 <= z <= 31:
            raise reader.error(f"invalid room level {z}")
        rects = []
        for _ in range(reader.count("rectangle", 16)):
            x, y, w, h = (reader.number() for _ in range(4))
            if w <= 0 or h <= 0:
                raise reader.error(f"invalid rectangle for room {name!r}")
            rects.append((x, y, w, h))
        if not rects:
            raise reader.error(f"missing rectangles for room {name!r}")
        objects = [(reader.number(), reader.number(), reader.number())
                   for _ in range(reader.count("meta object", 12))]
        rooms.append(Room(name, z, rects, objects))

    buildings = []
    for _ in range(reader.count("building", 4)):
        ids = [reader.number() for _ in range(reader.count("building room", 4))]
        if not ids or any(i < 0 or i >= len(rooms) for i in ids):
            raise reader.error("missing or invalid building room reference")
        buildings.append(ids)
    heat = {divmod(i, 32): b for i, b in enumerate(reader.take(1024))}
    reader.finish()
    return Cell(low, high, palette, rooms, buildings, heat, {}, {})


def _lots(reader: _Reader, cell: Cell) -> None:
    reader.signature(b"LOTP")
    if reader.number() != 1024:
        raise reader.error("expected 1024 chunks")
    offsets = _OFFSETS.unpack(reader.take(_OFFSETS.size))
    data = reader.data
    capacity = (cell.max_z - cell.min_z + 1) * 64
    for index, start in enumerate(offsets):
        # LOTP uses column-major order for both chunks and squares.
        cx, cy = divmod(index, 32)
        end = offsets[index + 1] if index < 1023 else len(data)
        if start != reader.pos or not start < end <= len(data) or end % 4:
            raise reader.error(f"invalid offsets for chunk {cx},{cy}")
        square = 0
        while square < capacity:
            if reader.pos + 8 > end:
                raise reader.error(f"truncated chunk {cx},{cy}")
            count, item = _RECORD.unpack_from(data, reader.pos)
            reader.pos += 8
            if count == -1:
                if not 0 < item <= capacity - square:
                    raise reader.error(f"invalid empty run of {item} squares")
                square += item
                continue
            # Some exporters supply a room index. Vanilla often stores -1
            # even for interior squares and uses the header rectangles.
            if not -1 <= item < len(cell.rooms):
                raise reader.error(f"unknown room index {item}")
            n = count - 1
            if n < 1 or reader.pos + n * 4 > end:
                raise reader.error(f"invalid tile count {n}")
            stack = []
            for tile_id in unpack_from(f"<{n}i", data, reader.pos):
                if not 0 <= tile_id < len(cell.palette):
                    raise reader.error(f"unknown tile index {tile_id}")
                stack.append(cell.palette[tile_id])
            reader.pos += n * 4
            floor, offset = divmod(square, 64)
            x, y = divmod(offset, 8)
            cell.tiles[cx * 8 + x, cy * 8 + y, floor + cell.min_z] = stack
            square += 1
        if reader.pos != end:
            raise reader.error(f"unexpected extra records in chunk {cx},{cy}")
    reader.finish()


def _collision(reader: _Reader, cell: Cell) -> None:
    # Unlike LOTP, chunkdata has a big-endian short and row-major order.
    if reader.take(2) != b"\x00\x01":
        raise reader.error("expected chunkdata version 1")
    uniform = {0: 0, 1: 1, 3: 8, 4: 16, 5: 32}
    for index in range(1024):
        cy, cx = divmod(index, 32)
        tag = reader.take(1)[0]
        if tag == 2:
            bits = reader.take(64)
            if any(b & 0xC0 for b in bits):
                raise reader.error(f"unknown square flags in chunk {cx},{cy}")
        elif tag in uniform:
            bits = bytes([uniform[tag]]) * 64
        else:
            raise reader.error(f"unknown chunk type {tag} in chunk {cx},{cy}")
        for offset, value in enumerate(bits):
            y, x = divmod(offset, 8)
            cell.flags[cx * 8 + x, cy * 8 + y] = value
    reader.finish()


def read_cell(folder: Path, x: int, y: int) -> Cell:
    """Read all three files, raising ValueError for inconsistent data."""
    folder = Path(folder)
    key = f"{x}_{y}"
    cell = _header(_Reader(folder / f"{key}.lotheader"))
    _lots(_Reader(folder / f"world_{key}.lotpack"), cell)
    _collision(_Reader(folder / f"chunkdata_{key}.bin"), cell)
    return cell
