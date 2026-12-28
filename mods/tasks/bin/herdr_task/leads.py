"""Which session is a project's lead (SF-210). A project names the space and the tab its lead was picked in (projects.json, hp's
file); from then on the lead is that session, wherever in its space it sits. This is how it stays that session:

- MARK, a label on its terminal, as a role of the person's is (who.py): "herdr.lead=<project>". It stays through a restart of its
  agent, Chat view, a restart of Herdr and a move to another tab; mods/coordinator/restart.sh takes it to the terminal that takes over.
- FILE, {project: {"lead", "at", "session"}}: the choice it was made for ("<space>#<tab>"), its terminal and its
  conversation. A lead's conversation resumed in another terminal of its space gets the mark back; one that is closed for good leaves
  the project with no lead until the person picks one: a session started in that tab later is not it.

A project whose choice has no entry (a file from before this, or a tab just picked) has the old rule, the tab's name, until exactly
one agent sits there: that one is the lead from then on. With several, nobody guesses, and `hp doctor` says so.

Written here only; hp (lib/hp/leads.py), the window's sidebar and the service read the file and the mark."""

import fcntl
import json
import os
import time
from contextlib import contextmanager

from .base import run, STORE
from .agents import agent_running
from . import projects, revive

MARK = "herdr.lead"
FROM = "herdr.lead.from"  # restart.sh, on the terminal that takes over from a lead's: the one it takes over from
FILE = os.path.join(STORE, ".leads.json")
AGENTS = ("claude-code", "codex")


def read(path=None):
    try:
        with open(path or FILE, encoding="utf-8") as f:
            d = json.load(f)
    except (OSError, ValueError):
        return {}
    return {s: r for s, r in d.items() if isinstance(r, dict)} if isinstance(d, dict) else {}


_held = {}  # the files this process holds (hold), by path: its lock


def hold(path=None, wait=None):
    """Takes the file's lock until the function it returns is called; Fail when it isn't free within `wait` seconds. hp project does, from before it writes projects.json until
    choose(): a tick between the two would read the new words as another choice, and give it to whoever sits in the tab."""
    path = path or FILE
    os.makedirs(os.path.dirname(path), exist_ok=True)
    lock = open(path + ".lock", "a")
    until = None if wait is None else time.monotonic() + wait
    while True:
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | (0 if until is None else fcntl.LOCK_NB))
            break
        except BlockingIOError:
            if time.monotonic() > until:
                lock.close()
                from .base import Fail
                raise Fail("herdr-task is busy with the leads")
            time.sleep(0.05)
    _held[path] = lock

    def release():
        _held.pop(path, None)
        lock.close()
    return release


@contextmanager
def kept(path=None):
    """The file's entries, under its lock; written back when they changed."""
    from .sent import write_json
    path = path or FILE
    release = None if path in _held else hold(path)
    try:
        d = read(path)
        was = json.dumps(d, sort_keys=True)
        yield d
        if json.dumps(d, sort_keys=True) != was:
            write_json(path, d)
    finally:
        if release:
            release()


def mark_of(k):
    return (k.get("labels") or {}).get(MARK)


def label(address, slug):
    return run(["hc", "label", address, f"{MARK}={slug or ''}"]).returncode == 0


def in_space(k, tab):
    """Whether k is in the lead's space: its id, or its name (a session behind a chat has no herdr.space; a space closed and opened
    again has a new id)."""
    labels = k.get("labels") or {}
    where = projects._plain(labels.get("where") or "")
    if labels.get("herdr.space") == tab["space"] or not (labels.get("herdr.space") or where):
        return True
    return bool(tab["name"]) and where.startswith(f"{tab['name']} / ")


def in_tab(k, tab):
    """The old rule: k sits in the tab of that name. Its labels say so, with no window to ask: herdr-app keeps `where`
    ("<space> / <tab>") on every terminal, and herdr.space on one not parked behind a chat (hp's WHO-5 reads the same)."""
    labels = k.get("labels") or {}
    where = projects._plain(labels.get("where") or "")
    if not where.endswith(f" / {tab['tab']}"):
        return False
    if labels.get("herdr.space"):
        return labels["herdr.space"] == tab["space"]
    return bool(tab["name"]) and where == f"{tab['name']} / {tab['tab']}"


def bound(tab, d):
    """Whether this project's choice has its session."""
    return (d.get(tab["slug"]) or {}).get("lead") == tab["key"]


def is_lead(k, tabs, d=None):
    """Whether terminal k (its hc get) leads one of these projects (projects.lead_tabs). An Assistant and a task's agent never do:
    they sit in a lead's tab as themselves."""
    if revive.watched(k):
        return False
    d = read() if d is None else d
    return any(mark_of(k) == t["slug"] and in_space(k, t) if bound(t, d) else in_tab(k, t) for t in tabs)


