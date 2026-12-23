"""The receive filter, the parts that need no files or processes (docs/projects/09a 5.3).

`parse_tag` reads the header of an `<herdr-assistant ...>` message, `sender_address` turns its `from` and
`machine` into the terminal address the resolver understands, `machines_from_reach` prepares the machine names.
The decision itself is made by `hp.rules`; `hp.hookcmd.receive_block` ties the pieces together.
"""
import re
import unicodedata
from collections import namedtuple

TAG_NAME = "<herdr-assistant"
_UNESCAPE = {"&quot;": '"', "&lt;": "<", "&gt;": ">", "&amp;": "&", "&apos;": "'", "&#39;": "'"}
_ENTITY = re.compile("|".join(map(re.escape, _UNESCAPE)))
_NAME = re.compile(r"[^\s=<>/\"']+")
_UNQUOTED = re.compile(r"[^\s>]*")
_TERMINAL = re.compile(r"[A-Za-z0-9._-]+")

# attrs: the first value of each attribute; repeated: names given more than once (Shepherdr never does that);
# complete: the header ended with `>`.
Tag = namedtuple("Tag", "attrs repeated complete")


class Unresolvable(Exception):
    """The sender named in a tag cannot be mapped to a terminal address on this machine (HK-UP-6: let it through)."""


def _unescape(value):
    return _ENTITY.sub(lambda m: _UNESCAPE[m.group()], value)


def same_name(a, b):
    """Space names are compared the way the rest of the add-on does: NFC, trimmed."""
    return unicodedata.normalize("NFC", a.strip()) == unicodedata.normalize("NFC", b.strip())


def parse_tag(prompt):
    """The header of the tag the prompt starts with, or None when the prompt is not such a message (HK-UP-3)."""
    text = prompt.lstrip()
    if not text.startswith(TAG_NAME) or not text[len(TAG_NAME):len(TAG_NAME) + 1].isspace():
        return None
    attrs, repeated, pos = {}, [], len(TAG_NAME)
    while True:
        while pos < len(text) and text[pos].isspace():
            pos += 1
        if pos >= len(text):
            return Tag(attrs, tuple(repeated), False)
        if text[pos] == ">":
            return Tag(attrs, tuple(repeated), True)
        name = _NAME.match(text, pos)
        if not name:                                   # a stray `/`, `<` or quote: skip it
            pos += 1
            continue
        key, pos, value = name.group().lower(), name.end(), ""
        while pos < len(text) and text[pos].isspace():
            pos += 1
        if text[pos:pos + 1] == "=":
            pos += 1
            while pos < len(text) and text[pos].isspace():
                pos += 1
            if text[pos:pos + 1] in ("'", '"'):
                end = text.find(text[pos], pos + 1)
                if end < 0:
                    return Tag(attrs, tuple(repeated), False)
                value, pos = text[pos + 1:end], end + 1
            else:
                value = _UNQUOTED.match(text, pos).group()
                pos += len(value)
        if key in attrs:
            repeated.append(key) if key not in repeated else None
        else:
            attrs[key] = _unescape(value)


Machines = namedtuple("Machines", "local routes cores")


def machines_from_reach(reach, local_names):
    """`herdr-task machines reach --json` as: `local` (names meaning this machine), `routes` (link names usable
    as an address prefix), `cores` (a remote machine's own core name -> its link route)."""
    routes, cores = set(), {}
    rows = reach.get("machines") if isinstance(reach, dict) else None
    for row in rows if isinstance(rows, list) else []:
        route = row.get("route") if isinstance(row, dict) else None
        if not isinstance(route, str) or not route:
            continue
        routes.add(route)
        core = row.get("core")
        if isinstance(core, dict) and isinstance(core.get("name"), str):
            cores[core["name"]] = route
    return Machines(frozenset(local_names), routes, cores)


def sender_address(value, machine, machines):
    """The address the resolver takes for a tag's `from` and `machine` attributes (HK-UP-4 step 1).

    The terminal is the last segment of `from`. No prefix, or the name of this machine: the bare terminal (the
    `machine` attribute then has to be this machine). A link name or a route from it: the address as written.
    A remote machine's own core name: its link name. Anything else cannot be mapped."""
    prefix, slash, terminal = value.strip().rpartition("/")
    if not slash and ">" in terminal:
        raise Unresolvable("from %r has no terminal" % value)
    if not _TERMINAL.fullmatch(terminal):
        raise Unresolvable("from %r does not end in a terminal id" % value)
    if prefix in machines.local or (not prefix and (not machine or machine in machines.local)):
        return terminal
    if not prefix:
        raise Unresolvable("a bare terminal from machine %r, which is not this machine" % machine)
    route = prefix.split(">")[0]
    if prefix in machines.routes or (">" in prefix and route in machines.routes):
        if machine and machine not in (prefix, route) and machines.cores.get(machine) not in (prefix, route):
            raise Unresolvable("from names %r but machine says %r" % (prefix, machine))
        return "%s/%s" % (prefix, terminal)
    if prefix in machines.cores:
        return "%s/%s" % (machines.cores[prefix], terminal)
    raise Unresolvable("machine %r cannot be mapped to a link" % prefix)
