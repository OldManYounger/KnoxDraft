# SPDX-License-Identifier: MPL-2.0
"""Local editor boundaries. No browser, installer or game process required."""
from contextlib import ExitStack
from hashlib import sha256
from html.parser import HTMLParser
from http.client import HTTPConnection
import json
import os
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

import _paths  # noqa: F401
from desktop import serving
from editor_model import MAX_BYTES
from reference import worlded


class SessionTests(unittest.TestCase):
    def setUp(self):
        self.stack = ExitStack()
        self.addCleanup(self.stack.close)
        self.root = Path(self.stack.enter_context(tempfile.TemporaryDirectory())).resolve()
        self.server = self.stack.enter_context(serving(self.root, 0))
        self.ticket = self.server.url.split("#")[1]
        self.auth = {"X-Mapper": self.server.app.key, "Origin": self.server.origin}
        self.bootstrap = {"X-Knox-Launch": self.ticket, "Origin": self.server.origin}

    def request(self, path, status, headers=None, data=None):
        client = HTTPConnection(*self.server.server_address, timeout=6)
        try:
            client.request("GET" if data is None else "POST", path, data, headers or {})
            response = client.getresponse()
            body = response.read()
            self.assertEqual(response.status, status, path)
            self.assertNotIn("Access-Control-Allow-Origin", response.headers)
            return body, response.headers
        finally:
            client.close()

    def test_public_shell_and_private_resources(self):
        self.assertEqual(self.server.server_address[0], "127.0.0.1")
        body, headers = self.request("/", 200)
        for secret in (self.server.app.key, self.ticket, self.server.media_key):
            self.assertNotIn(secret.encode(), body)
        self.assertIn("frame-ancestors 'none'", headers["Content-Security-Policy"])
        self.assertEqual("no-referrer", headers["Referrer-Policy"])
        for path in ("api/list", "api/startup", "api/load", "api/file", "api/job",
                     "api/catalog", "api/storage", "api/preferences", "api/prefabs",
                     "api/atlas.png", "thumb/a", "tree/a", "sheet/a"):
            self.request("/" + path, 403)
        for path in ("save", "build", "launch", "storage", "preferences", "connected"):
            self.request("/api/" + path, 403, data=b"{}")
        self.assertFalse(self.server.connected.is_set())

    def test_every_linked_stylesheet_and_script_loads(self):
        class Resources(HTMLParser):
            links = []
            def handle_starttag(self, tag, attrs):
                if tag in ("link", "script"):
                    self.links.append(dict(attrs)["src" if tag == "script" else "href"])
        html, _ = self.request("/", 200)
        reader = Resources()
        reader.feed(html.decode())
        self.assertTrue(reader.links)
        for link in reader.links:
            self.request("/"+link.lstrip("./"), 200)

    def test_one_use_and_origin(self):
        self.request("/session", 403, {"X-Knox-Launch": self.ticket}, b"")
        self.request("/session", 403, {**self.bootstrap, "Origin": "null"}, b"")
        self.request("/session", 403, {**self.bootstrap, "X-Knox-Launch": "wrong"}, b"")
        body, headers = self.request("/session", 200, self.bootstrap, b"")
        self.assertEqual(headers["Cache-Control"], "no-store")
        self.assertEqual(json.loads(body), dict(key=self.server.app.key, media=self.server.media_key))
        self.assertEqual(self.server.url, self.server.origin)
        self.request("/session", 403, self.bootstrap, b"")
        self.request("/api/list", 200, self.auth)
        self.request("/api/list", 403, {"X-Mapper": self.ticket})
        for values in ({"Host": "localhost"}, {"Origin": "http://localhost"},
                       {"Sec-Fetch-Site": "cross-site"}, {"X-Mapper": "wrong"}):
            self.request("/api/list", 403, {**self.auth, **values})
        self.request("/api/connected", 200, self.auth, b"{}")
        self.assertTrue(self.server.connected.is_set())
        self.request("/api/leaving", 200, self.auth, b"{}")
        self.request("/api/active", 200, self.auth, b"{}")
        self.assertIsNone(self.server._exit_timer)

    def test_expired_link_and_limits(self):
        self.server._deadline = 0
        self.request("/session", 403, self.bootstrap, b"")
        self.request("/api/save", 413, {**self.auth, "Content-Length": str(MAX_BYTES+1025)}, b"")
        self.request("/api/save", 403, {**self.auth, "Transfer-Encoding": "chunked"}, b"")
        self.request("/api/active", 403, self.auth, b" "*130)
        self.request("/api/list", 200, self.auth)
        with ExitStack() as stack:
            for _ in range(4):
                stack.enter_context(self.server.work)
            self.assertFalse(self.server.work.acquire(blocking=False))

    def test_artwork_access_is_independent_of_project_access(self):
        prefix = "/art/" + self.server.media_key
        self.request(prefix + "/api/list", 403)
        self.request("/api/list", 403, {"X-Mapper": self.server.media_key})
        self.request("/art/wrong/thumb/ok", 403)
        with patch("mapper.thumbnail_path") as thumbnail:
            thumbnail.return_value.read_bytes.return_value = b"image"
            self.assertEqual(self.request(prefix + "/thumb/ok", 200)[0], b"image")
            thumbnail.assert_called_once_with("ok")

    def test_download_and_playtest_require_live_build_and_consent(self):
        app = self.server.app
        key = "a"*32
        app.jobs[key] = dict(status="done", id="Sample")
        (app.builds/key).mkdir()
        (app.builds/key/"Workshop.zip").write_bytes(b"example")
        path = "/api/file?workshop=1&key=" + key
        self.request(path, 403)
        self.request(path, 400, self.auth)
        app.proofs[key] = dict(archives={"Workshop.zip":(7, sha256(b"example").digest())})
        self.assertEqual(self.request(path, 200, self.auth)[0], b"example")
        (app.builds/key/"Workshop.zip").write_bytes(b"changed")
        self.request(path, 400, self.auth)
        del app.proofs[key]
        with patch.object(app, "start") as build:
            self.request("/api/build", 400, self.auth, b'{"dependencies":["Mod"],"providers":"reviewed"}')
            build.assert_not_called()
        payload = b"{}"
        launch_url = "/api/launch?key=" + key
        with patch("editor_export.confirm_launch", return_value=False) as confirm, \
                patch("editor_export.launch") as launch:
            self.request(launch_url, 400, self.auth, payload)
            confirm.assert_not_called()
            app.proofs[key] = dict(id="Sample", sha256={})
            body, _ = self.request(launch_url, 200, self.auth, payload)
            self.assertTrue(json.loads(body)["cancelled"])
            confirm.assert_called_once_with("Sample")
            launch.assert_not_called()
            self.assertNotIn("launched", app.jobs[key])


