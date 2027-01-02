"""The pass: one round of the planner link, on the one machine that runs it (config.is_link_machine).

It reads each mapped folder's tasks, writes down what changed in its own state (STORE/.planner.json: what was last
sent of each linked task, and the outbox of writes that wait for the server), takes the planner's offers (a
delegation makes a To do task, never started), looks at the linked issues, and sends the outbox. A linked task is
keyed "<service>:<issue id>", so a delegation seen twice makes one task.

A server answers 404 for a card that is gone and for a board this sign-in may no longer read. board_lost() tells the
two apart by reading the project itself: while it can't be read, nothing of it is dropped, moved or concluded."""

import fcntl
import json
import os
from contextlib import contextmanager

from . import ABILITIES, column_for, PlannerError, tasks
from . import board, card, config, writing
from .card import fit_to_leave
from .. import outsiders
from ..base import now, STORE
from ..store import goal_name, read_list

STATE = os.path.join(STORE, ".planner.json")
EVERY = 14000           # the scheduler and the window both tick: not twice within this
CLAIM_EVERY = 300000    # offers are asked for when their mark moves, and this often anyway
CLAIM_BLIND = 60000     # the mark reads "0" (never written, or the key may not read it): this often
LOOK_EVERY = 300000     # linked issues are read when the project's mark moves, and this often anyway
PROJECT_EVERY = 600000  # a project's columns
REMOTE_EVERY = 60000    # another machine's tasks
FAILED_FOR = 86400000   # how long `planner status` tells of a delegation that could not be added
TRIES = 5               # a write the server refuses (not one it couldn't get) is given up after this
FIELDS = ("title", "description", "priority")
SOON = 60000            # GitHub itself moves a card some seconds after a pull request opened or was merged: waited for, not doubled
PHASES = {"queued": "working", "running": "working", "ready": "review", "done": "done"}


def read_state():
    d = read_list(STATE)
    d = d if isinstance(d, dict) else {}
    for k, v in (("issues", {}), ("outbox", []), ("health", {}), ("marks", {}), ("projects", {}), ("rows", {}), ("goals", {}), ("agents", {}), ("lost", {}), ("kept", {}), ("places", {}), ("n", 0)):
        d.setdefault(k, v)
    return d


def says_itself(service):
    """Whether who can read a planner's places is known only place by place."""
    make = config.SERVICES.get(service)
    return bool(make) and make.visibility == "unknown"


def project_now(c, service, project, ask="never"):
    """What a project last said of itself, as the link machine remembers it, or as it told this one (tasks.remember).
    ask, on the link machine: "unknown" asks the planner where that matters and nothing is known yet; "always" asks now."""
    if not config.is_link_machine(c):
        return tasks.remembered(f"{service}:{project}")
    known = read_state()["projects"].get(f"{service}:{project}") or {}
    if ask == "never" or ask == "unknown" and (known or not says_itself(service)):
        return known
    try:
        return config.open_planner(service, c).project(project)
    except PlannerError:
        return {}


def save_state(d):
    os.makedirs(STORE, exist_ok=True)
    tmp = f"{STATE}.{os.getpid()}.tmp"
    with open(tmp, "w") as f:
        json.dump(d, f, separators=(",", ":"))
    os.replace(tmp, STATE)


