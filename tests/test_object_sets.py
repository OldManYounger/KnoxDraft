# SPDX-License-Identifier: MPL-2.0
"""Checks for stand-alone furniture, street and object groupings."""
from collections import defaultdict
from unittest import TestCase
from unittest.mock import patch

import _paths  # noqa: F401
from editor_assets import catalog
from object_sets import groups


def ids(group):
    return {piece[0] for piece in group["pieces"]}


class InstalledSets(TestCase):
    @classmethod
    def setUpClass(cls):
        cls.catalog=catalog()
        cls.sets=list(groups(cls.catalog))
        cls.by_tile=defaultdict(list)
        for group in cls.sets:
            for tile in ids(group):
                cls.by_tile[tile].append(group)

    def test_no_duplicates_placeholders_or_unavailable_tiles(self):
        seen=set()
        for row in self.sets:
            tiles=frozenset(ids(row))
            self.assertNotIn(tiles,seen)
            seen.add(tiles)
            self.assertTrue(row["name"].strip() and row["tags"].strip())
            self.assertGreaterEqual(len(tiles),2)
            self.assertEqual(len(tiles),len(row["pieces"]))
            for tile,section,role in row["pieces"]:
                sheet,slot=tile.rsplit("_",1)
                self.assertIn(int(slot),self.catalog[sheet]["tiles"])
                self.assertTrue(section and role)
        self.assertNotIn("walls_exterior_house_low_01_0",self.by_tile)
        self.assertNotIn("walls_exterior_house_01_17",self.by_tile)

    def test_wall_cabinets_have_matching_corners_across_distant_slots(self):
        prefix="fixtures_counters_01_"
        group,=self.by_tile[prefix+"19"]
        self.assertEqual(ids(group),{prefix+str(i) for i in (*range(16,20),*range(160,164))})
        self.assertIn("Oakwood",group["name"])
        self.assertIn("cupboard",group["tags"])
        self.assertIn([prefix+"161","Corners","East"],group["pieces"])

    def test_bed_uses_actual_facing_and_coordinate_of_each_part(self):
        prefix="furniture_bedding_01_"
        group,=self.by_tile[prefix+"2"]
        self.assertEqual(ids(group),{prefix+str(i) for i in (*range(4),*range(68,72))})
        self.assertIn([prefix+"2","East","0,0"],group["pieces"])
        self.assertIn([prefix+"3","East","1,0"],group["pieces"])

    def test_one_design_per_rug_even_when_the_editor_uses_facings_for_colours(self):
        prefix="floors_rugs_01_"
        border,=self.by_tile[prefix+"0"]
        self.assertEqual(ids(border),{prefix+str(i) for i in range(8)})
        orange,=self.by_tile[prefix+"24"]
        self.assertIn(prefix+"119",ids(orange))
        self.assertNotIn(prefix+"116",ids(orange))
        self.assertEqual(len(ids(orange)),12)

    def test_outdoor_sets_follow_named_records_and_nested_parts(self):
        picket,=self.by_tile["fencing_01_4"]
        self.assertEqual(picket["kind"],"fence")
        self.assertTrue({"fixtures_doors_fences_01_8","fencing_01_6"}<=ids(picket))
        self.assertNotIn("fixtures_doors_fences_01_4",ids(picket))
        road,=self.by_tile["street_trafficlines_01_18"]
        self.assertEqual(ids(road),{"street_trafficlines_01_"+str(i) for i in range(16,24)})
        self.assertEqual(road["kind"],"road")
        curb,=self.by_tile["street_curbs_01_0"]
        self.assertIn(["street_curbs_01_42","Near Sunken","S"],curb["pieces"])
        edge,=self.by_tile["overlay_grime_floor_01_28"]
        self.assertEqual(edge["kind"],"edge")
        self.assertIn("overlay_grime_floor_01_38",ids(edge))


class SafeFallback(TestCase):
    @patch("object_sets._records",return_value=[])
    def test_custom_grid_needs_unique_and_complete_positions_in_one_sheet(self,_):
        base=dict(GroupName="Blue",CustomName="Bench",Facing="S")
        props={"0":dict(base,SpriteGridPos="0,0"),"2":dict(base,SpriteGridPos="1,0")}
        data={"custom":{"tiles":[0,2],"props":props},"other":{"tiles":[0],"props":props}}
        group,=groups(data)
        self.assertEqual(ids(group),{"custom_0","custom_2"})
        self.assertEqual(group["kind"],"object")
        for invalid in ("0,0","2,0","1,0,1","?"):
            props["2"]["SpriteGridPos"]=invalid
            self.assertEqual(list(groups(data)),[])

    @patch("object_sets._records",return_value=[])
    def test_name_alone_and_conflicting_facings_are_ambiguous(self,_):
        props={"0":dict(GroupName="Red",CustomName="Chair",Facing="E"),
               "1":dict(GroupName="Red",CustomName="Chair",Facing="N"),
               "2":dict(GroupName="Red",CustomName="Couch",Facing="S")}
        data={"local":{"tiles":[0,1,2],"props":props}}
        group,=groups(data)
        self.assertEqual(ids(group),{"local_0","local_1"})
        props["1"]["Facing"]="E"
        self.assertEqual(list(groups(data)),[])
