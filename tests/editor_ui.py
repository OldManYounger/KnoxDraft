# SPDX-License-Identifier: MPL-2.0
"""Run the GUI suite with an ephemeral local port and a separate project store."""
import argparse
import json
import os
from pathlib import Path
import subprocess
import sys
from tempfile import TemporaryDirectory
import threading
import time

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from mapper import EditorServer


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    modes = parser.add_mutually_exclusive_group()
    modes.add_argument("--tools-only", action="store_true", help="Skip native game mod export")
    modes.add_argument("--launch", action="store_true", help="Also open a player profile and verify mod loading. Leaves the game open.")
    modes.add_argument("--world",action="store_true",help="Exercise atlas, copies, round trips and gameplay tools")
    modes.add_argument("--performance",action="store_true",help="Measure a Rosewood import in a disposable Edge app window")
    parser.add_argument("--large", action="store_true", help="Request a 2400 × 1350 benchmark window")
    args = parser.parse_args()
    if args.performance:
        parent = ROOT / "build/rosewood-perf"
        parent.mkdir(parents=True, exist_ok=True)
        assert parent.resolve().is_relative_to(ROOT / "build")
        with TemporaryDirectory(dir=parent, prefix="store-") as temp:
            return run(args, Path(temp), "tests/performance.cjs")
    if args.large:
        parser.error("--large requires --performance")
    if args.world:
        if __package__:
            from .workshop_fixture import temporary_workshop
        else:
            from workshop_fixture import temporary_workshop
        with temporary_workshop():
            return run(args, ROOT / "build/world-tests", "tests/world_browser.cjs")
    return run(args, ROOT / "build/browser-tests", "tests/editor_browser.cjs")


def run(args, root, script):
    with EditorServer(0, root) as server:
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        try:
            command = ["node", script, *sys.argv[1:]]
            result = subprocess.run(command, cwd=ROOT, env=dict(os.environ, MAPPER_TEST_URL=server.url))
            if result.returncode:
                return result.returncode
            if args.launch:
                launches = [j["launched"] for j in server.app.jobs.values() if "launched" in j]
                assert len(launches) == 1
                profile = Path(launches[0]["path"])
                assert launches[0] == json.loads((root/"launched-profile.json").read_text())
                log = profile/"console.txt"
                deadline = time.monotonic()+85
                while time.monotonic() < deadline:
                    if log.exists():
                        text = log.read_text(encoding="utf-8", errors="replace")
                        if "Game booting" in text:
                            assert "loading ZM_AlderRestEditor" in text, "Mod did not load"
                            assert "ZMPlaytest" not in text, "Unexpected test observer"
                            assert "mod = ZM_AlderRestEditor," in (profile/"mods/default.txt").read_text()
                            print("PASS unmodified game client loaded the standalone map", profile)
                            return 0
                    time.sleep(.5)
                raise TimeoutError("Game did not boot within 85 seconds")
        finally:
            server.shutdown()
            thread.join()
    return 0


if __name__ == "__main__":
    sys.exit(main())
