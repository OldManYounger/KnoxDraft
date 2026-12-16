# Installation package checksums

[Setup](../README.md#packages-for-a-clean-install) checks these SHA-256 digests before installing new packages. The game, mapping tools, tiles and runtime are separate downloads. Obtain them from sources you trust and have permission to use.

| Package | SHA-256 |
|---|---|
| `PZ_Mapping_Tools_build20261119d.zip` | `fa72509b0405a9fe85d75d972cffa106b8fcf567668feafc8c55293fc23d99b9` |
| `tilesheets_42.22.zip` | `88b583e2862cdc5e842673b874765090ee453b6356c2b9943aa0041bbbcfe3e4` |
| `PZWorldEd_cli.exe` | `dbae186f1f1f541decd123604ec9fc822d930f8f7c1ec8b17c1b89874628f3e2` |
| `python-3.14.11-embed-amd64.zip` | `52b9775fe08eb7344068fb2ea161482cd78fdccbbe921603271cd60aaaec5964` |
| `pillow-13.0.0-cp314-cp314-win_amd64.whl` | `f7cbb7a64e7ec664775195e4f81923bc8a93d9451b963f844e59118f63147a7a` |

To check a package yourself, open PowerShell in the download folder and substitute its filename in this command.

```powershell
Get-FileHash -LiteralPath .\tilesheets_42.22.zip -Algorithm SHA256
```

If the hash differs, verify the source and package version before proceeding. The installer pins are in [setup_tools.py](../backend/setup_tools.py) and [PortablePython.cs](../desktop/PortablePython.cs).

On subsequent launches KnoxDraft checks the installed private Python runtime and Pillow against an inventory of the pinned package contents. WorldEd checks include the command-line compiler and files in `bin`, `lua`, `plugins` and `tools`. Use a separate installation for custom WorldEd plugins. The game and user-editable artwork remain separate.

To reproduce the installed-file fingerprints from the original mapping tools archive, embedded Python ZIP and Pillow wheel, put those packages together in a folder and run `python -B desktop/package_hashes.py <folder>`. This reads the packages without executing them. The locally built developer bundle uses a separate Windows account record created by `desktop/build.py` from a trusted development environment.
