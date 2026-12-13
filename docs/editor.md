# KnoxDraft editor guide

For the Windows app, use the [desktop launcher](desktop.md). Both launchers share manual saves and recovery snapshots. See [vanilla copies](vanilla.md) to start from the installed game and [buildings](buildings.md) to build a house.

## First session

1. Double-click [Launch KnoxDraft.cmd](../Launch%20KnoxDraft.cmd) in the project directory. Follow [first-launch setup](../README.md#first-launch) to choose your folders. The browser command window prints a loopback address, normally `http://127.0.0.1:5173`. Keep it open. If the browser does not open, paste the printed address into Chrome or Edge.
2. The editor opens an editable copy of Alder Rest. To try it, pick **Blue carpet** in Quick picks, drag over the oak floor, then try **Ctrl+Z** and **Ctrl+Y**. Press **Home** to center the spawn marker. Turn off the cutaway house icon to see the front walls.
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
| /, I or Alt + click | Search tile IDs, labels and properties, or sample the top visible tile on the current floor. |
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
| ? | Display controls in the editor. |

Pick a tile before overriding its suggested layer. The eye and lock controls prevent painting hidden or locked layers. Resize either panel by dragging its inner edge. On a narrow window use the toolbar's panel buttons. The top-down view simplifies doors and walls. Isometric art, cutaways and the low-zoom overview are editing aids. Check movement and actual appearance in game.

Press **Z** and click a room to edit or remove it directly. **Edit → Map objects** also provides a searchable list of rooms, roads and parking zones. In [vanilla copies](vanilla.md#change-rooms-and-buildings), use the **Building** selector on an added room to join it to an existing structure. Changing boundaries leaves painted tiles in place. Erasing asphalt retains the road zone. Roads can span cells. Keep new rooms and buildings inside one cell.

## Saving and recovery

Manual and idle saves live under `projects/` as separate versioned `.zmap` files. After a short pause, **Recovery saved** means the current edits have an independent snapshot. The last manual save remains available. A newer recovery appears as a second row in the project list. Open that row and save to adopt it. Avoid simultaneous editing of the same project in multiple tabs. Undo history lasts for the current session.

**File → Download .zmap** makes a portable backup. **File → Import project or map** accepts native projects and supported editable sources. For external mapping tools, use **Export editable ZIP** and read the [interchange guide](interchange.md). Keep original sources for unsupported features. Favorites and recent tiles are stored in the browser for that local address.

## From project to game

- **Validate** checks the file, artwork, map bounds, room containment and spawn surface. Click a diagnostic's **Go to tile** when available. Warnings about undefined tile sheets warrant a game check.
- **Export → Build mod** writes a new snapshot in `build/editor/<build ID>/`. WorldEd compiles authored maps. The native exporter preserves original cell data for vanilla copies. Both paths verify the files before offering downloads. **Native ZIP** is available for vanilla copies. Use **File → Last build** while the server is running. Older output stays on disk.
- **Local ZIP** contains the mod folder. **Workshop ZIP** contains a staged item with private visibility. Neither includes the testing observer. The editor does not publish or invoke the Steam uploader. The editor warns before exporting vanilla-derived data. Review the [distribution notes](../README.md#privacy-and-distribution) before sharing files.
- **Playtest → Build for playtest → Launch game** starts a standalone client using the installed game, offline, with a new `test-environment/editor-…` directory. Select **Solo**, start a fresh game and pick the exported map name. The editor reports the launch and profile path. It does not automatically complete character creation or certify gameplay for arbitrary maps.
- Builds and isolated profiles persist for inspection. A new playtest makes a new profile. The installed game, subscriptions and normal saves are left untouched.

## Tested scope

Build 42.22.2 on this Windows PC. Projects cover one to four cells per axis. The sparse project is held in memory. Large fills, rectangles and copies are capped at 131,072 squares per operation. The project input limit is 64 MiB. Artwork loads on demand from local sheets. See [vanilla copy limits](vanilla.md#limits) and [source exchange](interchange.md) before editing external data. The isolated client tests cover one and four imported cells. The 16-cell benchmark uses an authored project.

## Repeat the tests

Use a development Python environment in the project directory and complete [setup](../README.md#reproduce-the-build-on-windows) first. The GUI suite uses Node 24, locally installed Playwright and Chrome. Set `PLAYWRIGHT_PATH` to a different Playwright module directory if needed. Its server uses a temporary port and a separate project store under `build/browser-tests/`.

```powershell
$py = (Get-Command python -CommandType Application | Select-Object -First 1).Source
$env:ZM_TEST_WORLDED = '1'
& $py -B -m unittest discover -s tests -v
node --test tests/model.test.mjs
& $py -B tests/editor_ui.py
& $py -B tests/editor_game.py
```

The last command plays the browser-edited Alder Rest snapshot in a disposable profile and closes that test client. For the error comparison, retain a same-build control from `tests/playtest.py --control`. To test the ordinary player launch separately, run `tests/editor_ui.py --launch` with the same Python interpreter. It checks for the map in the game's startup log and leaves that isolated game open for play. Use `--tools-only` to exercise editing without compiling a mod or launching the game.
