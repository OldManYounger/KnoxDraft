# Editing a vanilla map copy

## Try a known house

1. Open [the Windows app](../Launch%20KnoxDraft%20Desktop.cmd) or [the browser editor](../Launch%20KnoxDraft.cmd). Save any open project. Choose **File → Import vanilla cells** or click **Atlas** in Navigator. The first atlas scan reads installed maps and may take a few seconds. Use the mouse wheel to zoom and right-drag to pan.
2. Enter **Cell X 35**, **Cell Y 35**, **Columns 2**, **Rows 1**. Enter a **Project name** or leave it blank for an automatic Kentucky name. Click **Import as new project**. Each copy gets its own mod ID, even if you reuse a name.
3. Press **Ctrl+S**. Open **File → Open project**, choose the copy by name, then **Export → Build mod**. With no edits, expect **6 / 6** native files unchanged and **Original files · Verified intact**. Download **Native ZIP** to inspect the files.
4. Close the results and use **Go to** with **X 8973**, **Y 9198**, **Floor 0**. Use **P** to place the primary spawn on that square. Pick **Blue carpet** and paint the floor one square east at **8974, 9198**. **Map → Source and changes** should show one edited tile position. Click its row to inspect it. Undo and redo it.
5. Save and choose **Playtest → Build for playtest → Launch game**. Start a new **Solo** save and choose your project name. The original living room should have your new carpet. The playtest runs offline in a fresh profile under `test-environment/`.

