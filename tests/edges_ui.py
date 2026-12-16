# SPDX-License-Identifier: MPL-2.0
"""Use an isolated editor with the installed game as a read-only map source."""
from pathlib import Path
import subprocess
import sys
from tempfile import mkdtemp
from unittest.mock import patch

from _paths import ROOT
from desktop import serving
import vanilla


def main():
    parent = ROOT / "build/edge-tests"
    parent.mkdir(exist_ok=True, parents=True)
    assert parent.resolve().is_relative_to(ROOT / "build")
    root = Path(mkdtemp(dir=parent, prefix="run-")).resolve()
    print(root, flush=True)
    before = vanilla.source_hashes([32, 46], [1, 1])
    with serving(root, 0) as server, patch.object(server.app, "launch", side_effect=AssertionError) as launch:
        result = subprocess.run(["node", "tests/edges_browser.cjs", server.url, str(root)], cwd=ROOT, timeout=170)
        launch.assert_not_called()
        assert not server.app.jobs
    assert before == vanilla.source_hashes([32, 46], [1, 1])
    return result.returncode


if __name__ == "__main__":
    sys.exit(main())
