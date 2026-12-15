# SPDX-License-Identifier: MPL-2.0
"""Verify the first-launch storage contract without game files or downloads."""
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest import TestCase
from unittest.mock import patch

from _paths import ROOT
import mapper_config as config
import start_mapper


class Installation(TestCase):
    def setUp(self):
        self.root = Path(self.enterContext(TemporaryDirectory())).resolve()
        self.settings = self.root / "mapper.local.json"
        self.game = self.root / "Game"
        self.data = self.root / "My maps"
        self.tools = self.root / "Dépendencies"
        self.doc = config.Locations(self.game, self.tools, self.data, None, False).as_dict()

    def test_choices_round_trip_without_discovery(self):
        with self.assertRaisesRegex(ValueError, "First launch"):
            config.read(self.settings)
        locations = config.Locations.parse(self.doc)
        config.save(locations, self.settings)
        self.assertEqual(config.read(self.settings), locations)
        self.assertIsNone(locations.workshop)
        self.assertEqual(locations.runtime, self.tools / "MapperRuntime")
        self.assertEqual(list(self.root.iterdir()), [self.settings])
        workshop = self.root / "108600"
        workshop.mkdir()
        replacement = config.Locations.parse(dict(self.doc, workshop=str(workshop), bundled=True))
        config.save(replacement, self.settings)
        self.assertEqual(config.read(self.settings).workshop, workshop)
        self.assertEqual(replacement.runtime, config.BUNDLED)

    def test_no_implicit_fallbacks_or_unsafe_folder_pairs(self):
        workshop = self.root / "108600"
        workshop.mkdir()
        for changes in (
            dict(version=2), dict(game=""), dict(game="relative"), dict(data=str(self.data.anchor)),
            dict(bundled="yes"), dict(tools=str(self.game / "tools")),
            dict(data=str(self.game)), dict(data=str(self.tools / "files")),
            dict(tools=str(self.data / "projects" / "tools")),
            dict(workshop=str(self.root)), dict(workshop=str(workshop), data=str(workshop / "maps")),
        ):
            with self.subTest(changes=changes), self.assertRaises(ValueError):
                config.Locations.parse(dict(self.doc, **changes))

    def test_portable_layout_keeps_tools_beside_projects(self):
        portable = dict(self.doc, tools=str(self.data / "tools"))
        self.assertEqual(config.Locations.parse(portable).tools, self.data / "tools")

    def test_source_folders_are_separate_from_settings_and_dependencies(self):
        self.assertEqual(config.CONFIG, ROOT / "mapper.local.json")
        self.assertEqual(config.BUNDLED, ROOT / "build/desktop/runtime")
        for name in ("backend", "frontend", "lua"):
            with self.subTest(folder=name), self.assertRaisesRegex(ValueError, "dedicated dependencies folder"):
                config.Locations.parse(dict(self.doc, tools=str(ROOT / name / "tools")))

    def test_invalid_game_cannot_start_installation(self):
        with patch.object(start_mapper, "prepare") as prepare, patch.object(start_mapper, "save") as save:
            with self.assertRaisesRegex(ValueError, "ProjectZomboid64.exe"):
                start_mapper.configure({"paths": self.doc}, lambda line: None)
            prepare.assert_not_called()
            save.assert_not_called()
        self.assertFalse(self.data.exists())

    def test_failed_verification_keeps_previous_settings(self):
        previous = config.Locations.parse(self.doc)
        config.save(previous, self.settings)
        request = dict(paths=dict(self.doc, bundled=True), downloadCli="yes")
        with (patch.object(config, "BUNDLED", Path(start_mapper.sys.executable).resolve().parent),
              patch.object(config.Locations, "check_game"), patch.object(start_mapper, "runtime_check"),
              patch.object(start_mapper, "prepare") as prepare,
              patch.object(start_mapper, "check_tools", side_effect=ValueError("broken compiler")),
              patch.object(start_mapper, "save", side_effect=lambda loc: config.save(loc, self.settings))):
            with self.assertRaisesRegex(ValueError, "broken compiler"):
                start_mapper.configure(request, lambda line: None)
            self.assertFalse(prepare.call_args.kwargs["download_cli"])
        self.assertEqual(config.read(self.settings), previous)
