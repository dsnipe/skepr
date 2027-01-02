"""herdr-task plan (add a task to the planner, unlink it, answer what the board asks) and planner (set the link up,
see how it is, link issues)."""

import argparse
import contextlib
import io
import json
import os
import sys
import time

from . import board, card, column_for, PlannerError, passes, tasks, writing
from . import config
from .. import outsiders
from ..base import Fail, now
from ..output import say
from ..store import locate, open_store


def link_words(p):
    if not p:
        return "not in the plan"
    return f"{p['key']} {p['url']}" if p.get("issue") else "waiting to be added to the plan"


def inner(args, fn, **more):
    """One of herdr-task's own commands on the same task, its words kept back (ours is the one answer). A refusal
    that leaves by sys.exit still says why."""
    ns = argparse.Namespace(**{**vars(args), **more})
    out = io.StringIO()
    try:
        with contextlib.redirect_stdout(out):
            fn(ns)
    except SystemExit:
        sys.stdout.write(out.getvalue())
        raise


def stop_agents(s, t):
    from ..base import run, stop_note
    from ..agents import live_agents
    for k in live_agents(s.key(t)):
        if k["address"] != os.environ.get("HC_TERMINAL_ID"):
            stop_note("plan-stop", task=s.ref(t), terminal=k["address"], by="plan")
            run(["hc", "kill", k["address"]])


def cancel(args):
    """Its agents end and the task leaves the list; a worktree and its branch stay on disk."""
    with open_store(args) as s:
        t = s.find(args.id)
        stop_agents(s, t)
        closes = tasks.canceled(s, t) if (t["planner"].get("ask") or {}).get("kind") != "closed" else None
        s.drop(t)
        kept = t.get("worktree") if t.get("worktree") and os.path.isdir(t["worktree"]) else None
    return (closes or "") + (f" Its worktree {kept} is still there." if kept else "")


def unstart(args):
    """Stopped and back to To do; its worktree stays for the next start."""
    with open_store(args) as s:
        t = s.find(args.id)
        if t["state"] not in ("running", "queued"):
            raise Fail(f"{s.ref(t)} isn't running or queued ({t['state']}): nothing to stop.")
        stop_agents(s, t)
        t["state"] = "todo"
        for k in ("queue", "queued_at", "progress", "retry", "held", "attention", "back", "merge_requested", "ask", "waits"):
            t.pop(k, None)
        s.dirty = True


def send_back(args, words):
    """A Ready task goes back to its agent with the words; one whose agent stopped is resumed with them."""
    from ..agents import agent_running, detail, live_agents
    from ..answers import cmd_reply
    from ..commands import back_to_work, cmd_resume
    with open_store(args, write=False) as s:
        t = s.find(args.id)
        if t["state"] not in ("ready", "running"):
            raise Fail(f"{s.ref(t)} isn't ready ({t['state']}): nothing was sent back.")
        live = [k for k in map(detail, live_agents(s.key(t))) if agent_running(k)]
    if not live:
        inner(args, cmd_resume, message=words, space=None, agent=None, argv=None, parent=None)
        return
    inner(args, cmd_reply, text=words)
    with open_store(args) as s:
        back_to_work(s, s.find(args.id), "sent back from the planner")


# a question whose yes and no both only tell the link what to write: (answer, words) of each
ANSWERS = {"moved": (("back", "the issue goes back to where the task is."), ("leave", "the issue stays where it was put.")),
           "opened": (("open", "the issue is opened too."), ("go", "the issue stays closed, and Skepr writes nothing to it.")),
           "public": (("write", "Skepr goes on setting the status of its issues."), ("never", "Skepr writes nothing there any more."))}


def answer(args):
    """plan <ref> --confirm | --keep | --answer <one of its choices>: the person's answer to what the board asks of a task."""
    from ..commands import cmd_accept, cmd_state
    with open_store(args, write=False) as s:
        t = s.find(args.id)
        ref, ask, linked_to = s.ref(t), (t.get("planner") or {}).get("ask"), (t.get("planner") or {}).get("service")
    note = (args.note or "").strip()
    if args.asked and str((ask or {}).get("at")) != args.asked:  # the button was for another question
        now_ = ask["text"] if ask else "nothing waits on it now."
        raise Fail(f"What the plan asks of {ref} changed, so nothing was done: {now_}")
    if not ask and not (args.from_link and note):
        raise Fail(f"Nothing from the planner waits on {ref}.")
    kind, said = ask["kind"] if ask else "sendback", None
    choices = {x["id"]: x["label"] for x in (ask or {}).get("choices") or []}
    if choices:
        # an older window knows only Keep: the card stays closed and the task goes on
        kind = args.answer or ("go" if args.keep else None)
        if kind not in choices and not args.keep:
            raise Fail(f"Say which: {', '.join(f'--answer {i} ({x})' for i, x in choices.items())}.")
    elif args.answer:
        raise Fail(f"What the plan asks of {ref} is answered with --confirm or --keep.")
    if choices and kind in ("go", "open"):
        said, words = kind, f"{ref}: " + ("the issue stays closed, and Skepr writes nothing to it." if kind == "go" else "the issue is opened again.")
    elif kind in ANSWERS:
        said, words = ANSWERS[kind][0 if args.confirm else 1]
        words = f"{ref}: {words}"
    elif args.keep:
        m = config.mirrored(ref_folder(args))
        said, words = "keep", f"{ref}: kept as it is; its card " + ("stays where it is." if kind == "reopen" and config.is_code_host(linked_to) or m and config.reads_only(m) else "goes back.")
    if said:
        tasks.apply(ref_folder(args), ref, {"ask": {**ask, "answer": said}})
    elif kind == "start":
        with open_store(args, write=False) as s:
            space = s.find(args.id).get("space")
        try:
            said = tasks.act("", ref_folder(args), ["start", ref, *([f"--space={space}"] if space else [])])
        except PlannerError as e:
            raise Fail(str(e))
        words = f"{ref} {'is queued' if said.get('queued') else 'started'}."
    elif kind == "accept":
        inner(args, cmd_accept)
        words = f"{ref} accepted."
    elif kind == "cancel":
        words = f"{ref} canceled.{cancel(args)}"
    elif kind == "reopen":
        inner(args, lambda a: cmd_state(a, "reopen"))
        words = f"{ref} reopened."
        with open_store(args, write=False) as s:
            started = s.find(args.id)["state"] == "running"
        if started and ask.get("to") in ("backlog", "unstarted"):  # the card was put in To do: the task goes there too
            unstart(args)
            words = f"{ref} is reopened in To do."
    elif kind == "stop":
        unstart(args)
        words = f"{ref} is stopped and back in To do."
    else:
        if not note:
            raise Fail(f"Say what to change: herdr-task plan {ref} --confirm --note \"…\"")
        send_back(args, note)
        words = f"{ref} was sent back."
    if not said and kind != "cancel":
        tasks.apply(ref_folder(args), ref, {"ask": None})
    if not args.from_link:  # the link asked: its own pass is under way and takes it from here
        passes.planner_pass({}, force=True)
    say(args, {"ref": ref, "kind": kind, "kept": bool(args.keep)}, words)


