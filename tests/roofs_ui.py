# SPDX-License-Identifier: MPL-2.0
"""Browser roof tests use a fresh editor and read-only source cell."""
from pathlib import Path
import subprocess
import sys
from tempfile import mkdtemp
from unittest.mock import patch

from _paths import ROOT
from cell_reader import read_cell
from desktop import serving
from editor_model import Store
from vanilla_export import write_lots
import vanilla


def check_native_roof(root):
    store = Store(root / "projects")
    docs = [store.load(p.stem) for p in store.folder.glob("*.zmap") if not p.stem.endswith(".auto")]
    doc, = [d for d in docs if "vanilla" in d]
    original = vanilla.baseline(doc)
    assert doc["rooms"] == original["rooms"]
    write_lots(doc, root, lambda _: None)
    exported = read_cell(root / "lots", *doc["origin"])
    source = read_cell(vanilla.SOURCE, *doc["origin"])
    changes = 0
    touched = set()
    for name in doc["layers"].keys() | original["layers"].keys():
        level, layer = name.split("_")
        old, new = original["layers"].get(name, {}), doc["layers"].get(name, {})
        for pos in old.keys() | new.keys():
            if old.get(pos) == new.get(pos):
                continue
            x, y = map(int, pos.split(","))
            square = x, y, int(level)
            touched.add(square)
            if layer.startswith("Roof") and new.get(pos):
                assert new[pos] in exported.tiles[square], (square, new[pos])
                changes += 1
    assert changes > 10
    assert all(exported.tiles.get(k) == source.tiles.get(k)
               for k in (exported.tiles.keys() | source.tiles.keys()) - touched)
    print("PASS native Rosewood readback,", changes, "roof placements and all untouched stacks")


def main():
    parent = ROOT / "build/roof-tests"
    parent.mkdir(exist_ok=True, parents=True)
    assert parent.resolve().is_relative_to(ROOT / "build")
    root = Path(mkdtemp(dir=parent, prefix="run-")).resolve()
    print(root, flush=True)
    before = vanilla.source_hashes([32, 46], [1, 1])
    with serving(root, 0) as server, patch.object(server.app, "launch", side_effect=AssertionError) as launch:
        result = subprocess.run(["node", "tests/roofs_browser.cjs", server.url, str(root)], cwd=ROOT, timeout=175)
        launch.assert_not_called()
    if result.returncode == 0:
        check_native_roof(root)
    assert before == vanilla.source_hashes([32, 46], [1, 1])
    return result.returncode


if __name__ == "__main__":
    sys.exit(main())
