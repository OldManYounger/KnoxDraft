# SPDX-License-Identifier: MPL-2.0
"""Exercise real legacy preference transfer on disposable loopback ports."""
import os
from pathlib import Path
import socket
import subprocess
import tempfile
from unittest.mock import patch

from _paths import ROOT
from desktop import serving
from local_session import LEGACY_PORT


def main():
    with tempfile.TemporaryDirectory() as temp, socket.socket() as reserve:
        root = Path(temp).resolve()
        reserve.bind(("127.0.0.1",0))
        port = reserve.getsockname()[1]
        assert port not in LEGACY_PORT.values()
        with (patch.dict(LEGACY_PORT,desktop=port),
              serving(root,0,mode="desktop") as first,
              serving(root,0,mode="desktop") as second):
            reserve.close()
            env = dict(os.environ, TEST_FIRST_URL=first.url, TEST_SECOND_URL=second.url,
                       TEST_LEGACY_ORIGIN=f"http://127.0.0.1:{port}")
            result = subprocess.run(["node","tests/security_browser.cjs"],env=env,cwd=ROOT,timeout=90)
            if result.returncode:
                return result.returncode
            assert first.legacy_started and not second.legacy_started
            assert not first.app.jobs and not second.app.jobs
            assert first.url == first.origin and second.url == second.origin
            prefs = second.app.storage.preferences()
            assert prefs["migrated"] == ["desktop"] and not prefs["unavailable"]
            assert prefs["favorites"] == prefs["recent"] == list(prefs["tags"])
            assert len(second.app.storage.prefabs()["prefabs"]) == 1
    return 0


if __name__=="__main__":
    raise SystemExit(main())
