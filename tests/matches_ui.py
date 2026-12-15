# SPDX-License-Identifier: MPL-2.0
"""Exercise tile sets in a disposable browser profile and project store."""
from pathlib import Path
from tempfile import mkdtemp
import subprocess
import sys
from unittest.mock import patch

from _paths import ROOT
from desktop import serving


def main():
    parent=ROOT/"build"/"match-tests"
    parent.mkdir(parents=True,exist_ok=True)
    assert parent.resolve().is_relative_to(ROOT/"build")
    root=Path(mkdtemp(prefix="run-",dir=parent)).resolve()
    print("Tile set test directory",root,flush=True)
    with serving(root,0) as server, patch.object(server.app,"launch",side_effect=AssertionError) as launch:
        result=subprocess.run(["node","tests/matches_browser.cjs",server.url,str(root)],cwd=ROOT,timeout=160)
        launch.assert_not_called()
        assert not server.app.jobs
        return result.returncode


if __name__=="__main__":
    sys.exit(main())
