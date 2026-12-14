# SPDX-License-Identifier: MPL-2.0
"""Check the loot inspector in isolated projects with game launches disabled."""
import os
from pathlib import Path
import subprocess
import sys
from tempfile import mkdtemp
from threading import Thread
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from mapper import EditorServer
import vanilla

NATIVE = "1" * 32
AUTHORED = "2" * 32


def fixture():
    shelf = "furniture_shelving_01_23"
    fridge = "appliances_refrigeration_01_0"
    floors = {f"{x},{y}": "floors_interior_tilesandwood_01_45"
              for x in range(120, 126) for y in range(120, 124)}
    layers = {
        "0_Floor": floors.copy(),
        "0_Furniture": {"120,120": shelf, "121,120": fridge,
                        "122,120": "location_shop_generic_01_0", "126,120": fridge},
        "0_Furniture2": {"122,120": shelf},
        "1_Floor": floors,
        "1_Furniture": {"120,120": shelf},
    }
    rooms = [dict(name=name, x=120, y=120, w=6, h=4, z=z)
             for z, name in enumerate(("kitchen", "empty"))]
    return dict(version=1, name="Loot test", id="KD_LootTest", ground="blends_natural_01_32",
                size=[1, 1], origin=[43, 32], spawn=[124, 122, 0], layers=layers,
                rooms=rooms, roads=[], parking=[], heat={})


def prepare(store):
    before = None
    files = ("35_35.lotheader", "world_35_35.lotpack", "chunkdata_35_35.bin")
    if all((vanilla.SOURCE / name).is_file() for name in files):
        before = vanilla.source_hashes([35, 35], [1, 1])
        store.save(NATIVE, vanilla.import_cells([35, 35], [1, 1]))
        # Keep the imported project older even on low-resolution filesystems.
        os.utime(store.path(NATIVE), (1_600_000_000, 1_600_000_000))
    else:
        print("Skipping the imported project. Native cell 35,35 is unavailable.", flush=True)
    store.save(AUTHORED, fixture())
    assert store.resume()["key"] == AUTHORED
    return before


def main():
    parent = ROOT / "build/loot-tests"
    parent.mkdir(parents=True, exist_ok=True)
    assert parent.resolve().is_relative_to(ROOT / "build")
    root = Path(mkdtemp(prefix="run-", dir=parent)).resolve()
    print("Loot test directory", root, flush=True)
    with EditorServer(0, root) as server, patch.object(
            server.app, "launch", side_effect=AssertionError("Game launches disabled")) as launch:
        before = prepare(server.app.store)
        thread = Thread(target=server.serve_forever, daemon=True)
        thread.start()
        try:
            command = ["node", "tests/loot_browser.cjs", server.url, str(root),
                       "1" if before else "0"]
            return subprocess.run(command, cwd=ROOT, timeout=180).returncode
        finally:
            server.shutdown()
            thread.join()
            launch.assert_not_called()
            assert not server.app.jobs, "Inspecting loot should never trigger export"
            if before:
                assert before == vanilla.source_hashes([35, 35], [1, 1]), "Installed source changed"


if __name__ == "__main__":
    sys.exit(main())
