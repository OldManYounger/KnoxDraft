# Changelog

## Unreleased

Changes since the [initial Build 42 release](https://github.com/OldManYounger/KnoxDraft/commit/b8b8a0a).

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

## Initial release · 2026-12-13

- Published KnoxDraft for Project Zomboid Build 42 under MPL 2.0. Proprietary game assets are excluded and remain in the user's installation.
