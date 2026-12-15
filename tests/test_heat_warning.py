# SPDX-License-Identifier: MPL-2.0
from copy import deepcopy
from types import SimpleNamespace
from unittest import TestCase
from unittest.mock import patch

import _paths  # noqa: F401
from editor_model import validate


CATALOG = {"blends_natural_01": {"tiles": [32], "props": {"32": {"solidfloor": ""}}}}


def project(heat):
    return dict(version=1, name="Heat test", id="ZM_Heat", origin=[32, 46], size=[1, 1],
                spawn=[10, 10, 0], ground="blends_natural_01_32", layers={},
                rooms=[], parking=[], roads=[], heat=heat)


class HeatWarningTests(TestCase):
    def warnings(self, doc):
        original = deepcopy(doc)
        issues = validate(doc, CATALOG)
        self.assertEqual(doc, original)
        self.assertFalse([item for item in issues if item["level"] == "error"])
        return [item for item in issues if item["level"] == "warning" and "zombie heat" in item["message"]]

    def test_rosewood_selection_warns_once_without_changing_intensities(self):
        doc = project({f"{x},{y}": 220 for x in range(20, 24) for y in range(12, 21)})
        warning, = self.warnings(doc)
        self.assertIn("36 changed chunks", warning["message"])
        self.assertIn("220/255", warning["message"])
        self.assertIn("thousands", warning["message"])
        self.assertEqual(warning["pos"], [164, 100, 0])

    def test_threshold_and_full_range(self):
        doc = project({"0,0": 0, "3,4": 5, "4,3": 31})
        self.assertFalse(self.warnings(doc))
        doc["heat"]["1,2"] = 32
        warning, = self.warnings(doc)
        self.assertIn("32/255", warning["message"])
        doc["heat"]["31,31"] = 255
        warning, = self.warnings(doc)
        self.assertEqual(warning["pos"], [252, 252, 0])
        self.assertIn("255/255", warning["message"])
        doc["heat"]["31,31"] = 256
        with self.assertRaisesRegex(ValueError, "heat value"):
            validate(doc, CATALOG)

    def test_ignore_unchanged_imported_heat_including_neighboring_cells(self):
        doc = project({"3,4": 200, "35,36": 180})
        doc["size"] = [2, 2]
        doc["vanilla"] = dict(origin=doc["origin"], size=doc["size"], hashes={}, stats={}, patterns=[], order={})
        source = {(32, 46): SimpleNamespace(source=SimpleNamespace(heat={(3, 4): 200})),
                  (33, 47): SimpleNamespace(source=SimpleNamespace(heat={(3, 4): 180}))}
        with patch("vanilla.verify_source"), patch("room_plans.plans", return_value=source):
            self.assertFalse(self.warnings(doc))
            doc["heat"]["35,36"] = 100
            warning, = self.warnings(doc)
            self.assertIn("1 changed chunk", warning["message"])
            self.assertIn("100/255", warning["message"])
            self.assertEqual(warning["pos"], [284, 292, 0])
