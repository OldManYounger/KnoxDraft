# SPDX-License-Identifier: MPL-2.0
"""Read the dimensions B42 uses to decide whether a basement lot fits a zone."""

from os import fstat
from pathlib import Path


def footprint(path: Path) -> tuple[int, int]:
    """Return the single building's room bounds, excluding extra wall strips.

    Only reads PZBY v0 headers and chunk offsets. Access decorations without a
    building use their Lua dimensions and should not be passed to this reader.
    """
    try:
        if not path.is_file():
            raise ValueError("Missing basement lot")
        with path.open("rb") as stream:
            size = fstat(stream.fileno()).st_size
            if not 0 < size <= 1024 * 1024:
                raise ValueError("Invalid basement lot size")

            def number(minimum=0, maximum=4096):
                raw = stream.read(4)
                n = int.from_bytes(raw, "little", signed=True)
                if len(raw) != 4 or not minimum <= n <= maximum:
                    raise ValueError("Invalid basement header field")
                return n

            def skip_name():
                line = stream.readline(512)
                if not line.endswith(b"\n") or not line.strip() or b"\0" in line:
                    raise ValueError("Invalid basement header name")
                line.decode("utf-8")

            if stream.read(8) != b"PZBY\x00\x00\x00\x00":
                raise ValueError("Unsupported basement header")
            for _ in range(number(1)):
                skip_name()
            cols, rows, levels = number(1, 32), number(1, 32), number(1, 32)
            width, height = cols * 8, rows * 8
            rooms = []
            for _ in range(number(1, 512)):
                skip_name()
                number(0, levels - 1)
                x0, y0, x1, y1 = width, height, 0, 0
                for _ in range(number(1)):
                    x, y = number(0, width - 1), number(0, height - 1)
                    w, h = number(1, width - x), number(1, height - y)
                    x0, y0 = min(x0, x), min(y0, y)
                    x1, y1 = max(x1, x + w), max(y1, y + h)
                rooms.append((x0, y0, x1, y1))
                stream.seek(number() * 12, 1)  # Meta objects are triples of integers.

            if number() != 1:
                raise ValueError("Expected one basement building")
            count = number(1, len(rooms))
            ids = {number(0, len(rooms) - 1) for _ in range(count)}
            if len(ids) != count:
                raise ValueError("Duplicate basement room reference")

            # Require a complete offset table without reading any tile payload.
            start = stream.tell() + cols * rows * 8
            previous = start - 4
            for i in range(cols * rows):
                raw = stream.read(8)
                offset = int.from_bytes(raw, "little")
                if (len(raw) != 8 or (i == 0 and offset != start)
                        or not previous + 4 <= offset <= size - 4 or (size - offset) % 4):
                    raise ValueError("Invalid basement chunk table")
                previous = offset

            left, top, right, bottom = zip(*(rooms[i] for i in ids))
            return max(right) - min(left), max(bottom) - min(top)
    except OSError as exc:
        raise ValueError("Cannot read basement lot") from exc
