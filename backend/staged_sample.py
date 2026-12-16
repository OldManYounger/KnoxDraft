# SPDX-License-Identifier: MPL-2.0
"""Keep the reusable developer sample bound to the account and tested mod."""
import ctypes as ct
from hashlib import sha256
import hmac
import json
import subprocess

from editor_model import ensure
from editor_export import _digests, confirm_launch

MOD = "ZM_AlderRest"


class Blob(ct.Structure):
    _fields_ = [("size", ct.c_uint32), ("data", ct.c_void_p)]


def _protect(data, *, seal):
    # DPAPI, current account, no interactive key prompts. Load system DLLs only.
    crypto = ct.WinDLL("crypt32.dll", winmode=0x800)
    function = crypto.CryptProtectData if seal else crypto.CryptUnprotectData
    buffer = ct.create_string_buffer(data)
    source = Blob(len(data), ct.addressof(buffer))
    result = Blob()
    if not function(ct.byref(source), None, None, None, None, 1, ct.byref(result)):
        raise ValueError("Unable to verify the account that staged Alder Rest.")
    try:
        return ct.string_at(result.data, result.size)
    finally:
        ct.WinDLL("kernel32.dll", winmode=0x800).LocalFree(ct.c_void_p(result.data))


def _identity(profile, hashes):
    ensure(profile.resolve() == profile and "42/mod.info" in hashes, "Invalid Alder Rest package.")
    return sha256(json.dumps(["KnoxDraft/AlderRest/1", str(profile), hashes],
                             sort_keys=True, separators=(",", ":")).encode()).digest()


def record(profile, hashes):
    """Called only at the end of stage_play's checks, never on first use."""
    with (profile/"KnoxDraft.seal").open("xb") as target:
        target.write(_protect(_identity(profile, hashes), seal=True))


def verify(profile):
    seal = profile/"KnoxDraft.seal"
    ensure(seal.resolve() == seal and seal.is_file() and 0 < seal.stat().st_size <= 4096,
           "First stage the sample with KnoxDraft 0.5 or later.")
    known = _protect(seal.read_bytes(), seal=False)
    mods = profile/"mods"
    ensure(mods.resolve() == mods and all(path.resolve() == path and
           (path.name == MOD or (path.is_file() and path.suffix == ".txt"))
           for path in mods.iterdir()), "Unexpected files in the sample profile.")
    actual = _identity(profile, _digests(mods/MOD))
    ensure(hmac.compare_digest(known, actual), "The staged Alder Rest mod has changed.")


def play(locations):
    profile = locations.data/"test-environment/AlderRest"
    game = locations.game/"ProjectZomboid64.exe"
    try:
        ensure(game.is_file() and game.resolve() == game, "Check your game installation.")
        verify(profile)
        if not confirm_launch(MOD, reusable=True):
            return 0
        verify(profile)
    except (ValueError, OSError) as exc:
        ct.windll.user32.MessageBoxW(None, f"{exc}\n\nOpen Alder Rest in the editor and use "
                                     "Playtest to create a fresh copy. Your saves are unchanged.",
                                     "KnoxDraft", 0x10)
        return 1
    return subprocess.call([game, f"-cachedir={profile}", "-nosteam", "-modfolders", "mods"],
                           cwd=locations.game)
