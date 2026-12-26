"""Which session leads a project whose lead is one of its own (docs/projects/09-spec.md PJ-46..PJ-48): what herdr-task keeps of it, read here.

projects.json names the space and the tab the lead was picked in. herdr_task/leads.py binds that choice to a session: the label MARK on its
terminal, and an entry in FILE, {project: {"lead": "<space>#<tab>", "at": its terminal, "session"}}. A choice with an entry of the same words
is *bound*: that session leads, in whatever tab of the space it is. One without has the old rule, the tab's name. Hook code: one small file read."""
import json
import os

from hp.adapter import import_directory

FILE = ".leads.json"
MARK = "herdr.lead"


def key(space, tab):
    return "%s#%s" % (space.rpartition("/")[2], tab)


def path(adapter):
    """FILE in the task store, or None (no herdr_task beside hp)."""
    try:
        return os.path.join(import_directory().store(home=adapter.directory_home, env=adapter.directory_env), FILE)
    except Exception:           # a hook never fails for it: no file, so the old rule
        return None


def read(where):
    try:
        with open(where, encoding="utf-8") as f:
            data = json.load(f)
    except (OSError, ValueError, TypeError):
        return {}
    return {s: e for s, e in data.items() if isinstance(e, dict)} if isinstance(data, dict) else {}


def bind(model, kept):
    """Sets `bound` and `lead_at` of the projects whose choice has its session."""
    for project in model.projects.values():
        entry = kept.get(project.slug) or {}
        project.bound = bool(project.lead_tab) and entry.get("lead") == key(project.lead, project.lead_tab)
        project.lead_at = entry.get("at") if project.bound and isinstance(entry.get("at"), str) else None


def state(where):
    """The part of FILE a role block depends on, as bytes for roles.state_key; empty without entries. A lead's /clear changes nothing here."""
    kept = read(where)
    return json.dumps([[s, e.get("lead"), e.get("at")] for s, e in sorted(kept.items())]).encode("utf-8") if kept else b""