def ref_folder(args):
    with open_store(args, write=False) as s:
        return s.loc["folder"]


def not_mirrored(folder):
    return Fail(f"{folder} isn't mirrored with a planner: herdr-task planner project add <planner> <key> --folder {folder} "
                f"(planners: {config.names()})")


def makes_none(m):
    """Why no card goes to a planner where Skepr makes none."""
    return f"Skepr makes no card in {config.label(m['service'])} yet: {m['project']} gets no new issue from here. Nothing was sent."


def refusal(ref, place, kept):
    return Fail(f"Nothing was sent. {card.who_reads(place)} Only the person sends {ref} there, once they have read its exact "
                f"words: ask them to open the Plan (window or web app), press \"Add to plan\" on {ref}, read the title and the "
                "text, and send. " +
                ("The words you gave are kept for them to read there." if kept else
                 f"Propose the words first, for strangers' eyes and never the brief: herdr-task plan {ref} --title \"…\" --text \"…\""))


def cmd_preview(args):
    """plan <ref> --preview: what "Add to plan" would send, word for word, and where. Writes and sends nothing."""
    c = config.load()
    with open_store(args, write=False) as s:
        t, folder = s.find(args.id), s.loc["folder"]
        ref = s.ref(t)
    m = config.mirrored(folder, c)
    if not m:
        raise not_mirrored(folder)
    if not config.makes(m["service"]):
        raise Fail(makes_none(m))
    d = card.preview(t, ref, card.place_of(m["service"], m["project"], passes.project_now(c, m["service"], m["project"], ask="unknown")), args.title, args.text)
    say(args, d, preview_words(d))


def preview_words(d):
    place, more = d["shown"]["place"], d["shown"]
    lines = [f"{d['ref']} to {place['name']} ({place['service']}, {place['visibility']})" + (f" as {place['account']}" if place["account"] else ""),
             f"title: {d['title']}", f"text: {d['text'] or '(none)'}", f"labels: {', '.join(more['labels']) or 'none'}"]
    lines += [f"{k}: {more[k]}" for k in ("priority", "goal") if more[k] and more[k] != "none"]
    return "\n".join(lines + ["Nothing was sent."])


def cmd_read(args, who):
    """plan <ref> --read: an outsider's card, whole, and with --shown <its version> --todo "…" the person's word that they
    read that version, and what to do: the task's brief from then on. It starts nothing. Not for agents: theirs is the
    quotation in the brief."""
    again = None
    with open_store(args) as s:
        t = s.find(args.id)
        ref, o = s.ref(t), t.get("outsider")
        if not o:
            raise Fail(f"{ref} isn't from an outsider's card: there is nothing to read first.")
        if who != "person":
            raise Fail(f"Only the person reads and confirms {ref}'s card: in the Plan (window or web app) they press Read on {ref}. "
                       f"Once they have, herdr-task show {ref} has it as a quotation. (In a Herdr terminal Skepr can't tell a person from an agent.)")
        if args.shown is not None and not outsiders.confirm(t, ref, args.shown, args.todo):
            again = "Its author changed it just now. Read it again."
        s.dirty = args.shown is not None and not again
        waiting = t["state"] in outsiders.WAITING
    if args.shown is None or again:
        d = outsiders.reading(t, ref)  # the list is free again: a long card takes a moment
        text = reading_words(d)
        say(args, {**d, "again": again} if again else d, f"Not confirmed. {again}\n\n{text}" if again else text)
        return
    say(args, {"ref": ref, "confirmed": True}, f"{ref}: read, and your words are its brief." + (f" Nothing was started: herdr-task start {ref}" if waiting else ""))


