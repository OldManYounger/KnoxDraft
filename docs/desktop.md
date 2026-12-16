# Windows desktop editor

Open **Launch KnoxDraft Desktop.cmd** in the project directory. The first run builds the launcher and opens [folder and dependency setup](../README.md#first-launch). To change those choices, close the editor and run **Setup KnoxDraft.cmd**. You can also run or pin **build/desktop/KnoxDraft.exe** directly. Leave it in the application folder under `build/desktop`.

The desktop app opens a Microsoft Edge window on a temporary port at `127.0.0.1`. Its private profile lives in `build/desktop/Edge` under your chosen working folder. Closing the window stops the editor server. KnoxDraft identifies the window through its private profile and process. The app does not read the titles of unrelated windows. The desktop and browser editors share saves and the personal library in that working folder. Avoid editing the same project in two sessions.

The app sets the window's Windows taskbar identity to `KnoxDraft.Local.Editor` with the native launcher as its relaunch target. Pin the launcher if you want a persistent shortcut. No system shortcuts or taskbar pins are installed automatically.

## Runtime and rebuild

Close the editor before pulling updates. Run a `.cmd` launcher once after updating so it can rebuild the cached executable when the C# sources change. To check the current installation without opening a window, run `.\desktop\launch.cmd --check` from the repository root. The launchers load `backend/start_mapper.py` and still read `mapper.local.json` from the application root.

A clean install uses the Windows x64 .NET Framework compiler and a private CPython 3.14.11 runtime with Pillow 13.0.0 in `MapperRuntime` under the selected dependencies folder. Choose the offline packages or explicitly allow their download in setup. The runtime ignores user packages and `PYTHONPATH`. Keep the application source in place. The launcher is unsigned. Run the command files only from a source you trust. The launcher cache is checked against the source files and a Windows account record. This guards against an outdated or altered cache. It cannot authenticate a download or protect against someone replacing the source code.

## Upgrading a personal library

Open the desktop editor once to import old desktop preferences. Open the browser editor in the previously used browser profile to import its library too. Use the same working folder for both. Each mode briefly uses its old address on port 5174 or 5173 for a read-only transfer. KnoxDraft validates and merges the old library. It leaves the originals in place. If the previous editor is still running, close it and restart to retry. For another browser profile, use prefab downloads and imports to transfer designs manually.

Back up `projects/preferences` with the rest of the projects folder. To reset the private Edge profile, check that your library has transferred, close the editor and move `build/desktop/Edge` somewhere safe. KnoxDraft creates a fresh profile next time.

## Developer build

Developers can rebuild the launcher and optional bundled runtime in `build/desktop` with 64-bit CPython 3.12 and the pinned requirements. Existing users with an older launcher can use this command to update it. Run the unit tests after configuring the application.

```powershell
python -B desktop/build.py
python -B -m unittest discover -s tests -p test_desktop.py -v
```

The build uses local files and requires no package downloads. The runtime includes CPython and Pillow license files. To replace an incompatible runtime, close the desktop app, move `build/desktop/runtime` aside and run the build again. The desktop profile is separate. Leave `projects/` untouched.

## Rosewood performance check

Use the [browser test prerequisites](editor.md#repeat-the-tests) and installed Microsoft Edge. Run one benchmark at a time and keep the test window visible. The first uses the desktop launch size. The second requests a larger window.

```powershell
python -B tests/editor_ui.py --performance
python -B tests/editor_ui.py --performance --large
```

Each run imports **32,46** from the Atlas into a temporary project store using an isolated Edge app profile. It times camera movement, pointer previews, edits and the overview. It also checks real mouse input, undo, newly exposed edges, delayed image loads and full redraws in both projections. The player profile, normal editor store and vanilla files stay untouched.

See `build/rosewood-perf/performance.json` or `build/rosewood-perf/large.json`. Compare the same canvas size, display scaling and location. `intervalMs` measures animation frame spacing after five warmup frames. `drawMs` measures the synchronous draw call. `settleMs` includes waiting for artwork after repositioning the camera. The displayed zoom percentage is `scale / 1.28` rounded to a whole number. Heap samples exclude GPU memory.

To try the close-up case manually, open an imported copy of **32,46**, use **Go to** for X **8430**, Y **11895**, floor **0**, zoom to **125%**, and right-drag across the furnished building. Move a brush over the rooms, paint a square and undo.

## Smoke tests

Each mode starts a clean temporary browser profile and project store on a temporary loopback port. The first renders the library headlessly. The second opens one temporary app window, applies its taskbar identity and closes that window automatically. Both validate a starter map, save and reopen it, check thumbnail activity and verify that the server stops. Neither starts the game.

```powershell
$exe = (Resolve-Path '.\build\desktop\KnoxDraft.exe').Path
Start-Process -FilePath $exe -ArgumentList '--smoke' -WindowStyle Hidden -Wait -PassThru
Start-Process -FilePath $exe -ArgumentList '--window-smoke' -WindowStyle Hidden -Wait -PassThru
```

Check the process exit code before reading `build/desktop/smoke.json` or `build/desktop/window-smoke.json`. A zero exit code means the run passed. Failures are appended to `build/desktop/desktop.log`. Run `python -B tests/security_ui.py` with the browser test prerequisites to check the library upgrade in a temporary profile.

The clean-runtime test ran on the same Windows host with an isolated interpreter, empty project store and fresh Edge profile. Testing on another Windows installation, taskbar pin persistence across Windows sign-ins, signing and a standalone installer remain open.
