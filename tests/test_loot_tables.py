# SPDX-License-Identifier: MPL-2.0
"""Exercise installed loot declarations and synthetic tables without executing Lua."""
import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

import _paths  # noqa: F401
import loot_tables as loot


class TableReaderTests(unittest.TestCase):
    def setUp(self):
        temp=TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        root=Path(temp.name)
        self.folder=root/"media/lua/server/Items"
        self.folder.mkdir(parents=True)
        self.enterContext(patch.object(loot,"GAME",root))
        loot.tables.cache_clear()
        self.addCleanup(loot.tables.cache_clear)

    def write(self, file, text):
        (self.folder/(file+".lua")).write_text(text,encoding="utf-8-sig")

    def test_static_tables_and_all_selector_fields(self):
        self.write("Distributions",r'''
            --[[ local distributionTable={ghost={}} ]]
            -- local distributionTable={ghost={}}
            print("local distributionTable={ghost={}}")
            local distributionTable = {
                ["sample-room"] = {
                    rules = { procedural=true, procList={
                        {name='Stock', min=0, max=9, weightChance=3.5},
                        {name="Other", min=0, max=99, forceForTiles="a;b"},
                        {name="Other", min=1, max=1, forceForZones="rich"},
                        {name="Other", min=1, max=1, forceForItems="seat"},
                        {name="Other", min=1, max=1, forceForRooms="hall"}
                    }},
                    other = {rolls=0; items={}},
                },
                all = { mail = { rolls=1, items={"Repeated",2,"Repeated",1} } },
            }
            table.insert(Distributions, 1, distributionTable)
        ''')
        self.write("ProceduralDistributions",r'''
            ProceduralDistributions.list={
                Other=Stock,
                Stock={rolls=2,items={"one--id",0.25, -- inline
                    "two\"id", 1e-2},isShop=false, junk={rolls=1,items={}}}
            }
        ''')
        self.write("SuburbsDistributions",'''
            -- SuburbsDistributions.ignored = SuburbsDistributions.all
            SuburbsDistributions.newname = SuburbsDistributions.all
        ''')
        rooms,pools=loot.tables()
        self.assertEqual(set(rooms),{"all","newname","sample-room"})
        self.assertEqual(rooms["newname"],rooms["all"])
        self.assertEqual(rooms["all"]["mail"]["items"],["Repeated",2,"Repeated",1])
        self.assertEqual(rooms["sample-room"]["other"],{"rolls":0,"items":[]})
        rows=rooms["sample-room"]["rules"]["procList"]
        self.assertEqual(rows[0],dict(name="Stock",min=0,max=9,weightChance=3.5))
        for row,field,term in zip(rows[1:],["Tiles","Zones","Items","Rooms"],["a;b","rich","seat","hall"],strict=True):
            self.assertEqual(row["forceFor"+field],term)
        self.assertEqual(pools["Stock"],pools["Other"])
        self.assertEqual(pools["Stock"]["items"],["one--id",0.25,'two"id',0.01])
        self.assertIs(pools["Stock"]["isShop"],False)
        self.assertEqual(pools["Stock"]["junk"],dict(rolls=1,items=[]))

    def test_resolve_shared_item_and_nested_junk_tables(self):
        self.write("Distribution_DeskJunk",'''
            ClutterTables = ClutterTables or {}
            ClutterTables.DeskItems = { "Example", 8 }
            ClutterTables.DeskJunk = { rolls=1, items=ClutterTables.DeskItems }
        ''')
        self.write("Distribution_BagsAndContainers",'''
            BagsAndContainers.Tote = { rolls=1, items={"BagFiller", 1} }
        ''')
        self.write("Distributions",'''
            local distributionTable={ office={
                desk={rolls=2,items={},junk=ClutterTables.DeskJunk,bags=BagsAndContainers.Tote},
                other={procedural=true,procList={}}
            }}
        ''')
        self.write("ProceduralDistributions",'''
            ProceduralDistributions.list = { Example = {rolls=1, junk=ClutterTables.DeskJunk} }
        ''')
        rooms,pools=loot.tables()
        desk=rooms["office"]["desk"]
        self.assertEqual(desk["junk"],dict(rolls=1,items=["Example",8]))
        self.assertEqual(desk["junk"],pools["Example"]["junk"])
        self.assertEqual(desk["bags"]["items"],["BagFiller",1])
        self.assertEqual(rooms["office"]["other"]["procList"],[])
        self.assertIs(loot.tables()[0],rooms)

    def test_missing_truncated_dynamic_and_oversized_inputs(self):
        with self.assertRaisesRegex(ValueError,"Missing Distributions"):
            loot.tables()
        for value in ("{", "{a={n=func()}}", "{a={items={1, x=0}}}", "{a={rolls=1e999999}}",
                      "{a="+"{"*28+"}"*29, "{a={rolls=2*2}}", "{a={'open}}"):
            self.write("Distributions","local distributionTable="+value)
            with self.subTest(value=value),self.assertRaises(ValueError):
                loot.tables()
        self.write("Distributions","local distributionTable={test={}}")
        with patch.object(loot,"_LIMIT",5),self.assertRaisesRegex(ValueError,"exceeds"):
            loot.tables()


class InstalledTableTests(unittest.TestCase):
    def test_stock_rooms_aliases_defaults_and_named_pools(self):
        rooms,pools=loot.tables()
        self.assertGreater(len(pools),1000)
        self.assertEqual(rooms["clinic"],rooms["medical"])
        self.assertEqual(rooms["garage"],rooms["mechanic"])
        self.assertTrue(rooms["all"]["other"]["procList"])
        self.assertTrue(rooms["all"]["bin"]["items"])
        self.assertTrue(rooms["all"]["bin"]["junk"]["items"])
        self.assertTrue(pools["KitchenBook"]["rolls"])
        self.assertTrue(pools["KitchenBook"]["items"])
        rules=rooms["kitchen"]["shelves"]["procList"]
        self.assertTrue(any(r["name"]=="KitchenBook" and r.get("forceForTiles") for r in rules))
        self.assertTrue(any(r.get("forceForZones") for r in rooms["kitchen"]["freezer"]["procList"]))
        self.assertTrue(any(r.get("forceForRooms") for r in rooms["bathroom"]["counter"]["procList"]))
        self.assertTrue(json.dumps((rooms,pools),allow_nan=False))