@contextmanager
def pass_lock(wait):
    """One pass at a time; yields False when another holds it and wait is off."""
    os.makedirs(STORE, exist_ok=True)
    with open(os.path.join(STORE, ".planner.lock"), "a") as lock:
        try:
            fcntl.flock(lock, fcntl.LOCK_EX if wait else fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            yield False
            return
        yield True


def planner_pass(report, force=False):
    """force: now, waiting for a pass under way (plan, planner sync)."""
    config.name_links()  # before anything reads a link saved without its planner's name
    c = config.load()
    if not c["projects"] or not config.is_link_machine(c):
        return
    with pass_lock(force) as mine:
        if not mine:
            return
        st = read_state()
        if not force and now() - st.get("ran", 0) < EVERY:
            return
        st["ran"] = now()
        said = {"added": [], "sent": 0, "errors": {}}
        for service in sorted({p["service"] for p in c["projects"]}):
            run_service(Link(c, service, st, said, force))
        save_state(st)
        if said["added"] or said["sent"] or said["errors"]:
            report["planner"] = {k: v for k, v in said.items() if v}


class Link:
    """One service's part of a pass."""

    def __init__(self, c, service, st, said, force):
        self.c, self.service, self.st, self.said, self.force = c, service, st, said, force
        self.maps = [p for p in c["projects"] if p["service"] == service]
        self.client = None
        self.rows = {}  # mapping index -> its tasks, only when read
        self.unread = {}  # where -> why its tasks could not be read this pass
        make = config.SERVICES.get(service)
        self.can = make.can if make else ABILITIES  # no adapter here: nothing of what waits is left out
        self.writes = make.writes if make else True
        self.code_host = bool(make) and make.code_host
        self.lost = set()  # projects whose board answered 404 this pass
        self.why = {}  # project -> why, in the planner's own words, where it can tell

    def error(self, where, e):
        self.said["errors"][where] = str(e)

    def machine(self, m):
        """The machine a mapping's tasks are on; "" for this one."""
        return "" if config.is_here(m["machine"], self.c) else m["machine"]

    def mine(self, key):
        return key.startswith(self.service + ":")

    def open(self):
        self.client = config.open_planner(self.service, self.c)
        self.client.resume(self.st["kept"].setdefault(self.service, {}), self.force)


def run_service(l):
    read_rows(l)
    record(l)
    try:
        upgrade(l)
        l.open()
        infos = projects(l)
        marks = marks_of(l, infos)
        offers(l, infos, marks)
        look(l, infos, marks)
        note(l, infos)
        board.settle(l, PHASES)
        writing.settle(l, infos)
        flush(l, infos)
        writing.settle(l, infos)  # what the look right before a write found
        health(l, None)
        goals(l, infos, marks)  # last: only the Plan window reads them, and nothing waits for them
    except PlannerError as e:
        health(l, e)


def marks_of(l, infos):
    """The projects' change marks; a project whose board answers 404 is taken out of this pass."""
    try:
        return l.client.marks(sorted({i["id"] for i in infos.values()}))
    except PlannerError as e:
        gone = [p for p in infos if e.kind == "missing" and board_lost(l, p)]
        if not gone:
            raise
        for p in gone:
            del infos[p]
        return marks_of(l, infos) if infos else {}


def upgrade(l):
    """A card paused by a move by hand, from before moves were requests: it is taken as it stands, never as a
    request made now."""
    for key, e in l.st["issues"].items():
        if l.mine(key) and e.pop("paused", None):
            e["column"] = None


def health(l, e):
    h = l.st["health"].setdefault(l.service, {})
    h["unread"] = l.unread
    h["failed"] = {k: v for k, v in h.get("failed", {}).items() if now() - v["at"] < FAILED_FOR}
    if not e and l.lost:  # one note for the board, however many writes wait
        silent = sorted(l.lost - set(l.why))
        e = " ".join([*([f"{', '.join(silent)}: the board can't be read (access lost, or it was removed). "
                         "What waits is sent when it is back."] if silent else []), *(l.why[p] for p in sorted(l.why))])
    if e:
        h["since"] = h.get("since") if h.get("ok") is False and h.get("since") else now()
        h.update(ok=False, error=str(e), at=now())
        l.error(l.service, e)
    else:
        h.update(ok=True, at=now(), last_sync=now())
        h.pop("error", None)
        h.pop("since", None)


def note(l, infos):
    """What a planner says of a project that can be read (archived, no statuses), for the Plan."""
    for project, info in infos.items():
        if project in l.lost:
            continue
        said = l.client.notes(info["id"])
        if said:
            info["notes"] = said
        else:
            info.pop("notes", None)


def place_facts(l, project):
    """What another machine needs to show who can read this project and who posts there, or None."""
    key = f"{l.service}:{project}"
    info = l.st["projects"].get(key)
    if not info or not (says_itself(l.service) or info.get("account")):
        return None
    return {key: {k: info.get(k) for k in ("name", "visibility", "account")}}


def read_rows(l):
    for i, m in enumerate(l.maps):
        machine, folder = l.machine(m), m["folder"]
        where = f"{machine or 'local'}:{folder}"
        cache = l.st["rows"].get(where)
        if machine and cache and not l.force and now() - cache["at"] < REMOTE_EVERY:
            l.rows[i] = cache["rows"]
            continue
        try:
            l.rows[i] = tasks.rows(machine, folder, place_facts(l, m["project"]))
        except PlannerError as e:
            l.unread[where] = str(e)
            l.error(where, e)
            continue
        if machine:
            l.st["rows"][where] = {"at": now(), "rows": l.rows[i]}


def enqueue(l, key, entry, op, **more):
    if writing.never(l, entry["project"]) or op == "comment" and "comments" not in l.can:
        return
    l.st["n"] += 1
    l.st["outbox"].append({"n": l.st["n"], "issue": key, "op": op, "service": l.service, "project": entry["project"],
                           "folder": entry["folder"], "machine": entry["machine"], "ref": entry["ref"], "tries": 0, "at": now(), **more})


def drop(l, key, *ops):
    l.st["outbox"] = [o for o in l.st["outbox"] if not (o["issue"] == key and (not ops or o["op"] in ops))]


def record(l):
    """What the tasks say now against what was last sent: queues the writes, forgets the unlinked and the gone."""
    mapped = {(l.machine(m), m["folder"], m["project"]) for m in l.maps}
    l.st["outbox"] = [o for o in l.st["outbox"] if o["service"] != l.service or (o["machine"], o["folder"], o["project"]) in mapped]
    for i, m in enumerate(l.maps):
        if i not in l.rows:
            continue
        machine, folder, seen = l.machine(m), m["folder"], set()
        if l.code_host and writing.never(l, m["project"]):
            writing.forget(l, m["project"])
        for row in l.rows[i]:
            p = row.get("planner") or {}
            if p.get("service") != l.service:
                continue
            if row["state"] == "canceled":
                cancel(l, m, row)
                continue
            if p.get("pending"):
                key = f"{l.service}:new:{machine}:{row['ref']}"
                seen.add(key)
                if not any(o["issue"] == key for o in l.st["outbox"]):
                    enqueue(l, key, {"project": m["project"], "folder": folder, "machine": machine, "ref": row["ref"]}, "create")
                continue
            if not p.get("issue"):
                continue
            key = f"{l.service}:{p['issue']}"
            seen.add(key)
            drop(l, f"{key}:canceled")  # the card has a task again
            entry = l.st["issues"].setdefault(key, new_entry(l, m, row, p))
            entry.update(ref=row["ref"], folder=folder, machine=machine)
            push_goal(l, key, entry, row)
            try:
                push(l, key, entry, row)
            except PlannerError as e:
                l.error(entry["key"], e)
        for key, e in list(l.st["issues"].items()):
            if l.mine(key) and (e["machine"], e["folder"]) == (machine, folder) and key not in seen:
                del l.st["issues"][key]
                drop(l, key)
        l.st["outbox"] = [o for o in l.st["outbox"] if not (o["op"] == "create" and l.mine(o["issue"])
                          and (o["machine"], o["folder"]) == (machine, folder) and o["issue"] not in seen)]


def cancel(l, m, row):
    """A task taken off its list before it was done: its card is closed as not planned, unless it says hands off."""
    p, machine = row["planner"], l.machine(m)
    key = f"{l.service}:{p['issue']}"
    if l.code_host and not (l.st["issues"].get(key) or {}).get("off") and not any(o["issue"] == f"{key}:canceled" for o in l.st["outbox"]):
        enqueue(l, f"{key}:canceled", {"project": m["project"], "folder": m["folder"], "machine": machine, "ref": row["ref"]}, "cancel", card=p["issue"])
    try:
        tasks.change(machine, m["folder"], row["ref"], {"closed": p["issue"]})
    except PlannerError as e:
        l.error(row["ref"], e)  # seen again at the next pass: a card already closed is left as it is


def new_entry(l, m, row, p):
    return {"project": m["project"], "issue": p["issue"], "key": p.get("key"), "folder": m["folder"], "machine": l.machine(m),
            "ref": row["ref"], "phase": None, "column": None, "snap": None}


def words(row, phase, was):
    """The short comment a change of phase brings, fit to leave this machine (no logs, no paths); else None."""
    summary = fit_to_leave(" ".join((row.get("summary") or "").split()))[:500]
    if phase == "review":
        return "\n".join(x for x in (f"Ready for review. {summary}".strip(), row.get("pr") and f"Pull request: {row['pr']}") if x)
    if phase == "done":
        return f"Done. {summary}".strip()
    if phase == "working" and was == "review":
        return "Sent back for more work."
    return None


def push(l, key, entry, row):
    phase = PHASES.get(row.get("state"))
    if writing.never(l, entry["project"]):  # nothing is sent, and nothing is written down as if it had been
        if phase != "done":
            entry["closed"] = False
        if l.writes:  # once the person lets it write, what is at work is said; what was finished by then stays as it is
            entry["phase"] = "done" if phase == "done" else None
        return
    if row.get("state") in ("todo", "scheduled"):
        entry["phase"] = None  # unstarted again: its next start moves the card
    # its agent's own turn after Ready is no send-back; done always goes
    if not phase or phase == entry["phase"] or entry.get("off") or (phase == "working" and row.get("auto_back")):
        return
    if phase != "done" and (board.closed_outside(l, entry, row, phase) or board.held_closed(l, entry, phase)):
        return
    board.clear_request(l, entry)  # the task moved on
    text, was = words(row, phase, entry["phase"]), entry["phase"]
    entry.update(phase=phase, closed=False)
    # the person's yes to opening a closed card still waits to be sent: it goes with the latest column
    opens, again = (phase != "done" and any(o["issue"] == key and o.get(k) for o in l.st["outbox"]) for k in ("reopen", "again"))
    drop(l, key, "move", "return")  # only the latest column matters; comments all go
    enqueue(l, key, entry, "move", phase=phase, **({"reopen": True} if opens else {}), **({"again": True} if l.code_host and (was == "done" or again) else {}))
    if text:
        enqueue(l, key, entry, "comment", text=text)


def push_goal(l, key, entry, row):
    """A goal changed here goes to the issue's group, before and after the start. entry["goal"]: the task's, as last
    seen; a row without the key is from a herdr-task that knows no goals."""
    if "goals" not in l.can or "goal" not in row or entry.get("off"):  # hands off: said when the label goes
        return
    goal = goal_name(row["goal"])
    if goal != entry.get("goal", ""):
        drop(l, key, "goal")  # only the latest one matters
        enqueue(l, key, entry, "goal", goal=goal)
    entry["goal"] = goal


def pull_goal(l, key, entry, item):
    """A group changed in the planner reaches the task, unless a change made here still waits to be sent: that one
    goes after it, so it is the latest. entry["snap_goal"]: the issue's group, as last seen."""
    if "goals" not in l.can:
        return
    group = goal_name(item.get("group"))
    if any(o["issue"] == key and o["op"] == "goal" for o in l.st["outbox"]):
        entry.setdefault("snap_goal", group)
        return
    seen = entry.get("snap_goal")
    # seen for the first time (a link from before goals): the planner's fills an empty one only
    take = group if (group != seen if seen is not None else bool(group) and not entry.get("goal")) else None
    if take is not None and take != entry.get("goal", ""):
        tasks.change(entry["machine"], entry["folder"], entry["ref"], {"goal": take, "was_goal": entry.get("goal", "")})
        entry["goal"] = take
        forget_rows(l, entry, {"goal": take})
    entry["snap_goal"] = group


def forget_rows(l, entry, fields):
    """The rows read before a write: the task's row gets what was written, and another machine's cached answer goes."""
    for i, m in enumerate(l.maps):
        if (l.machine(m), m["folder"]) == (entry["machine"], entry["folder"]):
            for r in l.rows.get(i, []):
                if r["ref"] == entry["ref"]:
                    r.update(fields)
    l.st["rows"].pop(f"{entry['machine'] or 'local'}:{entry['folder']}", None)


def find_group(groups, title):
    """The group of that name, however it is spelled out: an active one first, then planned, proposed, completed."""
    order = ("active", "planned", "proposed", "completed")
    same = [g for g in groups if goal_name(g["title"]).casefold() == title.casefold()]
    return min(same, key=lambda g: order.index(g["status"]) if g["status"] in order else len(order), default=None)


def group_id(l, info, project, title, entry):
    """The id of the group called title in a mirrored project, made (and said once on the task) when there is none.
    None where the planner makes no groups: the goal stays here, and the task says so."""
    hit = find_group(l.client.groups(project), title)
    if hit:
        return hit["id"]
    if "make_goals" not in l.can:
        tasks.change(entry["machine"], entry["folder"], entry["ref"],
                     {"log": f"The plan ({project}) has no goal “{title}”: it stays on this task only."})
        return None
    made = l.client.create_group(project, title)
    tasks.change(entry["machine"], entry["folder"], entry["ref"], {"log": f"Created the goal “{title}” in the plan ({project})."})
    l.st["goals"].pop(f"{l.service}:{project}", None)  # read again, with it
    return made


def projects(l):
    out = {}
    for m in l.maps:
        key = f"{l.service}:{m['project']}"
        have = l.st["projects"].get(key)
        if not have or l.force or key in l.st["lost"] or now() - have["at"] >= PROJECT_EVERY:
            if board_lost(l, m["project"]):
                continue
            have = l.st["projects"][key]
        out[m["project"]] = have
    return out


def board_lost(l, project):
    """Reads the project itself, and keeps it: True when it answers 404, as a lost sign-in or a removed board does.
    Any other failure is raised."""
    if project in l.lost:
        return True
    key = f"{l.service}:{project}"
    try:
        l.st["projects"][key] = {**l.client.project(project), "at": now()}
    except PlannerError as e:
        if e.kind != "missing":
            raise
        l.lost.add(project)
        if e.plain:
            l.why[project] = str(e)
        l.st["lost"][key] = now()
        return True
    l.st["lost"].pop(key, None)
    return False


def offers(l, infos, marks):
    """Takes what the planner handed over, when a project's offer mark moved (or often enough anyway)."""
    if "queue" not in l.can:
        return
    due = l.force
    for info in infos.values():
        mark = marks.get(info["id"], ("0", "0"))[1]
        had = l.st["marks"].setdefault(f"{l.service}:runs:{info['id']}", {"mark": None, "at": 0})
        due = due or mark != had["mark"] or now() - had["at"] >= (CLAIM_BLIND if mark == "0" else CLAIM_EVERY)
    if not due:
        return
    for _ in range(10):
        offer = l.client.claim()
        if not offer:
            break
        take(l, infos, offer)
    for info in infos.values():
        l.st["marks"][f"{l.service}:runs:{info['id']}"] = {"mark": marks.get(info["id"], ("0", "0"))[1], "at": now()}


def take(l, infos, offer):
    """One offer. A delegation of an issue in a mapped project adds its To do (once) and answers at once; anything
    else gets a short "seen". An add that fails is left unanswered: the planner hands it out again."""
    if offer["trigger"] != "delegation" or not offer.get("issue"):
        l.client.acknowledge(offer["run"], True, "Seen by Skepr; it takes only delegations.")
        return
    try:
        item = l.client.fetch(offer["issue"])
    except PlannerError as e:
        if e.kind != "missing":
            raise
        if any([board_lost(l, m["project"]) for m in l.maps]):
            return  # maybe only out of sight: unanswered, it is handed out again
        l.client.acknowledge(offer["run"], True, "Seen by Skepr; that issue is gone.")
        return
    at = next(((i, m) for i, m in enumerate(l.maps) if infos.get(m["project"], {}).get("id") == item["project"]), None)
    if not at:
        hidden = [(l.st["projects"].get(f"{l.service}:{p}") or {}).get("id") for p in l.lost]
        if item["project"] in hidden or None in hidden:
            return  # its project is, or may be, one that can't be read now
        l.client.acknowledge(offer["run"], True, "Seen by Skepr; this project is not set up there.")
        return
    i, m = at
    if item["delegate"]:
        l.st["agents"][l.service] = item["delegate"]  # a delegation names the agent member itself
    key = f"{l.service}:{item['id']}"
    entry = l.st["issues"].get(key)
    ref = entry["ref"] if entry else next((r["ref"] for r in l.rows.get(i, []) if (r.get("planner") or {}).get("issue") == item["id"]
                                           and r["planner"].get("service") == l.service), None)
    if not ref:
        if i not in l.rows:
            return  # its tasks can't be read now: the run is handed out again, never a second task
        try:
            ref = make_task(l, i, m, infos[m["project"]], item, by_colleague(l, item))
        except PlannerError as e:
            # kept for `planner status`: the planner stops handing the run out after a few tries
            l.st["health"].setdefault(l.service, {}).setdefault("failed", {})[item["key"]] = {"error": str(e), "at": now()}
            l.error(f"{item['key']}", e)
            return
        l.said["added"].append(ref)
    l.st["health"].get(l.service, {}).get("failed", {}).pop(item["key"], None)
    l.client.acknowledge(offer["run"], True, f"Queued as {ref}.")


def link_record(l, m, info, item):
    return {"service": l.service, "project": m["project"], "issue": item["id"], "key": item["key"], "url": l.client.url(info, item)}


def link_entry(l, m, row, link, item):
    """The link's memory of an issue just linked, as it stands: nothing about it is a move or an edit yet."""
    l.st["issues"][f"{l.service}:{item['id']}"] = {**new_entry(l, m, row, link), "column": item["column"],
                                                   "snap": {f: item[f] for f in FIELDS}, "info": facts(l, item)}
    l.st["rows"].pop(f"{l.machine(m) or 'local'}:{m['folder']}", None)


def place_known(l, project):
    return card.place_of(l.service, project, l.st["projects"].get(f"{l.service}:{project}"))


def outsider_of(l, project, item, url, known=False):
    """The record of a card by an outsider as it is now, or None. known: its task has one already, which stays one."""
    if known or card.by_outsider(place_known(l, project), item.get("author")):
        return outsiders.record(item.get("author"), item["key"], url, item["title"], item["description"])
    return None


def make_task(l, i, m, info, item, colleague=False):
    """A To do for an issue (a delegation, `planner link`, `planner import`): linked, never started. An outsider's words
    are no brief: that one is empty until the person has read them and says what to do."""
    link = {**link_record(l, m, info, item), "delegated": True}
    if colleague:
        link["colleague"] = True
    group = goal_name(item.get("group"))
    rec = outsider_of(l, m["project"], item, link["url"])
    words = (outsiders.marked(rec["who"], rec["title"]), "") if rec else (item["title"], brief(item, link["url"]))
    ref = tasks.add(l.machine(m), m["folder"], *words, item["priority"], link, group, rec)
    row = {"ref": ref, "planner": link, "outsider": outsiders.summary(rec) if rec else None}
    l.rows[i].append({**row, "state": "todo", "goal": group})
    link_entry(l, m, row, link, item)
    l.st["issues"][f"{l.service}:{item['id']}"].update(goal=group, snap_goal=group)
    return ref


def linked(l, issue):
    """The ref of the task an issue is linked to, else None."""
    entry = l.st["issues"].get(f"{l.service}:{issue}")
    if entry:
        return entry["ref"]
    return next((r["ref"] for rows in l.rows.values() for r in rows
                 if (r.get("planner") or {}).get("issue") == issue and r["planner"].get("service") == l.service), None)


@contextmanager
def session(c, service):
    """A link by hand (`planner link`, `planner import`), under the pass's lock, with fresh lists."""
    with pass_lock(True):
        st = read_state()
        l = Link(c, service, st, {"added": [], "sent": 0, "errors": {}}, True)
        read_rows(l)
        try:
            l.open()
            yield l, projects(l)
        finally:
            save_state(st)


def renamed(service, key, was, info, removed=False):
    """A project just linked (info) or taken out. was: the name it was linked by, when it is the same one under a new name: its
    tasks, what waits to be sent and what is known of them go with it. What could not be changed, in words. Called under the
    pass's lock, with the settings' change: a pass between the two would throw away what waits under the old name."""
    said = []
    st = read_state()
    names = [x.lower() for x in (was, key if removed else None) if x]
    kept = st["kept"].get(service) or {}
    for x in [*names, *([info["key"].lower()] if info else [])]:
        (kept.get("lost") or {}).pop(x, None)  # it was just read
    for x in names:
        (kept.get("repos") or {}).pop(x, None)  # what had this name before doesn't count when it is linked again
    if removed:
        for part in ("projects", "places"):
            st[part].pop(f"{service}:{key}", None)
    if info:
        st["projects"][f"{service}:{info['key']}"] = {**info, "at": 0}  # read again at the next pass
    if was:
        st["projects"].pop(f"{service}:{was}", None)
        if f"{service}:{was}" in st["places"]:
            st["places"][f"{service}:{info['key']}"] = st["places"].pop(f"{service}:{was}")
        for o in st["outbox"]:
            if (o["service"], o["project"]) == (service, was):
                o["project"] = info["key"]  # what waits goes on waiting, under the new name
        for key, e in st["issues"].items():
            if not key.startswith(f"{service}:") or e["project"] != was:
                continue
            e["project"] = info["key"]
            url = config.SERVICES[service].pages("").url(info, {"seq": e["key"].lstrip("#")})
            try:
                tasks.change(e["machine"], e["folder"], e["ref"], {"link": {"project": info["key"], "url": url}, "readdressed": True})
            except PlannerError as why:
                said.append(f"{e['ref']} still shows the old address: {why}")
        said.insert(0, f"It was linked as {was}: its tasks have the new address.")
    save_state(st)
    return said


def by_colleague(l, item):
    """Someone other than the person delegated it: only said when the settings name the person (--me)."""
    me = str((l.c.get(l.service) or {}).get("me") or "").strip().lower()
    if not me:
        return False
    try:
        uid, name = l.client.delegator(item["id"])
    except PlannerError:
        return False  # the words are a nicety: a history that can't be read never holds the task back
    return bool(uid or name) and me not in (str(uid).lower(), str(name).strip().lower())


def facts(l, item):
    """What the Plan window shows of an issue beyond the task: its due date and the open issues that block it
    ("after"). A blocker in a project that isn't mirrored has a column nobody here knows: it is named ("unsure") and
    holds nothing back."""
    columns = {c["id"]: c["type"] for key, p in l.st["projects"].items() if l.mine(key) for c in p["columns"]}
    open_ = [b for b in item["blocked"] if not b["archived"] and columns.get(b["column"]) not in ("completed", "canceled")]
    return {"due": item["due"], "after": [b["key"] for b in open_ if b["column"] in columns],
            "unsure": [b["key"] for b in open_ if b["column"] not in columns]}


def goals(l, infos, marks):
    """Each mapped project's goals (the planner's groups), when its board moved or often enough anyway."""
    for project, info in infos.items():
        if "goals" not in l.can or project in l.lost:
            continue
        key, mark = f"{l.service}:{project}", marks.get(info["id"], ("0", "0"))[0]
        had = l.st["goals"].get(key)
        if had and not l.force and had["mark"] == mark and now() - had["at"] < PROJECT_EVERY:
            continue
        try:
            found = l.client.groups(project)
            if not found and had and had["list"] and board_lost(l, project):
                continue  # out of sight, not deleted
            l.st["goals"][key] = {"mark": mark, "at": now(), "list": found}
        except PlannerError as e:
            l.error(key, e)  # the last ones read stay, and the next pass asks again


def brief(item, url):
    return "\n\n".join(x for x in (item["title"], item["description"].strip(), f"Plan issue {item['key']}: {url}") if x)


def look(l, infos, marks):
    """Reads the linked issues when their project changed: a person's move, an edit of its words. A closed one only
    when the planner says it changed: it may be asked to reopen."""
    for project, info in infos.items():
        if project in l.lost:
            continue
        mark = marks.get(info["id"], ("0", "0"))[0]
        had = l.st["marks"].setdefault(f"{l.service}:board:{info['id']}", {"mark": None, "at": 0})
        mine = [(k, e) for k, e in l.st["issues"].items() if l.mine(k) and e["project"] == project]
        moved = l.force or mark != had["mark"] or now() - had["at"] >= LOOK_EVERY
        held = False  # a task that couldn't be written: the mark stays, so it is looked at again
        changed = set()
        if moved and any(e.get("closed") for _, e in mine):
            try:
                changed = l.client.changed(project, had["at"])
            except PlannerError as e:
                if e.kind == "offline":
                    raise
                if e.kind == "missing" and board_lost(l, project):
                    continue
                l.error(f"{l.service}:{project}", e)
                held = True
        listed = None  # "one_list": the project's cards, asked once
        for key, entry in mine:
            due = entry["issue"] in changed if entry.get("closed") else moved or entry["snap"] is None or "info" not in entry
            if not due:
                continue
            try:
                if "one_list" in l.can and listed is None:
                    listed = {x["id"]: x for x in l.client.cards(project, {e["issue"] for _, e in mine})}
                item = (listed or {}).get(entry["issue"])
                if not item:  # one the list leaves out (closed long ago, moved away) is asked for by itself
                    new = entry["snap"] is None or "info" not in entry
                    item = l.client.fetch(entry["issue"]) if new else l.client.look_at(entry["issue"], had["at"])
                if not item:
                    continue  # as it was
                entry.pop("gone", None)
                observe(l, info, key, entry, item)
            except PlannerError as e:
                if e.kind not in ("missing", "machine"):
                    raise
                if e.kind == "missing" and board_lost(l, project):
                    held = True  # every card would answer the same: none of them is gone
                    break
                if e.gone is not None:
                    try:
                        gone(entry, e)
                    except PlannerError as e:
                        held = True
                        l.error(entry["key"], e)
                    continue
                held = held or e.kind == "machine"
                l.error(entry["key"], e)
        if not held:
            if moved:
                l.client.looked(project)
            had.update(mark=mark, at=now() if moved else had["at"])


def gone(entry, e):
    """A card that isn't in its project any more: its task is told once, with the new address where there is one."""
    found = {**e.gone, "text": str(e)}
    if {k: (entry.get("gone") or {}).get(k) for k in found} != found:
        tasks.change(entry["machine"], entry["folder"], entry["ref"], {"note": f"{e} The task stays as it is."})
        entry["gone"] = {**found, "at": now()}


def hands_off(l, info, project, item):
    """Whether the card carries the label that stops the link for it."""
    if "label_names" in item:
        return any(x.strip().lower() in board.HANDS_OFF_TOO for x in item["label_names"])
    names = {x["id"]: x["name"] for x in info.get("labels") or []}
    if set(item["labels"]) - set(names):  # a label made since the project was read
        fresh = {**l.client.project(project), "at": now()}
        info.update(fresh)
        names = {x["id"]: x["name"] for x in info["labels"]}
    return any(str(names.get(i, "")).strip().lower() in board.HANDS_OFF_TOO for i in item["labels"])


def observe(l, info, key, entry, item):
    """An issue as it is now against what was known of it. A column we did not set is a request (board.moved), unless
    the card says hands off. New words or priority reach a task not started as its own, a started one as a note;
    never a new brief, and never over a brief written here. An outsider's words are no task's own: they go to its record,
    which holds the task until the person has read them as they are now."""
    machine, folder, ref = entry["machine"], entry["folder"], entry["ref"]
    if item["column"] is None:  # in a column of a kind nobody here knows: no move
        item = {**item, "column": entry["column"]}
    entry["info"] = facts(l, item)
    if hands_off(l, info, entry["project"], item):
        if not entry.get("off"):
            board.clear_request(l, entry)
            drop(l, key)
            entry["off"] = True
        was = entry["snap"]
        entry["column"], entry["snap"] = item["column"], {f: item[f] for f in FIELDS}
        known = any(r["ref"] == ref and r.get("outsider") for i, m in enumerate(l.maps) if m["folder"] == folder for r in l.rows.get(i, []))
        if was and not entry.get("ours") and (known or card.by_outsider(place_known(l, entry["project"]), item.get("author"))):
            entry["snap"].update(title=was["title"], description=was["description"])  # what it says now is still to be told
        return
    if entry.pop("off", None):  # the label is off: the card follows its task again, with no words said twice
        entry["column"] = item["column"]
        row = board.row_of(l, entry, fresh=True) or {}
        phase = PHASES.get(board.state_of(row)) if not writing.never(l, entry["project"]) else None
        entry["phase"] = phase
        if phase:
            enqueue(l, key, entry, "move", phase=phase)
    pull_goal(l, key, entry, item)
    # our own move whose answer was lost is not a person's hand
    ours = [o.get("column") or column_for(info, o["phase"], board.review_of(l, entry).get("review_column"))
            for o in l.st["outbox"] if o["issue"] == key and o["op"] in ("move", "return") and o["tries"]]
    if entry["column"] is not None and item["column"] != entry["column"]:
        if item["column"] not in ours:
            board.moved(l, info, key, entry, item, entry["column"], PHASES)
    if l.code_host:
        entry["seen_at"] = now()
        if not board.shut(info, item["column"]):
            board.opened(entry)
    was, fields = entry["snap"], {f: item[f] for f in FIELDS}
    changed = [f for f in FIELDS if was and was[f] != fields[f]]
    if changed:
        # only what changed: the rest of the task is as it was written here
        data = {f: item[f] for f in changed if f != "description"}
        said = f"{entry['key']} changed in the plan ({', '.join(changed)}). The task keeps its brief."
        row = next((r for i, m in enumerate(l.maps) for r in l.rows.get(i, []) if r["ref"] == ref and m["folder"] == folder), {})
        url = l.client.url(info, item)
        rec = {"title", "description"} & set(changed) and not entry.get("ours") and \
            outsider_of(l, entry["project"], item, url, bool(row.get("outsider")))
        if rec:
            can_keep(row, machine)
            data.pop("title", None)
            data["outsider"] = rec
            if not row.get("outsider"):  # the brief by its digest: two long texts don't fit one argument
                data.update(was_brief=outsiders.digest(brief({**item, **was}, url)), was_title=was["title"])
        elif {"title", "description"} & set(changed):
            if (row.get("planner") or {}).get("delegated"):
                # written only over the brief the link itself wrote: apply() compares
                data.update(prompt=brief(item, url), was_prompt=brief({**item, **was}, url))
            elif "description" in changed:
                data["note"] = said  # its brief was written here: never replaced by the issue's redacted copy
        tasks.change(machine, folder, ref, {**data, "started_note": said})
    entry["column"], entry["snap"] = item["column"], fields
    done = entry["phase"] == "done" if not writing.never(l, entry["project"]) else (board.row_of(l, entry) or {}).get("state") == "done"
    entry["closed"] = done and not entry.get("request") and not any(o["issue"] == key for o in l.st["outbox"])


def can_keep(row, machine):
    """Refuses to send an outsider's words to a herdr-task that would not know them as such."""
    if "outsider" not in row:
        raise PlannerError(f"{row.get('ref') or 'its task'}: an older herdr-task on {machine or 'this machine'} can't keep an outsider's text "
                           "apart. Update Skepr there.", "machine")


def flush(l, infos):
    """Sends the outbox in order. No answer or a refused sign-in stops the round (it all waits); a write the server
    refuses is tried again, then dropped and said."""
    for op in [o for o in l.st["outbox"] if o["service"] == l.service]:
        if op not in l.st["outbox"]:
            continue  # dropped by a move found this round
        info = infos.get(op["project"])
        if not info or op["project"] in l.lost:
            continue
        try:
            if l.code_host:  # as it is right now: who reads it, and whether this sign-in may write
                if writing.never(l, op["project"]) or board_lost(l, op["project"]) or writing.stopped(l, op["project"]):
                    continue
                info = infos[op["project"]] = l.st["projects"][f"{l.service}:{op['project']}"]
            if send(l, info, op) == "wait":
                continue
        except PlannerError as e:
            if e.kind == "missing" and board_lost(l, op["project"]):
                continue  # it waits, and this was no try
            if e.kind == "denied":
                l.st["projects"][f"{l.service}:{op['project']}"].update(may_write=False, why_not=str(e))
                continue  # the same: what is missing is a right
            op["tries"] += 1
            op["error"] = str(e)
            if e.kind in ("offline", "auth"):
                save_state(l.st)
                raise
            l.error(f"{op['ref']} {op['op']}", e)
            if e.kind != "machine" and (op["tries"] >= TRIES or e.kind == "missing"):
                l.st["outbox"].remove(op)
                if op["op"] == "create":  # given up for good: the task says so, and `plan` may be asked again
                    tasks.change(op["machine"], op["folder"], op["ref"],
                                 {"link": {"pending": False}, "note": f"Couldn't be added to the plan: {e}"})
            continue
        if op in l.st["outbox"]:
            l.st["outbox"].remove(op)
        l.said["sent"] += 1
        save_state(l.st)


def send(l, info, op):
    """"wait": not now, and it was no try."""
    key = op["issue"]
    if op["op"] == "create":
        return create(l, info, op)
    if op["op"] == "cancel":  # its task is gone: only the card itself says whether there is anything left to close
        item = l.client.fetch(op["card"])
        if not hands_off(l, info, op["project"], item) and not board.shut(info, item["column"]):
            l.client.move(op["card"], column_for(info, "canceled"))
        return
    entry = l.st["issues"].get(key)
    if not entry or entry.get("off"):
        return
    if op["op"] in ("goal", "comment") and not card.is_private(place_now(l, op)):
        return  # a task's goal and words (its summary too) never go where anyone may read them: nobody confirmed those
    if op["op"] == "goal":  # not the task's state: whatever its phase
        goal = fit_to_leave(op["goal"])
        group = group_id(l, info, op["project"], goal, entry) if goal else None
        if goal and group is None:
            return  # never taken out of the group it is in
        l.client.set_group(entry["issue"], group)
        entry["snap_goal"] = goal
        return
    if op["op"] == "comment":
        l.client.comment(entry["issue"], op["text"])
        return
    observe(l, info, key, entry, l.client.fetch(entry["issue"]))  # never pushed over a move not yet read
    if op not in l.st["outbox"] or entry.get("off"):
        return
    if op["op"] == "return":
        column = op["column"]
    else:
        m = board.review_of(l, entry)
        column = column_for(info, op["phase"], m.get("review_column"))
        if column is None:
            raise PlannerError(f"{op['project']} has no column for {op['phase']}.", "refused")
    if l.code_host and column != entry["column"]:
        if board.shut(info, entry["column"]) and not op.get("reopen"):
            if not board.shut(info, column):
                board.still_closed(l, entry, op)
            return
        if op["op"] == "move" and not op.get("reopen") and comes_by_itself(l, entry, column):
            return "wait"
    if column != entry["column"]:
        entry["column"] = l.client.move(entry["issue"], column)
        if l.code_host:
            entry["seen_at"] = now()
            if not board.shut(info, entry["column"]):
                board.opened(entry)
        if board.knows_who(l):
            learn_agent(l, entry, column)


def comes_by_itself(l, entry, column):
    """Whether the task's pull request was opened or merged a moment ago, and the code host is about to put the card there."""
    row = board.row_of(l, entry) or {}
    pull = board.own_pull(row) != (None, None) and l.client.pull(*board.own_pull(row), entry["issue"])
    return bool(pull) and pull["column"] == column and now() - pull["at"] < SOON


def place_now(l, op):
    """Where a write goes, as it is right now: a board whose readers can change is read again before any words go."""
    key = f"{l.service}:{op['project']}"
    if not card.is_private(card.place_of(l.service, op["project"])) and board_lost(l, op["project"]):
        raise PlannerError(f"{op['project']}: the board can't be read.", "missing")
    return card.place_of(l.service, op["project"], l.st["projects"].get(key))


def withhold(l, op, why):
    """A card that may not go as it is: taken out of the queue, and the task asks the person to look again."""
    tasks.change(op["machine"], op["folder"], op["ref"], {"link": {"pending": False}, "places": place_facts(l, op["project"]), "note":
                 f"Not added to the plan: {why}. Nothing was sent. Press Add to plan in the Plan to read it again."})
    l.st["rows"].pop(f"{op['machine'] or 'local'}:{op['folder']}", None)


def learn_agent(l, entry, column):
    """The agent member's own id, from the history of a move just made: its moves are never requests."""
    if l.st["agents"].get(l.service):
        return
    try:
        hit = next((h for h in l.client.history(entry["issue"]) if h["type"] == "move" and h["to"] == column), None)
    except PlannerError:
        return  # learned from a later one
    if hit and hit["user"]:
        l.st["agents"][l.service] = hit["user"]


def create(l, info, op):
    """"Add to plan": an issue made for a local task, then linked; its column follows the task from there. Its words are
    the ones the person confirmed, as they stand; where only people let in read, also the title and the short text
    written for it. The brief is not among what this reads (tasks.rows_of)."""
    try:  # read now, not as the pass began or a minute ago: words taken back since never go
        rows = tasks.rows(op["machine"], op["folder"])
    except PlannerError:  # kept, with its try counted: the next one looks for what a lost answer made
        raise PlannerError(f"{op['ref']}: its tasks can't be read now.", "machine")
    l.rows.update({i: rows for i, m in enumerate(l.maps) if m["folder"] == op["folder"] and l.machine(m) == op["machine"]})
    row = next((r for r in rows if r["ref"] == op["ref"]), None)
    if not row or not (row.get("planner") or {}).get("pending"):
        return
    place, confirmed = place_now(l, op), row["planner"].get("card")
    why = card.moved_on(confirmed, place) if confirmed else None if card.is_private(place) else \
        f"nobody confirmed its words. {card.who_reads(place)}".rstrip(".")
    if why:
        return withhold(l, op, why.rstrip("."))
    phase = PHASES.get(row["state"])
    column = column_for(info, phase or "new") or column_for(info, "new")
    if confirmed:
        title, text = confirmed["title"], confirmed["text"]
        goal, priority = goal_name(row.get("goal")), confirmed["shown"]["priority"]
        if fit_to_leave(goal) != confirmed["shown"]["goal"]:
            goal = confirmed["shown"]["goal"]  # changed since: it follows as any change of a goal does
    else:
        title, text = card.fit(*card.draft(row["title"], row.get("plan_text"))).values()
        goal, priority = goal_name(row.get("goal")) if "goals" in l.can else "", row["priority"]
    found = l.client.find_created(op["project"], title, op["at"]) if op["tries"] else None
    group, none_made = None, False
    if goal and not found:
        try:
            group = group_id(l, info, op["project"], fit_to_leave(goal), op)
            none_made = group is None
        except PlannerError as e:
            if e.kind not in ("refused", "missing"):
                raise  # else the issue is made without it, and the goal is tried on its own
    item = l.client.fetch(found) if found else l.client.create(op["project"], title, text, priority, column, group)
    if item["creator"] and "member" in l.can:
        l.st["agents"][l.service] = item["creator"]
    url = l.client.url(info, item)
    link = {"service": l.service, "project": op["project"], "issue": item["id"], "key": item["key"], "url": url}
    tasks.change(op["machine"], op["folder"], op["ref"], {"link": link})
    row["planner"] = link
    key = f"{l.service}:{item['id']}"
    entry = l.st["issues"][key] = {**new_entry(l, {"project": op["project"], "folder": op["folder"], "machine": ""}, row, link),
                                   "machine": op["machine"], "column": item["column"], "snap": {f: item[f] for f in FIELDS},
                                   "phase": phase, "goal": goal, "snap_goal": goal_name(item.get("group")), "ours": True}
    # not where no group can be made: the goal was looked for above and the task was told
    if goal and goal_name(item.get("group")) != fit_to_leave(goal) and not none_made:
        enqueue(l, key, entry, "goal", goal=goal)
    l.st["rows"].pop(f"{op['machine'] or 'local'}:{op['folder']}", None)
    said = phase and words(row, phase, None)
    if said:
        enqueue(l, key, entry, "comment", text=said)