To compare your results, review the locally generated screenshots in `build/world-tests/` after running the [browser checks](#repeat-the-checks).

## Trees on an imported map

Some native tiles mark a tree's position and leave the species to the game. KnoxDraft reads the local biome map and the installed WorldGen tree weights to preview those markers. The same world square keeps its appearance across reloads and different import sizes. Changing a biome can change the species shown there. Squares without usable tree weights use a mixed preview. Named trees keep their own species. A particular save can differ with world generation and the season.

Select **Vegetation**, press **I** and click a tree to see its native tile ID. **Native tree marker** identifies an estimated species. Sampling or saving keeps the marker. To specify a species yourself, paint a named tree from the tile library or use the [forest brush](forests.md).

Existing projects use the new preview when reopened. To check a mixed stand, import cell **39, 37** and use **Go to** with **X 10216**, **Y 9592**, **Floor 0**. Switch between **Isometric** and **Top-down** to see the canopy and the individual squares.

## Where changes go

Each import receives a new name, mod ID and project identity. Saving, recovery and **Save a copy** use `projects/`. Coordinates are fixed to the selected source cells. Enabling the mod overrides those coordinates for that game. **The original map files stay read-only.** Even if you import the same cells again, you get another independent project.

The editor reads the installed Build 42 map from `media/maps/Muldraugh, KY`. It stores source hashes in the project. It verifies the source on import and checks again before and after compilation. A changed game installation can invalidate the reference. Keep your project backup and import a fresh copy after an incompatible update. Never extract output over the game.

| Output | Use |
|---|---|
| **Download .zmap** | Project backup. A matching installed vanilla map is still required to rebuild a copy. |
| **Editable ZIP** | [Exchange](interchange.md) with mapping tools. Keep the project metadata and room identity properties. |
| **Native ZIP** | Complete native cell files under `lots/`. Each cell contains a lotheader, lotpack and chunkdata file. The zero-edit check compares bytes and decoded data. Additional gameplay layers belong to the playable packages. |
| **Local ZIP** | Standalone mod folder. The game supplies existing rooms and the exporter includes any required room changes as a Lua file inside the mod. |
| **Workshop ZIP** | Private Workshop item with the same playable mod, preview and metadata. No upload takes place. Review distribution rights before sharing any derived map. |

Each build has a new folder at `build/editor/<build ID>/`. Read `vanilla-report.json` for original and output hashes, edited positions by count, room and building counts and collision changes. See `checks.json` for staged hashes and map order. For groups spanning multiple rows and columns, keep the linked secondary map folder with the primary one. The editor separates alternating columns to avoid the game's legacy diagonal coverage rule. Use the primary map as the spawn region.

## Select and delete zones

For existing zones, **Z → click → Enter** opens [zone properties](zone-properties.md). The **Zones** dialog also lists placed zones, room definitions, vanilla records and heat chunks. [Vehicle settings](zone-properties.md#create-vehicle-parking) covers preset and custom stalls.

1. Press **Z** or choose **Map → Select zones**. Pick **Room** in the **Select** dropdown to see just the room definitions. Use **Page Up** or **Page Down** to choose the floor.
2. Click inside a definition. The selection bar shows its name, size, coordinates and floor. If several zones overlap, click again, use the arrows or press **[** and **]** to cycle. The pencil opens the selected room for editing.
3. Press **Delete** to remove just that definition. A room made of several linked rectangles offers **Delete part** and **Delete room**. **Shift+Delete** removes the entire linked room. The walls, furniture and floor stay in place. **Esc** deselects and **Ctrl+Z** undoes the last change.
4. Save and rebuild to test in a fresh world. For a quick example, import **35,35**, go to **8973,9199** on floor 0, and delete the whole living room. Check that both rectangles disappear and the upstairs bathroom remains.

The same tool selects roads, vehicle stalls, gameplay zones, biomes, streets, map features, extra spawns, zombie heat and vanilla zones. Removing a road leaves the painted surface. **P** moves the required start point. Heat selection works in 8 × 8 chunks. **Shift+Delete** clears the area connected by shared edges at the same value.

On an imported copy, **Vanilla zone** includes rectangles, polygons and paths. **Delete** saves an exclusion in this project. The playable mod filters the matching record when the game loads the map. **Hide** is for legacy records the game ignores and affects the editor only. **Locked** explains cases such as a zone crossing the project edge, an ambiguous record or a protected building. Import all cells a zone covers to bring it within the project. Original buildings that cross cell boundaries still require their rooms to stay intact.

## Change rooms and buildings

Start from **File → Import vanilla cells** or open a saved copy. The editor can recover links in older projects when the installed source hashes and original rectangles match unambiguously. Recovery happens in memory. Save a copy to keep the upgraded project separately. If original rooms remain locked, keep a backup and import the source cells again.

1. For a known test, import cell **35,35**. Choose **Edit → Map objects**, search for `livingroom` and click **Edit** beside the first rectangle. Change its type to `library` and width from 4 to 3. Apply the changes. The name applies to both parts of this room. The width applies to the selected rectangle.
2. To extend an original building, press **M** and drag a room on free space. Open the added room in **Map objects**. Under **Building**, choose its **Join** entry. The nearest buildings appear first. For a new house, leave **Auto-join** on while drawing its adjoining rooms. Use [Group rooms](buildings.md#group-rooms) to review or change the connections. Placing a prefab assigns a fresh identity to each building saved in it.
3. Use the trash icon to delete a rectangle. For a room made of multiple rectangles, **Edit → Remove whole room** deletes all its parts. Removing the last room removes its building definition. Use **Ctrl+Z** to undo after closing the dialog.
4. Paint the physical structure to match. Room boundaries and tiles are independent. Changing a name leaves the walls in place. Removing a garage definition leaves the garage tiles until you remove them too. Review **Buildings → Check rooms** and **Map → Source and changes**.
5. Save, build and review the counts of added, updated and removed buildings. Use **Playtest → Launch game** after building, or install **Local ZIP**. Start a **fresh save** for the new layout. You can save and continue that playthrough with the same mod enabled.

The [building guide](buildings.md) covers placing and editing complete buildings.

### What a player needs

Install the map as usual and enable it. Both playable archives contain the same mod. For a structural change in a populated cell, the exporter generates a map-specific Lua file inside `42/media/lua/shared/`. It runs through the game's built-in building editor while loading the map, before player construction and saved exploration data are restored. It checks the expected original layout, removes duplicate references to the same building and registers the edited rooms using the game's ID allocator. The mod requires no manual XML changes, Java patch, debug flag or separate room library. Projects without room or heat changes, native zone changes or private vehicle distributions retain their data-only export.

The installed source remains read-only. Changing a map mod mid-save can leave old chunks or saved state. Use a new save to test each revised export. If another mod changes the same buildings, review the atlas and load order. Search the game console log for `ZMROOM |` to see whether the update verified or encountered a conflict.

## Test zombie heat in Solo

1. Press **V**, drag a small outdoor area, then open **Zones → Zombie heat**. Each touched 8 × 8 chunk gets the full value. Start with **1–5**. A value of **0** clears the base heat, though zombies can still move into that area. Heat sets population density. It does not specify a zombie count.
2. Choose **Apply to area**, save and use **Export → Build mod**. Check the number of changed chunks and their peak value. A warning at 32 or higher is advisory. Export preserves the full 0–255 range. High settings across many chunks can produce thousands of zombies and slow the game.
3. Use **Playtest → Build for playtest → Launch game** for an isolated test, or install the entire new **Local ZIP** mod in place of its earlier version. Keep both `common` and `42`. Enable just the map and start a **fresh Solo** game. Choose the primary map. Use **Urban Focused** distribution, enable zombies and approach from outside the painted area. Spawn protection, population multipliers, random variation and migration affect what you see. Existing saves retain population history.
4. For troubleshooting, look for `ZMHEAT |` followed by the map name and `activated`, then `restored`, in the game console log. Changed heat adds two internal map directories ending in `_HeatSlot` and `_HeatData`. Keep them with the map even if the game lists overlapping cells. They provide population data during initialization and contain no buildings. The generated Lua leaves game settings alone. No extra installation is required.

The heat component targets Build 42.22.2 Solo. Multiplayer and dedicated servers are outside this implementation. Rebuild from the saved project for earlier exports. The native archive alone does not include the playable component.

## Authoring tools

- Choose a sprite and press **R**, **Shift+R** or **X** for a [directional variant](transforms.md). Try `furniture_seating_indoor_03_40`. **U** draws a rectangle.
- Use [Buildings](buildings.md#add-a-basement) to build or retrofit fixed basements and cut or refill stair openings. Use [Zones](zone-properties.md#create-a-procedural-basement) to let the game pick an interior.
- Use **V** to drag an area. Open **Zones**, select a feature and choose **Apply to area**. Place vehicle stalls, gameplay zones, biomes, streets, rectangular map features or an extra player spawn. Heat affects every 8 × 8 chunk touched by the selection. The controls also toggle the feature and heat overlays. **Map → Reference zones** shows original zone shapes on the active floor.
- **Map → Loot preview** lists candidate distributions by room and container. Press **Q** to [inspect a placed container](editor.md#inspect-container-loot) and see which rules match its surroundings.
- **Atlas → Workshop footprints** shows potential overlaps for installed mods when you select a `108600` Workshop folder during [setup](../README.md#first-launch). Leave that folder blank to turn checks off. Check the active mod list and load order separately. **Map → Mod details & dependencies** sets credits, description and required mod IDs.
- **Map → Add custom tileset** registers a local mapping PNG by matching its filename to a tile definition in an installed provider. Use a 1024-pixel-wide sheet with 256-pixel rows, at most 16 MiB and 16,384 pixels high. The provider supplies game textures. Keep the mod dependency enabled. The isolated launcher only supports standalone maps.

## Limits

- Original buildings extending across a cell boundary must keep their room definitions. Keep each new building within one cell. The exporter checks for overlaps, including room footprints from adjacent cells.
- B42 generates procedural basements from the map that owns the cell. The local and Workshop exports register eligible vanilla markers under the new map, including their stair locations, access styles and your edits. Deleted markers stay excluded. Test in a new save. The game can pick a different layout even with the same seed. In Solo on 42.23.0, cell 31,46 retained its basement and entrance, with two underground rooms where the original game had generated three. Fixed underground tiles remain editable independently.
- The game's illustrated map is a separate layer. Check it manually after major layout changes. Removing a room leaves any pre-existing map outline intact.
- Some game-only vegetation and marker IDs use substitute artwork or placeholders. Their original IDs survive export. The editor shows a warning. Review collision and visual details in a new save.
- Original zones are retained by default. Deleting a zone does not erase separate map artwork or terrain. The source comparison shows up to 100 changed positions and counts other changes separately.
- Select one to four cells on each axis. The project limit is 64 MiB. Dense locations may need a smaller selection. If there is no safe ground in the selection, choose a suitable spawn before playtesting.
- We tested the original import and export workflow on Build 42.22.2 and basements on Build 42.23.0, both on one Windows PC. The offline validator checks staged files locally. Steam submission, multiplayer, third-party mod combinations and another physical PC remain untested.

## Repeat the checks

Run these developer checks from the project root with the local mapping tools, game, Chrome, Playwright, Node and a compatible Java runtime for the offline Workshop validator. The game checks create disposable profiles and close each test client. The control and edited runs with `--reload` each use a second client without debug mode and compare the saved character token.

```powershell
$py = (Get-Command python -CommandType Application | Select-Object -First 1).Source
$env:ZM_TEST_WORLDED = '1'
$env:ZM_TEST_TRANSFORM_UI = '1'
# To enable Lua checks, set ZM_TEST_LUA51_DLL to a trusted local Lua 5.1 DLL.
# To use an accepted terms version for game tests, explicitly set ZM_TEST_OPTIONS_INI as described in the README.
& $py -B -m unittest discover -s tests -v
node --test tests/*.test.mjs
& $py -B tests/editor_ui.py
& $py -B tests/editor_ui.py --world
& $py -B tests/authoring_ui.py
& $py -B tests/rooms_ui.py
& $py -B tests/roofs_ui.py
& $py -B tests/loot_ui.py
& $py -B tests/zones_ui.py
& $py -B tests/vehicles_ui.py
& $py -B tests/playtest.py --vehicle-probe --control --reload
$run = Get-ChildItem build/vehicle-tests/run-*/verification.json | Sort-Object LastWriteTime -Descending | Select-Object -First 1
$stage = (Get-Content -Raw -LiteralPath $run.FullName | ConvertFrom-Json).stage
& $py -B tests/vehicles_game.py --stage $stage --reload
& $py -B tests/vehicles_game.py --mix --reload
& $py -B tests/playtest.py --zone-probe --control --reload
& $py -B tests/zones_game.py --reload
& $py -B tests/playtest.py --control --reload
& $py -B tests/vanilla_game.py --rooms --reload
& $py -B tests/vanilla_game.py --rooms --group --reload
& $py -B tests/heat_game.py --control --reload
& $py -B tests/heat_game.py --zones --reload
& $py -B tests/heat_game.py --neighbor
& $py -B tests/vanilla_game.py --rooms --group --heat --reload
& $py -B tests/vanilla_game.py --designer --reload
& $py -B tests/roofs_game.py
```

The vanilla gameplay tests invoke the installed Workshop validator locally before launching. The heat tests observe natural spawns at a fixed seed in Rosewood with spawn removal and population noise disabled for comparison. They measure outdoor counts and chunk values, compare four cells to a matching control and verify the source hashes. The test observer and sandbox settings stay outside the shipped map.

The browser tests save round-trip results in `build/world-tests/results.json` and performance measurements in `build/browser-tests/performance.json`. See [desktop checks](desktop.md#smoke-tests) for the packaged Windows runtime.
