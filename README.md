# KnoxDraft

KnoxDraft is a free, unofficial Windows map editor for Project Zomboid Build 42. Build a town from scratch or edit a copy of the vanilla map. You can furnish houses, paint forests and set up vehicle and zombie spawns, then export a playable mod without changing the original game files.

[What's new in 0.8](CHANGELOG.md) · [How to update](CHANGELOG.md#how-to-update) · [First launch](#first-launch) · [Start editing](#start-editing) · [Privacy and distribution](#privacy-and-distribution) · [License](#license) · [Development](#development)

The Indie Stone does not develop, sponsor or endorse this independent community project. Much of KnoxDraft was developed with AI assistance (GPT Astra 6.3). We recommend reviewing the source before installation.

> Thanks to The Indie Stone for creating Project Zomboid ([https://projectzomboid.com/](https://projectzomboid.com/)), which made this possible. This is an unofficial fan production for non-commercial purposes made under the [Indie Stone Terms](https://projectzomboid.com/blog/support/terms-conditions/).

## First launch

You'll need 64-bit Windows, .NET Framework 4.8 and a licensed copy of Project Zomboid. We tested KnoxDraft 0.8 with Project Zomboid 42.23.0 in Solo. Allow at least 650 MiB for installation, plus space for projects and exports.

Extract KnoxDraft to a writable local folder outside the game and Workshop directories. Then double-click one of the two launchers.

- **[Launch KnoxDraft Desktop.cmd](Launch%20KnoxDraft%20Desktop.cmd)** opens a dedicated Microsoft Edge window.
- **[Launch KnoxDraft.cmd](Launch%20KnoxDraft.cmd)** opens your default browser. Keep the command window open while you edit.

On first use, either script builds the Windows launcher and opens the setup wizard. You won't need administrator privileges or Steam credentials.

| Setup field | What to select |
|---|---|
| Game folder | The Project Zomboid installation containing `ProjectZomboid64.exe` and `media`. |
| Workshop (optional) | The `108600` content folder if you want to check for overlapping maps or use installed mods as dependencies. Leave it blank to skip subscriptions. |
| Dependencies | A dedicated folder for the mapping tools, tilesheets and private Python installation. To reuse an earlier installation, select the `tools` folder that contains `PZMappingTools` and `Tiles`. |
| Working folder | The parent of `projects`, `build` and `test-environment`. Select the folder **containing** `projects` to reuse your maps, or choose **Use the KnoxDraft folder for working files** to save alongside the app. |

Click **Review setup** to see which packages are missing. Once you've supplied them and checked the folder paths, click **Apply and open**.

### Packages for a clean install

Select the two required archives separately in the wizard. You'll need [PZ_Mapping_Tools_build20261119d.zip](https://github.com/Unjammer/PZ_Mapping_Tools/releases/tag/43.00B261119d) and a lawfully obtained copy of `tilesheets_42.22.zip`. KnoxDraft doesn't download game artwork.

Downloads are off by default. For the remaining components, choose the local files or enable downloads in the wizard.

- **WorldEd compiler** — Select `PZWorldEd_cli.exe` from the [pinned release](https://github.com/spytheeuclidean-a11y/knoxmap/releases/tag/worlded-cli-20260909f) or let setup fetch it from GitHub.
- **Python and Pillow** — Let setup fetch both from python.org and PyPI, or select a folder containing [python-3.14.11-embed-amd64.zip](https://www.python.org/downloads/release/python-31411/) and [pillow-13.0.0-cp314-cp314-win_amd64.whl](https://pypi.org/project/pillow/13.0.0/#files). Setup installs them in `MapperRuntime` under your dependencies folder, leaving your system Python and `PATH` unchanged.

Setup verifies each package against its [SHA-256 checksum](docs/checksums.md). KnoxDraft also checks the installed runtime, compiler and supporting files before use. Extra files in the compiler's executable or plugin folders can prevent startup, so choose a fresh dependencies folder if your existing installation is incomplete or uses custom plugins.

### Updating an existing installation

Follow the [Git or ZIP update instructions](CHANGELOG.md#how-to-update) to keep your maps, personal library and installed tools. Existing projects and prefabs open in 0.8.

To change folders later, close the editor, run **[Setup KnoxDraft.cmd](Setup%20KnoxDraft.cmd)** and select **Apply setup** after reviewing your choices. Changing the working folder doesn't move your files.

## Start editing

KnoxDraft reopens your last saved project and restores your view. If you haven't saved a project yet, you'll see the furnished [Alder Rest cabin](#try-the-alder-rest-sample). Start fresh with **File → New project** or choose **File → Import vanilla cells** to copy an area of the game world. Enter a project name before importing or leave it blank for an automatic name.

Pick a tile from the library on the left and paint on the map. Scroll to zoom, drag with the right mouse button to pan, and use **Page Up** or **Page Down** to change floors.

- Select a layer, press **I** and click to sample just that layer. **Alt + click** picks the top visible tile and switches to its layer.
- **Quick picks** includes four exterior wall finishes, four interior finishes and two light switch styles. Press **J** to find matching pieces or **U** to paint a rectangle.
- When a matching sprite exists, **R** rotates clockwise, **Shift+R** rotates counterclockwise and **X** mirrors the tile.
- Press **Ctrl+S** to save. Click the project name to reopen a save or recovery snapshot, or choose **File → Download .zmap** for a portable backup.

### Add a basement

Use **Buildings → Build** to design [one or two basement levels](docs/buildings.md#add-a-basement). Choose **Basements only** to add them under an existing house. To let the game choose an interior, draw a [procedural basement zone](docs/zone-properties.md#create-a-procedural-basement). Press **Z** on floor 0 and filter by **Basement** to see potential entrances on imported cells.

### Generate a roof

Press **V**, click inside the lowest storey you want to cover and open **Buildings → Generate roof**. Start with **Automatic** or choose a hip, gable, shed or flat roof. [Preview the roof](docs/buildings.md#generate-a-roof), adjust the footprint, change a wing or place individual pieces. Use **Replace existing roof** to rebuild an existing one. The result uses editable tiles, and **Ctrl+Z** undoes the entire placement.

### Group rooms under one roof

The **M** room brush can join new rooms as you draw. Turn off **Auto-join** to start a separate building along a shared wall. If part of a roof stays visible indoors, open **Buildings → Check rooms** and use [Group rooms](docs/buildings.md#group-rooms) to correct the building assignments. Rebuild the export and test in a fresh save.

### Reuse a house and its outbuildings

Select the property with **V**, then choose **Buildings → Prefabs → Save selection**. A [saved prefab](docs/buildings.md#reuse-a-design) can include a house, garage and shed. Each placement keeps their building groups separate, even after download and import.

### Search room types

Type part of a room name in **Edit room**, the **M** room brush or either room field in **Buildings → Build**. As the list narrows, click a match or use the arrow keys and **Enter** to select it. Click the dropdown arrow to see the full list again.

### Inspect container loot

Press **Q** and click a highlighted container to see how the room, tile, furnishings and zones affect what might spawn there. The [loot inspector](docs/editor.md#inspect-container-loot) lets you switch between stacked containers or between a fridge and its freezer, then search by item ID or loot pool. It reads the rules from your installed game without changing the map.

### Playtest or export your map

For a standalone map, choose **Playtest → Build for playtest → Launch game**. Once you confirm in Windows, KnoxDraft starts Project Zomboid with a separate offline profile. Start a new **Solo** game and select your map.

Choose **Export → Build mod** to create a playable local ZIP and a private Workshop package. If your map depends on Workshop items, review the listed item numbers and approve only those you trust. The built-in playtest can't load external mods, so test the exported map in a fresh save with its dependencies enabled.

[Editor guide](docs/editor.md) · [Buildings](docs/buildings.md) · [Forest brush](docs/forests.md) · [Tile rotation and mirroring](docs/transforms.md) · [Vanilla maps and gameplay tools](docs/vanilla.md) · [Zone properties](docs/zone-properties.md) · [Desktop app](docs/desktop.md) · [Source exchange](docs/interchange.md)

## Try the Alder Rest sample

Choose **File → Open Alder Rest** to explore a [furnished cabin](test-projects/alder-rest.json) just north of Riverside Road. A paved walk and a single parking stall leave plenty of room to experiment. Whether a car appears there is up to the game.

**The sample replaces the entire 256 × 256 cell at (43, 32).** The road meets the neighboring cells along rows 132–139. The vanilla cell had no buildings when we checked it, but other map mods may use the same space. Disable any overlapping maps before testing.

When you [playtest the sample](#playtest-or-export-your-map), look for a blue carpet tile one square west of the spawn point at `(11132, 8315, 0)`. You can find the cabin on the in-game map and inspect its `livingroom` room type in the editor.

Developers who have [staged the sample](#run-isolated-client-checks) can reopen its separate profile with **Play Alder Rest.cmd**.

## Privacy and distribution

Whether you use the desktop app or a browser, KnoxDraft runs on your own PC. Each session has a temporary local address and a single-use link. Keep the link private and use the launcher to start your next session.

KnoxDraft reads the game folder you select during setup without searching your Steam libraries or opening your usual Zomboid profile. It checks your subscriptions only if you choose a Workshop folder.

The setup wizard asks before downloading any components. Your browser and Project Zomboid manage their own network connections.

### Where your files go

Your **working folder** holds your projects, recovery copies, exports, caches and playtest profiles. Both modes use the personal library in `projects/preferences`, so you can switch between the desktop app and your browser without losing your favorites, recent tiles, tags or prefabs. Desktop mode also keeps a private Edge profile here.

The **application folder** contains the launcher, the desktop log and `mapper.local.json`, which records your folder paths. Custom tilesheets go in the **dependencies folder**. When an export needs WorldEd, KnoxDraft uses a temporary copy with its own settings to preserve your existing configuration.

### Storage and diagnostics

Under **File → Privacy and storage**, you can see how much space your files use and review older previews, builds, logs and playtest files before clearing them. Cleanup requires your confirmation and excludes projects, game saves and your personal library. Back up any exports you want to keep.

If you're reporting a problem, **Save diagnostics** creates a file you can review before sharing. It contains software versions and storage totals, with no folder paths, project names, artwork or raw logs. KnoxDraft doesn't send the report anywhere.

### Sharing a map

A Workshop export creates a ZIP on your PC. **Nothing goes to Steam until you upload it yourself.** Share only the package you've reviewed, since a copy of your whole installation could expose personal projects, settings, browser data and game assets.

If you imported vanilla cells, check how much of the original map your export contains. Editable projects can reproduce vanilla layouts, and native or playable ZIPs can include entire cells or unchanged chunks. Even a new map can retain original biome data after you paint forests or edit biomes.

Before publishing, make sure you have permission to redistribute every resource and give credit to third-party creators. Neither attribution nor an export warning grants redistribution rights. See the [Modding Policy](https://projectzomboid.com/blog/modding-policy/) and [Steam Subscriber Agreement](https://store.steampowered.com/subscriber_agreement/).

### Compatibility and backups

Map mods can replace entire cells and conflict with other maps. Test changes in a fresh save and keep independent backups of projects and saves, especially before game updates that may change map formats or mod behavior.

KnoxDraft is experimental and provided as is, without warranty to the extent permitted by law.

## License

KnoxDraft's original source code is licensed under the [Mozilla Public License 2.0](LICENSE). See [Licensing and attribution](NOTICE.md) for the full scope and third-party notices.

**The license explicitly excludes proprietary Project Zomboid assets.** Sprites, tilesheets, artwork, map cells, game code, binaries and data remain the property of The Indie Stone and their respective rights holders. This exclusion also covers copies and extracts in projects, caches and exports. The license grants no permission to redistribute those materials.

Creating a map in KnoxDraft doesn't automatically put your own map content under the MPL. If your export includes KnoxDraft's Lua helpers, keep their MPL notices with the code. [Lucide icons](frontend/LUCIDE-LICENSE.txt), other third-party resources and separately installed dependencies retain their own licenses.

## Development

The following steps are for developers who want to rebuild Alder Rest or run the [automated checks](docs/vanilla.md#repeat-the-checks).

Run Python scripts from the repository root using their path under [backend/](backend/), such as `python -B backend/mapper.py --no-browser`. If you write a separate script that imports editor modules, add the absolute path to `backend/` to its module search path. The launchers and tests already do this.

The [lua/](lua/) folder contains the templates used in exported mods. The observers in [lua/tests/](lua/tests/) run only in disposable test profiles.

### Reproduce the build on Windows

Complete [first-launch setup](#first-launch), then install the development requirements in a separate Python 3.12 environment with `python -m pip install -r requirements.txt`.

To keep tests separate from your maps, use a disposable checkout as the working folder or point `ZM_CONFIG_FILE` to an absolute path for that checkout's settings file. The Windows launcher always reads its own settings. We tested the JavaScript suite with Node.js 24. Browser tests also need Playwright and a compatible browser. Set `PLAYWRIGHT_PATH` if Playwright is installed in a different module directory.

Run both sample builds and the test suite in PowerShell.

```powershell
$py = (Get-Command python -CommandType Application | Select-Object -First 1).Source

& $py -B backend/build_cell.py --variant a
& $py -B backend/build_cell.py --variant b
& $py -B -m unittest discover -s tests -v
node --test "tests/*.test.mjs"
```

With Playwright installed, run `python -B tests/roofs_ui.py` and `python -B tests/rooms_ui.py` to check roof placement and multi-building prefab exports in the browser. Both use disposable projects.

Variants A and B have different spawn points and floor markers so you can tell which version loaded in the game. Each build prints the paths to the local mod and Workshop item and creates a fresh folder under `build/`. It contains the WorldEd project, TMX files, terrain, vegetation and zombie heat BMPs, compiler log and cell binaries. Rebuild after moving the checkout because the `.pzw` project stores absolute paths.

The [WorldEd CLI](https://github.com/spytheeuclidean-a11y/knoxmap/tree/main/worlded) converts the terrain images to TMX, overlays the cabin and compiles the cell using the game's tile definitions for collision data. An independent Python reader checks the resulting lot files. The GPL-licensed compiler, [mapping suite](https://github.com/Unjammer/PZ_Mapping_Tools) and game are separate dependencies.

### Run isolated client checks

These optional checks launch Project Zomboid. Close any running game first, then run the commands in order in the same PowerShell session. Each check uses a disposable profile. The first run starts the game without mods. The second loads the vanilla cell with the test observer so you can compare it with variants A and B.

By default, the tests leave your usual game profile alone. If you've already accepted the current terms, you can set `ZM_TEST_OPTIONS_INI` to the absolute path of an `options.ini` file you authorize the test to read. The test copies only the recorded terms version. Review any new terms in the game yourself.

```powershell
& $py -B tests/playtest.py --baseline
& $py -B tests/playtest.py --control
$a = Get-ChildItem -Directory -Path 'build/alder-a-*' | Where-Object { Test-Path -LiteralPath (Join-Path $_.FullName 'lots/43_32.lotheader') } | Sort-Object LastWriteTime -Descending | Select-Object -First 1
$b = Get-ChildItem -Directory -Path 'build/alder-b-*' | Where-Object { Test-Path -LiteralPath (Join-Path $_.FullName 'lots/43_32.lotheader') } | Sort-Object LastWriteTime -Descending | Select-Object -First 1
& $py -B tests/playtest.py --mod (Join-Path $a.FullName 'local/ZM_AlderRest')
& $py -B tests/playtest.py --mod (Join-Path $b.FullName 'local/ZM_AlderRest')
```

Each run saves its report and screenshots under `test-environment/` in the checkout. Check `report.json`, review the screenshots and look for new errors in `console.txt`.

To prepare a reusable play profile, run `backend/stage_play.py` with the variant B build directory followed by its passing test profile directory. The script verifies the mod files against the tested copy and refuses to overwrite existing builds or saves. For another profile, supply a different name, such as `--name AlderRest2`.

**Play Alder Rest.cmd** opens only the default `AlderRest` profile in your working folder. Starting with 0.5, the launcher checks the mod against a record created under your Windows account during staging. If you have an older profile, keep its saves and [playtest a fresh copy in the editor](#playtest-or-export-your-map).
