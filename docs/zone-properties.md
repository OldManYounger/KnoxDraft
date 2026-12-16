# Edit a zone

Press **Z**, click a zone, then click the **pencil** or press **Enter**. Click again or use **[** and **]** to cycle through overlaps. Use the **Select** filter for a specific kind of zone. **Vehicle stall** includes imported parking.

You can also open **Zones → Placed zones**, choose **Project features**, **Room definitions**, **Vanilla zones** or **Zombie heat**, and search by name or world coordinates. Click a row to visit it or **Edit** to open the property editor. **Vanilla zones** appears on imported projects.

**World X** and **World Y** give the first tile of a rectangle. Width and height count tiles. Use **Floor** where available. Click **Apply changes** to commit the whole edit. **Ctrl+Z** undoes it. Moving or resizing a definition leaves painted floors, pavement, furniture and walls in place.

## Create a procedural basement

1. On the ground floor, press **V** and select a rectangle under the building. Try 10 × 10 squares. With no selection, KnoxDraft proposes a 10 × 10 area near the center of the view.
2. Open **Zones → Procedural basement → Basement settings**. Choose north or west stairs. Click the top step in the diagram or choose **Suggest stairs** to find a position with compatible layouts. X counts east and Y counts south from zero at the northwest corner.
3. Keep furniture and other obstacles off all three steps and the landing. Put player spawns away from the steps. Leave the ground floor in place so the game can open it when a basement appears. **Plain stairs** uses no extra entrance design. An **Access style** can replace walls and tiles near the steps. The blue outline shows its footprint.
4. Click **Add zone**. Press **Z** and filter by **Basement** to select, edit or delete a marker. Imported markers retain their original properties and can be restored after an edit.

The count shows installed layouts that fit the chosen stair position and rectangle. The game decides the result when it creates a world. Export the complete local or Workshop mod and test in a fresh save. A raw cell archive alone has no procedural registration. For a specific layout or two underground levels, use a [fixed basement](buildings.md#add-a-basement).

## Create vehicle parking

1. Press **V** and drag across clear pavement on floor 0. For a row of perpendicular spaces try 15 × 5 tiles with a north or south direction.
2. Open **Zones**, select **Vehicle stall** and click **Vehicle settings…**. **Quick add · medium** places the ordinary preset directly.
3. Choose a distribution and direction. **Automatic** leaves the direction to the game. **Force facing** prevents the game from reversing that direction. Random angle takes precedence if both settings are enabled.
4. Click **Add zone**. Save, export and start a fresh Solo save with vehicles enabled. Check the area away from walls and obstructions. Parking density and the available space affect how many vehicles appear.

| Example location | Presets to try |
|---|---|
| Police station, fire station or hospital | `police`, `fire`, `ambulance` |
| Warehouse or industrial yard | `delivery`, `trades`, `mccoy` |
| Post office or farm | `postal`, `farm` |
| Residential or dealer lot | `parkingstall`, `bad`, `medium`, `good`, `luxuryDealership` |

A preset can include ordinary cars. The game can also substitute regional models at spawn. In Rosewood, for example, the police car script yielded state police and Meade County sheriff vehicles.

## Set custom vehicles and weights

Enable **Customize vehicle mix and spawn rules** to work from a copy of the selected preset. Type or search for a model, choose **Use only this** to replace the list, then **Add model** for more choices. **Restore preset** discards edits to that mix.

- **Weight** sets a relative share. Weights of 3 for `Base.Van` and 1 for `Base.StepVan` give 75% and 25% of that mix. A small lot can vary. **Skin** uses a zero-based livery index or −1 for a random skin.
- **Spawn rate** sets the base chance for an eligible space. **Force spawn** overrides the rate. Vehicle settings, collisions and available space still matter.
- **Quality**, **Part damage** and **Key chance** adjust the initial condition and key generation. **Extra car** and **Random parking angle** provide less orderly parking.
- **Burnt**, **Special** and **Ordinary** introduce other vehicles. Set all three to 0 to draw only from the specified models before game substitutions. The editor blends the ordinary share into the local weights to keep custom cars out of unrelated lots.

For modded vehicles, add the provider under **Map → Mod details & dependencies** before opening the editor. The picker indexes vehicle script declarations from selected installed providers. You can also enter a full script ID manually. Check warnings and enable the corresponding mods in the game. The isolated launcher supports standalone projects. An accepted ID does not establish that a third-party mod runs in your setup.

**Military parking in Build 42.22.2.** Six original stalls use the name `army`. The installed game has no distribution with that name. The editor marks unresolved names unavailable. Select a supported preset before applying changes. For military vehicles, use a provider that supplies those models and select them in a custom mix.

## Other editable properties

| Kind | Available edits |
|---|---|
| Rooms | Room type, location, floor, dimensions and building links where permitted. [Building rules](vanilla.md#change-rooms-and-buildings) apply. |
| Roads | Move and resize the navigation rectangle or change its classification on the in-game map. |
| Gameplay | Change the zone type. Choose named zombie outfits, loot or story zones, or name a region or building. Some legacy gameplay types are ignored by B42. Use a biome for terrain classification. |
| Biomes and map features | Repaint the selected biome rectangle or change the map style, including building categories, road class, water, forest and rail. |
| Streets | Name, centerline direction, width and footprint. The automatic direction follows the longer side. |
| Spawns | Edit the primary start from the project list. Extra spawns have a profession and floor. The unemployed group is the fallback. Each start needs one clear floor tile. |
| Zombie heat | Change intensity, move or resize in 8 × 8 increments. Connected editing preserves the shape of adjacent equal-value chunks. Enable overwrite to replace other heat values. [Heat testing](vanilla.md#test-zombie-heat-in-solo) covers density. |
| Imported objects | Change the supported properties of the original type, including animal settings, basement access and stair offsets, mannequin appearance, water flow, water coverage and world generation. Available fields depend on the source record. |

For imported polygons and paths, change the vertex bounds to translate or scale the original shape. Expand **World vertices** to edit coordinate pairs directly. Path width is independent of the vertex bounds. Water flow uses one point. A native SpawnPoint record is separate from the profession entries in the playable spawn file.

Use **Restore original** on an edited native record to undo all its property changes. Legacy reference-only changes affect the project display. Ambiguous records, protected buildings and zones extending beyond the imported area remain locked. Changing an imported stall to a custom mix creates a project stall and excludes the original together, so use **Ctrl+Z** to reverse that replacement.

## Export and retest

Both Local and Workshop ZIPs include any required Lua definitions and source filters. No external XML or Java patch is needed. The raw Native ZIP holds cell data and is insufficient for testing these gameplay changes. Keep the generated mod together and start a new save when testing revised spawn rules. Existing vehicles in a visited area can persist.

[Automated checks](vanilla.md#repeat-the-checks) · [Editor guide](editor.md)
