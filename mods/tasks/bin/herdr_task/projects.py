"""What herdr-task needs of the Projects add-on (mods/projects-sidebar) on this machine: which projects have a lead of its own in a
tab (leads.py says which session that is; comeback.py brings those back first), and a look that its news loop still runs (SF-197).

Only its files are read here, never its code. No add-on, one that is off, or a missing or damaged projects.json: nothing is
known and nothing is done."""

import json
import os
import re
import sys
import unicodedata

from .base import addon_off, HOME, not_real, now, PACKAGE, run, STORE

LEAD = re.compile(r"^tab:(?:([^/#:]+)/)?([^/#:]+)#(.+)$", re.S)
# hp's own numbers (lib/hp/schema.py news_interval_s, lib/hp/news.py DEAD_AFTER_INTERVALS)
INTERVAL_S, DEAD_AFTER = 60, 3
LOOK_EVERY = 60000                                    # a loop that looks dead is started at most this often
LOOKED = os.path.join(STORE, ".news-loop.json")       # {"at": when that was}
BEAT = os.path.join(HOME, ".local", "share", "herdr-projects", "state", "news", "heartbeat")


def projects_file():
    return os.environ.get("HP_PROJECTS") or os.path.join(HOME, ".config", "herdr-projects", "projects.json")


def hp_path():
    """The add-on's hp, installed beside this mod, or None (a machine that only runs tasks has none)."""
    p = os.path.join(os.path.dirname(os.path.dirname(os.path.dirname(PACKAGE))), "projects-sidebar", "bin", "hp")
    return p if os.path.isfile(p) else None


def here():
    """Whether the add-on is on this machine, and on."""
    return bool(hp_path()) and not addon_off("projects")


def read():
    """projects.json, or None: no add-on here, it is off, or the file is missing or damaged."""
    if not here():
        return None
    try:
        with open(projects_file(), encoding="utf-8") as f:
            d = json.load(f)
    except (OSError, ValueError):
        return None
    return d if isinstance(d, dict) and d.get("version") == 1 and isinstance(d.get("projects"), dict) else None


def active(d):
    """The leads of its active projects, as written. One without a lead (a one-space project) has none."""
    return [p["lead"] for p in (d or {}).get("projects", {}).values()
            if isinstance(p, dict) and p.get("status", "active") == "active" and isinstance(p.get("lead"), str) and p["lead"]]


def _plain(text):
    return unicodedata.normalize("NFC", str(text)).strip()


def lead_tabs(d, every=False):
    """The projects whose lead is a session of its own on this machine, with where it was picked: [{"slug", "key" (the choice, as
    leads.py keeps it), "space" (its id), "name" (the space's, or None), "tab"}]. The active projects', or every one's."""
    out = []
    names = d.get("names") if isinstance((d or {}).get("names"), dict) else {}
    for slug, p in ((d or {}).get("projects") or {}).items():
        if not isinstance(p, dict) or not (every or p.get("status", "active") == "active"):
            continue
        m = LEAD.match(p["lead"]) if isinstance(p.get("lead"), str) else None
        if not m or (m.group(1) and d.get("machine") and m.group(1) != d["machine"]):
            continue
        name = names.get(m.group(2)) or names.get(f"{d.get('machine')}/{m.group(2)}")
        tab = _plain(m.group(3))
        out.append({"slug": slug, "key": f"{m.group(2)}#{tab}", "space": m.group(2), "tab": tab,
                    "name": _plain(name) if isinstance(name, str) else None})
    return out


def interval_ms(d):
    v = (d.get("policy") or {}).get("news_interval_s") if isinstance(d.get("policy"), dict) else None
    return 1000 * (v if isinstance(v, int) and not isinstance(v, bool) and 15 <= v <= 3600 else INTERVAL_S)


def loop_beats(d):
    """Whether the news loop wrote its heartbeat lately and the process it names is there. That pid may be another program's by
    now (a reboot gives them out anew), so an old heartbeat is a dead loop whatever its pid says."""
    try:
        age = now() - os.path.getmtime(BEAT) * 1000
        with open(BEAT, encoding="utf-8") as f:
            pid = int(json.load(f)["pid"])
        os.kill(pid, 0)
    except PermissionError:
        pass  # somebody's process: there
    except (OSError, ValueError, KeyError, TypeError, OverflowError):
        return False
    return abs(age) <= DEAD_AFTER * interval_ms(d)


def loop_pass(report):
    """Starts the leads' news loop again once it is gone (a reboot leaves a plain shell under its name). Until SF-197 only a
    lead's own session start did, so with no lead back nobody noticed. `hp news --ensure` decides: it replaces that shell, and
    starts nothing beside a loop that runs. While the heartbeat is fresh this only reads two files."""
    d = read()
    if not d or not active(d) or loop_beats(d) or not_real():
        return
    try:
        with open(LOOKED) as f:
            at = json.load(f)["at"]
    except (OSError, ValueError, KeyError, TypeError):
        at = 0
    if 0 <= now() - at < LOOK_EVERY:
        return
    tmp = f"{LOOKED}.{os.getpid()}.tmp"
    with open(tmp, "w") as f:
        json.dump({"at": now()}, f)
    os.replace(tmp, LOOKED)
    r = run([sys.executable, hp_path(), "news", "--ensure"], timeout=60)
    said = (r.stdout if r.returncode == 0 else r.stderr or r.stdout).strip()[:200]
    if r.returncode != 0:
        report["news_loop_error"] = said
    elif "started" in said:
        report["news_loop"] = "started"
