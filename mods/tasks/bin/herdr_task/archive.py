"""The archive: done tasks set aside after a while."""

import os
import re

from . import archive_file, copies, store
from .base import Fail, hc_json, now
from .settings import settings_for
from .agents import status_word
from .output import say
from .store import archive_tasks, locate, LONG_WAIT, read_list, Store, store_files, skipping


# ---- archive --------------------------------------------------------------------------------
# Done tasks archive themselves after a while (Skepr settings > Tasks > Archive Done after:
# tasks.archive_after, in days; 0 or "off": never). Metadata only: an archived task keeps its
# record, chat and summary, and leaves every list and count (the Tasks panel's Archived row shows
# it, `list --archived` lists it). Its agent at work again (someone wrote to it), or a command that
# puts the task back to work, brings it back; its week then starts again.
# Archived tasks are kept in a file of their own beside the list (SF-172, archive_file.py). A list from before that is
# sorted by the first change to it, or by the next pass here, whichever is sooner.

def archive_after_ms(value):
    """Archive Done after as ms; None when off (0, "off", or not a number of days)."""
    m = re.fullmatch(r"\s*(\d+)(\s*days?)?\s*", "" if value is None or value is False else str(value), re.I)
    days = int(m.group(1)) if m else 0
    return days * 86400000 if days > 0 else None


def unarchive(s, t):
    if t.pop("archived", None) is not None:
        t["unarchived"] = now()
        s.dirty = True


def busy_task_keys():
    """The tasks (herdr.task keys) whose agents work or ask now: only those terminals are looked up."""
    keys = set()
    for k in (hc_json("ls") or {}).get("terminals", []):
        if k.get("state") == "live" and status_word(k) in ("working", "blocked"):
            key = ((hc_json("get", k["address"]) or {}).get("labels") or {}).get("herdr.task")
            if key:
                keys.add(key)
    return keys


class _Folder:
    """Enough of a Store for settings_for(): its folder."""
    def __init__(self, folder):
        self.loc = {"folder": folder}


def archive_pass(report, folder=None):
    """Archives Done tasks past their folder's Archive Done after, and brings back archived ones
    whose agent works again. A list is only opened (locked, written) when one of its tasks changes, or
    when its archived tasks aren't in their own file yet; the archive is read only for an agent at work
    whose task the list doesn't hold."""
    t0, busy, one = now(), None, archive_file.one_file(store.STORE)
    for p in store_files(folder):
        d = read_list(p)
        tasks = (d or {}).get("tasks") or []
        if not d or not os.path.isdir(d.get("folder") or "") or not (
                archive_file.mark(d) or not archive_file.same(p, d) or any(t.get("state") == "done" or t.get("archived") for t in tasks)):
            continue
        ms = archive_after_ms(settings_for(_Folder(d["folder"]))["tasks"].get("archive_after"))
        slug = os.path.basename(p)[:-5]

        def due(t):
            return (ms and t.get("state") == "done" and not t.get("archived") and t.get("done_at")
                    and t0 - max(t["done_at"], t.get("unarchived") or 0) >= ms and f"{slug}#{t['id']}" not in busy)

        def back(t):
            return t.get("archived") and (t.get("state") != "done" or f"{slug}#{t['id']}" in busy)

        if busy is None:
            busy = busy_task_keys()
        # an agent at work whose task isn't in the list: in its archive?
        away = {k for k in busy if k.rpartition("#")[0] == slug} - {f"{slug}#{t.get('id')}" for t in tasks}
        away = {t["id"] for t in archive_tasks(p, d) if f"{slug}#{t.get('id')}" in away} if away else set()
        sort = not copies.archive_problem(p, d) and (
            not archive_file.same(p, d) or (not one and any(archive_file.put_away(t) and not archive_file.unfinished(t) for t in tasks)))
        if not away and not sort and not any(due(t) or back(t) for t in tasks):
            continue
        with skipping(report), Store(locate(d["folder"])) as s:
            for t in s.here + [t for t in map(s.known, sorted(away)) if t]:
                if back(t):
                    unarchive(s, t)
                    report.setdefault("unarchived", []).append(s.ref(t))
                elif due(t):
                    t["archived"] = t0
                    s.dirty = True
                    report.setdefault("archived", []).append(s.ref(t))


def cmd_archive_files(args):
    """Where archived tasks are kept: each list's in a file of its own (the default), or (--one) in the list's file as
    before SF-172, for going back to an older version."""
    at = os.path.join(store.STORE, archive_file.ONE_FILE)
    if args.one and args.own:
        raise Fail("--one or --own, not both.")
    moved, wrong = {}, []
    if args.one or args.own:
        # the mark first: from here on no other herdr-task sorts a list the old way round
        if args.one:
            os.makedirs(store.STORE, exist_ok=True)
            with open(at, "a"):
                pass
        elif os.path.exists(at):
            os.remove(at)
        good, bad = copies.scan(store.STORE)
        # a list that isn't there to be changed is not done either, and said
        wrong += [copies.describe(p, state) for p, state in bad if not archive_file.is_archive(p)]
        for p in good:
            s = Store(at_path(p), wait=LONG_WAIT)
            s.slug, s.path = os.path.basename(p)[:-5], p    # this one, also when its folder has a second list
            try:
                with s:
                    moved[p] = s.join() if args.one else len(s.to_move())
            except Fail as e:
                wrong.append(str(e))
    one = archive_file.one_file(store.STORE)
    rows = [{"list": os.path.basename(p)[:-5], "archived": archive_file.count(d) + sum(1 for t in d["tasks"] if t.get("archived")),
             "own_file": os.path.exists(archive_file.path_of(p)), "moved": moved.get(p, 0)}
            for p in store_files() for d in [read_list(p)]]
    say(args, {"one_file": one, "lists": rows},
        ("Archived tasks stay in each list's own file; herdr-task archive-files --own gives them their own again." if one
         else "Archived tasks are in a file of their own beside each list (<list>.json.archive).")
        + "".join(f"\n  {r['list']}: {r['archived']} archived" + (f", {r['moved']} moved" if r["moved"] else "") for r in rows))
    if wrong:
        raise Fail("Not done for every list; run it again once this is right:\n" + "\n".join(wrong))


def at_path(p):
    """The place of the list at `p`, as locate() gives it for its folder, for a list whose folder may be gone."""
    d = read_list(p)
    return {"folder": d["folder"], "kind": d.get("kind") or "folder", "name": d.get("name") or os.path.basename(d["folder"]), "common": None}