def reading_words(d):
    """The reading view in a terminal."""
    show = lambda ps: "".join(f"[hidden: {p['text']}]" if p["kind"] == "hidden" else p["text"] for p in ps)
    lines = [f"{d['key']} {d['url']} by {d['who']}, " + ("an outsider: they have no say in this project." if d["known"] else
             "who isn't known to have a say in this project, so they count as an outsider."),
             f"{d['hidden']} hidden or invisible part{'' if d['hidden'] == 1 else 's'}, shown in [ ]." if d["hidden"] else "No comments or invisible characters in it; any other markup is shown as it was written."]
    if d["changes"]:
        lines += ["", "Changed since you read it:", *(f"{'-' if c['kind'] == 'gone' else '+'} {show(c['pieces'])}" for c in d["changes"])]
    lines += ["", f"Title: {show(d['title'])}", "", show(d["text"]), *([d["left_out"]] if d["left_out"] else []), ""]
    if d["read"] == "yes":
        return "\n".join([*lines, "You have read this version. What to do:", d["todo"]])
    return "\n".join([*lines, "When you have read it, say what to do in your own words (that is the brief; the text goes along as a quotation):",
                      f"  herdr-task plan {d['ref']} --read --shown {d['rev']} --todo \"…\""])


def cmd_plan(args):
    """plan <ref>: "Add to plan", with --title and --text, the words written for it (else the task's title and no text;
    never the brief). Sent at once where only people let in read. Anywhere else it is refused until the person has read
    these very words: the Plan's dialog shows --preview, and sends with --shown, what stood beside them. --unlink keeps
    the task and the issue, drops the link; --seen clears its note; --confirm and --keep answer what the board asks."""
    from ..launch import caller_who
    who = os.environ.pop("HERDR_TASK_ADDED_BY", None)  # from another machine; never for an agent started from here
    if args.confirm or args.keep or args.answer:
        return answer(args)
    if args.read:
        return cmd_read(args, who or caller_who())
    config.name_links()
    if args.preview:
        return cmd_preview(args)
    c = config.load()
    refused = again = None
    with open_store(args) as s:
        t = s.find(args.id)
        ref, folder = s.ref(t), s.loc["folder"]
        p = t.get("planner")
        if args.unlink:
            if not p:
                raise Fail(f"{ref} isn't in the plan.")
            t.pop("planner")
            t.pop("plan_note", None)
            s.dirty = True
            say(args, {"ref": ref}, f"{ref} is no longer linked. The issue {p.get('key') or ''} and the task both stay.".replace("  ", " "))
            return
        if args.seen:
            t.pop("plan_note", None)
            s.dirty = True
            say(args, {"ref": ref}, f"{ref}: the note is cleared.")
            return
        if p and p.get("issue"):
            raise Fail(f"{ref} is already {p['key']} in the plan: {p['url']}")
        m = config.mirrored(folder, c)
        if not m:
            raise not_mirrored(folder)
        if not config.makes(m["service"]):
            raise Fail(makes_none(m))
        given = args.title is not None or args.text is not None
        if p and p.get("pending"):
            if given:
                raise Fail(f"{ref} already waits to be added to the plan: its words stay as they are (--unlink takes it back).")
        else:
            place = card.place_of(m["service"], m["project"], passes.project_now(c, m["service"], m["project"], ask="unknown"))
            now_ = card.preview(t, ref, place, args.title, args.text)
            if not now_["title"]:
                raise Fail("Give the card a title.")
            if len(now_["text"]) > card.LONGEST:
                raise Fail(f"The text is too long for a card ({card.LONGEST} characters at most). Nothing was sent.")
            words = {"title": now_["title"], "text": now_["text"]}
            new = {"service": m["service"], "project": m["project"], "pending": True}
            if args.shown is not None:
                if now_["redacted"] or read_shown(args.shown) != now_["shown"]:
                    again = {**now_, "why": "Skepr took something private out of it. Read it again." if now_["redacted"]
                             else "Where it goes, or what goes with it, changed. Read it again."}
                else:
                    t["planner"] = {**new, "card": {**words, "shown": now_["shown"], "at": now()}}
            elif card.is_private(place):
                t["planner"] = new
            else:
                refused = refusal(ref, place, given)
            if given and not again:
                t["plan_text"] = words
            if not refused and not again:
                t.pop("plan_note", None)
            s.dirty = True
    if refused:
        raise refused
    if again:
        say(args, {"ref": ref, "again": again}, f"Nothing was sent. {again['why']}\n{preview_words(again)}")
        return
    report = {}
    passes.planner_pass(report, force=True)  # here only when this machine runs the link
    with open_store(args, write=False) as s:
        p = s.find(args.id).get("planner")
    if p and p.get("issue"):
        words = f"{ref} is in the plan: {p['key']} {p['url']}"
    else:
        why = "; ".join((report.get("planner") or {}).get("errors", {}).values())
        words = f"{ref} waits to be added to the plan" + (f": {why}" if why else " (the machine that runs the link adds it).")
    say(args, {"ref": ref, "planner": p}, words)


def read_shown(text):
    try:
        return json.loads(text)
    except ValueError:
        raise Fail("--shown is what the Plan's dialog showed (plan <ref> --preview --json): JSON.")


def cmd_plan_tasks(args):
    tasks.remember(json.loads(args.places) if args.places else None)
    # archived: they are in it. An older herdr-task doesn't say so, and leaves out those in a file of their own
    print(json.dumps({"tasks": tasks.rows_of(args.folder), "archived": True}))


def cmd_plan_apply(args):
    tasks.apply(args.folder, args.id, json.loads(args.data))
    say(args, {"ok": True}, "Applied.")


# ---- planner ----------------------------------------------------------------------------------

def how_to_add(key="<key>"):
    return f"herdr-task planner project add <planner> {key} --folder <repo> (planners: {config.names()})"


def unnamed_words(m):
    return f"{m['project']} in {m['folder']} names no planner, so it isn't mirrored: {how_to_add(m['project'])}"


