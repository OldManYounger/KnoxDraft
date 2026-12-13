# Forest brush

Press **W** or choose **Map → Forest brush** on floor **0**. Start with **Mixed woodland** and drag on open grass. Hover for a preview in top-down or isometric view. Use **[** and **]** to resize, **Space + drag** to pan and **B** to return to the tile library.

## Paint a stand or a clearing

- **Add** fills open ground and leaves existing vegetation alone. On a dense imported map, try **Replace** to plant a different mix on existing growth too. It replaces only the spots where a new plant lands.
- **Erase** thins all supported foliage, only trees, ground cover and shrubs, or the exact variants in enabled groups. **Trees only** includes recognized native tree markers and younger trees. A 30% erase pass is a quick way to open paths through dense trees.
- **V** lets you drag a rectangular selection. Press **W** again. Dragging is now clipped to the rectangle. **Fill selection** or **Erase foliage** applies to its entire area, ignoring brush size, shape and soft edges. To replace a dense forest with a sparse one, erase all foliage at 100% first, then add the sparser mix. Press **Esc** to deselect.
- A drag or selection fill takes one undo step. Use **Ctrl+Z** and **Ctrl+Y** to undo and redo. **Esc** cancels a drag. Fills larger than one cell offer a Cancel button that restores the original area.

## Tune a mix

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

Painting changes physical vegetation. Use **Zones and overlays** separately for map polygons, foraging or zombie population. The playable export uses a local biome image to keep Build 42 from substituting different plants on edited squares. The exported copy preserves the foraging channel, including any explicitly authored zones. Unchanged native cells inherit their original data. No additional mod, script or installation step is required for foliage.

Test in a fresh save. The game determines seasonal flowers, grass appearance and tree maturity, and may generate additional vegetation on neighboring squares. A stock giant tree can occasionally occupy a painted trunk position. The editor preview shows the authored sprites.

## Repeat the checks

Run the following from the project root using the development Python environment. Keep one game instance open at most. Each command must finish before the next one starts.

```powershell
$py = (Get-Command python -CommandType Application | Select-Object -First 1).Source
node --test tests/forest.test.mjs
& $py -B -m unittest discover -s tests -p test_forest.py -v
$env:ZM_TEST_WORLDED = '1'
& $py -B -m unittest discover -s tests -p test_foliage.py -v
$env:CHROME_CHANNEL = 'msedge'
& $py -B tests/forest_ui.py
$run = Get-ChildItem build/forest-tests/run-*/verification.json | Sort-Object LastWriteTime -Descending | Select-Object -First 1
$stage = (Get-Content -Raw -LiteralPath $run.FullName | ConvertFrom-Json).stage
& $py -B tests/playtest.py --control --forest-probe --reload
& $py -B tests/forest_game.py --stage $stage --reload
& $py -B tests/forest_game.py --trees --reload
```

The browser check saves a separate copy of cell 32,46 and compares both packages and each biome pixel. The Solo check compares the loaded plot and foraging zones against the control in isolated project-local profiles. The separate high-density test lists any retained stock giant trees.
