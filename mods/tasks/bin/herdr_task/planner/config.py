"""The planner's settings (Skepr settings' "planner", which other machines get a copy of; no secrets) and the
secrets, which live only in the macOS Keychain.

  "planner": {"machine": "",                       the machine that runs the link ("": the hub)
              "itsaplan": {"url": "https://host"},
              "projects": [{"service": "itsaplan", "project": "MKT", "folder": "~/dev/shop", "machine": "",
                            "new_tasks": false, "review_column": "In review", "board": ""}]}     board: "" (a move is a request) or "readonly"
"""

import json
import os
import subprocess

from . import Planner, PlannerError
from .itsaplan import check_url, Itsaplan
from ..base import Fail
from ..settings import read_settings, SETTINGS

KEYCHAIN = "skepr-planner"
KEYCHAIN_BEFORE = "shepherdr-planner"   # the name before: still read, so a stored key goes on working


def load(d=None):
    d = read_settings() if d is None else d
    c = d.get("planner") if isinstance(d.get("planner"), dict) else {}
    projects = [p for p in c.get("projects") or [] if isinstance(p, dict) and p.get("project") and p.get("folder")]
    return {**c, "projects": [{"service": "itsaplan", "machine": "", "new_tasks": False, "review_column": "", "board": "", **p} for p in projects],
            "here": d.get("here") or "", "pushed": bool(d.get("pushed_from"))}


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
    return "\n".join(f"security add-generic-password -U -s {KEYCHAIN} -a {service}-{what} -w" for what in ("api-key", "basic-auth"))


SERVICES = {"itsaplan": Itsaplan}


def open_planner(service, c) -> Planner:
    make = SERVICES.get(service)
    if not make:
        raise PlannerError(f"No planner adapter for {service!r} (there is: {', '.join(SERVICES)}).", "refused")
    url = (c.get(service) or {}).get("url")
    if not url:
        raise PlannerError(f"{service} has no URL: herdr-task planner connect {service} --url https://host", "refused")
    key = secret(service, "api-key")
    if not key:
        raise PlannerError(f"No {service}-api-key in the Keychain on this machine. Store it (the value is typed at its prompt):\n"
                           + how_to_store(service), "auth")
    return make(url, key, secret(service, "basic-auth"))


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
    change(c)
    d["planner"] = c
    d.setdefault("version", 1)
    os.makedirs(os.path.dirname(SETTINGS), exist_ok=True)
    tmp = f"{SETTINGS}.{os.getpid()}.tmp"
    with open(tmp, "w") as f:
        json.dump(d, f, indent=2)
        f.write("\n")
    os.replace(tmp, SETTINGS)
