# KnoxDraft

KnoxDraft is a free, unofficial Windows map editor for Project Zomboid B42. The Indie Stone does not develop, sponsor or endorse this independent community project.

Build tiles from scratch or import cells from the vanilla map. Draw rooms, furnish buildings, paint forests, configure vehicle and zombie spawns, and export a playable map mod. The original game files stay untouched.

Disclaimer: This tool was largely developed using AI (specifically GPT Astra 6.3). It is recommended to inspect the project prior to installation.

> Thanks to The Indie Stone for creating Project Zomboid ([https://projectzomboid.com/](https://projectzomboid.com/)), which made this possible. This is an unofficial fan production for non-commercial purposes made under the [Indie Stone Terms](https://projectzomboid.com/blog/support/terms-conditions/).

## First launch

Extract the application into a writable local folder outside the game and Workshop. Use 64-bit Windows with .NET Framework 4.8, a licensed installation of Project Zomboid (tested on 42.22.2) and a browser. Desktop mode uses Microsoft Edge. Double-click **[Launch KnoxDraft Desktop.cmd](Launch%20KnoxDraft%20Desktop.cmd)** or **[Launch KnoxDraft.cmd](Launch%20KnoxDraft.cmd)** for the browser version. The first run builds the local Windows launcher, then opens setup. No administrator privileges or Steam credentials are required.

| Folder | What to select |
|---|---|
| Game | The installed folder containing `ProjectZomboid64.exe` and `media`. The editor reads game resources. Only an explicit playtest launches the game. |
| Workshop (optional) | Leave blank to skip subscriptions. To enable overlap checks and local mod dependencies, choose the `108600` content folder. |
| Dependencies | A dedicated folder for the mapping suite, extracted tiles and private Python runtime. Existing users should choose their existing `tools` folder, the parent of `PZMappingTools` and `Tiles`. |
| Working folder | Choose the parent of `projects`, `build` and `test-environment`. To reuse existing saves, select the folder that already contains `projects`. **Use the KnoxDraft folder for working files** stores them alongside this copy of the app. Changing folders does not move files. |

Choose **Review setup**. Supply only missing components, check the paths and click **Apply and open**. Existing installations can reuse their packaged runtime. To change settings later, close the editor and run **[Setup KnoxDraft.cmd](Setup%20KnoxDraft.cmd)**. Local settings are stored in `mapper.local.json` beside the launcher scripts. Keep that file private.

**Updating an existing copy** — Close KnoxDraft before updating. After pulling changes, run either `.cmd` launcher once to refresh the cached executable before using a pinned shortcut. If installing from a ZIP, extract it into a fresh folder and select your existing dependencies and working folder in setup.

### Packages for a clean install

- Provide `PZ_Mapping_Tools_build20261119d.zip` from the [Windows mapping suite release](https://github.com/Unjammer/PZ_Mapping_Tools/releases/tag/43.00B261119d) and a lawfully obtained `tilesheets_42.22.zip` matching the [recorded checksums](docs/checksums.md). Choose them individually. The installer does not download game artwork.
- Select the pinned [WorldEd CLI executable](https://github.com/spytheeuclidean-a11y/knoxmap/releases/tag/worlded-cli-20260909f) or opt in to downloading it from GitHub.
- For a fresh runtime, choose a folder containing [python-3.14.11-embed-amd64.zip](https://www.python.org/downloads/release/python-31411/) and [pillow-13.0.0-cp314-cp314-win_amd64.whl](https://pypi.org/project/pillow/13.0.0/#files), or allow the wizard to fetch both. They live in `MapperRuntime` inside the chosen dependencies folder. The application does not install global Python packages or modify PATH.

Downloads start disabled. Setup checks SHA-256 hashes before extracting or installing supplied packages. Existing folders are checked for required files and the compiler fingerprint. Use trusted folders and packages. If an installation is partial or incompatible, choose a new dependencies folder. Allow at least 650 MiB for a clean install, plus space for your maps and builds.

## Privacy and distribution

The editor uses a local loopback server. It does not search Steam libraries, read your personal game profile or upload maps. Setup writes local settings. Editing and testing write to the working folder, including project backups, temporary profiles, caches, exports and logs. The launcher stays in the application folder. WorldEd stores portable compiler settings and the editor registers custom sheets under the selected dependencies folder. Browser or game network behavior is governed by those applications.

**Review vanilla-derived files before sharing.** Imported projects and editable archives can reproduce vanilla map layouts. Native and playable ZIPs can contain complete original cells and unchanged chunks. Biome and forest edits may retain original biome pixels even on a new map. A private Workshop package is local staging only. Verify your right to redistribute every included resource and obtain permission and give credit for third-party content. See the [Modding Policy](https://projectzomboid.com/blog/modding-policy/) and [Steam Subscriber Agreement](https://store.steampowered.com/subscriber_agreement/). Test with a fresh save. A map mod can replace entire cells and conflict with other maps. Keep backups.

**Compatibility and backups.** This experimental editor is provided as is, without warranty to the extent permitted by law. Game updates can affect map formats and mod behavior. Keep independent copies of projects and saves. Attribution and export warnings do not grant permission to redistribute game data or anyone else's work.

Keep `mapper.local.json`, game files, development settings, archives, generated builds, browser profiles, subscriptions and personal projects private. A ZIP of a working installation can contain all of these.

## License

KnoxDraft’s original source code is licensed under the [Mozilla Public License 2.0](LICENSE). See [licensing and attribution](NOTICE.md) for the scope of the license and third-party notices.

**Proprietary Project Zomboid assets are explicitly excluded.** This includes sprites, tilesheets, map cells, artwork, game code, binaries and data, including copies or extracts in local projects, caches and exports. The Indie Stone and other rights holders retain their respective rights. The license grants no permission to redistribute those materials.

Using KnoxDraft does not automatically place your map under the MPL. If an export includes KnoxDraft’s Lua helpers, keep their MPL notices with the code. [Lucide icons](frontend/LUCIDE-LICENSE.txt), other third-party resources and separately installed dependencies retain their own licenses.

## Start editing

KnoxDraft reopens your last saved project and remembers your view. With no saved project it opens the furnished **Alder Rest** example. Choose **File → New project** to start a blank map. Pick a tile on the left and paint in the center. Scroll to zoom and right-drag to pan. Press **Ctrl+S** to save and click the project name to reopen a saved version or recovery. **Playtest → Build for playtest → Launch game** creates a separate offline profile. Start a new Solo game and choose your map. **Export → Build mod** produces both the playable local ZIP and a private Workshop package. No Steam upload occurs.

For a dedicated Windows window, double-click **[Launch KnoxDraft Desktop.cmd](Launch%20KnoxDraft%20Desktop.cmd)**. Both launchers share local projects. Use **File → Import vanilla cells** to copy a section of the installed map into a new project. The original files stay read-only. **R**, **Shift+R** and **X** select supported tile variants. **U** selects the rectangle tool.

[Editor guide](docs/editor.md) · [Forest brush](docs/forests.md) · [Vanilla copies and gameplay tools](docs/vanilla.md) · [Buildings](docs/buildings.md) · [Transforms](docs/transforms.md) · [Desktop](docs/desktop.md) · [Source exchange](docs/interchange.md) · [Zone properties](docs/zone-properties.md)

### Search room types

Type any part of a room ID in **Edit room**, the **M** room brush or either room field in **Buildings → Build**. Choose a match with the mouse or the arrow keys and **Enter**. The arrow button opens the full list.

### Inspect container loot

Press **Q** and click a highlighted container. The [loot inspector](docs/editor.md#inspect-container-loot) shows how the room, tile, furnishings and zones affect possible contents. Switch between stacked containers or fridge and freezer compartments, then search by item ID or pool name. The preview reads your local game files and leaves the map unchanged.

## Try the Alder Rest sample

Choose **File → Open Alder Rest** to explore the furnished [Alder Rest scene](test-projects/alder-rest.json). To play it, use **Playtest → Build for playtest → Launch game** and start a new **Solo** save. Developers who have [staged the sample](#run-isolated-client-checks) can also launch its separate profile with **Play Alder Rest.cmd**.

The map replaces the **entire** 256 × 256 cell (43, 32). This test cell contains a furnished cabin, paved walk, parking stall, a continuous section of Riverside Road and grass. Other terrain is intentionally sparse. The two ends of the road match the neighboring vanilla asphalt rows 132–139. The vanilla cell contained no buildings at inspection. Avoid other map mods using the same cell.

The final spawn is (11132, 8315, 0). Look west one square for a blue carpet tile. Open the in-game map to see the house just north of Riverside Road. The cabin uses the livingroom room definition. Vehicle placement is random. The parking zone is tested, a parked car is not guaranteed.

## Development

The [automated checks](docs/vanilla.md#repeat-the-checks) cover the editor and map exports. The following commands reproduce the Alder Rest sample. Generated builds, playtest profiles and test reports stay local.

The [lua/](lua/) folder holds the templates used in exported mods. Its [tests/](lua/tests/) subfolder contains observers for disposable playtest profiles only.

Python application scripts live in [backend/](backend/). Run them from the repository root with their path, for example `python -B backend/mapper.py --no-browser`. For custom Python scripts that import editor modules, add the absolute path to `backend/` to the script’s module search path. The Windows launchers and tests already handle this.

## Reproduce the build on Windows

For development, use a separate Python 3.12 environment with `python -m pip install -r requirements.txt` and complete setup first. Use a disposable checkout as the working folder for tests, or set `ZM_CONFIG_FILE` to an absolute path to a separate settings file for that checkout. The Windows launcher always uses its own settings. Browser tests also require locally installed Playwright, Node.js and a compatible browser. Set `PLAYWRIGHT_PATH` only for an alternative Playwright module directory.

```powershell
$py = (Get-Command python -CommandType Application | Select-Object -First 1).Source

& $py -B backend/build_cell.py --variant a
& $py -B backend/build_cell.py --variant b
& $py -B -m unittest discover -s tests -v
```

The scripts are an engineering fixture for this one scene. The build creates a fresh folder under `build` each time and prints the paths of the local mod and Workshop item. The PZW, cabin TMX, terrain/vegetation/heat BMPs, generated terrain TMX, compiler log and cell binaries stay together. Absolute paths in the PZW reflect the machine that built it. Rebuild after moving the project. The PZW sets the BMP-to-TMX conversion and includes the cabin overlay. Each build uses the installed game's tile definitions for collision data.

The pinned [WorldEd CLI](https://github.com/spytheeuclidean-a11y/knoxmap/tree/main/worlded) is a separate, unbundled GPL tool. The game and [mapping suite](https://github.com/Unjammer/PZ_Mapping_Tools) remain separate dependencies. The reference build uses the same WorldEd implementation with an independent Python reader to verify the generated data. There is no competing encoding implementation for the lot files in this prototype.

## Run isolated client checks

These optional developer checks launch the game. Keep one game open at most and run them sequentially. Each uses a disposable profile. The observer runs only in test profiles. If automated checks require an already accepted terms version, explicitly set `ZM_TEST_OPTIONS_INI` to a local options file you authorize the test to read. By default the test has no access configured to your existing profile. Review any new terms in the game yourself.

```powershell
& $py -B tests/playtest.py --baseline
& $py -B tests/playtest.py --control
$a = Get-ChildItem -Directory -Path 'build/alder-a-*' | Where-Object { Test-Path -LiteralPath (Join-Path $_.FullName 'lots/43_32.lotheader') } | Sort-Object LastWriteTime -Descending | Select-Object -First 1
$b = Get-ChildItem -Directory -Path 'build/alder-b-*' | Where-Object { Test-Path -LiteralPath (Join-Path $_.FullName 'lots/43_32.lotheader') } | Sort-Object LastWriteTime -Descending | Select-Object -First 1
& $py -B tests/playtest.py --mod (Join-Path $a.FullName 'local/ZM_AlderRest')
& $py -B tests/playtest.py --mod (Join-Path $b.FullName 'local/ZM_AlderRest')
```

Read each `report.json`, inspect `console.txt` for new errors and review the screenshots. To prepare a clean play profile use `backend/stage_play.py` with the B build directory and its passing test profile as positional arguments. It verifies all mod file hashes against the tested copy and rejects pre-existing destinations. The default name is `AlderRest`. Use `--name AlderRest2` for a subsequent staging run to keep existing saves. The supplied launcher points only to the original `AlderRest` profile.

Generated reports and screenshots stay in the local `test-environment` directory.
