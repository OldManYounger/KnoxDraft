# SPDX-License-Identifier: MPL-2.0
"""Check the Windows launcher's trust decisions with disposable offline fixtures."""
from hashlib import sha256
import os
from pathlib import Path
import shutil
import subprocess
from tempfile import TemporaryDirectory
from unittest import TestCase, skipUnless

from _paths import ROOT
from setup_tools import tree_hash


# Only the file verifier runs here. No Python from a fixture is ever executed.
PROBE = r"""
using System;
using System.IO;
using System.Security.Cryptography;
using System.Text;

static class Launcher {
    internal static readonly string Cache = Directory.GetCurrentDirectory();
    internal static readonly string Bundled = Path.Combine(Cache, "runtime");

    static int Main(string[] args) {
        if (args.Length > 1) {
            File.WriteAllBytes("runtime.seal", ProtectedData.Protect(
                Encoding.ASCII.GetBytes("runtime:" + args[1]), null, DataProtectionScope.CurrentUser));
        }
        try {
            using (PortablePython.OpenVerified(args[0])) {
                try {
                    using (File.Open(Path.Combine(args[0], "python.exe"), FileMode.Open, FileAccess.Write))
                        return 2; // Verified files must remain read-locked.
                } catch (IOException) { return 0; }
            }
        } catch (IOException) { return 1; }
    }
}
"""


@skipUnless(os.name == "nt", "Windows launcher and Windows user protection")
class LauncherIntegrityTests(TestCase):
    def setUp(self):
        temp = TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name).resolve()
        self.system = Path(os.environ["SystemRoot"])
        self.desktop = self.root / "desktop"
        self.desktop.mkdir()
        for name in ("Launcher.cs", "SetupWindow.cs", "PortablePython.cs", "launch.cmd"):
            shutil.copyfile(ROOT / "desktop" / name, self.desktop / name)

    def execute(self, *args, expected):
        run = subprocess.run(args, cwd=self.root, stdin=subprocess.DEVNULL, capture_output=True,
                             timeout=30, creationflags=subprocess.CREATE_NO_WINDOW)
        self.assertEqual(run.returncode, expected, run.stdout + run.stderr)

    def test_runtime_checks_all_contents_before_execution(self):
        compiler = self.system / "Microsoft.NET/Framework64/v4.0.30319/csc.exe"
        (self.root / "Probe.cs").write_text(PROBE)
        self.execute(compiler, "/nologo", "/platform:x64", "/reference:System.Security.dll",
                     "/reference:System.IO.Compression.dll", "/reference:System.IO.Compression.FileSystem.dll",
                     "Probe.cs", self.desktop / "PortablePython.cs", expected=0)
        probe = self.root / "Probe.exe"
        runtime = self.root / "runtime"
        (runtime / "PIL").mkdir(parents=True)
        names = ["python.exe", "PIL/Image.py", "PIL/_imaging.pyd", "python312._pth", "versions.json"]
        for name in names:
            (runtime / name).write_bytes(b"original")
        digest = tree_hash({name: sha256(b"original").hexdigest() for name in names})
        self.execute(probe, runtime, expected=1)  # Existing but unsealed developer bundle.
        self.execute(probe, runtime, digest, expected=0)
        self.execute(probe, runtime, expected=0)
        other = self.root / "MapperRuntime"
        shutil.copytree(runtime, other)
        self.execute(probe, other, expected=1)  # Official runtime only accepts the pinned package.
        for name in names:
            with self.subTest(name=name):
                (runtime / name).write_bytes(b"modified")
                self.execute(probe, runtime, expected=1)
                (runtime / name).write_bytes(b"original")
        (runtime / "extra.dll").touch()
        self.execute(probe, runtime, expected=1)
        (runtime / "extra.dll").unlink()
        (self.root / "runtime.seal").write_text("runtime:" + digest)
        self.execute(probe, runtime, expected=1)

    def test_cached_launcher_depends_on_bytes_not_dates(self):
        def check():
            # No settings in this checkout. --check returns 1 without opening setup.
            self.execute(self.system / "System32/cmd.exe", "/d", "/c", r"desktop\launch.cmd --check",
                         expected=1)

        exe = self.root / "build/desktop/KnoxDraft.exe"
        seal = exe.with_name("launcher.seal")
        check()
        baseline = seal.read_bytes()
        check()
        self.assertEqual(seal.read_bytes(), baseline)
        # Append harmless bytes, preserving a runnable binary in the test fixture.
        with exe.open("ab") as stream:
            stream.write(b"changed")
        os.utime(exe, (2_000_000_000, 2_000_000_000))
        check()
        self.assertFalse(exe.read_bytes().endswith(b"changed"))
        self.assertNotEqual(seal.read_bytes(), baseline)
        source = self.desktop / "Launcher.cs"
        source.write_bytes(source.read_bytes() + b"\n// revision\n")
        os.utime(source, (1_000_000_000, 1_000_000_000))
        second = seal.read_bytes()
        check()
        self.assertNotEqual(seal.read_bytes(), second)
        seal.unlink()  # Unsealed legacy EXE must rebuild only after sidecars are removed.
        sidecar = exe.with_suffix(".exe.config")
        sidecar.write_bytes(b"<configuration/>")
        check()
        self.assertFalse(seal.exists())
        sidecar.unlink()
        check()
        self.assertTrue(seal.is_file())
