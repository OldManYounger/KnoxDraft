# KnoxDraft editor guide

For the Windows app, use the [desktop launcher](desktop.md). Both launchers share manual saves and recovery snapshots. See [vanilla copies](vanilla.md) to start from the installed game and [buildings](buildings.md) to build a house.

## First session

1. Double-click [Launch KnoxDraft.cmd](../Launch%20KnoxDraft.cmd) in the project directory. Follow [first-launch setup](../README.md#first-launch) to choose your folders. Keep the command window open. If the launcher prints a fallback link, open it in Chrome or Edge within two minutes. The link works once. To open another session, use the launcher again.
2. If you have no saved projects, the editor opens an editable copy of Alder Rest. You can always return to it with **File → Open Alder Rest**. To try it, pick **Blue carpet** in Quick picks, drag over the oak floor, then try **Ctrl+Z** and **Ctrl+Y**. Press **Home** to center the spawn marker. Turn off the cutaway house icon to see the front walls.
3. Choose **File → New project** for a blank world. Specify a name, mod ID, starting cell coordinates, size and default terrain. Each cell is 256 × 256 tiles. The default origin of (43, 32) is the sample's location. Exporting replaces every cell covered by the project. Check other maps at that location yourself before using the mod in a shared setup.
4. Save with **Ctrl+S**. Click the project name or **File → Open project** to see saved maps and recovery snapshots. **File → Project settings** can change the origin, name and ID. **File → Save a copy** creates a separate project.
5. Save and close the editor tab when finished. Press **Ctrl+C** in the launcher window to stop its server. Files remain on disk.

## Drawing and navigating

| Control | Action |
|---|---|
| Wheel, right drag or Space + drag | Zoom at the pointer or pan. Click the navigator to jump. |
| Home, F, Go to | Center the spawn, fit the map or enter absolute game coordinates. X and Y increase along the grid axes. |
| Page Up / Page Down | Change the active floor. New projects allow −2 through 7 and vanilla copies allow −32 through 31. Use the stacked layers button to isolate the level. |
| G, C, map pin toggle | Show grid, fade front walls along room edges or toggle spawn and parking markers. |
| / | Search tile IDs, labels and properties. |
| I, then click | Sample only the selected layer on the current floor. An empty square or hidden layer leaves your tile selection unchanged. |
| Alt + click | Sample the top visible tile on the current floor and switch to its layer. |
| J | Toggle [Matching pieces](#find-matching-pieces) for the selected or sampled tile. |
| B, E, [ and ] | Paint or erase on the selected layer and change square brush size. Erasing the ground restores default terrain. |
| W, [ and ] | Open the [forest brush](forests.md) and change its size. On floor 0, drag to scatter foliage or press V, select a rectangle, then W and **Fill selection**. |
| L, U, K | Paint a straight line, filled rectangle or connected region. A selection limits the bucket. |
| R, Shift+R, X | [Rotate the selected sprite](transforms.md) clockwise or counterclockwise, or mirror it. The toolbar explains unavailable directions. |
| V, Ctrl+C, Ctrl+X, Ctrl+V | Select a rectangle, copy or cut the active layer, then click to paste on the copied layer. Empty squares are transparent. |
| Z | [Select zones](vanilla.md#select-and-delete-zones) on the current floor. Click again or use [ and ] to cycle through overlaps. |
| Enter or pencil | [Edit selected zone](zone-properties.md), including coordinates, size, properties and vehicle distributions. |
| Delete, Shift+Delete | In Select zones, remove one definition or its whole linked room or connected heat area. In the forest tool, choose **Erase** to thin plants. In the tile tools, Delete clears the active layer in a selection. |
| Esc | Cancel a stroke or deselect. |
| T | Drag to create a straight asphalt road and matching navigation rectangle on floor 0. Choose width in the toolbar. |
| M | Mark a room interior by dragging its rectangular footprint. Choose its identity in the toolbar. Paint the structure and furnishings separately. |
| P | Move the player spawn to a walkable tile on the active floor. |
| Q | Highlight containers on the current floor and [inspect their loot rules](#inspect-container-loot). |
| ? | Display controls in the editor. |

Choosing a library tile suggests a layer. Select a different layer to override it. To copy the floor beneath a table, select **Floor**, press **I** and click the table's square. You can sample a locked layer while it's visible. The eye and lock controls prevent painting hidden or locked layers.

You can paint a north doorway and a west wall on the same square. In **Layers**, use **Auto** to sample or erase the highlighted edge, or choose **North** or **West** to limit the operation to one side. For a rectangular selection, **Auto** includes both edges. See [working on a corner](buildings.md#work-on-a-corner).

Resize either panel by dragging its inner edge. On a narrow window use the toolbar's panel buttons. The top-down view simplifies doors and walls. Isometric art, cutaways and the low-zoom overview are editing aids. Check movement and actual appearance in game.

Press **Z** and click a room to edit or remove it directly. **Edit → Map objects** also provides a searchable list of rooms, roads and parking zones. In [vanilla copies](vanilla.md#change-rooms-and-buildings), use the **Building** selector on an added room to join it to an existing structure. Changing boundaries leaves painted tiles in place. Erasing asphalt retains the road zone. Roads can span cells. Keep new rooms and buildings inside one cell.

## Find matching pieces

1. Select a library tile or **Alt + click** the top visible tile on the map. To reach a piece underneath, select its layer, press **I** and click the square.
2. Click **Matching pieces** above the selected tile or press **J**. Try searching for `brown brick exterior wall` and selecting its north wall. The set includes corners, doorways, window openings, low walls, arches and gables from several sheets.
3. Use the first dropdown to switch sets when a piece belongs to several. Use **All pieces** to filter by role. Selecting a doorway or window opening offers fittings for its edge and shape where available. Choose the opening first, paint it, then put the fixture on its suggested layer at the same square. Hover a tile to check its ID and layer.
4. The lock keeps a set open while you browse other tiles. The expand button gives it more space. On short screens, typing in search brings the regular library back. Click the active tile thumbnail to unlock and browse that tile’s own set.

**Tags** lets you make a personal set. Enter comma-separated names, or click existing names to reuse them. Give two tiles the same tag and choose it in the first dropdown. Type `#` and a tag in search or select **Tagged** to find them later. Remove a name from the field to untag that tile. Tags stay in your working folder, separate from map saves and exports.

KnoxDraft uses the installed mapping definitions and verified stock links. A fitting, damage variant or overlay is a separate choice. **Same sheet** lets you browse the artwork when there is no specific match. Tiles on the same sheet can have different materials, sizes and uses.

## Inspect container loot

1. Press **Q** or choose **Map → Inspect container loot**. Zoom in until mint outlines appear, then click the base square of a container on the current floor. You can also select the container's layer, press **I**, click the container and choose **Inspect loot** in the tile panel.
2. Check the sprite, room, floor, world coordinates and overlapping zones. Use **Container on this square** to switch layers or inspect a freezer separately. Hiding a layer removes its containers from the picker. The rules still consider hidden furnishings.
3. Open a loot pool or search by part of an item ID or pool name. Each card shows its source, any matching condition and the available roll settings. **Excluded rules** explains which conditions failed or which defaults a match overrode. For example, in a kitchen, some bookshelf sprites select `KitchenBook` instead of ordinary kitchen supplies.
4. Close the inspector and keep clicking to compare squares. **Room overview** opens the existing room-wide preview. Press **B** to return to painting.

KnoxDraft reads the installed stock Lua declarations locally as data. It checks the room’s exact container rule, then `other`, plus any shared `all` rule. If none applies, it checks the global defaults. An explicit empty rule stays empty. When a room fallback competes with a global rule for that container, **Compare** shows the global rule separately. For instance, the installed Lua preview can choose `kitchen.other` while a separate `all.fridge` rule exists.

A match can come from another sprite on the square, a furnishing in the room, a ground-level zone or another room in the same building. Native building links come from map headers. Where the compiler will decide building membership later, the inspector labels its estimate. Multiple matching overrides are shown together so you can examine each one.

Treat this as a preview. Repeated numbers represent separate entries in the source tables. Selection weights, limits and item roll values do not give final drop probabilities. The game resolves actual contents using runtime state, sandbox settings and any active mods. The inspector does not run Lua, simulate a save or write loot into your export.

## Saving and recovery

Both launchers reopen the last saved project you used in the chosen working folder. On first use after an update, KnoxDraft picks the newest available save. Changing the camera remembers your position, floor, zoom and view mode in `projects/last-view.json`. This file stays local. Looking around does not change the map's save time.

Manual saves and automatic recovery snapshots are separate `.zmap` files. If the last saved project has a newer snapshot, it opens as **Recovered**. Press **Ctrl+S** to adopt those changes or use **File → Open project** to select the manual version. A draft you have never saved manually is available there under **Recovery** and stays out of the startup selection.

If a save is missing or unreadable, KnoxDraft tries the next usable version or project. With no usable saved projects it opens Alder Rest. Avoid simultaneous edits to the same project in multiple tabs. Undo history lasts for the current session.

**File → Download .zmap** makes a portable backup. **File → Import project or map** accepts native projects and supported editable sources. For external mapping tools, use **Export editable ZIP** and read the [interchange guide](interchange.md). Keep original sources for unsupported features. Favorites and recent tiles are stored in the browser for that local address.

## From project to game

- **Validate** checks the file, artwork, map bounds, room containment and spawn surface. Click a diagnostic's **Go to tile** when available. Warnings about undefined tile sheets warrant a game check.
- **Export → Build mod** writes a new snapshot in `build/editor/<build ID>/`. WorldEd compiles authored maps. The native exporter preserves original cell data for vanilla copies. Both paths verify the files before offering downloads. **Native ZIP** is available for vanilla copies. Use **File → Last build** while the server is running. Older output stays on disk. **File → Privacy and storage** lets you review usage and clear eligible previews older than one day and unchanged generated files older than 30 days. Projects, prefabs, saved games and pre-0.5 builds are excluded.
- **Local ZIP** contains the mod folder. **Workshop ZIP** contains a staged item with private visibility. Neither includes the testing observer. The editor does not publish or invoke the Steam uploader. The editor warns before exporting vanilla-derived data. Review the [distribution notes](../README.md#privacy-and-distribution) before sharing files.
- **Playtest → Build for playtest → Launch game** asks you to confirm in Windows, checks the mod against the completed export and starts a standalone client using the installed game, offline, with a new `test-environment/editor-…` directory. Select **Solo**, start a fresh game and pick the exported map name. The editor reports the launch and profile path. It does not automatically complete character creation or certify gameplay for arbitrary maps.
- Builds and isolated profiles persist for inspection. A new playtest makes a new profile. The installed game, subscriptions and normal saves are left untouched.

## Tested scope

Build 42.22.2 on this Windows PC. Projects cover one to four cells per axis. The sparse project is held in memory. Large fills, rectangles and copies are capped at 131,072 squares per operation. The project input limit is 64 MiB. Artwork loads on demand from local sheets. See [vanilla copy limits](vanilla.md#limits) and [source exchange](interchange.md) before editing external data. The isolated client tests cover one and four imported cells. The 16-cell benchmark uses an authored project.

## Repeat the tests

Use a development Python environment in the project directory and complete [setup](../README.md#reproduce-the-build-on-windows) first. The GUI suite uses Node 24, locally installed Playwright and Chrome. Set `PLAYWRIGHT_PATH` to a different Playwright module directory if needed. Its server uses a temporary port and a separate project store under `build/browser-tests/`.

```powershell
$py = (Get-Command python -CommandType Application | Select-Object -First 1).Source
$env:ZM_TEST_WORLDED = '1'
& $py -B -m unittest discover -s tests -v
node --test tests/model.test.mjs tests/loot_rules.test.mjs tests/tile_sets.test.mjs
& $py -B tests/matches_ui.py
& $py -B tests/loot_ui.py
& $py -B tests/editor_ui.py
& $py -B tests/editor_game.py
```

The last command plays the browser-edited Alder Rest snapshot in a disposable profile and closes that test client. For the error comparison, retain a same-build control from `tests/playtest.py --control`. To test the ordinary player launch separately, run `tests/editor_ui.py --launch` with the same Python interpreter. It checks for the map in the game's startup log and leaves that isolated game open for play. Use `--tools-only` to exercise editing without compiling a mod or launching the game.
