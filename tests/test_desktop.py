# SPDX-License-Identifier: MPL-2.0
"""Desktop lifetime and isolation. These tests do not open a graphical window."""
import http.client
import json
import os
from pathlib import Path
import subprocess
from tempfile import TemporaryDirectory
from unittest import TestCase, skipUnless

import _paths  # noqa: F401
import desktop


@skipUnless(os.name=="nt","Windows desktop")
class DesktopTests(TestCase):
    def setUp(self):
        tmp = TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name).resolve()

    def test_profile_is_exclusive_and_released(self):
        profile = self.root/"Edge"
        with desktop.lock_profile(profile):
            with self.assertRaisesRegex(RuntimeError,"already open"):
                with desktop.lock_profile(profile):
                    self.fail("Two launchers shared one browser profile")
        with desktop.lock_profile(profile):
            self.assertIn("--user-data-dir="+str(profile), desktop.edge_args(profile))
        with self.assertRaises(ValueError):
            desktop.edge_args(self.root/".."/"redirect")

    def test_listener_closes_even_on_error(self):
        with self.assertRaisesRegex(RuntimeError,"simulated crash"):
            with desktop.serving(self.root,0) as server:
                self.assertEqual(server.server_address[0],"127.0.0.1")
                client = http.client.HTTPConnection(*server.server_address,timeout=3)
                client.request("GET","/api/list",headers={"X-Mapper":server.app.key})
                self.assertEqual(json.loads(client.getresponse().read()),[])
                client.close()
                raise RuntimeError("simulated crash")
        self.assertEqual(server.socket.fileno(),-1)

    @skipUnless((desktop.APP/"runtime/python.exe").is_file(),"Run desktop/build.py first")
    def test_clean_interpreter_and_imports(self):
        exe = desktop.APP/"runtime/python.exe"
        # Only the bundled runtime should appear on the import path.
        env = {"SYSTEMROOT":os.environ["SystemRoot"],"PATH":os.environ["SystemRoot"]+r"\System32",
               "PYTHONPATH":str(self.root)}
        (self.root/"PIL.py").write_text("raise RuntimeError('Imported outside runtime')")
        code = ("import sys,pathlib,json,PIL.Image,PIL.ImageDraw;"
                "print(json.dumps([sys.flags.isolated,sys.path,PIL.Image.__file__]))")
        result = subprocess.run([exe,"-I","-B","-c",code],cwd=self.root,env=env,
                                capture_output=True,check=True,timeout=20)
        isolated, paths, location = json.loads(result.stdout)
        self.assertTrue(isolated)
        for path in [*paths,location]:
            self.assertTrue(Path(path).is_relative_to(exe.parent),path)
