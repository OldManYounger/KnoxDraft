# SPDX-License-Identifier: MPL-2.0
"""Verify compartment lookup independently of the editor and the game process."""
from copy import deepcopy
import json
import unittest
from unittest.mock import patch

import _paths  # noqa: F401
import loot_inspector


def lookup(room, container):
    return loot_inspector.distributions({"room":room,"container":container})


def selected(result):
    return [(row["room"],row["type"]) for row in result["sections"]]


def procedural(*names):
    return dict(procedural=True,procList=[dict(name=n,min=0,max=1) for n in names])


class LookupTests(unittest.TestCase):
    def setUp(self):
        self.rooms={
            "sample":{"all":procedural("Shared"),"shelves":procedural("Books","Books","Missing"),
                      "other":procedural("Spare")},
            "empty":{"desk":{},"other":{"rolls":0,"items":[]}},
            "special":{"display":procedural("Shared")},
            "bag":{"rolls":1,"items":["One",2],"junk":{"rolls":1,"items":[]}},
            "all":{"desk":procedural("Paper"),"other":procedural("Global")},
        }
        self.pools={name:{"rolls":1,"items":[name,1]}
                    for name in ("Books","Shared","Global","Spare","Paper","Unused")}
        self.tables=self.enterContext(patch.object(loot_inspector,"tables",return_value=(self.rooms,self.pools)))

    def test_invalid_requests_are_rejected_before_accessing_files(self):
        valid=dict(room="sample",container="desk")
        for data in (None,[],{},{"room":"sample"},{"container":"desk"},
                     {**valid,"project":{}},{**valid,"container":""},{**valid,"container":3},
                     {**valid,"room":None},{**valid,"room":[]},
                     {**valid,"container":"a"*129},{**valid,"room":"b"*81}):
            with self.subTest(data=data),self.assertRaises(ValueError):
                loot_inspector.distributions(data)
        self.tables.assert_not_called()
        self.assertEqual(selected(lookup("r"*80,"c"*128)),[("all","other")])

    def test_shared_and_exact_exclude_unrelated_tables_but_keep_unresolved_names(self):
        before=deepcopy((self.rooms,self.pools))
        result=lookup("sample","shelves")
        self.assertEqual(selected(result),[("sample","all"),("sample","shelves")])
        self.assertEqual(set(result["pools"]),{"Shared","Books"})
        self.assertEqual([row["name"] for row in result["sections"][1]["rule"]["procList"]],
                         ["Books","Books","Missing"])
        self.assertEqual((self.rooms,self.pools),before)
        self.assertEqual(json.loads(json.dumps(result,allow_nan=False)),result)

    def test_other_outdoors_and_room_without_a_matching_container(self):
        result=lookup("sample","unlisted")
        self.assertEqual(selected(result),[("sample","all"),("sample","other")])
        self.assertEqual(set(result["pools"]),{"Shared","Spare"})
        for room in ("","unknown","special","bag"):
            with self.subTest(room=room):
                self.assertEqual(selected(lookup(room,"desk")),[("all","desk")])
                self.assertEqual(selected(lookup(room,"unlisted")),[("all","other")])
        # A portable bag's nested junk table isn't a room definition.
        self.assertEqual(selected(lookup("bag","junk")),[("all","other")])

    def test_explicit_empty_mapping_blocks_fallback(self):
        exact=lookup("empty","desk")
        self.assertEqual(selected(exact),[("empty","desk")])
        self.assertEqual(exact["sections"][0]["rule"],{})
        self.assertEqual(exact["pools"],{})
        other=lookup("empty","unlisted")
        self.assertEqual(selected(other),[("empty","other")])
        self.assertEqual(other["sections"][0]["rule"]["items"],[])
        self.assertEqual(other["pools"],{})

    def test_specific_global_rule_is_separate_from_room_fallback(self):
        result=lookup("sample","desk")
        self.assertEqual(selected(result),[("sample","all"),("sample","other")])
        self.assertEqual(result["comparison"],[dict(room="all",type="desk",rule=procedural("Paper"))])
        self.assertEqual(set(result["pools"]),{"Shared","Spare","Paper"})
        self.assertNotIn("comparison",lookup("empty","desk"))

    def test_missing_registries_or_pool_definitions_do_not_invent_candidates(self):
        self.pools.clear()
        result=lookup("special","display")
        self.assertEqual(selected(result),[("special","display")])
        self.assertEqual(result["pools"],{})
        self.rooms.clear()
        self.assertEqual(lookup("special","display"),{"sections":[],"pools":{}})


class StockLookupTests(unittest.TestCase):
    def test_different_container_types_and_specific_shelf_overrides(self):
        metal=lookup("kitchen","metal_shelves")
        self.assertIn("KitchenCannedFood",metal["pools"])
        self.assertIn("KitchenDryFood",metal["pools"])
        self.assertNotIn("KitchenBook",metal["pools"])
        shelves=lookup("kitchen","shelves")
        rows=shelves["sections"][0]["rule"]["procList"]
        books=next(row for row in rows if row["name"]=="KitchenBook")
        self.assertIn("furniture_shelving_01_23",books["forceForTiles"].split(";"))
        self.assertIn("BookCooking1",shelves["pools"]["KitchenBook"]["items"][::2])

    def test_direct_loot_junk_aliases_and_empty_room(self):
        outside=lookup("","bin")
        self.assertEqual(selected(outside),[("all","bin")])
        direct=outside["sections"][0]["rule"]
        self.assertTrue(direct["items"])
        self.assertTrue(direct["junk"]["items"])
        self.assertEqual(outside["pools"],{})
        self.assertEqual(lookup("clinic","counter")["pools"],lookup("medical","counter")["pools"])
        empty=lookup("empty","bin")
        self.assertEqual(selected(empty),[("empty","all")])
        self.assertEqual(empty["sections"][0]["rule"]["items"],[])

    def test_full_room_results_are_not_limited_to_the_short_atlas_preview(self):
        self.assertGreater(len(lookup("mechanic","crate")["pools"]),18)