def none_mirrored(c):
    return "\n".join([f"No project is mirrored yet: {how_to_add()}", *map(unnamed_words, c["unnamed"])])


def named_planner(service, how):
    """The planner a command names; none and one there isn't are refused, never guessed."""
    if service not in config.SERVICES:
        raise Fail(f"There is no planner {service!r}. Name the planner ({config.names()}): {how}")


def link_machine():
    c = config.load()
    if not c["projects"]:
        raise Fail(none_mirrored(c))
    if not config.is_link_machine(c):
        raise Fail(f"The link runs on {c.get('machine') or 'the hub'}, not here: run this there.")
    return c


def mapping(c, key):
    at = next(((m["service"], m["project"]) for m in c["projects"] if m["project"].lower() == key.lower()), None)
    if not at and "github.com/" in key.lower():  # its address, as the person has it at hand
        return mapping(c, config.SERVICES["github"].clean_key(key))
    if not at:
        raise Fail(f"{key} isn't mirrored: {how_to_add(key)}")
    return at


def card_of(c, text):
    """(planner, project, number) of a card's key as typed, each planner reading its own form."""
    makes = {m["service"]: config.SERVICES[m["service"]] for m in c["projects"] if m["service"] in config.SERVICES}
    unknown = None
    for service, make in makes.items():
        at = make.split_key(text)
        if not at:
            continue
        prefix, number = at
        mine = [m["project"] for m in c["projects"] if m["service"] == service]
        if prefix:
            hit = next((p for p in mine if p.lower() == prefix.lower()), None)
            if hit:
                return service, hit, number
            unknown = prefix
        elif len(mine) > 1:
            raise Fail(f"Which project is {text} in? Name it before the number ({', '.join(mine)}).")
        else:
            return service, mine[0], number
    if unknown and unknown.lower() not in [m["project"].lower() for m in c["projects"]]:
        mapping(c, unknown)  # says how to mirror it
    examples = " or ".join(m.key_example for m in makes.values()) or "MKT-4"
    raise Fail(f"{text!r} isn't an issue key, like {examples}.")


def open_issues(l, info, column=""):
    """(the project's issues that are neither finished nor canceled, oldest first; the names of the columns whose
    list the planner cut); column: of that stateType only. Asked column by column, so that the finished ones never
    fill the answer."""
    found, cut = {}, []
    for c in info["columns"]:
        if c["type"] in ("completed", "canceled") or (column and c["type"] != column):
            continue
        hits, short = l.client.issues(info["key"], c["id"])
        # by id: a card may move between two columns' answers; checked again, so that a server that ignored the
        # column can't make To dos of finished issues
        found.update({x["id"]: x for x in hits if x["column"] == c["id"]})
        if short:
            cut.append(c["name"])
    return sorted(found.values(), key=lambda x: x["seq"]), cut


def mapped(l, infos, project):
    i, m = next((i, m) for i, m in enumerate(l.maps) if m["project"] == project)
    if project not in infos:
        raise Fail(l.why.get(project) or f"The planner has no project {project}, or this sign-in lost access to it." if project in l.lost
                   else f"The planner has no project {project}.")
    if i not in l.rows:
        raise Fail(f"{m['folder']}: its tasks can't be read now.")
    return i, m, infos[project]


def link(args):
    """planner link <ISSUE-KEY> [<ref>]: that task's card from now on, or a new To do made of the issue."""
    c = link_machine()
    service, project, number = card_of(c, str(args.issue))
    try:
        with passes.session(c, service) as (l, infos):
            i, m, info = mapped(l, infos, project)
            item = l.client.find(info["key"], number)
            if not item:
                raise Fail(f"{args.issue} isn't an issue of {project}.")
            if item["project"] != info["id"]:
                raise Fail(f"{args.issue} is now {item['key']}, in another project.")
            if item["archived"]:
                raise Fail(f"{item['key']} is archived in the planner.")
            taken = passes.linked(l, item["id"])
            if taken:
                raise Fail(f"{item['key']} is already linked to {taken}.")
            rec = passes.outsider_of(l, project, item, l.client.url(info, item))
            if not args.ref:
                ref = passes.make_task(l, i, m, info, item)
                words = f"{ref} is a new To do for {item['key']}; it was not started."
            else:
                ref = args.ref.upper()
                row = next((r for r in l.rows[i] if r["ref"] == ref), None)
                if not row:
                    raise Fail(f"No task {ref} in {m['folder']}.")
                p = row.get("planner") or {}
                if p.get("issue") or p.get("pending"):
                    raise Fail(f"{ref} is already {p.get('key') or 'waiting to be added'} in the plan.")
                record = passes.link_record(l, m, info, item)
                if rec:
                    passes.can_keep(row, l.machine(m))
                tasks.change(l.machine(m), m["folder"], ref, {"link": record, **({"outsider": rec} if rec else {})})
                passes.link_entry(l, m, row, record, item)
                if row["state"] in ("todo", "scheduled"):  # push() says nothing of these: the card is put there now
                    at = f"{service}:{item['id']}"
                    board.back_to_new(l, at, l.st["issues"][at])
                words = f"{ref} is linked to {item['key']}: " + ("its column follows the task." if not writing.reads(l, project) else f"Skepr reads it, and changes nothing in {config.label(service)}.")
            if rec and (not args.ref or row["state"] in outsiders.WAITING):
                words += f" {item['key']} is by an outsider, {rec['who']}: {ref} can't start before you press Read on it in the Plan."
    except PlannerError as e:
        raise Fail(str(e))
    passes.planner_pass({}, force=True)
    say(args, {"issue": item["key"], "ref": ref}, words)


