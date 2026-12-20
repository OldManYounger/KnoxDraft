# Buildings and prefabs

## Select room types

The room brush (**M**), **Edit room**, **Ground room** and **Upper room** share a searchable dropdown. Type any part of the name, such as `police`. Search ignores case. Selecting a result preserves the exact ID. Use the arrow keys and **Enter** to choose, **Escape** to restore the previous choice, or the dropdown arrow to browse the complete list. **Edit room** also supports custom names.

## Build a house

1. On empty ground, press **V** and select an 8 × 7 interior. Allow one more square along the east and south sides for exterior walls. Without a selection, the editor centers the plan in the viewport.
2. Open **Buildings → Build**. Pick two storeys, one basement and **Divide rooms**. Use **Preview level** to inspect each floor. Orange marks doors, blue marks windows and striped tiles mark stairs.
3. Adjust **World X** and **World Y** to position the northwest corner. Choose **Move spawn inside** to start in the ground-floor room. Click **Place building**.
4. Use **Page Up** and **Page Down** to check the roof, rooms and stairs. Paint furniture onto the map with the normal tile tools. One **Ctrl+Z** reverses the entire placement, including changes to room definitions and spawn.

The builder accepts interiors from 3 × 3 through 48 × 48. A staircase needs at least 5 × 5 and divided rooms need a width of six or more. Choose one to seven above-ground storeys and zero to two basement levels. A flat roof occupies the level above the highest room. Choosing **Open** leaves that level available for manual work.

The tool builds rectangular rooms, a complete exterior, optional partitions, door and window cutouts with fixtures, stair flights, landings and an optional ceiling with a green or brown flat roof. It alternates the side of each stair flight so the next flight has solid footing. Keep the three tiles directly above each flight open. Painting a ground-floor tile into a basement opening fills the opening.

## Group rooms

Zomboid uses the building that owns a room to decide how much of the roof to hide indoors. A kitchen, hall and bedroom can have different loot rules and still belong to one building. Grouping changes that relationship while preserving every room boundary, name and tile.

**M → Auto-join** starts on. A new indoor room joins a single adjoining building that you created. Rooms can share part of a wall or overlap on consecutive floors. Corners alone do not count. Turn Auto-join off before drawing the first room of a separate building that shares a wall. If a room touches multiple buildings or an original building on an imported map, choose the connection yourself. On new maps, WorldEd still handles rooms without explicit assignments.

To fix a house that cuts away one room at a time, open **Buildings → Check rooms** and click the **Group rooms** finding. You can also go straight to **Buildings → Group rooms**.

1. Review the green rooms on the floor plan. Click a room there or in the list to toggle it. **Select connected** follows touching rooms across floors. **Select building** follows existing assignments. Check the floor dropdown before applying changes.
2. Choose **One new building** to put the selected rooms together, or pick a **Join** entry to add them to another building in the same cell. To split one room off, select only that room and choose **One new building**. **Ctrl+Z** undoes the entire change.
3. Save and rebuild. Test the export in a **fresh game**. A previously visited house can retain its old layout in a save. There is no need to rebuild the roof in the editor.

You can still select one room with **Z → Room → Enter** and change **Building** in **Edit room**. The nearest eligible room in each building represents it in the Join list. Options run from nearest to farthest by the closest squares, including floor distance. Original rooms on an imported map stay in their original buildings. You can attach a new room to an eligible original building.

Two neighboring buildings can intentionally share a wall. The warning is advisory and leaves the decision to you.

## Generate a roof

1. On the lowest storey you want to cover, press **V** and click inside the building. Open **Buildings → Generate roof** or **Map → Generate roof**. You can also use **Pick on map** in the roof window. If you just placed a house, keep its selection.
2. **Whole building** follows the connected interior, including upper storeys and lower wings. Click inside one building to stop at a separately assigned neighbor. A selection that starts in both buildings can include both. **Inside selection** limits the search to a rectangle. For a porch or open shed, drag a selection and use **Exact rectangle**. Check **Start on** before placing. A ground-floor room takes a roof starting at level 1.
3. Start with **Automatic** and **30°**. Review the front and side of the roof in **Preview**. Choose a material, gable finish, fascia, eaves and trim. **Extend roof** adds a full tile around the edge. Check narrow courtyards and nearby buildings before using it.
4. If you're rebuilding a flat roof from the house designer or replacing a roof in a vanilla copy, enable **Replace existing roof**. Removing an earlier one-tile extension also requires **Clear a one-tile overhang and its trim**. Check the replacement count and any warnings. **Place roof** applies all levels in one edit. **Ctrl+Z** restores the previous tiles.