@unittest.skipUnless(os.name == "nt", "Windows protected staged sample")
class StagedSampleTests(unittest.TestCase):
    def test_reusable_sample_checks_seal_and_cancel(self):
        from types import SimpleNamespace
        import staged_sample as sample
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp).resolve()
            profile = root/"test-environment/AlderRest"
            mod = profile/"mods"/sample.MOD
            info = mod/"42/mod.info"
            info.parent.mkdir(parents=True)
            info.write_bytes(b"original")
            (root/"ProjectZomboid64.exe").touch()
            with self.assertRaises(ValueError):
                sample.verify(profile)
            sample.record(profile, sample._digests(mod))
            sample.verify(profile)
            with patch.object(sample, "confirm_launch", return_value=False) as confirm, \
                    patch.object(sample.subprocess, "call") as launch:
                self.assertEqual(sample.play(SimpleNamespace(game=root, data=root)), 0)
                confirm.assert_called_once()
                launch.assert_not_called()
            info.write_bytes(b"changed")
            with self.assertRaises(ValueError):
                sample.verify(profile)
            info.write_bytes(b"original")
            (profile/"KnoxDraft.seal").write_bytes(b"replaced")
            with self.assertRaises(ValueError):
                sample.verify(profile)


class CompilerIsolationTests(unittest.TestCase):
    def test_temporary_settings_do_not_touch_the_original(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp).resolve()
            suite = root/"suite"
            original = suite/"settings"/"PZTools.ini"
            original.parent.mkdir(parents=True)
            original.write_bytes(b"personal settings")
            binary = suite/"bin"/"WorldEd.exe"
            binary.parent.mkdir()
            binary.write_bytes(b"test fixture")
            for name in ("suite/config/Rules.txt", "suite/config/Blends.txt", "suite/config/MapBaseXML.txt",
                         "2x/Tiles2x.pack/blends_natural_01.png", "media/tile_definitions/newtiledefinitions.tiles"):
                (root/name).parent.mkdir(parents=True, exist_ok=True)
                (root/name).touch()
            with patch.multiple(worlded, SUITE=suite, CLI=binary, COMPILER_DIRS=("bin",), TILES=root), \
                    patch.object(worlded, "verify_compiler") as verify:
                with worlded.private_compiler(root) as (copy, _):
                    self.assertNotEqual(copy, binary)
                    self.assertIn(b"ConfigDirectory", (copy.parents[1]/"settings/PZTools.ini").read_bytes())
                    self.assertEqual(original.read_bytes(), b"personal settings")
                    self.assertEqual(verify.call_count, 2)
                self.assertFalse(copy.exists())
            self.assertEqual(original.read_bytes(), b"personal settings")
