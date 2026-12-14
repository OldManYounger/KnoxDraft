# SPDX-License-Identifier: MPL-2.0
"""Run against local Build 42 files, never the player's projects or saves."""
from pathlib import Path
import subprocess
import sys
from tempfile import mkdtemp
from threading import Thread

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from mapper import EditorServer
import vanilla
from vanilla_export import write_lots


def main():
    parent = ROOT / "build/tree-tests"
    parent.mkdir(exist_ok=True, parents=True)
    output = Path(mkdtemp(prefix="run-", dir=parent))
    print(output, flush=True)
    before = vanilla.source_hashes([39, 37], [1, 1])
    with EditorServer(0, output) as server:
        thread = Thread(target=server.serve_forever, daemon=True)
        thread.start()
        try:
            subprocess.run(["node", "tests/tree_preview_browser.cjs", server.url, str(output)],
                           cwd=ROOT, check=True, timeout=145)
            store = server.app.store
            saved = store.load(store.listing()[0]["key"])
        finally:
            server.shutdown()
            thread.join()
    masks = {}
    write_lots(saved, output, print, foliage=masks)
    assert not masks, "A visual substitution became a foliage edit"
    for name in ("39_37.lotheader", "world_39_37.lotpack", "chunkdata_39_37.bin"):
        assert (output/"lots"/name).read_bytes() == (vanilla.SOURCE/name).read_bytes(), name
    assert before == vanilla.source_hashes([39, 37], [1, 1])
    print("PASS saved and reopened 39,37. All three native files identical, no foliage masks.")


if __name__ == "__main__":
    main()