def picked(l, info, keys, listed, failed):
    """The cards the person picked by key, each as it is now. One that can't come in is said, and the others still do."""
    out = []
    for text in dict.fromkeys(keys):
        at = l.client.split_key(text)
        if not at or at[0] and not config.same_project(l.service, at[0], info["key"]):
            raise Fail(f"{text!r} isn't an issue of {info['key']}, like {l.client.key_example}.")
        try:
            item = l.client.find(info["key"], at[1])
        except PlannerError as e:
            if e.kind in ("offline", "auth"):
                raise
            failed.append(f"{text}: {e}")
            continue
        kind = {c["id"]: c["type"] for c in info["columns"]}.get((item or {}).get("column"))
        taken = item and passes.linked(l, item["id"])
        if item and any(x["id"] == item["id"] for x in out):
            continue  # named twice
        why = (f"isn't an issue of {info['key']}" if not item else f"is now {item['key']}, in another project" if item["project"] != info["id"] else
               f"is {taken} already" if taken else "is closed" if item["archived"] or kind in ("completed", "canceled") else None)
        if why:
            failed.append(f"{text} {why}.")
        else:
            out.append(item)
            listed.append(listing(l, info, item))
    return out


def listing(l, info, x):
    """A card as the person picks it: never more of it than its title. outsider: whom it is by, when that is no member."""
    who = x.get("author")
    stranger = card.by_outsider(passes.place_known(l, info["key"]), who)
    return {"key": x["key"], "title": outsiders.marked((who or {}).get("name"), x["title"]) if stranger else x["title"],
            **({"words": outsiders.clean_title(x["title"]), "who": outsiders.clean_name((who or {}).get("name")), "outsider": stranger,
                "known": (who or {}).get("standing") == "outsider", "status": x.get("status") or "", "url": x["url"], "created": x.get("created"),
                "column": next((c["name"] for c in info["columns"] if c["id"] == x["column"]), "")} if "url" in x else {})}


def import_(args):
    """planner import <project> [--column t] [--dry-run]: a To do for each open issue not linked yet. None starts.
    --issue: only these; the one way where a planner's cards come in only as the person picks them."""
    c = link_machine()
    added, listed, failed, cut, short, notes, strangers = [], [], [], [], [], [], 0
    try:
        service, project = mapping(c, args.project)
        make = config.SERVICES[service]
        if make.picked_only and not args.dry_run and not args.issue:
            raise Fail(f"Issues of {project} come in only as they are picked: \"Bring in issues…\" in the Plan, or here one by one. List them: "
                       f"herdr-task planner import {project} --dry-run. Then: herdr-task planner import {project} --issue 12 --issue 15")
        with passes.session(c, service) as (l, infos):
            i, m, info = mapped(l, infos, project)
            if args.issue:
                found = picked(l, info, args.issue, listed, failed)
            elif make.picked_only:
                types = {x["id"]: x["type"] for x in info["columns"]}
                found, more = l.client.open_list(project)
                found = [x for x in found if not passes.linked(l, x["id"]) and (not args.column or types.get(x["column"]) == args.column)]
                listed = [listing(l, info, x) for x in found]
                cut, short = ([project], [f"{project} has more open issues: only the newest are listed."]) if more else ([], [])
                passes.note(l, infos)
                notes = (info.get("notes") or []) + l.client.list_notes()
            else:
                found, cut = open_issues(l, info, args.column or "")
                found = [x for x in found if not passes.linked(l, x["id"])]
                listed = [listing(l, info, x) for x in found]
                short = [f"{name}: only the 500 most recently changed issues were looked at (the planner gives no more)." for name in cut]
            for x in [] if args.dry_run else found:
                try:
                    added.append(passes.make_task(l, i, m, info, x if args.issue else l.client.fetch(x["id"])))
                    strangers += bool(l.rows[i][-1].get("outsider"))
                except PlannerError as e:
                    failed.append(f"{x['key']}: {e}")
    except PlannerError as e:
        raise Fail(str(e))
    head = (f"{len(listed)} open issues of {project} aren't linked." if args.dry_run else
            f"{len(added)} To dos made of {project}'s {len(listed)} {'picked' if args.issue else 'unlinked'} issues; none was started.")
    lines = [head, *(f"  {x['key']} {x['title']}" for x in listed if args.dry_run), *(f"  {why}" for why in failed)]
    if strangers:
        lines.append(f"{strangers} by outsiders: each can't start before you press Read on it in the Plan.")
    lines += short + notes
    if args.dry_run and listed:
        lines.append(f"Bring one in: herdr-task planner import {project} --issue {listed[0]['key'].lstrip('#')}. It becomes a To do in {m['folder']}; none is started."
                     if make.picked_only else f"Without --dry-run, each becomes a To do in {m['folder']}; none is started.")
    say(args, {"project": project, "issues": listed, "added": added, "failed": failed, "cut": cut, "dry_run": bool(args.dry_run),
               **({"notes": notes} if notes else {})}, "\n".join(lines))


def more_of(st, m):
    """What is different about a link's planner, what its project said of itself, and why nothing is written there now."""
    info, make = st["projects"].get(f"{m['service']}:{m['project']}") or {}, config.SERVICES.get(m["service"])
    return {k: v for k, v in (("reads_only", config.reads_only(m) or bool((st["places"].get(f"{m['service']}:{m['project']}") or {}).get("never"))), ("no_cards", not config.makes(m["service"])), ("picks", bool(make and make.picked_only)),
                              ("notes", info.get("notes")), ("stopped", None if config.reads_only(m) else info.get("stopped")), ("untold", m.get("untold"))) if v}


