"""herdr-task restore-list: brings a task list, or its archive (archive_file.py), back from its copies (copies.py)."""

import json
import os
import re
import time

from . import archive_file, copies
from . import store as lists
from .base import Fail, git, hc_json
from .output import say


def known_names():
    good, problems = copies.scan(lists.STORE)
    return [(p, "ok") for p in good] + [(p, s) for p, s in problems if not archive_file.is_archive(p)]


def data_of(path, state):
    return copies.look(path)[1] if state == "ok" else copies.last_copy_data(path)


def find(name):
    """A list by its file name (with or without .json), its task id prefix, or its project's folder."""
    rows = known_names()
    want = os.path.basename(name) if name.endswith(".json") else name + ".json"
    hits = [r for r in rows if os.path.basename(r[0]) == want]
    if not hits:
        folder = os.path.realpath(os.path.expanduser(name))
        hits = [(p, s) for p, s in rows
                if str((data_of(p, s) or {}).get("prefix") or "").upper() == name.upper()
                or (os.sep in name and (data_of(p, s) or {}).get("folder") == folder)]
    if len(hits) != 1:
        raise Fail((f"{name!r} names several task lists" if hits else f"No task list {name!r}")
                   + ": herdr-task restore-list shows them.")
    return hits[0]


def stamp(copy):
    """A copy's name: the time it was taken, UTC. What --copy takes."""
    return os.path.basename(copy)[:-len(".json.gz")]


def copy_rows(path):
    out = []
    for c in reversed(copies.copies_of(path)):
        raw = copies.read_copy(c)
        out.append({"copy": stamp(c), "tasks": len(json.loads(raw)["tasks"]) if raw else None})
    return out


def copy_lines(rows):
    return "".join(f"\n    {r['copy']}  " + ("broken" if r["tasks"] is None else f"{r['tasks']} tasks") for r in rows)


def ids_in(text):
    """The highest task id a list file's text shows as used. Only tasks' own: a task holds other ids (a pull request
    comment's, in the billions). A cut file still has its "next" near the top and whole tasks as Store.new writes them."""
    try:
        d = json.loads(text)
        ids, nexts = [t.get("id") for t in d["tasks"]], [d.get("next")]
    except (ValueError, TypeError, KeyError, AttributeError):
        ids = [int(x) for x in re.findall(r'"id":\s*(\d+),\s*"title":', text)]
        nexts = [int(x) for x in re.findall(r'"next":\s*(\d+)', text)[:1]]
    return max([0] + [x for x in ids if isinstance(x, int)] + [x - 1 for x in nexts if isinstance(x, int)])


def highest_id(path, data):
    """The highest task id of this list that anything still names, beyond the copy put back (ids handed out since it
    was taken must not be handed out again): the list's files as they are or were set aside (a cut one keeps its
    "next" near the top), its archive and what was set aside of that, the setup logs, its agents' labels and its task
    branches."""
    name = os.path.basename(path)
    slug, folder = name[:-5], os.path.dirname(path)
    top = 0
    for n in os.listdir(folder):
        if n == name or n.startswith((name + ".damaged-", name + ".replaced-", name + archive_file.SUFFIX)) and not n.endswith(".tmp"):
            try:
                with open(os.path.join(folder, n), "rb") as f:
                    text = f.read().decode("utf-8", "replace")
            except OSError:
                continue
            top = max(top, ids_in(text))
    named = []
    try:
        named += [n[len(slug) + 1:-4] for n in os.listdir(os.path.join(folder, ".setup"))
                  if n.startswith(slug + "-") and n.endswith(".log")]
    except OSError:
        pass
    try:
        for t in (hc_json("ls", "--all") or {}).get("terminals") or []:
            key = str((t.get("labels") or {}).get("herdr.task") or "")
            if key.startswith(slug + "#"):
                named.append(key[len(slug) + 1:])
    except (Fail, OSError):
        pass    # no hc here: the rest still says
    if data.get("kind") == "repo" and os.path.isdir(data.get("folder") or ""):
        ok, out, _ = git(data["folder"], "for-each-ref", "--format=%(refname:short)", "refs/heads/task")
        named += re.findall(r"(?m)^task/(\d+)-", out) if ok else []
    return max([top] + [int(x) for x in named if x.isdigit()])


def show_all(args):
    out = []
    for path, state in known_names():
        data = data_of(path, state) or {}
        rows = copy_rows(path)
        out.append({"list": os.path.basename(path)[:-5], "state": state, "folder": data.get("folder"),
                    "prefix": data.get("prefix"), "tasks": len(data.get("tasks") or []), "copies": rows})
        at = archive_file.path_of(path)
        bad = copies.archive_problem(path, data) if state == "ok" else copies.look(at)[0]
        if os.path.exists(at) or bad == "lost" or copies.copies_of(at):
            out[-1]["archive"] = {"state": bad or "ok", "tasks": archive_file.count(data), "copies": copy_rows(at)}
    text = "\n".join(f"{r['list']}  {r['state']}  {r['prefix'] or ''}  {len(r['copies'])} copies" + copy_lines(r["copies"])
                     + (f"\n  its archive  {r['archive']['state']}  {len(r['archive']['copies'])} copies" + copy_lines(r["archive"]["copies"])
                        if r.get("archive") else "") for r in out)
    say(args, {"lists": out}, text + "\nCopy times are UTC. restore-list <list> [--copy <time>] [--replace] brings one back; with --archive, "
        "its archived tasks." if out else "No task lists.")