### Adjust the shape

- In **Footprint**, pick a roof level. Drag to add tiles or right-drag to remove them. Cut out a courtyard, include an extension or leave space for a rooftop fixture. Stair openings are protected. **Reset edits** reads the building again. Changing the source area, starting floor or upper-floor setting also starts a fresh layout.
- In **Sections**, drag a box over a wing. Use the shape and material controls on the left for that section. Select **Main roof** to return to the rest. Newer sections take priority where boxes overlap. Wall finishes, overhang and ceilings apply across the building.
- In **Pieces**, select the actual level, piece group and tile. Click or drag to replace a slope, ridge, valley, cap, fascia, eave or trim. Levels are shared across the preview. A level that works over a porch can run through an upstairs bedroom one square away. KnoxDraft blocks manual pieces in occupied room columns, on stairs and in their openings. Choose an exposed level or use **Reset tile** and click the square to restore its generated result. Right-click removes the chosen layer. Changing the footprint clears manual tile overrides. Return to **Preview** to inspect the artwork.

Automatic mode uses gables on ordinary rectangles, hip roofs on irregular outlines and a single slope on narrow canopies. Set the ridge direction for a gable or choose the downhill side of a shed. The height limit flattens the top of long slopes. A flat cap needs room on the next level. The 30° sets have the most complete artwork. Shallow roofs may need matching 30° pieces for complex intersections. Standard sets omit concealed faces. Review the warnings at unusual joins and use **Sections** or **Pieces** for the final fit.

**Fill gaps** adds ceiling tiles above the interior without replacing floors. **Preserve** keeps the current ceiling exactly as drawn. **Omit** leaves new ceilings out and removes existing ceiling tiles when replacement is enabled. Keep ceilings for enclosed rooms. Check the floor above stair flights separately.

The generator works locally with the installed mapping tools. It supports up to 16,384 footprint squares per operation. The finished roof consists of **Roof**, **Gables**, **Roof trim**, **Eaves** and **Floor** tiles. Use the usual layer controls and brush after placement. To make a prefab, include the overhang and trim in the capture. The selection immediately after placement includes those pieces. Generated roofs export with the map and need no additional mod.

## Protect existing work

A normal placement paints the interior floor and clears ground detail and vegetation inside the structure. Existing construction can block placement. **Replace existing construction** clears covered tiles and fully enclosed room definitions on the affected levels. It refuses to cut through another room. Reveal and unlock affected layers first. A single room cannot span a cell edge.

