# Rotating and mirroring a tile

Select a tile in the library or sample one from the map. Press **R** to rotate clockwise, **Shift+R** to rotate counterclockwise, or **X** to mirror across the vertical center of the isometric artwork. **U** selects the rectangle tool. The toolbar shows the active sprite and its direction. Hover over a transform button to see its target ID or why it is unavailable.

A transform selects another game sprite for the next brush stroke. Your layer choice is preserved. The active tile, brush preview, inspector and saved map all use that sprite ID. Paint over a placed tile to change it. Undo and redo apply to the paint operation.

| Example | Result |
| --- | --- |
| Black Fancy Chair `furniture_seating_indoor_03_40` | Clockwise cycles through 41, 42, 43 and back to 40. |
| White picket fence `fencing_01_5` | Either rotation selects 4. The north edge becomes the west edge. |
| Wall overlay `walls_house_brick_01_0` | X selects `walls_house_brick_01_MIRRORED_1`. X again restores the original. |
| Red maple `e_redmaple_1_3` | Fixed. No direction or mirrored partner was verified. |

## How the mapping works

The local catalog first groups unambiguous game facings by sheet, group and object name. It supplements these groups with the installed Mapping Tools configuration for walls, doors, windows, fences, road paint and single-square furniture. Furniture entries also need directional game properties because the configuration sometimes puts unrelated variations into its direction slots. Competing matches, incompatible gameplay properties, absent sprites and components of multi-square objects are excluded.

Clockwise visits north, east, south and west in order. Two-direction sets toggle. Isometric reflection exchanges north with west and east with south. Named mirrored wall overlays are paired by a unique, exactly reflected alpha silhouette. They can have different attachment flags. Check the inspector for the target sprite's actual properties. The editor never writes image flips or synthetic tile numbers to the map.

## Regression tests

From the repository with the mapping tools installed, run the following in PowerShell. The optional native test compiles a disposable map, reads its exported sprite IDs and checks those IDs against the local game properties.

```powershell
node --test tests/transforms.test.mjs
$env:ZM_TEST_WORLDED = '1'
$env:ZM_TEST_TRANSFORM_UI = '1'
python -B -m unittest discover -s tests -p test_variants.py -v
```
