# Changelog

<!-- Keep the newest version first. Move the How to update section to the latest release. -->

## 0.7 to 0.8 · [2026-12-20](https://github.com/OldManYounger/KnoxDraft/commit/2c706c1)

### How to update

1. Save your work and close KnoxDraft. Back up the `projects` folder in your working folder, including `projects/preferences` for your prefabs and personal library.
2. **Git users** can run `git pull --ff-only` on `main` in the KnoxDraft folder. **ZIP users** should extract the [latest ZIP](https://github.com/OldManYounger/KnoxDraft/archive/refs/heads/main.zip) into a new writable folder outside the game and Workshop directories. Keep your old folder if it contains your tools or projects.
3. Run **Launch KnoxDraft Desktop.cmd** or **Launch KnoxDraft.cmd** from the updated folder once to rebuild the launcher. If setup opens, select your existing dependencies folder and the working folder **containing** `projects`. Update any shortcuts that point to the old installation.
4. If you're upgrading from 0.4 or earlier, open each mode you previously used with your original working folder and browser profile to [bring over your library](docs/desktop.md#upgrading-a-personal-library).

**Sharing projects and prefabs** — Existing projects and prefabs open in 0.8. Use 0.8 or later to edit projects with explicit room groups on new maps, prefabs with saved building groups, or files with the new gable, trim and eave layers. Previously exported mods keep working without a rebuild.

### Tile library and vanilla imports

- **Quick picks** includes four exterior wall finishes, four interior finishes and both light switch styles. Each starts facing north. Press **R** to rotate or open **Matching pieces** for the other directions and compatible parts.
- **File → Import vanilla cells** lets you name the project before opening it. Leave the name blank to keep the automatic Kentucky name. Each import still gets its own mod ID.

### Roof generation

- **Buildings → Generate roof** previews a roof over an existing building, an imported copy or a selected rectangle. **Whole building** follows upper storeys and lower wings. Starting inside one building respects separate building assignments along a shared wall, including on imported maps.
- Choose automatic, hip, gable, shed or flat construction. Adjust the pitch, ridge, height, material, gable finish, fascia, eaves, overhang, trim and ceilings. The preview flags joins and pitches that need substitutes or manual attention.
- Adjust the [footprint, sections and individual pieces](docs/buildings.md#generate-a-roof) before placement. Manual slopes, gables, trim and eaves respect occupied rooms, stairs and openings at the selected level. Locked layers stay protected. Use **Replace existing roof** to rebuild an existing one.
- A single undo reverses the whole operation. Roof pieces remain editable on the map and travel with prefabs, source projects and playable exports. No additional runtime mod is required.

### Rooms and roof visibility

- The **M** room brush can automatically join new rooms that share a wall or overlap on adjacent floors. Turn **Auto-join** off to start a separate building. When a room touches multiple buildings or an original building on an imported map, choose its connection manually.
- **Buildings → Group rooms** lets you review a floor plan, select connected rooms and move them together in one undoable edit. Manual **Join** remains available in **Edit room**, with nearby buildings listed first.
- **Buildings → Prefabs → Save selection** preserves building groups through download, import and placement. A house and detached garage can share one [prefab](docs/buildings.md#reuse-a-design) and still cut away separately. Every copy gives the house and garage fresh IDs.
- Older prefabs without building assignments still place as one building on imported maps. Recapture the original property or group its rooms after placement.
- **Check rooms** and project validation flag adjoining rooms assigned to different buildings. The warning opens the affected rooms for review. To fix a partially visible roof on an older map, [group the rooms](docs/buildings.md#group-rooms), rebuild the export and test in a fresh save.

### Saving, exporting and testing

- Explicit building assignments survive save and reopen, WorldEd compilation and vanilla cell export. The Windows launcher and local diagnostics now report 0.8.
- In Project Zomboid 42.23.0 Solo, all 87 roof squares on a six-room Irvington house matched the building below after grouping. Two stores saved in one prefab remained separate buildings with four rooms each after placement, export and a game reload.
- Verified roof tiles and upper floors in both local and Workshop packages. The Rosewood roof test preserved every untouched tile stack and the original game files.

## 0.6 to 0.7 · [2026-12-16](https://github.com/OldManYounger/KnoxDraft/commit/31c2df4)

### Walls, doors and windows at corners

- Place a north doorway and a west wall on the same square in either order. Each side can have its own finish, frame, door or window. The sprite determines which side you paint.
- Editing one side of a combined corner keeps the matching straight wall on the other side. Fixed incorrect finish matches on some house and bathroom corners. Special corners without matching straight pieces still work as single tiles.
- Select a square with **V**, then open **Buildings → Wall openings** to change one side to a door, window or solid wall. KnoxDraft updates the fixtures on that side together. Use the tile library for double doors and designs without a matching opening.

### Selecting and editing an edge

- Select **Walls**, **Frames**, **Doors** or **Windows** in Layers. With **Auto**, press **I** to sample or **E** to erase, then point near the side you want. A line highlights the target in both isometric and top-down views. **Alt + click** still samples the top visible tile.
- Choose **North** or **West** to target one side when sampling, erasing, copying, cutting or deleting. For rectangular selections, **Auto** includes both sides. Brushes, lines, rectangles, fills and pasted pieces preserve the perpendicular edge. See [working on a corner](docs/buildings.md#work-on-a-corner).
- Updated cutaways, the minimap, layer visibility and locks, room checks and prefab placement to handle both edges. Imported walls remain editable even when the original map stores trim, frames and openings on separate numbered layers.

### Saving, exporting and testing

- Both edges survive save and reopen, prefabs, editable ZIP, TMX and TBX exchange, and local and Workshop mod exports. The Windows launcher and local diagnostics now report 0.7.
- Projects and prefabs with separate layers for both edges of a square require KnoxDraft 0.7 or later.
- Tested a Rosewood corner in cell 32,46 and confirmed the original trim, frame, door and game files stayed intact. In Project Zomboid 42.23.0 Solo, the north door opened and closed beside a solid west wall. Separate test squares loaded two perpendicular doors and two perpendicular windows.

## 0.5 to 0.6 · [2026-12-16](https://github.com/OldManYounger/KnoxDraft/commit/ab2de6d)

### Tile sampling

- Select a layer, press **I** or choose **Sample layer**, then click a square. You can now pick the floor beneath furniture without hiding anything. An empty or hidden layer leaves your tile selection unchanged and shows a short message. Visible locked layers can still be sampled.
- **Alt + click** keeps the original behavior. It samples the top visible tile on the current floor and switches to that tile's layer.

### Custom basements and floor openings

- Use **Buildings → Build** to add [one or two underground levels](docs/buildings.md#add-a-basement) on new or imported maps. Choose a room type, pick which side the first staircase uses and preview each level. Save the design as a prefab to reuse it.
- Select an interior of at least 5 × 5 tiles and choose **Basements only** to add a cellar under an existing house. KnoxDraft keeps the rooms above and cuts the openings for the stairs.
- Use **Buildings → Floor openings** to cut a stairwell by hand or fill an opening with a chosen floor material. Undo and redo include the affected floor tiles and details.

### Procedural basements and vanilla imports

- Draw a [procedural basement zone](docs/zone-properties.md#create-a-procedural-basement) on floor 0. Choose north or west stairs, click the top step in the preview or use **Suggest stairs**. The editor counts compatible layouts from your game installation and previews the space needed for an optional entrance style.
- Press **Z** and filter by **Basement** to see footprints and stairs, including older vanilla markers. Move, resize, edit or remove zones. Placement checks flag conflicting zones, unsuitable stairs and player spawns over openings. A fixed cellar takes priority over an overlapping vanilla marker.
- Fixed an issue that could cause procedural basements to disappear when exporting a vanilla cell. Local and Workshop mods now register compatible sites and entrances for each map, including your edits and deletions. The game can choose a different interior in a new world even with the same seed. Choose a fixed basement when the exact layout matters.
- To restore procedural basements in a previously exported map, reopen the saved project, rebuild the complete mod and test it in a **fresh Solo world**. The native cell ZIP alone omits procedural basement registration.

### Documentation and verification

- Updated the in-app controls, editor guides and README. The Windows launcher and local diagnostics now report version 0.6.
- Verified custom and procedural basements, stair openings, a cellar under a vanilla house and save/reload in Project Zomboid 42.23.0 Solo. Multiplayer and dedicated servers remain untested.
- Added automated checks for stacked tile sampling, basement placement, native cell data, matching local and Workshop exports, and unchanged vanilla source files.

## 0.4 to 0.5 · [2026-12-15](https://github.com/OldManYounger/KnoxDraft/commit/f5495b5)

### Opening the editor

- The launcher checks the cached executable against its source files and a Windows account record. KnoxDraft also verifies Python, Pillow, the WorldEd compiler and its supporting files before use.
- Each launch opens a private session at a temporary local address. The launch link works once and expires after two minutes. Projects, artwork, downloads and editing commands require an active session.
- The desktop app finds its own Edge window without reading other window titles. Closing the editor stops the local server.

### Imports, exports and playtests

- Added checks for malformed project and vanilla cell data, oversized archives, invalid tile definitions and unreadable artwork. The editor treats imported text as plain text and limits request sizes, connection times and simultaneous large operations.
- Workshop checks remain optional. KnoxDraft reports skipped entries, flags duplicate mod IDs and asks you to review the required Workshop items before building.
- Exports use a temporary copy of WorldEd to preserve your existing settings. KnoxDraft checks each ZIP against the completed build before downloading it.
- Launching a playtest requires Windows confirmation. KnoxDraft checks the mod against the original build and verifies the copy in the new offline profile. If you staged Alder Rest before 0.5, keep your old saves and [playtest a fresh copy](README.md#try-the-alder-rest-sample).

### Personal library and storage

- Favorites, recent tiles, tags and prefabs now follow your working folder across desktop and browser sessions. [Library migration](docs/desktop.md#upgrading-a-personal-library) leaves the original browser data intact.
- **File → Privacy and storage** shows disk usage and lets you open the projects folder or save a local diagnostics report. The report excludes project names, folder paths, artwork and raw logs.
- Review and confirm cleanup of previews older than one day and eligible builds, logs and playtest files older than 30 days. Cleanup protects active sessions, projects, libraries, game saves and pre-0.5 builds.

### Documentation and testing

- Revised the [README](README.md), [privacy guidance](README.md#privacy-and-distribution) and setup guides. Added a [tool for verifying installed file fingerprints](desktop/package_hashes.py) against the original packages.
- Added regression tests for private sessions, launcher and dependency verification, imports, library migration, cleanup, downloads and playtest approval.

## 0.3 to 0.4 · [2026-12-15](https://github.com/OldManYounger/KnoxDraft/commit/f23c118)

### Matching pieces and personal tags

- Select a tile or **Alt + click** to sample one, then press **J** to open [Matching pieces](docs/editor.md#find-matching-pieces). Switch between sets, filter by role, expand the panel or lock a set while searching the rest of the library. Click the active tile thumbnail to return to its sets.
- Find corners, doorway and window openings, low walls, arches, gables and trim across sheets that share a wall finish. Sets also cover furniture, fences, roofs, stairs, road markings and other assemblies. Search recognizes finish, role and direction.
- Browse compatible doors, frames and window inserts by edge and shape. Follow links between overlays and their base tiles or between intact and damaged pieces. **Orientations** shows related rotations and mirrors. **Same sheet** lets you browse nearby artwork when a specific match is unavailable.
- Layer suggestions distinguish wall openings, frames, doors and windows. Wall overlays go on **Furniture2** so placing one preserves the underlying wall.
- Create personal sets with **Tags**. Search with `#tag` or choose **Tagged**. Each tile supports up to 16 tags of 40 characters each. Tags stay in the local browser or desktop profile, separate from saved maps and exports.

### Launcher and development

- The launcher rebuilds when its C# sources change. Run `desktop\launch.cmd --check` to verify setup without opening the editor.
- Moved the Python application and WorldEd helper to [backend/](backend/). Direct commands now use paths such as `python -B backend/mapper.py`. Existing settings, dependencies and saved projects keep their locations.
- Moved the export templates to [lua/](lua/) and disposable playtest observers to [lua/tests/](lua/tests/). Generated local and Workshop mods retain their existing paths. Setup protects the new source directories from dependency installs.
- Expanded Git exclusions for local map sources, prefabs, custom tiles and brush settings. Updated the editor and setup guides, licensing links and tests for tile sets, search, tags, startup paths and observer packaging.

## 0.2 to 0.3 · [2026-12-13](https://github.com/OldManYounger/KnoxDraft/commit/b79fd56)

### Container loot

- Press **Q** or choose **Map → Inspect container loot** to highlight containers on the current floor. Click a square to see its sprite, layer, room, world coordinates and zones. Switch between stacked containers or the fridge and freezer compartments. Sampled containers also have an **Inspect loot** button.
- Search by item ID or pool name. Expand rules to see roll counts, weights, limits, repeated entries, junk and bag contents. The inspector explains matching overrides and excluded alternatives using sprites on the square, room furnishings, ground-level zones and nearby rooms in the same building.
- Read stock loot declarations and aliases from the selected installation without running Lua. Show direct contents, shared rules, empty tables and missing pools separately. Compare a room fallback with a specific global rule when both exist. The [inspector](docs/editor.md#inspect-container-loot) labels estimated building membership and leaves the map unchanged.

### Forests and imported trees

- Added **Procedural** alongside the default **Fixed tiles** mode in the [forest brush](docs/forests.md#choose-how-trees-grow). Choose from nine biomes, adjust the jumbo tree share, save presets, count placements and erase only your own markers. Existing fixed recipes still work.
- Seeded strokes and fills respect cell boundaries, terrain and spawn checks. Sampling, painting, selections, copy and paste, undo and redo, prefabs, saved projects and editable ZIP/TMX exchange retain procedural marker information.
- Native and Workshop exports write WorldGen data for painted trees while preserving separate foraging values, fixed vegetation and clearings. Biome-only changes can update an existing marker.
- Fixed imported forests that appeared to contain a single tree species. Previews now use local biome weights and a stable world position, with a mixed fallback. Named trees keep their species. Sampling and exporting preserve the original native tile IDs.
- Improved large tree and stump artwork, canopy clipping, panning, tile thumbnails, top-down views and minimaps. The game still chooses the final appearance of generated trees.

### Buildings and rooms

- Door and trim searches now distinguish styles, orientation, paired halves and short panels. Tile badges and inspector hints flag open artwork and explain which pieces form a working entrance.
- Fixed door and window classification and top-down edge placement. Room checks now flag missing or mismatched frames, incorrectly paired double doors, walls behind double frames, short doors in full frames and obstructed approaches.
- Added searchable room types in **Edit room**, the **M** brush and both building floor fields. The list combines installed mapping-tool names with additional stock identifiers, preserves aliases and case variants, and supports keyboard selection. Custom room names remain available in **Edit room**.

### Startup and recovery

- Both desktop and browser launches reopen the most recently used saved project and restore the camera, zoom, floor and projection. A newer recovery takes precedence over its manual save. Drafts without a manual save remain accessible through **File → Open project**.
- Startup checks timestamps before loading maps and skips unreadable versions without overwriting them. Alder Rest remains available from **File** and opens automatically when no usable saved project exists.

### Documentation and tests

- Updated the README, development disclosure and guides for editing, building, forests and vanilla copies.
- Expanded unit and browser coverage for project recovery, rooms, door placement, loot matching, tree previews and procedural editing. Added native export and source-integrity checks, plus an isolated procedural forest playtest.

## 0.1 to 0.2 · [2026-12-13](https://github.com/OldManYounger/KnoxDraft/commit/b8b8a0a)

### Initial public release

- Published KnoxDraft for Project Zomboid Build 42 under MPL 2.0. Proprietary game assets are excluded and remain in the user's installation.