def status_of():
    c, st = config.load(), passes.read_state()
    projects = []
    for m in c["projects"]:
        machine = "" if config.is_here(m["machine"], c) else m["machine"]
        entries = [e for e in st["issues"].values() if (e["folder"], e["machine"], e["project"]) == (m["folder"], machine, m["project"])]
        ops = [o for o in st["outbox"] if (o["folder"], o["machine"], o["project"]) == (m["folder"], machine, m["project"])]
        place = card.place_of(m["service"], m["project"], passes.project_now(c, m["service"], m["project"]))
        projects.append({**{k: m[k] for k in ("service", "project", "folder", "machine", "new_tasks", "review_column", "board")},
                         "visibility": place["visibility"], "linked": len(entries), "hands_off": sorted(e["ref"] for e in entries if e.get("off")),
                         "waiting": sorted(e["ref"] for e in entries if e.get("request")), "outbox": len(ops),
                         "error": next((o["error"] for o in ops if o.get("error")), None), **more_of(st, m)})
    services = {s: st["health"].get(s) or {"ok": None} for s in sorted({m["service"] for m in c["projects"]})}
    return {"runs_here": config.is_link_machine(c), "machine": c.get("machine") or "", "services": services,
            "outbox": len(st["outbox"]), "projects": projects,
            "unnamed": [{"project": m["project"], "folder": m["folder"]} for m in c["unnamed"]]}


