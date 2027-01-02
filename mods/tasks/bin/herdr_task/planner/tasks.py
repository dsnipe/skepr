"""The tasks of a mirrored folder, on this machine or another (over herdr-task --on): what the pass reads and
writes of them."""

import json
import os
import sys
import time

from . import config, PlannerError
from .. import base, outsiders
from ..base import Fail, run, retitle, STORE, title_line, with_title_text
from ..archive import unarchive
from ..link import PENDING
from ..store import locate, read_list, Store

ACT_TIMEOUT = 180  # a start or a resume on another machine launches an agent


# What the link's machine told this one of the places its folders go to: "<planner>:<project>" -> name, visibility,
# account. Nothing for a planner that is the same for everyone and names no account.
PLACES = os.path.join(STORE, ".planner-places.json")


def remember(places):
    if not places:
        return
    d = read_list(PLACES)
    d = d if isinstance(d, dict) else {}
    if all(d.get(k) == v for k, v in places.items()):
        return
    os.makedirs(STORE, exist_ok=True)
    tmp = f"{PLACES}.{os.getpid()}.tmp"
    with open(tmp, "w") as f:
        json.dump({**d, **places}, f)
    os.replace(tmp, PLACES)


def remembered(key):
    d = read_list(PLACES)
    return (d.get(key) if isinstance(d, dict) else None) or {}


def rows_of(folder):
    """A folder's tasks as the link needs them (also `herdr-task plan-tasks`, another machine's answer)."""
    with Store(locate(folder), write=False) as s:
        archived = s.archived()     # first: one that comes back meanwhile joins the live ones
        gone = [{"ref": x["ref"], "state": "canceled", "planner": x["planner"]} for x in s.data.get("canceled") or []]
        return gone + [{"ref": s.ref(t), "state": t.get("state"), "title": title_line(t.get("title")),
                 # never the brief: the link has no use for it, and another machine's stays there
                 "plan_text": t.get("plan_text"), "priority": t.get("priority") or "none", "planner": t.get("planner"),
                 "outsider": outsiders.summary(t["outsider"]) if t.get("outsider") else None, "summary": t.get("summary"), "space": t.get("space"),
                 "goal": t.get("goal") or "",
                 "pr": (t.get("pr") or {}).get("url"), "nothing": bool(t.get("nothing_to_merge")),
                 # by these a code host's own moves for its pull request are known, before Ready made it the task's
                 "pr_seen": (t.get("pr_seen") or {}).get("url"), "branch": t.get("branch") if t.get("mode") == "worktree" else None,
                 "repo": (s.data.get("github") or {}).get("repo"),  # its code's, as the tick last saw it
                 # only its agent's own turn took it back from Ready: nothing was sent back (tick's settle_back())
                 "auto_back": bool((t.get("back") or {}).get("auto"))}
                # the archived ones too: a task that isn't there any more would let go of its issue
                for t in s.data["tasks"] + archived]


CANCELED_FOR = 30 * 86400000


def canceled(s, t):
    """A task taken off its list before it was done (the remove command, or Cancel in Skepr): where its card closes with it, that is written
    down for the link, which finds no task to ask. Words for the person, or None. One never started just goes: it may
    have been brought in by mistake."""
    p, ref = t.get("planner") or {}, s.ref(t)
    if not p.get("issue") or not config.is_code_host(p.get("service")) or t.get("state") == "done" \
            or t.get("state") in ("todo", "scheduled") and not t.get("started"):
        return None
    m = config.mirrored(s.loc["folder"])
    if m and (m["service"] != p["service"] or config.reads_only(m)):
        return None
    kept = [x for x in s.data.get("canceled") or [] if base.now() - x["at"] < CANCELED_FOR and x["planner"]["issue"] != p["issue"]]
    s.data["canceled"] = [*kept, {"ref": ref, "at": base.now(), "planner": {k: p.get(k) for k in ("service", "project", "issue", "key", "url")}}]
    s.dirty = True
    return f" {p['key']} on {config.label(p['service'])} is closed as Not planned, if it is still open and Skepr may write there."


