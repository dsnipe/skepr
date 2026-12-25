"""What herdr-task needs of the Projects add-on (mods/projects-sidebar) on this machine: which tabs hold a project's lead
(comeback.py brings those back first), and a look that its news loop still runs (SF-197).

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


def lead_tabs(d):
    """[(space id, the space's name or None, tab name)] of the leads that are a tab of their own on this machine."""
    out = []
    names = d.get("names") if isinstance((d or {}).get("names"), dict) else {}
    for lead in active(d):
        m = LEAD.match(lead)
        if not m or (m.group(1) and d.get("machine") and m.group(1) != d["machine"]):
            continue
        name = names.get(m.group(2)) or names.get(f"{d.get('machine')}/{m.group(2)}")
        out.append((m.group(2), _plain(name) if isinstance(name, str) else None, _plain(m.group(3))))
    return out


def is_lead(k, tabs):
    """Whether terminal k (its hc get) sits in one of these tabs. Its labels say so, with no window to ask: herdr-app keeps
    `where` ("<space> / <tab>") on every terminal, and herdr.space on one not parked behind a chat (hp's WHO-5 reads the same)."""
    labels = k.get("labels") or {}
    where = _plain(labels.get("where") or "")
    for space, name, tab in tabs:
        if not where.endswith(f" / {tab}"):
            continue
        if labels.get("herdr.space") == space or (not labels.get("herdr.space") and name and where == f"{name} / {tab}"):
            return True
    return False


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