def ago(ms):
    if not ms:
        return "never"
    s = max(0, (now() - ms) // 1000)
    return f"{s} s ago" if s < 90 else f"{s // 60} min ago" if s < 5400 else f"{s // 3600} h ago"


def clock(ms):
    """When, on this machine's clock: the time alone for today."""
    t = time.localtime(ms / 1000)
    return time.strftime("%H:%M" if time.strftime("%F", t) == time.strftime("%F") else "%F %H:%M", t)


def shown_folder(folder, machine):
    """A mapped folder as that machine's task lists name it; another machine's is kept as typed."""
    return folder if machine else os.path.realpath(os.path.expanduser(folder))


def page_of(c, service, which, *args):
    """A planner's page for a project, or None where it has no address yet."""
    make, url = config.SERVICES.get(service), (c.get(service) or {}).get("url")
    if not make or (make.needs_url and not url):
        return None
    return getattr(make.pages(url), which)(*args)


def view_of():
    """What the Plan window shows beyond the task lists: each mirrored project (its board's page), its goals, and
    what the link knows of each linked task's issue. Read off the settings and the pass's state: no network."""
    c, st = config.load(), passes.read_state()
    if not c["projects"]:
        return {"configured": False}
    projects, goals, issues = [], [], {}
    for m in c["projects"]:
        machine = "" if config.is_here(m["machine"], c) else m["machine"]
        folder, key = shown_folder(m["folder"], machine), f"{m['service']}:{m['project']}"
        info = st["projects"].get(key)
        name = (info or {}).get("name") or m["project"]
        board = None
        if info:
            board = page_of(c, m["service"], "board", info)
        projects.append({"service": m["service"], "project": m["project"], "name": name, "folder": folder, "machine": machine,
                         "board": board, **more_of(st, m)})
        for g in (st["goals"].get(key) or {}).get("list") or []:
            page = page_of(c, m["service"], "group_url", info, g["id"]) if info and g.get("id") else None
            goals.append({**g, "url": page, "service": m["service"], "project": m["project"], "folder": folder, "machine": machine})
    for e in st["issues"].values():
        issues[f"{e['machine']}:{shown_folder(e['folder'], e['machine'])}:{e['ref']}"] = {**(e.get("info") or {}), "goal": e.get("snap_goal") or None,
                                                                                                **({"gone": e["gone"]} if e.get("gone") else {})}
    services = sorted({p["service"] for p in c["projects"]})
    health = [st["health"].get(s) or {"ok": None} for s in services]
    worst = next((h for h in health if h.get("ok") is False), health[0])
    return {"configured": True, "runs_here": config.is_link_machine(c), "machine": c.get("machine") or "", "here": c["here"],
            "root": next(((c.get(s) or {}).get("url") for s in services if (c.get(s) or {}).get("url")), None),
            "health": {"ok": worst.get("ok"), "error": worst.get("error"), "last_sync": worst.get("last_sync"), **({"since": worst["since"]} if worst.get("since") else {})},
            "outbox": len(st["outbox"]), "projects": projects, "goals": goals, "issues": issues}


def lets_write(m):
    return f"herdr-task planner project add {m['service']} {m['project']} --board requests"


def status_text(d):
    unnamed = [unnamed_words(m) for m in d["unnamed"]]
    if not d["projects"]:
        return "\n".join(unnamed or [f"No planner is linked. To link one (planners: {config.names()}):\n"
                                     "  herdr-task planner connect <planner> --url https://host\n"
                                     "  herdr-task planner project add <planner> <key> --folder <repo>"])
    lines = [] if d["runs_here"] else [f"The link runs on {d['machine'] or 'the hub'}, not here: what is below is what this machine knows."]
    for name, h in d["services"].items():
        state = "not run yet" if h.get("ok") is None else "ok" if h["ok"] else f"failing{f' since ' + clock(h['since']) if h.get('since') else ''}: {h.get('error')}"
        lines.append(f"{name}: {state} · last sync {ago(h.get('last_sync'))}")
        lines += [f"  {key}: not added as a task: {f['error']}" for key, f in (h.get("failed") or {}).items()]
        lines += [f"  {where}: its tasks can't be read: {why}" for where, why in (h.get("unread") or {}).items()]
    lines.append(f"outbox: {d['outbox']} waiting")
    for p in d["projects"]:
        where = f"{p['machine']}:{p['folder']}" if p["machine"] else p["folder"]
        extra = "".join([f", {p['outbox']} waiting" if p["outbox"] else "",
                         f", hands off: {', '.join(p['hands_off'])}" if p["hands_off"] else "",
                         f", asked of you: {', '.join(p['waiting'])}" if p["waiting"] else "",
                         ", board read-only" if p["board"] == "readonly" else "",
                         ", Skepr only reads it" if p.get("reads_only") else "",
                         "" if p["visibility"] == "private" else ", anyone can read it" if p["visibility"] == "public" else ", who can read it isn't known",
                         "" if not p["new_tasks"] else ", new tasks go to the plan" if p["visibility"] == "private" else
                         ", new tasks stay here (each one's words are yours to confirm)"])
        lines.append(f"{p['service']} {p['project']} → {where}: {p['linked']} linked{extra}" + (f" ({p['error']})" if p["error"] else ""))
        lines += [f"  {x}" for x in p.get("notes") or []]
        if p.get("stopped"):
            lines.append(f"  {p['stopped']}")
        if p.get("untold"):
            lines.append(f"  It was linked when Skepr only read. To let Skepr set the status of its issues: {lets_write(p)}")
    return "\n".join(lines + unnamed)


def cmd_planner(args):
    config.name_links()
    what = args.what or "status"
    if what == "status":
        d = status_of()
        say(args, d, status_text(d))
    elif what == "view":
        d = view_of()
        say(args, d, f"{len(d.get('projects') or [])} mirrored projects, {len(d.get('goals') or [])} goals.")
    elif what == "connect":
        connect(args)
    elif what == "machine":
        config.write(lambda c: c.update(machine=args.name))
        say(args, {"machine": args.name}, f"The link runs on {args.name or 'the hub'}.")
    elif what == "project":
        project(args)
    elif what == "check":
        check(args)
    elif what == "link":
        link(args)
    elif what == "import":
        import_(args)
    elif what == "sync":
        report = {}
        passes.planner_pass(report, force=True)
        d = status_of()
        r = report.get("planner") or {}
        did = [f"added: {', '.join(r['added'])}"] if r.get("added") else []
        did += [f"{where}: {why}" for where, why in (r.get("errors") or {}).items()]
        say(args, {**d, "report": r}, "\n".join([status_text(d), *did]))


def connect(args):
    named_planner(args.service, "herdr-task planner connect <planner> --url https://host")
    make = config.SERVICES[args.service]
    if make.needs_url and not args.url:
        raise Fail(f"{args.service} needs its server's address: herdr-task planner connect {args.service} --url https://host")
    root = config.check_url(args.url) if args.url else ""
    new = {**({"url": root} if root else {}), **({} if args.me is None else {"me": args.me})}
    config.write(lambda c: c.update({args.service: {**(c.get(args.service) or {}), **new}}))
    words = [f"{args.service}: {root or 'connected'}."]
    if make.unfinished:
        words.append(f"It isn't finished: Skepr sets an issue's status and writes nothing else. Next: herdr-task planner project add {args.service} <key> --folder <repo>")
    if make.secrets:
        count = {1: "its secret", 2: "its two secrets"}.get(len(make.secrets), "its secrets")
        words = [f"{words[0]} Store {count} on the machine that runs the link (each is typed at its prompt):",
                 config.how_to_store(args.service), f"{make.secrets_note}Then: herdr-task planner check"]
    say(args, {"url": root}, "\n".join(words))


def project(args):
    how = f"herdr-task planner project {args.do} <planner> <key>" + (" --folder <repo>" if args.do == "add" else "")
    named_planner(args.service, how)
    here = config.load()
    make, was = config.SERVICES[args.service], None
    if args.board == "never" and not make.code_host:
        raise Fail(f"{args.service} can't be linked without writing to it: taking a card handed over there answers it. To only have moves put back: "
                   "--board readonly. Nothing was changed.")
    if make.code_host:
        was, args.key, info = read_first(args, here, make)
    if args.do == "add" and args.new_tasks:
        place = card.place_of(args.service, args.key, passes.project_now(here, args.service, args.key, ask="always"))
        if not card.is_private(place):
            raise Fail(f"--new-tasks can't be on here. {card.who_reads(place)} There each new card waits until the person has read "
                       "its exact words: \"Add to plan\" in the Plan, task by task. Nothing was changed.")

    def change(c):
        # a link that names no planner is replaced, or removed, by its key
        keep = [p for p in c.get("projects") or [] if not (p.get("service") in (args.service, None, "") and p.get("project") in (args.key, was or args.key))]
        if args.do == "remove":
            if len(keep) == len(c.get("projects") or []):
                raise Fail(f"{args.key} isn't mirrored.")
            c["projects"] = keep
            return
        old = next((p for p in c.get("projects") or [] if p not in keep), {})
        m = {"service": args.service, "project": args.key, "folder": old.get("folder"), "machine": old.get("machine", ""),
             "new_tasks": old.get("new_tasks", False), "review_column": old.get("review_column", ""),
             "board": old.get("board", ""), **({"told": old["told"]} if old.get("told") else {})}
        for k in ("machine", "new_tasks", "review_column", "board"):
            if getattr(args, k) is not None:
                m[k] = getattr(args, k)
        if args.folder:  # another machine's path is kept as typed: only that machine can look at it
            m["folder"] = args.folder if m["machine"] and not config.is_here(m["machine"], here) else locate(args.folder)["folder"]
        if not m["folder"]:
            raise Fail("Which repo takes its tasks? --folder <path>")
        if make.code_host:
            write_word(args, m, info, not old)
        else:
            m["board"] = "" if m["board"] == "requests" else m["board"]
        other = next((p for p in keep if p.get("service") and p.get("machine", "") == m["machine"] and same_folder(p["folder"], m["folder"])
                      and not (make.makes and config.makes(p["service"]))), None)
        if other:
            raise Fail(f"{m['folder']} is linked to {other['project']} ({other['service']}) already, and a folder has one plan. Nothing was changed. "
                       f"To change it: herdr-task planner project remove {other['service']} {other['project']}, then this again.")
        c["projects"] = keep + [m]

    with passes.pass_lock(True) if make.code_host else contextlib.nullcontext():
        config.write(change)
        moved = passes.renamed(args.service, args.key, was, info, args.do == "remove") if make.code_host else []
    if args.do == "add":
        from ..scheduler import ensure_scheduler
        try:
            ensure_scheduler(quiet=True)
        except Exception:
            pass
    say(args, status_of(), f"{args.key} is {'no longer mirrored' if args.do == 'remove' else 'mirrored'}."
        + ("" if not make.code_host or args.do == "remove" else linked_words(args, info))
        + "".join(f"\n{x}" for x in moved + ((info or {}).get("notes") or [] if make.code_host else [])))


def write_word(args, m, info, new):
    """What the person says of writing to a repository by linking it: its issues' status is set, unless they said never or
    their login may not. Said anew only where this link is new or names --board: one from when Skepr only read stays so,
    also when it follows a renamed repository."""
    why = (info or {}).get("why_not") if (info or {}).get("may_write") is False else None
    if why and args.board in ("requests", "readonly"):
        raise Fail(f"{why} Nothing was changed.")
    if m["board"] == "never":
        return  # also one said earlier: only --board takes it back
    if why and new:
        m["board"] = "never"
    elif new or args.board:
        m["board"] = "readonly" if m["board"] == "readonly" else "requests"
        vis = (info or {}).get("visibility")
        m["told"] = {"at": now(), "as": vis if vis in ("private", "public") else None}


def linked_words(args, info):
    """What the link does now, said to the person who made it."""
    m = next((x for x in config.load()["projects"] if x["service"] == args.service and x["project"] == args.key), {})
    site, why = config.label(args.service), (info or {}).get("why_not")
    picks = ' Issues come in as you pick them: "Bring in issues…" in the Plan.'
    if config.reads_only(m):
        return f" Skepr only reads it: nothing is written to {site}." + (f" {why}" if why else "") + \
            (f" To let it set the status of its issues{' once that changed' if why else ''}: {lets_write(m)}") + picks
    seen = (info or {}).get("visibility")
    who = {"public": " Anyone can read it.", "private": " Only people let in can read it."}.get(seen, "")
    return f" Skepr sets the status of its linked issues on {site} as their tasks move, and writes nothing else.{who} To never write there: --board never." + picks


def same_folder(a, b):
    real = lambda p: os.path.realpath(os.path.expanduser(p))
    return real(a) == real(b)


def read_first(args, c, make):
    """A project of a planner Skepr only reads, before it is linked: (the key it was linked by, when this is the same one under a
    new name, else None; its key as the planner writes it; what it says of itself). Every reason it can't be read is
    said now, and then nothing is changed. On a machine that doesn't run the link nobody can look: the link says it."""
    try:
        key = make.clean_key(args.key)
        mine = [p for p in c["projects"] if p["service"] == args.service]
        linked = next((p["project"] for p in mine if config.same_project(args.service, p["project"], key)), None)
        if args.do == "remove":
            return None, linked or key, None
        if args.new_tasks:
            raise Fail(makes_none({"service": args.service, "project": key}))
        if not config.is_link_machine(c):
            return None, linked or key, None
        st = passes.read_state()
        client = config.open_planner(args.service, c)
        kept = st["kept"].get(args.service) or {}
        # one not linked now is looked at as if for the first time: whatever had its name before doesn't count
        client.resume(kept if linked else {k: v for k, v in kept.items() if k != "repos"}, True)
        info = client.project(key)
    except PlannerError as e:
        raise Fail(f"{e} Nothing was changed.")
    old = next((p["project"] for p in mine if (st["projects"].get(f"{args.service}:{p['project']}") or {}).get("id") == info["id"]), None)
    return old if old and old != info["key"] else None, info["key"], info


def check(args):
    """Asks the server for each mapped project, its marks and its columns: nothing is written or claimed."""
    c = config.load()
    if not c["projects"]:
        raise Fail(none_mirrored(c))
    out, lines = [], []
    for m in c["projects"]:
        row = {"service": m["service"], "project": m["project"]}
        try:
            client = config.open_planner(m["service"], c)
            info = client.project(m["project"])
            mark = client.marks([info["id"]])[info["id"]]
            queue = "queue" in client.can
            row.update(ok=True, columns={p: column_for(info, p, m["review_column"]) is not None for p in ("working", "review", "done")})
            names = {col["id"]: col["name"] for col in info["columns"]}
            where = ", ".join(f"{p} → {names.get(column_for(info, p, m['review_column']), 'NO COLUMN')}" for p in ("working", "review", "done"))
            offers = f" Offer mark: {mark[1]}" + (" (nothing yet, or this key may not read it: offers are then asked for every 60 s)"
                                                  if mark[1] == "0" else "")
            lines.append(f"{m['project']}: reached. {where}.{offers if queue else ''}")
        except PlannerError as e:
            row.update(ok=False, error=str(e))
            lines.append(f"{m['project']}: {e}")
        out.append(row)
    say(args, out, "\n".join(lines))
