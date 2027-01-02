"""The planner's settings (Skepr settings' "planner", which other machines get a copy of; no secrets) and the
secrets, which live only in the macOS Keychain.

  "planner": {"machine": "",                       the machine that runs the link ("": the hub)
              "itsaplan": {"url": "https://host"},
              "named": true,                       every link names its planner: none is filled in again
              "projects": [{"service": "itsaplan", "project": "MKT", "folder": "~/dev/shop", "machine": "",
                            "new_tasks": false, "review_column": "In review", "board": ""}]}     board: "" (a move is a request), "readonly" or "never"

A link to a code host is written to only once the person said so: its board then says "requests", with "told": {"at": when,
"as": who could read it then}. One without that word is read as "never".

No planner is chosen by default. Links saved without a "service" (before there was a choice) get "itsaplan" written
into them once (name_links, which sets "named"); a link without one after that names none and is not mirrored. An
older herdr-task reads the result as before: it finds the name it would have filled in, and keeps "named" as it is.
"""

import json
import os
import subprocess

from . import Planner, PlannerError
from .ghissues import GitHub
from .itsaplan import check_url, Itsaplan
from ..base import Fail
from ..settings import read_settings, SETTINGS

KEYCHAIN = "skepr-planner"
KEYCHAIN_BEFORE = "shepherdr-planner"   # the name before: still read, so a stored key goes on working


def load(d=None):
    d = read_settings() if d is None else d
    c = d.get("planner") if isinstance(d.get("planner"), dict) else {}
    projects = [p for p in c.get("projects") or [] if isinstance(p, dict) and p.get("project") and p.get("folder")]
    if not c.get("named"):  # a copy pushed here by a machine not updated yet can't be written: read as it will be
        projects = [p if p.get("service") else {**p, "service": BEFORE_NAMES} for p in projects]
    full = [board_of({"machine": "", "new_tasks": False, "review_column": "", "board": "", **p}) for p in projects]
    return {**c, "projects": [p for p in full if p.get("service")], "unnamed": [p for p in full if not p.get("service")],
            "here": d.get("here") or "", "pushed": bool(d.get("pushed_from"))}


def board_of(p):
    """A link's board as the rules read it. A code host's was linked when Skepr only read it, whatever board it was given
    then, unless the person said since that it may write ("told")."""
    if is_code_host(p.get("service")) and not p.get("told") and p["board"] != "never":
        return {**p, "board": "never", "untold": True}
    return {**p, "board": "" if p["board"] == "requests" else p["board"]}


def name_in(c):
    """Writes the planner's name into the links of a "planner" settings block saved without one, once."""
    if c.get("named") or not c.get("projects"):
        return
    c["projects"] = [{**p, "service": BEFORE_NAMES} if isinstance(p, dict) and not p.get("service") else p
                     for p in c["projects"]]
    c["named"] = True


def name_links():
    """name_in on this machine's own settings; a copy is left to the machine that wrote it."""
    d = read_settings()
    c = d.get("planner")
    if not isinstance(c, dict) or c.get("named") or not c.get("projects") or d.get("pushed_from"):
        return
    try:
        write(name_in)
    except (Fail, OSError):
        pass  # the links are read the same either way; the next look tries again


def is_link_machine(c):
    """Whether this machine runs the link: the one the setting names, else the hub (where the settings are its
    own, not a copy its window pushed here)."""
    want = c.get("machine") or ""
    if want in ("", "local"):
        return not c["pushed"]
    return want == c["here"]


def is_here(machine, c):
    """Whether a project's machine ("": the link machine) is this one."""
    if not machine:
        return is_link_machine(c)
    if machine == "local":
        return not c["pushed"]
    return machine == c["here"]


def mirrored(folder, c=None):
    """The mapping of a task folder on this machine, else None."""
    c = load() if c is None else c
    real = os.path.realpath(folder)
    return next((p for p in c["projects"]
                 if os.path.realpath(os.path.expanduser(p["folder"])) == real and is_here(p["machine"], c)), None)


def secret(service, what):
    """A secret from the Keychain (account "<service>-<what>"), or "" when there is none. Never printed."""
    for name in (KEYCHAIN, KEYCHAIN_BEFORE):
        try:
            r = subprocess.run(["security", "find-generic-password", "-s", name, "-a", f"{service}-{what}", "-w"],
                               capture_output=True, text=True, timeout=10)
        except (OSError, subprocess.SubprocessError):
            return ""
        if r.returncode == 0:
            return r.stdout.rstrip("\n")
    return ""


def how_to_store(service):
    return "\n".join(f"security add-generic-password -U -s {KEYCHAIN} -a {service}-{what} -w" for what, _ in SERVICES[service].secrets)


SERVICES = {"itsaplan": Itsaplan, "github": GitHub}
BEFORE_NAMES = "itsaplan"  # the only planner there was when a link could be saved without naming one


def names():
    """The planners Skepr offers: one not finished yet is left out, and works when it is named."""
    return ", ".join(k for k, make in SERVICES.items() if not make.unfinished)


def reads_only(m):
    """Whether nothing is written to what a link is to: its planner is only read, or the person said never."""
    make = SERVICES.get(m["service"])
    return bool(make) and not make.writes or m.get("board") == "never"


def makes(service):
    """Whether Skepr can make a card there."""
    make = SERVICES.get(service)
    return not make or make.writes and make.makes


def is_code_host(service):
    make = SERVICES.get(service)
    return bool(make) and make.code_host


def label(service):
    return (SERVICES[service].label if service in SERVICES else "") or service


def same_project(service, a, b):
    """Whether two keys name one project: GitHub's don't care about capital letters."""
    return a == b or is_code_host(service) and a.lower() == b.lower()


def open_planner(service, c) -> Planner:
    make = SERVICES.get(service)
    if not make:
        raise PlannerError(f"No planner adapter for {service!r} (there is: {names()}).", "refused")
    url = (c.get(service) or {}).get("url")
    if make.needs_url and not url:
        raise PlannerError(f"{service} has no URL: herdr-task planner connect {service} --url https://host", "refused")
    values = []
    for what, required in make.secrets:
        values.append(secret(service, what))
        if required and not values[-1]:
            raise PlannerError(f"No {service}-{what} in the Keychain on this machine. Store it (the value is typed at its prompt):\n"
                               + how_to_store(service), "auth")
    return make(*([url] if make.needs_url else []), *values)


def write(change):
    """Changes the planner settings: change(planner dict). Refused on a copy the window pushed here."""
    try:
        with open(SETTINGS) as f:
            d = json.load(f)
    except FileNotFoundError:
        d = {}
    except (OSError, ValueError) as e:
        raise Fail(f"Couldn't read {SETTINGS}: {e}")
    if d.get("pushed_from"):
        raise Fail("This machine's Skepr settings are a copy from the machine whose window sets them: change the planner there.")
    c = dict(d.get("planner") or {})
    name_in(c)
    change(c)
    c["named"] = True  # also with no link yet: one added by hand later is not filled in
    d["planner"] = c
    d.setdefault("version", 1)
    os.makedirs(os.path.dirname(SETTINGS), exist_ok=True)
    tmp = f"{SETTINGS}.{os.getpid()}.tmp"
    with open(tmp, "w") as f:
        json.dump(d, f, indent=2)
        f.write("\n")
    os.replace(tmp, SETTINGS)
