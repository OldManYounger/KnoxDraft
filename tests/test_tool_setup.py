# SPDX-License-Identifier: MPL-2.0
"""Exercise the dependency installer offline with tiny, disposable archives."""
from hashlib import sha256
from io import BytesIO
from pathlib import Path
from tempfile import TemporaryDirectory
from types import SimpleNamespace
from unittest import TestCase
from unittest.mock import patch
from zipfile import ZipFile, ZipInfo

import _paths  # noqa: F401
import setup_tools as setup


class ToolSetupTests(TestCase):
    def setUp(self):
        temp = TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name).resolve()
        self.tools = self.root / "chosen folder" / "Tools"
        self.suite = self.root / "suite.zip"
        self.sheets = self.root / "tiles.zip"
        self.local = self.root / "local cli.exe"
        self.local.write_bytes(b"test executable")
        self.binary = self.tools / "PZMappingTools" / setup.CLI
        self.archives = {}
        self.make_zip(self.suite, "PZMappingTools")
        self.make_zip(self.sheets, "Tiles")
        self.enterContext(patch.object(setup, "ARCHIVES", self.archives))
        self.enterContext(patch.object(setup, "SHA", sha256(self.local.read_bytes()).hexdigest()))
        files = {name: sha256(b"installed").hexdigest() for name in setup.REQUIRED["PZMappingTools"]
                 if name.split("/", 1)[0] in setup.COMPILER_DIRS}
        self.enterContext(patch.object(setup, "COMPILER_SHA", setup.tree_hash(files)))
        self.download = self.enterContext(patch.object(setup.urllib.request, "urlopen",
                                                     side_effect=AssertionError("Unexpected network request")))

    def make_zip(self, path, folder, extra=()):
        with ZipFile(path, "w") as archive:
            for name in setup.REQUIRED[folder]:
                archive.writestr(name, "installed")
            for name in extra:
                archive.writestr(name, "extra")
        self.archives[path.name] = folder, sha256(path.read_bytes()).hexdigest()

    def install(self, **options):
        setup.prepare(tools=self.tools, suite_zip=self.suite, tiles_zip=self.sheets,
                      progress=lambda _: None, **options)

    def test_install_and_reuse_offline(self):
        with self.assertRaises(ValueError):
            setup.check_tools(self.tools)
        self.assertFalse(self.tools.exists())
        self.install(cli=self.local)
        self.assertEqual(self.binary.read_bytes(), self.local.read_bytes())
        self.assertEqual({x.name for x in self.tools.iterdir()}, {"Tiles", "PZMappingTools"})
        extra = self.tools / "PZMappingTools/settings/PZTools.ini"
        extra.parent.mkdir()
        extra.write_bytes(b"existing custom settings")

        def snapshot():
            return {f: (f.read_bytes(), f.stat().st_mtime_ns)
                    for f in self.tools.rglob("*") if f.is_file()}

        before = snapshot()
        setup.check_tools(self.tools)
        setup.prepare(tools=self.tools, progress=lambda _: None)
        setup.prepare(tools=self.tools, download_cli=True, progress=lambda _: None)
        self.assertEqual(before, snapshot())
        self.download.assert_not_called()

    def test_existing_suite_with_no_cli_can_complete_install(self):
        self.install(cli=self.local)
        self.binary.unlink()
        with self.assertRaisesRegex(ValueError, "Missing WorldEd CLI"):
            setup.check_tools(self.tools)
        with self.assertRaisesRegex(ValueError, "Select PZWorldEd_cli"):
            setup.prepare(tools=self.tools)
        self.download.assert_not_called()
        self.download.side_effect = [BytesIO(b"unexpected download"), BytesIO(self.local.read_bytes())]
        with self.assertRaisesRegex(ValueError, "SHA-256"):
            setup.prepare(tools=self.tools, download_cli=True, progress=lambda _: None)
        self.assertFalse(self.binary.exists())
        setup.prepare(tools=self.tools, download_cli=True, progress=lambda _: None)
        self.download.assert_called_with(setup.URL, timeout=60)
        self.assertEqual(self.download.call_count, 2)
        setup.check_tools(self.tools)

    def test_compiler_rejects_changed_or_extra_files_both_at_reuse_and_launch(self):
        self.install(cli=self.local)
        setup.verify_compiler(self.binary)
        root = self.binary.parent.parent
        for name in ["bin/Qt5Core.dll", "bin/plugins/other.dll", "plugins/extra.dll",
                     "lua/extra.lua", "tools/extra.jar", "bin/qt.conf"]:
            file = root / name
            file.parent.mkdir(exist_ok=True, parents=True)
            original = file.read_bytes() if file.exists() else None
            file.write_bytes(b"different")  # Same length as the trusted DLL
            with self.subTest(name=name):
                for check in (lambda: setup.check_tools(self.tools),
                              lambda: setup.prepare(tools=self.tools),
                              lambda: setup.verify_compiler(self.binary)):
                    with self.assertRaisesRegex(ValueError, "mapping tools differ"):
                        check()
            if original is None:
                file.unlink()
            else:
                file.write_bytes(original)
        setup.verify_compiler(self.binary)
        self.download.assert_not_called()

    def test_unverified_code_in_staging_is_not_published(self):
        self.make_zip(self.suite, "PZMappingTools", ["bin/extra.dll"])
        with self.assertRaisesRegex(ValueError, "mapping tools differ"):
            self.install(cli=self.local)
        self.assertFalse((self.tools / "PZMappingTools").exists())

    def test_environment_omits_external_plugin_paths(self):
        fake = {"QT_PLUGIN_PATH": "elsewhere", "QML2_IMPORT_PATH": "elsewhere",
                "PYTHONPATH": "elsewhere", "PATH": "elsewhere"}
        with patch.dict(setup.os.environ, fake):
            env = setup.compiler_environment()
            for key in fake.keys() - {"PATH"}:
                self.assertNotIn(key, env)
            if setup.os.name == "nt":
                self.assertNotIn("elsewhere", env["PATH"])
            self.assertEqual(setup.os.environ["PATH"], "elsewhere")

    def test_never_overwrite_an_invalid_or_partial_installation(self):
        self.install(cli=self.local)
        self.binary.write_bytes(b"unrecognized CLI")
        with self.assertRaisesRegex(ValueError, "fingerprint"):
            self.install(cli=self.local)
        self.assertEqual(self.binary.read_bytes(), b"unrecognized CLI")
        missing = self.tools / "Tiles" / setup.REQUIRED["Tiles"][0]
        missing.unlink()
        with self.assertRaisesRegex(ValueError, "incomplete"):
            self.install(download_cli=True)
        self.assertFalse(missing.exists())
        self.download.assert_not_called()

    def test_bad_fingerprints_and_low_capacity_before_staging(self):
        with patch("setup_tools.shutil.disk_usage", return_value=SimpleNamespace(free=100)):
            with self.assertRaisesRegex(ValueError, "MiB"):
                self.install(download_cli=True)
        self.local.write_bytes(b"wrong version")
        with self.assertRaisesRegex(ValueError, "SHA-256"):
            self.install(cli=self.local)
        self.sheets.write_bytes(b"not a verified archive")
        with self.assertRaisesRegex(ValueError, "SHA-256"):
            self.install(download_cli=True)
        self.assertFalse(self.tools.exists())
        self.download.assert_not_called()

    def test_absolute_paths_explicit_sources_and_mutually_exclusive_cli_choices(self):
        with self.assertRaisesRegex(ValueError, "absolute"):
            setup.prepare(tools=Path("relative"))
        with self.assertRaisesRegex(ValueError, "absolute"):
            setup.prepare(tools=self.root / ".." / "other")
        with self.assertRaisesRegex(ValueError, "suite.zip"):
            setup.prepare(tools=self.tools)
        with self.assertRaisesRegex(ValueError, "either"):
            self.install(cli=self.local, download_cli=True)
        with self.assertRaisesRegex(ValueError, "Select PZWorldEd_cli"):
            self.install()
        self.assertFalse(self.tools.exists())
        self.download.assert_not_called()

    def test_unsafe_archive_members_even_with_matching_hash(self):
        link = ZipInfo("linked")
        link.external_attr = 0o120777 << 16
        for extra in ("../outside", "/absolute", "C:/drive", "NUL.txt", "bin/tool:stream",
                      "dir/../bad", "bin/bad.", "bin/../tmp", "CONFIG/FENCES.TXT", link):
            self.make_zip(self.suite, "PZMappingTools", [extra])
            with self.subTest(entry=str(extra)), self.assertRaisesRegex(ValueError, "Unsafe entry"):
                self.install(download_cli=True)
        self.assertFalse(self.tools.exists())
        self.download.assert_not_called()

    def test_publication_failure_rolls_back_every_new_folder(self):
        self.tools.mkdir(parents=True)
        original = self.tools / "unrelated.txt"
        original.write_bytes(b"other application data")
        rename = Path.rename

        def simulate_interruption(src, dest):
            if dest == self.tools / "Tiles":
                raise PermissionError("Folder locked")
            return rename(src, dest)

        with patch.object(Path, "rename", simulate_interruption), self.assertRaises(PermissionError):
            self.install(cli=self.local)
        self.assertEqual(list(self.tools.iterdir()), [original])
        self.assertEqual(original.read_bytes(), b"other application data")
