# SPDX-License-Identifier: MPL-2.0
"""Read the installed game's loot declarations as data. Never run a Lua file."""
from functools import lru_cache
import math
import re

from mapper_paths import GAME


# Names and member references are single tokens. Keep quoted text intact before
# discarding comments, including '--' inside item names and commented-out rows.
_TOKEN = re.compile(
    r'''--\[\[.*?(?:\]\]|\Z)|--[^\n]*|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|'''
    r'[a-zA-Z_]\w*(?:\.\w+)*|-?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?|\S', re.S)
_HELPERS = ("BagsAndContainers", "BinJunk", "ClosetJunk", "CounterJunk",
            "DeskJunk", "ShelfJunk", "SideTableJunk")
_LIMIT = 4 * 1024 * 1024


def _read(name, optional=False):
    # All names come from this module, never from a map, tile or Lua reference.
    path = GAME/"media/lua/server/Items"/(name+".lua")
    if not path.resolve().is_relative_to(GAME.resolve()):
        raise ValueError("Loot file outside the selected game folder.")
    try:
        with path.open("rb") as source:
            data = source.read(_LIMIT+1)
    except FileNotFoundError:
        if optional:
            return ""
        raise ValueError(f"Missing {name}.lua. Check the selected game installation.") from None
    if len(data)>_LIMIT:
        raise ValueError(f"{name}.lua exceeds the supported size.")
    return data.decode("utf-8-sig", errors="replace")


def _tokens(source):
    return [s for s in _TOKEN.findall(source) if not s.startswith("--")] + ["", "", ""]


class _Alias(str):
    """Unquoted registry member, resolved separately from literal strings."""


def _string(token):
    if len(token)<2 or token[-1]!=token[0]:
        raise ValueError("Invalid string in loot table.")
    return re.sub(r'''\\(['"\\])''', r'\1', token[1:-1])


def _read_table(tokens, index, refs, field="", depth=0):
    """Decode nested keyed tables and ordered arrays, preserving duplicate rolls."""
    if depth>24 or tokens[index]!="{":
        raise ValueError("Invalid table in loot data.")
    index+=1
    fields, values = {}, []
    while tokens[index]!="}":
        key = None
        if tokens[index+1]=="=":
            key=tokens[index]
            index+=2
        elif tokens[index]=="[" and tokens[index+1].startswith(("'", '"')) and tokens[index+2]=="]":
            key=_string(tokens[index+1])
            if tokens[index+3]!="=":
                raise ValueError("Invalid loot table key.")
            index+=4

        token=tokens[index]
        if token=="{":
            value,index = _read_table(tokens,index,refs,key,depth+1)
        else:
            index+=1
            if token.startswith(("'", '"')):
                value=_string(token)
            elif token in ("true","false"):
                value=token=="true"
            elif token and token[0] in "-.0123456789":
                value=int(token) if token.isdecimal() else float(token)
                if isinstance(value,float) and not math.isfinite(value):
                    raise ValueError("Invalid number in loot data.")
            elif token and token[0].isalpha():
                # Only resolve known data references. Bare names used as aliases
                # at the root are resolved after the table (including forwards).
                value=refs.get(token)
                if depth==0 and not field and "." not in token and token!="nil":
                    value=_Alias(token)
            else:
                raise ValueError("Unsupported value in loot data.")
        if key is None:
            values.append(value)
        elif value is None:
            fields.pop(key,None)
        else:
            fields[key]=value
        if tokens[index] in (",",";"):
            index+=1
        elif tokens[index]!="}":
            raise ValueError("Unsupported expression in loot data.")
    if fields and values:
        raise ValueError("Mixed array and keyed loot table.")
    # Lua has a single type for both arrays and maps, even when empty.
    if values or (not fields and (field in ("items","procList") or (field or "").endswith("Items"))):
        return values,index+1
    return fields,index+1


def _parse(source, name, refs):
    tokens=_tokens(source)
    for i, token in enumerate(tokens):
        if token==name and tokens[i+1]=="=" and tokens[i+2]=="{":
            result,_=_read_table(tokens,i+2,refs)
            if isinstance(result,dict) and result:
                for key,target in list(result.items()):
                    if isinstance(target,_Alias):
                        alias=result.get(target)
                        if isinstance(alias,dict):
                            result[key]=alias
                        else:
                            result.pop(key)
                    elif not isinstance(target,dict):
                        raise ValueError(f"Unexpected entry in {name}.")
                return result
    raise ValueError(f"Could not find {name} in the installed loot files.")


def _shared(source, refs):
    tokens=_tokens(source)
    i=0
    while i<len(tokens)-3:
        name=tokens[i]
        if (name.startswith(("ClutterTables.","BagsAndContainers.")) and
                tokens[i+1]=="=" and tokens[i+2]=="{"):
            refs[name],i=_read_table(tokens,i+2,refs,name)
        else:
            i+=1


def _aliases(source, rooms):
    tokens=_tokens(source)
    prefix="SuburbsDistributions."
    for i, token in enumerate(tokens):
        if token.startswith(prefix) and tokens[i+1]=="=" and tokens[i+2].startswith(prefix):
            target=tokens[i+2][len(prefix):]
            if target in rooms:
                rooms[token[len(prefix):]]=rooms[target]


@lru_cache(maxsize=1)
def tables():
    """Return the stock room/container registry and named pools. Treat both as read-only."""
    refs={}
    for name in _HELPERS:
        _shared(_read("Distribution_"+name,optional=True),refs)
    rooms=_parse(_read("Distributions"),"distributionTable",refs)
    pools=_parse(_read("ProceduralDistributions"),"ProceduralDistributions.list",refs)
    _aliases(_read("SuburbsDistributions",optional=True),rooms)
    return rooms,pools