def apply(folder, ref, data):
    """One task changed as the planner says (also `herdr-task plan-apply`). link: merged into its planner record (readdressed:
    its card has another address now, which goes into the brief too);
    ask: what the board asks of it, waiting for the person (None: no longer asked);
    title, prompt, priority: a task not started yet takes them (prompt only over was_prompt, the one the link
    wrote); goal: in any state, only over was_goal (a goal changed here since wins); log: a line kept on the task;
    note: the words that need the person;
    outsider: the card's text as an outsider's record (outsiders.py), never a brief; on a task that had none, the brief
    and title the link itself wrote (was_brief, its digest, was_title) are taken back;
    started_note: the same, only for a task already started (its live state decides, here);
    places: who can read the place, as the link found it just now;
    closed: the card of a task no longer there (canceled()), which the link has taken over."""
    remember(data.get("places"))
    with Store(locate(folder)) as s:
        if "closed" in data:
            s.data["canceled"] = [x for x in s.data.get("canceled") or [] if x["planner"]["issue"] != data["closed"]]
            s.dirty = True
            return
        t = s.find(ref)
        if "link" in data:
            link = {**(t.get("planner") or {}), **data["link"]}
            if data.get("readdressed"):
                readdress(t, (t.get("planner") or {}).get("url"), link.get("url"))
            if "issue" in data["link"]:
                for k in ("pending", "card"):
                    link.pop(k, None)
                t.pop("plan_text", None)
            t["planner"] = link
        if "ask" in data and t.get("planner"):
            if data["ask"]:
                t["planner"]["ask"] = data["ask"]
                unarchive(s, t)  # a finished task asked to reopen is back where it is seen
            else:
                t["planner"].pop("ask", None)
        if data.get("outsider"):
            if not t.get("outsider") and t.get("state") in outsiders.WAITING:
                if data.get("was_brief") and outsiders.digest(t.get("prompt")) == data["was_brief"]:
                    t["prompt"] = ""
                if data.get("was_title") and title_line(t.get("title")) == title_line(data["was_title"]):
                    t["title"] = outsiders.marked(data["outsider"]["who"], data["outsider"]["title"])
            outsiders.take(t, data["outsider"])
        if t.get("state") in ("todo", "scheduled", "queued"):
            if data.get("prompt"):
                if with_title_text(t.get("title"), t.get("prompt")).strip() == (data.get("was_prompt") or "").strip():
                    t["prompt"] = data["prompt"]
                else:  # edited here since: the person's words stay
                    t["plan_note"] = {"text": data["started_note"], "at": base.now()}
            if data.get("title"):
                retitle(t, data["title"])  # after the brief: it may move an old title's lines there
            if data.get("priority") == "none":
                t.pop("priority", None)
            elif data.get("priority"):
                t["priority"] = data["priority"]
        elif data.get("started_note"):
            t["plan_note"] = {"text": data["started_note"], "at": base.now()}
        if data.get("note"):
            t["plan_note"] = {"text": data["note"], "at": base.now()}
        if "goal" in data and (t.get("goal") or "") == data.get("was_goal", ""):
            if data["goal"]:
                t["goal"] = data["goal"]
            else:
                t.pop("goal", None)
        if data.get("log"):
            t.setdefault("plan_log", []).append({"at": base.now(), "text": data["log"]})
        s.dirty = True


def readdress(t, old, new):
    """The card's new address where the link wrote the old one: the end of a brief not started yet, and an outsider's record."""
    if not old or not new:
        return
    if t.get("state") in outsiders.WAITING and (t.get("prompt") or "").endswith(f": {old}"):
        t["prompt"] = t["prompt"][:-len(old)] + new
    if (t.get("outsider") or {}).get("url") == old:
        t["outsider"]["url"] = new


def herdr_task(machine, argv, timeout=20):
    """herdr-task run here (its own file) or on another machine; its --json answer."""
    if machine:
        from ..cli import remote_run
        r = remote_run(machine, argv, timeout=timeout)
        # an action that outlasts one wait there (link.action) still runs: its result is waited for again
        deadline = time.monotonic() + timeout
        while r.returncode == PENDING and time.monotonic() < deadline:
            r = remote_run(machine, ["_job", json.loads(r.stdout)["pending"], "--json"])  # --json: its answer is read here
        if r.returncode == PENDING:
            raise PlannerError(f"herdr-task {argv[0]} on {machine}: still running there.", "running")
    else:
        r = run([sys.executable, base.ENTRY, *argv])
    try:
        d = json.loads(r.stdout)
    except ValueError:
        raise PlannerError(f"herdr-task {argv[0]} on {machine or 'this machine'}: {(r.stderr or r.stdout).strip()[:200]}", "machine")
    if r.returncode != 0 or (isinstance(d, dict) and d.get("error")):
        raise PlannerError(f"herdr-task {argv[0]} on {machine or 'this machine'}: {d.get('error') if isinstance(d, dict) else d}", "machine")
    return d


def rows(machine, folder, places=None):
    """places: what that machine should know of where the folder's cards go, for its own "Add to plan"."""
    try:
        if not machine:
            return rows_of(folder)
        ask = ["plan-tasks", f"--folder={folder}", "--json"]
        try:
            got = herdr_task(machine, [*ask, f"--places={json.dumps(places)}"] if places else ask)
        except PlannerError as e:
            if not places or e.kind != "machine":
                raise
            got = herdr_task(machine, ask)  # an older herdr-task there knows no --places: its tasks are read all the same
        if not got.get("archived"):
            # An older herdr-task there, sent by a machine not updated yet: it leaves out the archived tasks (SF-172), and
            # their issues would be let go of and closed a second time. Ours goes there again; until then, unread.
            from ..cli import send_again
            if send_again(machine):
                raise PlannerError(f"an older herdr-task on {machine}: this one is sent there again.", "machine")
        return got["tasks"]
    except (Fail, OSError) as e:
        raise PlannerError(str(e), "offline")


def add(machine, folder, title, brief, priority, link, goal="", outsider=None):
    """A To do task for a delegation; never started. outsider: its card's text, when that is an outsider's: a herdr-task
    too old to keep it apart refuses the whole command."""
    argv = ["add", f"--folder={folder}", f"--prompt={brief}", f"--priority={priority}", f"--plan-link={json.dumps(link)}",
            *([f"--goal={goal}"] if goal else []),
            *([f"--plan-outsider={json.dumps(outsider, ensure_ascii=False)}"] if outsider else []), "--json", "--", title]
    return herdr_task(machine, argv)["ref"]


def act(machine, folder, argv):
    """A command on one task (start, plan --confirm), run where it is; refused: a PlannerError with its words."""
    try:
        return herdr_task(machine, [*argv, f"--folder={folder}", "--json"], ACT_TIMEOUT)
    except (Fail, OSError) as e:
        raise PlannerError(str(e), "machine")


def change(machine, folder, ref, data):
    try:
        if not machine:
            return apply(folder, ref, data)
        herdr_task(machine, ["plan-apply", ref, f"--folder={folder}", f"--data={json.dumps(data, ensure_ascii=False)}", "--json"])
    except (Fail, OSError) as e:
        raise PlannerError(str(e), "machine")  # the task's side, not the server's: only this task waits
