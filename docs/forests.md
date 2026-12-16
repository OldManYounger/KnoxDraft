# Forest brush

Press **W** or choose **Map → Forest brush** on floor **0**. Start with **Mixed woodland** and drag on open grass. Hover for a preview in top-down or isometric view. Use **[** and **]** to resize, **Space + drag** to pan and **B** to return to the tile library.

## Choose how trees grow

**Fixed tiles** is the default. Pick it to specify species, shrubs, flowers or grass. **Procedural** places native tree markers and lets Project Zomboid generate the forest in a new save. You can use both modes in the same map. Existing brushes open in Fixed tiles unless saved in Procedural mode.

1. Press **W** on floor 0, choose **Procedural**, and pick a **Biome**. Try **Mixed birch** for a varied stand or **Pine (PH)** for a pine forest. There are nine choices. **Deep forest (random)** leaves the biome mix to the game.
2. Use open stock grass such as `blends_natural_01_32`. Start with **Density** at 65%, **Tree gap** at 1 and **Jumbo** at 25%. Drag to paint, or select a rectangle with **V**, return to **W** and click **Fill selection**. Use **Replace** if the intended squares already contain foliage.
3. Select **Vegetation**, press **I** and click a marker to see its biome and native ID. **Erase → Your markers only** removes the markers you painted, leaving other vegetation alone. Use **Ctrl+Z** to restore exactly what a Replace pass covered. Switching back to Fixed tiles restores the foliage mix.
4. Save and export as usual. Check the result in a **fresh save**. Existing saves may already contain generated vegetation.

**Density** and **Tree gap** control marker placement. **Jumbo** controls the proportion of large markers. The brush seed repeats the marker pattern. Zomboid chooses the final species, size and number of trees and can put trunks nearby. Some marked squares can become shrubs, grass or rocks. Use Fixed tiles for a particular tree at a particular location.

Each marker overrides the WorldGen biome only on its own square. An overlapping biome zone still supplies its foraging value. The editor uses local tree weights to estimate the canopy and shows a mixed preview where weights are unavailable. The native marker and biome survive save, recovery, layer copy and paste, prefabs and editable ZIP round trips. Keep the whole ZIP when exchanging sources. A standalone TMX contains only the marker tiles.

## Paint a stand or a clearing

- **Add** fills open ground and leaves existing vegetation alone. On a dense imported map, try **Replace** to plant a different mix on existing growth too. It replaces only the spots where a new plant lands.
- **Erase** thins all supported foliage, only trees, ground cover and shrubs, or the exact variants in enabled groups. **Trees only** includes recognized native tree markers and younger trees. A 30% erase pass is a quick way to open paths through dense trees.
- **V** lets you drag a rectangular selection. Press **W** again. Dragging is now clipped to the rectangle. **Fill selection** or **Erase foliage** applies to its entire area, ignoring brush size, shape and soft edges. To replace a dense forest with a sparse one, erase all foliage at 100% first, then add the sparser mix. Press **Esc** to deselect.
- A drag or selection fill takes one undo step. Use **Ctrl+Z** and **Ctrl+Y** to undo and redo. **Esc** cancels a drag. Fills larger than one cell offer a Cancel button that restores the original area.

## Tune a fixed mix

Pick Mixed woodland, Pine forest, Hardwood grove, Woodland edge, Shrub thicket, Wildflower meadow, Open field or Grass only. The checkboxes enable groups. **Click a group name** to choose individual species or variants by thumbnail. The available choices come from the installed tile catalog. Build 42.22.2 supplied 75 choices across eight groups, including 11 tree species.

| Control | Effect |
|---|---|
| Size and shape | Set the diameter of a round brush or width of a square from 1 to 101 tiles. |
| Density | Set the chance that an eligible square is painted or erased. A lower density leaves more gaps. |
| Soft edge | Fade the outer part of each stamp. Set to zero for a crisp edge. |
| Clumps | Raise to gather similar plants into patches, or lower for a more even scatter. |
| Tree gap | Leave 0–5 clear tiles between trunks, including neighboring trees beyond the selection. Where a tree cannot fit, another enabled plant can fill the spot. |
| Group weight | Set the relative frequency among eligible groups. Weights of 30 and 10 give the first group about three times as many chances as the second. The numbers need not add up to 100. |
| Seed | Keep the seed, map, settings and stroke path the same to repeat a pattern. Use the shuffle button or **New seed after each stroke** for different passes. Moving the project changes the world coordinates used for the pattern. |

Click the **save icon beside the preset** to name a brush. Select it under **My brushes** to reuse it on another map, update it, save a copy or delete it. The reset arrow restores the preset. **Ctrl+S** saves the map. Local brush settings live separately in `projects/forest-brushes.json`. A downloaded project or mod contains the painted tiles and needs no saved brush file.

## Placement and game behavior

The brush writes trees, bushes, plants and flowers to **Vegetation** and grass to **Floor detail**. Hidden or locked layers are protected. It skips missing ground, water, buildings, room interiors, structures, player starts, crops and loot-bearing bushes. Keep **Natural ground only** and **Protect road and parking zones** enabled to avoid pavement and marked roads or parking. A selection does not override these checks. If a pass makes no changes, check the selection, terrain, layer visibility, enabled groups and density. Try another seed or switch from Add to Replace.

The hover outline marks the footprint. Small stamps display translucent sprites at close zoom. Large stamps and distant views use a sample of colored dots. A tree's canopy can extend past the selection even though its trunk is inside it.

Painting changes physical vegetation. Use **Zones and overlays** separately for map polygons, foraging or zombie population. The playable export uses a local biome image to protect fixed plants and edited clearings while allowing procedural markers to generate. The exported copy preserves the foraging channel, including any explicitly authored zones. Unchanged native cells inherit their original data. No additional mod, script or installation step is required for foliage.

Even with fixed tiles, the game determines seasonal flowers, grass appearance and tree maturity. A neighboring giant tree can occasionally occupy a painted trunk position.

## Repeat the checks

Run the following from the project root using the development Python environment. Keep one game instance open at most. Each command must finish before the next one starts.

```powershell
$py = (Get-Command python -CommandType Application | Select-Object -First 1).Source
node --test tests/forest.test.mjs
& $py -B -m unittest discover -s tests -p test_forest.py -v
$env:ZM_TEST_WORLDED = '1'
& $py -B -m unittest discover -s tests -p test_foliage.py -v
& $py -B -m unittest discover -s tests -p "test_procedural*.py" -v
$env:CHROME_CHANNEL = 'msedge'
& $py -B tests/forest_ui.py
$run = Get-ChildItem build/forest-tests/run-*/verification.json | Sort-Object LastWriteTime -Descending | Select-Object -First 1
$stage = (Get-Content -Raw -LiteralPath $run.FullName | ConvertFrom-Json).stage
& $py -B tests/playtest.py --control --forest-probe --reload
& $py -B tests/forest_game.py --stage $stage --reload
& $py -B tests/forest_game.py --trees --reload
& $py -B tests/procedural_game.py --reload
```

The browser check paints across a cell boundary, changes biomes, reopens saved markers and tests a copy of cell 32,46. The Solo checks compare the loaded plot and foraging zones against the control in isolated project-local profiles. The high-density test lists any retained stock giant trees. The procedural test compares mixed birch, pine and fixed hemlocks. Use `--prepare` in place of `--reload` on the procedural test to inspect only the export.