def _agent(k):
    status = k.get("status")
    return k.get("state") == "live" and isinstance(status, dict) and status.get("app") in AGENTS and agent_running(k) \
        and not revive.watched(k)


def _coming_back(k):
    """A plain shell the core gave a terminal since its session ran there: comeback.py may bring it back."""
    rec = revive.read_record(k) or {}
    return bool(rec.get("session")) and rec.get("pid") != k.get("pid") and revive.restarted(k)


def _entry(tab, k, session):
    return {"lead": tab["key"], "at": k["address"], "session": session}


def _now(address):
    """A terminal's record as it is now, past what this tick keeps of it (base.hc_json), or None."""
    r = run(["hc", "get", address, "--json"])
    try:
        return json.loads(r.stdout) if r.returncode == 0 else None
    except ValueError:
        return None


def _marked(k, slug):
    return bool(k) and k.get("state") == "live" and mark_of(k) == slug and not revive.watched(k)


def _take(d, tab, k, session):
    """k is the project's lead from now on."""
    # known by its entry, not by its record alone: that can be older than a choice that took its mark away
    if (mark_of(k) != tab["slug"] or (d.get(tab["slug"]) or {}).get("at") != k["address"]) and not label(k["address"], tab["slug"]):
        return False
    k.setdefault("labels", {})[MARK] = tab["slug"]
    d[tab["slug"]] = _entry(tab, k, session)
    return True


def lead_pass(report, every):
    """Once a tick: gives a choice its session, follows a lead that was resumed elsewhere, and takes stray marks away. every: the live
    terminals' records revive_pass read in this tick, so hc is asked again only about a lead's
    terminal that isn't among them."""
    from .who import conversation
    known = projects.read()
    if not known:
        return  # no add-on, or its file can't be read now: nothing is decided
    tabs = projects.lead_tabs(known, every=True)
    if not tabs and not any(mark_of(k) for k in every) and not os.path.exists(FILE):
        return
    with kept() as d:
        known = projects.read()  # as it is under the lock: hp project holds it while it writes both files
        if not known:
            return
        tabs = projects.lead_tabs(known, every=True)
        for slug in set(d) - {t["slug"] for t in tabs}:
            del d[slug]
        for tab in tabs:
            slug, rec = tab["slug"], d.get(tab["slug"])
            held = [k for k in every if _marked(k, slug)]
            if held and rec and rec.get("at") and all(k["address"] != rec["at"] for k in held):
                # every was read before the lock: a choice or a restart since then is in the file, and on the terminals
                held = [k for k in map(_now, [rec["at"], *(k["address"] for k in held)]) if _marked(k, slug)]
            if not bound(tab, d) and rec and (rec.get("lead") or "").partition("#")[2] == tab["tab"]:
                same = next((k for k in held if k["address"] == rec.get("at") and in_space(k, tab)), None)
                if same:  # only its space reads otherwise (hp project repair): the session stays
                    rec = d[slug] = {**rec, "lead": tab["key"]}
            if not bound(tab, d) and (rec or not held):
                # a new choice, or one from before the marks: the one agent in the tab. A session still on its way back after a
                # reboot counts, or whoever is back first would be taken for the lead.
                here = [k for k in every if in_tab(k, tab) and not revive.watched(k) and mark_of(k) in (None, "", slug)]
                there = [k for k in here if _agent(k)]
                if len(there) == 1 and not any(_coming_back(k) for k in here if k is not there[0]):
                    if _take(d, tab, there[0], conversation(there[0])):
                        report.setdefault("leads", []).append({"project": slug, "at": there[0]["address"]})
                continue
            # the file was lost: the mark says who it is
            keep = next((k for k in held if rec and k["address"] == rec.get("at")), held[0] if held else None)
            session = (rec or {}).get("session")
            if session and not (keep and _agent(keep)):
                again = next((k for k in every if _agent(k) and conversation(k) == session and in_space(k, tab)
                              and mark_of(k) in (None, "", slug)), None)
                if again and _take(d, tab, again, session):
                    keep = again
            if keep and in_space(keep, tab):
                d[slug] = _entry(tab, keep, (conversation(keep) if _agent(keep) else None) or session)
        for k in every:
            rec = d.get(mark_of(k)) or {}
            # a restart (restart.sh) has the mark on both terminals until the old one goes; the new one says which that is
            taking_over = rec.get("at") and k["labels"].get(FROM) == rec["at"] or \
                rec.get("session") and conversation(k) == rec["session"] and not revive.restarted(k) and not revive.watched(k)
            if mark_of(k) and rec.get("at") != k["address"] and not taking_over:
                label(k["address"], None)