def forget_archive(path):
    """The archive of the list at `path` and its copies set aside, so that nothing asks for them any more."""
    at = archive_file.path_of(path)
    if os.path.exists(at):
        os.rename(at, copies.aside_name(at, "forgotten"))
    if os.path.isdir(copies.copy_dir(at)):
        os.rename(copies.copy_dir(at), copies.aside_name(copies.copy_dir(at), "forgotten"))


def left_out(path, back, pick, current):
    """What an older copy (`back`, taken as `pick`) of the list or archive at `path` would lose, being in neither file then:
    the archived tasks that changed files since it was taken. The newest copies lack none (Store.save() takes one of both
    files each time a task changes files). Only what this file last held, as put aside (`current`, if it can be read) or in its
    newest copy: a removed task never comes back by this, and none comes back but archived, so nothing starts."""
    archive = archive_file.is_archive(path)
    other = archive_file.list_of(path) if archive else archive_file.path_of(path)
    tasks = lambda d: d["tasks"] if copies.is_task_list(d) else []
    newest = lambda cs: next((json.loads(raw) for raw in map(copies.read_copy, reversed(cs)) if raw is not None), None)
    have = {t.get("id") for t in tasks(back) + tasks(copies.look(other)[1])}
    last = tasks(current) or tasks(newest([c for c in copies.copies_of(path) if stamp(c) > stamp(pick)]))
    if archive:
        return [t for t in last if t.get("id") not in have and archive_file.put_away(t)]
    # brought back since: as the archive of that time has it, the one the list names (else by the time)
    rev, lasting = archive_file.mark(back).get("rev"), {t.get("id") for t in last}
    named = [c for c in copies.copies_of(other) if rev and (json.loads(copies.read_copy(c) or b"{}")).get("rev") == rev]
    then = newest(named or [c for c in copies.copies_of(other) if stamp(c) <= stamp(pick)])
    return [t for t in tasks(then) if t.get("id") not in have and t.get("id") in lasting]


def cmd_restore_list(args):
    if not args.list:
        return show_all(args)
    own, _ = find(args.list)
    path = archive_file.path_of(own) if args.archive else own
    name = os.path.basename(path)
    lock = lists.lock_list(own)
    try:
        state, data = copies.look(path)
        if args.forget:
            if state == "ok":
                raise Fail(f"{path} is a good {'archive' if args.archive else 'list'}: --forget only drops one that is gone.")
            if args.archive:
                forget_archive(own)
                left = lists.read_list(own)
                if left and left.pop("archive", None):     # its list no longer names it
                    copies.write_whole(own, (json.dumps(left, separators=(",", ":")) + "\n").encode())
                return say(args, {"forgotten": name}, f"Forgot {name}: what is left of it is kept beside the lists.")
            if state != "missing":
                copies.set_aside(path)
            if os.path.isdir(copies.copy_dir(path)):
                os.rename(copies.copy_dir(path), copies.aside_name(copies.copy_dir(path), "forgotten"))
            forget_archive(path)
            return say(args, {"forgotten": name}, f"Forgot {name}: its folder starts an empty list. Its copies are kept beside the others.")
        have = copies.copies_of(path)
        if args.copy:
            wanted = args.copy.strip().replace(" ", "T").replace(":", "-")    # "2026-12-22 09:15" as well
            have = [c for c in have if stamp(c).startswith(wanted)]
        pick = next((c for c in reversed(have) if copies.read_copy(c) is not None), None)
        if not pick:
            raise Fail(f"No {'such ' if args.copy else ''}good copy of {name}. Its copies (UTC):{copy_lines(copy_rows(path))}")
        raw = copies.read_copy(pick)
        back = json.loads(raw)
        if state == "ok" and not args.replace:
            raise Fail(f"{name} is a good list ({len(data['tasks'])} tasks): nothing changed. To put the copy of "
                       f"{stamp(pick)} UTC ({len(back['tasks'])} tasks) in its place, add --replace (today's list is "
                       f"kept beside it). Copies (UTC):{copy_lines(copy_rows(path))}")
        if state == "unreadable":
            raise Fail(f"{path} can't be opened (permission): fix that first.")
        along = left_out(path, back, pick, data)
        following = None if args.archive else max(back.get("next", 1), highest_id(path, back) + 1)
        if along or (following and following != back.get("next", 1)):
            back["tasks"] = sorted(back["tasks"] + along, key=lambda t: t["id"])
            if following:
                back["next"] = following
            raw = (archive_file.dump(archive_file.new_rev(), back, back["tasks"]) if args.archive
                   else (json.dumps(back, separators=(",", ":")) + "\n").encode())
        kept = None
        if state == "ok":
            kept = copies.keep_beside(path, "replaced")    # the list stays until the copy is written over it
        elif state != "missing":
            kept = copies.set_aside(path)
        copies.write_whole(path, raw, 0o600)
    finally:
        lock.close()
    say(args, {"restored": path, "copy": pick, "kept": kept, "along": [t["id"] for t in along]},
        f"Restored {path} from the copy of {stamp(pick)} UTC ({len(back['tasks'])} tasks)" + (f"; its next task is {following}." if following else ".")
        + (f" Archived or brought back since that copy, and brought along: {', '.join(str(t['id']) for t in along)}." if along else "")
        + (f" What was there is kept as {kept}." if kept else ""))
