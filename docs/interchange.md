# Editable source exchange

Keep the native `.zmap` as your working copy. Use the editable ZIP when exchanging source files with other mapping tools. The playable Workshop build is a separate export.

## Edit and return

1. Export the editable ZIP and extract it into its own folder.
2. Point the mapping tools at your local tile sheets. The TMX image references start with `Tiles/2x/` relative to the extracted directory. The ZIP contains no game artwork. You can put the extracted source files directly beside your local `Tiles` folder.
3. Open `world.pzw` in WorldEd or edit a `cell_X_Y.tmx` in TileZed. If compiling from WorldEd, set your own output and tile definition folders.
4. Zip the edited source files together, preserving relative paths. Exclude artwork, caches and compiled lots. Import that ZIP into KnoxDraft. Review warnings, check the origin and spawn, then validate the project.

## What survives the trip

KnoxDraft opens earlier `.zmap` projects and editable ZIPs without conversion. New archives use `KnoxDraft.json`. The importer also recognizes the earlier `ZomboidMapper.json` filename if the new file is absent. Keep the metadata file beside `world.pzw`.

| File | Purpose |
| --- | --- |
| `world.pzw` | World origin and a grid of one to four cells on each axis. Cell indices start at zero. Each Build 42 native cell covers 256 × 256 squares. |
| `cell_X_Y.tmx` | Actual tiles and rectangular RoomDefs. External changes to these files take precedence, including changes to room boundaries. |
| `zombies.bmp` | Red-channel intensity from 0 to 255. Each cell contributes 32 × 32 samples, one per 8 × 8 squares. |
| `KnoxDraft.json` | Project identity, spawn, roads, parking, default terrain, empty layers and explicit default values. When present it also preserves ground openings, gameplay features, dependencies, publication fields and the vanilla reference with hashes and stack order. The original room list rejoins unchanged rectangles split at cell edges. Game export requires separate rooms at those edges. |
| `buildings/room_NNN.tbx` | Standalone snapshots of each room footprint, including painted layers above and below and the east and south wall strips. To edit the world, change the TMX. Import a TBX separately to work on just its footprint. |

The ZIP includes up to 64 room snapshots, with a combined budget of 65,536 squares including border strips and at most 256 squares per side. The ZIP's README indicates when it skipped snapshots. All room definitions remain in the TMX files.

## Importing other sources

- **PZW** accepts native-256 worlds. Include referenced TMX and TBX maps and BMPs in the same ZIP. Keep relative references intact. For an absolute path saved by WorldEd, place the matching filename directly beside the PZW in the archive. Only uploaded files are read. Lot placements become ordinary painted layers. WorldEd zones, styles and compiler settings are omitted.
- **TMX** accepts a finite map up to 256 × 256. Standalone maps occupy the upper left of one cell. Named inline tilesets resolve by sheet name. Supported tile data includes CSV, XML tiles and base64 with optional gzip or zlib compression. Level-isometric maps use explicit levels and a 128 × 64 object grid on export. Older isometric maps use level-prefixed layers with a three-square shift per floor. Orthogonal maps are also accepted. RoomDefs must be named, axis-aligned and snapped to the grid. External TSX files, flipped tiles, infinite maps and layer offsets require conversion first.
- **TBX** reads BuildingEd v4 room grids and painted user tiles. Each standalone building uses its stored placement or the center of one cell. Irregular room shapes become groups of rectangles. Procedural walls, furniture recipes, style references and unsupported detail layers can leave the imported building incomplete.
- **Bitmap terrain** supports the grass and two street colors used in the reference scene. Unconverted PZW cells can use a base terrain BMP. TMX can carry an embedded base bitmap. Unrecognized colors fall back to ground. Automatic blends, vegetation masks and custom rule sets are omitted.

Authored projects use levels −2 through 7. Vanilla copies use −32 through 31. The editor recognizes Floor, FloorOverlay, Walls, Frames, Doors, Windows, Furniture, Furniture2, Vegetation and Roof. Imported stacks can also occupy Stack01 through Stack32. Unsupported layers generate warnings. Missing spawn metadata produces a provisional spawn in the first room or near the center of the first cell.

For a [vanilla copy](vanilla.md#change-rooms-and-buildings), keep the full ZIP together and return it to KnoxDraft for native export. Keep the cell coordinates and the TMX properties `ZMRoomSource` and `ZMRoomGroup` on their original rectangles. These identify parts of an existing room and additions to the same building. Deleting the last rectangle removes the room. Missing or altered identifiers can detach rooms from their building. Some game-only sprites have no matching artwork but retain their IDs. Compiling the extracted files directly with another tool bypasses native preservation checks and the generated room update.

## Limits

The importer reads UTF-8 XML and stored or deflated ZIP members in memory. Maximum sizes are 64 MiB total, 16 MiB per source file and 192 archive entries. It rejects unsafe member names, encrypted archives, duplicate members, DTDs and XML entity declarations. It also limits total decoding work, painted tiles to 1.2 million and room rectangles to 10,000. Use the native project file for larger editable maps.