def resumed(terminal, k, session):
    """A session starts in terminal k: a lead's conversation resumed here takes the mark along, unless it still runs where it was."""
    if not session or revive.watched(k):
        return
    from .base import hc_json
    from .who import conversation
    tabs = projects.lead_tabs(projects.read(), every=True)
    if not tabs:
        return
    with kept() as d:
        for tab in tabs:
            rec = d.get(tab["slug"]) or {}
            if not bound(tab, d):
                continue
            if mark_of(k) == tab["slug"]:  # /clear, a new agent in its terminal, or the terminal that takes over from it
                if rec.get("at") not in (terminal, k["labels"].get(FROM)):
                    continue  # the person picked another meanwhile: the tick takes this mark away
                d[tab["slug"]] = _entry(tab, {"address": terminal}, session)
            elif not mark_of(k) and rec.get("session") == session and rec.get("at") != terminal and in_space(k, tab):
                old = hc_json("get", rec["at"]) if rec.get("at") else None
                if old and _agent(old) and conversation(old) == session:
                    continue
                if _take(d, tab, {**k, "address": terminal}, session):
                    k.setdefault("labels", {})[MARK] = tab["slug"]
                    if old and mark_of(old) == tab["slug"]:
                        label(rec["at"], None)


def again(known, slug, entry):
    """The live session the entry `entry` names, for `hp project undo`: its terminal's record, or None once it is closed, in another space or
    another project's lead. Its conversation says who it is, wherever in the space it is open now; else whoever runs in its terminal (the
    place the person gave it). Only looks. Fail when hc doesn't answer: closed and not known are two things."""
    from .base import Fail, hc_json
    from .who import conversation
    tab = next((t for t in projects.lead_tabs(known, every=True) if t["slug"] == slug), None)
    if not tab:
        return None

    def free(k):
        return bool(k) and _agent(k) and in_space(k, tab) and mark_of(k) in (None, "", slug)
    session = entry.get("session")
    there = hc_json("get", entry["at"]) if entry.get("at") else None
    if free(there) and session and conversation(there) == session:
        return there
    seen = hc_json("ls")
    if not isinstance(seen, dict):
        raise Fail("hc doesn't answer")
    for x in seen.get("terminals") or [] if session else []:
        if "/" in x.get("address", "") or x.get("state") != "live":
            continue
        k = hc_json("get", x["address"])
        if free(k) and conversation(k) == session:
            return k
    return there if free(there) else None


def restore(known, entries, path=None):
    """What `hp project undo` calls once it wrote projects.json, `known`: each project of `entries` ({project: its entry before the change})
    has the lead it had. One whose session is closed keeps its entry: it leads again if its conversation is resumed, and until then the
    project has no lead but the one the person picks. All or nothing: a mark that can't be set takes back those before it. Returns
    {project: the terminal, or None}."""
    from .base import Fail
    from .who import conversation
    tabs = {t["slug"]: t for t in projects.lead_tabs(known, every=True)}
    with kept(path) as d:
        found = {slug: again(known, slug, entry) for slug, entry in entries.items()}
        marked = []
        for slug, k in found.items():
            if slug not in tabs or k and mark_of(k) != slug and not label(k["address"], slug):
                for address in marked:
                    label(address, None)
                raise Fail(f"couldn't mark the lead of {slug}")
            if k and mark_of(k) != slug:
                marked.append(k["address"])
        for slug, k in found.items():
            old = (d.get(slug) or {}).get("at")
            if old and old != (k or {}).get("address"):
                label(old, None)
            d[slug] = _entry(tabs[slug], k, conversation(k) or entries[slug].get("session")) if k else {**entries[slug], "lead": tabs[slug]["key"]}
    return {slug: k["address"] if k else None for slug, k in found.items()}


def choose(known, slug, terminal=None, follow=None, path=None):
    """What `hp project` calls (lib/hp/projectcmd.py) once it wrote projects.json, `known`. terminal: this session leads; None: whoever
    is found in the tab (nobody, when the project's lead is no session of its own now). follow: the same session leads, only the choice
    read "<space>#<tab>" as here before (its space was opened again). path: FILE, as hp finds it."""
    from .base import Fail, hc_json
    from .who import conversation
    tab = next((t for t in projects.lead_tabs(known, every=True) if t["slug"] == slug), None)
    with kept(path) as d:
        rec = d.get(slug)
        if follow is not None:
            if tab and rec and rec.get("lead") == follow:
                rec["lead"] = tab["key"]
            return
        k = hc_json("get", terminal) if terminal else None
        if terminal and (not tab or not k or k.get("state") != "live" or revive.watched(k)):
            raise Fail(f"{terminal} can't lead {slug}: it is not a session of the person's in its space")
        old = (rec or {}).get("at")
        if old and old != terminal:
            label(old, None)
        d.pop(slug, None)
        if k:
            if not _take(d, tab, k, conversation(k)):
                raise Fail(f"couldn't mark {terminal} as the lead of {slug}")
        elif tab:
            # nobody's yet, and said so: a mark left somewhere must not bring the old lead back
            d[slug] = {"lead": None, "at": None, "session": None}