In a [fresh vanilla copy](vanilla.md#change-rooms-and-buildings), new houses and prefabs can share a cell with existing buildings. Use **Edit → Map objects** to modify rooms or attach a new room to an existing building. Keep each new structure inside one cell.

## Add a basement

For a fixed basement, open **Buildings → Build** and set **Basements** to 1 or 2. This works in blank projects and imported cells. Choose a basement room type and the east or west side for the first staircase. Both options face north. The second flight uses the opposite side. Review each floor under **Preview level** before placing the plan.

To add a cellar under an existing house, press **V** and select an interior of at least 5 × 5 squares. Choose **Basements only** in the builder. The tool keeps the house above, cuts three floor squares and clears their floor detail for the staircase. Keep the landing one square north of the top step clear. Press **Page Down** to furnish the underground rooms. **Ctrl+Z** reverses the placement, including the new opening.

For stairs you place by hand, select the three squares directly above the flight. Use **Buildings → Floor openings**, check the floor and choose **Cut opening**. This also works on the default terrain. **Fill openings** puts your chosen material into empty squares only. Filling a shaft blocks the stairs. Move any spawn off the selection and clear obstructions before cutting.

For a random interior, create a [procedural basement zone](zone-properties.md#create-a-procedural-basement). Leave the ground intact for the game to open. Move or remove any overlapping project marker before placing a fixed basement. A fixed basement takes priority over a vanilla marker in the same area.

## Work on a corner

The same square can hold a north wall and a west wall with different finishes. Pick a north doorway from the library, then paint a west wall on the same square. Either order works. The sprite determines which edge you paint. Keep wall openings on **Walls**, trim for a door on **Frames**, doors on **Doors** and glass on **Windows**. Each layer holds both directions.

Choose **Walls**, **Frames**, **Doors** or **Windows** to see the edge controls in Layers. With **Auto**, press **I** to sample or **E** to erase. At a corner, point near the edge you want and check the highlighted line before clicking. A single edge can be targeted anywhere on its square. **North** or **West** limits sampling, erasing, copying, cutting and deleting to that edge. **Auto** includes both edges when working with a rectangular selection. **Alt + click** still picks the top visible tile.

When you edit one edge of a combined corner, KnoxDraft uses the matching straight piece to keep the other edge. If a special corner has no matching pieces, treat it as a single tile. Placing a combined corner intentionally replaces both walls. **Ctrl+Z** restores the previous arrangement.

## Add an opening

Select a square using **V** and open **Buildings → Wall openings**. At a corner, choose **North** or **West**. Choose **Door**, **Window** or **Solid wall**, then click **Update wall**. KnoxDraft updates the wall and its fixtures together on that edge and keeps the other edge intact. For example, change the north wall to a door and leave the west wall solid.

The tool uses matching pieces for the existing finish. Use the tile library for double doors and finishes without a matching opening. When painting by hand, each stroke changes only its own layer. Remove any old door, frame or glass you no longer need on that side.

## Reuse a design

1. Select the finished building and open **Buildings → Prefabs**.
2. Enter a name and choose **Save selection**. The snapshot includes painted layers across all levels, ground openings and completely enclosed room rectangles. If the selection ends at a room's east or south edge, the outside wall strips are included automatically.
3. Select another location, choose the saved design under **Reusable building** and click **Place building**. **Download** writes a portable `.prefab.json` file. Use **Import** to add that file on another PC or in a different working folder.

You can save a house and a detached garage together. Include every room rectangle, the outside wall strips and any extending roof pieces. Each copy keeps the indoor building assignments with fresh IDs. Rooms attached to the same native building stay together even when their room names differ. Keep each building within one cell. Separate buildings can sit on opposite sides of a cell edge.

On blank maps, WorldEd handles unassigned rooms and outdoor areas named `outside` or `emptyoutside`. When placing a new capture on an imported map, KnoxDraft groups unassigned indoor rooms along shared walls and overlapping adjacent floors. A corner alone does not join rooms. Use **Group rooms** before capture to distinguish adjoining properties. Older prefabs without group information still place as one building on imported maps. Recapture the original selection or group those rooms after placement.

A selection can include landscaping. [Procedural forest markers](forests.md#choose-how-trees-grow) keep their biome when placed with a prefab. Make sure the new site has suitable grass for them.

Desktop and browser share the library in `projects/preferences/prefabs.json` in the working folder. [Bring forward designs saved before 0.5](desktop.md#upgrading-a-personal-library). Prefabs can cover up to 128 × 128 squares, 100,000 painted tiles and 512 rooms. Uploaded JSON files can be up to 4 MiB. A prefab records the layout and sprite IDs. Install matching custom artwork separately. World metadata, gameplay zones, road areas and the original spawn remain with the project.

## Review rooms and export

**Buildings → Check rooms** checks building assignments, rectangular overlap, cell boundaries, wall runs, doors and frames, window glass, floors and ceilings, entrance access and stair assemblies. A grouping warning opens the affected rooms for review. Other findings center the map on the relevant floor and square. The checks use the standard editor layers and local tile flags. Review custom sprite stacks manually. The tile scan stops after 500,000 room squares or about 250 findings.

Save a native `.zmap` before exporting. The editable source ZIP preserves ground voids, gameplay, dependencies, publication settings and vanilla source metadata. Authored projects allow levels −2 through 7. Vanilla projects allow −32 through 31 and extra ordered layers `Stack01` through `Stack32`. Missing vanilla artwork gets an unresolved image reference in the ZIP so tile IDs survive the trip. The original game resources are still needed to build those projects.

For scripted checks run `node --test tests/buildings.test.mjs` and `python -m unittest discover -s tests -p test_interchange.py` in the repository root.
