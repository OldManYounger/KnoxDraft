# SPDX-License-Identifier: MPL-2.0
"""Build a roof test map, read back both packages and run one isolated client."""
import json
import subprocess
import sys
import tempfile
from pathlib import Path
from types import SimpleNamespace

from _paths import ROOT
from cell_reader import read_cell
from editor_export import build
from editor_model import check
from roof_assets import palette
import playtest


def generate():
    raw = subprocess.run(["node", "tests/roof_fixture.mjs"], input=json.dumps(palette()).encode(),
                         cwd=ROOT, check=True, stdout=subprocess.PIPE, timeout=35).stdout
    doc = json.loads(raw)
    check(doc)
    return doc


def verify_packages(doc, folder):
    summary = build(doc, folder, print)
    ident = doc["id"]
    for mod in (folder / "local" / ident, folder / "Workshop" / ident / "Contents/mods" / ident):
        maps = mod / "common/media/maps" / summary["map"]
        cell = read_cell(maps, *doc["origin"])
        count = 0
        for name, tiles in doc["layers"].items():
            z, layer = name.split("_")
            if not layer.startswith("Roof") and not (layer == "Floor" and int(z) > 0):
                continue
            for pos, sprite in tiles.items():
                x, y = map(int, pos.split(","))
                assert sprite in cell.tiles[x, y, int(z)], (name, pos, sprite, cell.tiles[x, y, int(z)])
                count += 1
        assert not cell.tiles.get((126, 126, 1))
        print(mod, count, "roof and upper floor tiles verified", flush=True)


def main():
    (ROOT/"build").mkdir(exist_ok=True)
    folder = Path(tempfile.mkdtemp(dir=ROOT/"build", prefix="roof-live-"))
    doc = generate()
    print(folder, flush=True)
    verify_packages(doc, folder)
    if "--build-only" in sys.argv:
        return 0
    args = SimpleNamespace(mod=folder/"local"/doc["id"], baseline=False, control=False,
                           timeout=165, heat_auto=True, zone_probe="roofs",
                           heat_probe=[18*256+112, 26*256+112, 16, 16], reload=False)
    return playtest.run(args)


if __name__ == "__main__":
    raise SystemExit(main())
