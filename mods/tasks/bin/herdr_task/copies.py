"""SF-136: a damaged or lost task list is seen at once and can be brought back.

A list that is not there and a list that is there but can't be read are different things. A list that had copies and is
gone is "lost", not new. Nothing here or in store.py writes over a list it couldn't read: it is set aside first.

Copies: beside the lists, in .copies/<list file>/<UTC time>.json.gz, the last COPY_KEEP, readable by the person only
(folder 0700, files 0600): they hold every task's full text, and never leave this machine. A copy is taken only when the
list changed and the newest one is at least COPY_EVERY_MS old: lists are written several times a minute, so copying
each write would keep only the last few minutes. An hour apart, 20 copies reach back 20 hours of changes (days, with
nights and quiet hours, which add none), and at most the last hour is missing from the newest."""

import calendar
import errno
import gzip
import json
import os
import re
import time
import zlib

from . import archive_file
from .base import Fail, now

COPY_KEEP = 20
COPY_EVERY_MS = 60 * 60000
TMP_OLD = 3600          # seconds a half-written file is left alone
# herdr-task's own files beside the lists, by name: never a task list, damaged or not. core/tasklists.js has the same
# names (a test holds them together, and that every such file herdr-task writes is here).
OWN = {".assistant-settings.json", ".autopilot.json", ".feedback.json", ".found.json", ".held.json", ".home.json", ".leads.json",
       ".machines.json", ".memory-guard.json", ".news-loop.json", ".news.json", ".newslog.json", ".planner-places.json", ".planner.json",
       ".reach.json", ".reactions.json", ".retries.json", ".roles.json", ".scheduler.json", ".seen.json", ".stats-artifact.json",
       ".unsure.json"}
# What a writer of ours leaves behind when it dies half way: <file>.<its pid>.tmp
LEFTOVER = re.compile(r"^.+\.(?:json|json\.gz|jsonl|state|json\.archive)\.(\d+)\.tmp$")
STAMP = "%Y-%m-%dT%H-%M-%SZ"


class Damaged(Fail):
    """A list that is damaged, lost or unreadable: nothing is written over it."""


def is_task_list(d):
    """THE rule for what in STORE is a folder's task list: a JSON object with a string "folder"
    and a list "tasks". Everything else there (herdr-task's own .news.json, .seen.json, ...; some
    are lists) is skipped. A list's slug can start with a dot (~/.config/x: .config-x.json), so
    names can't tell them apart. The panels' copy of this rule: lib/tasklists.js."""
    return isinstance(d, dict) and isinstance(d.get("folder"), str) and isinstance(d.get("tasks"), list)


def copy_dir(path):
    return os.path.join(os.path.dirname(path), ".copies", os.path.basename(path))


def copies_of(path):
    """A list's copies, oldest first."""
    try:
        return [os.path.join(copy_dir(path), n) for n in sorted(os.listdir(copy_dir(path))) if n.endswith(".json.gz")]
    except OSError:
        return []


def had_list(path):
    """Whether there was a list here: it has a copy folder (made with its first copy, or when it was set aside), or an
    archive beside it (SF-172)."""
    return os.path.isdir(copy_dir(path)) or (not archive_file.is_archive(path) and os.path.exists(archive_file.path_of(path)))


def look(path):
    """(state, data): "missing"; "unreadable" (there, but not to be opened); "damaged" (empty, or not JSON);
    "other" (JSON, but not a task list); "ok"."""
    try:
        with open(path, "rb") as f:
            raw = f.read()
    except FileNotFoundError:
        return "missing", None
    except OSError:
        return "unreadable", None
    try:
        data = json.loads(raw)
    except ValueError:
        return "damaged", None
    return ("ok" if is_task_list(data) else "other"), data


def read_copy(copy):
    """A copy's bytes, or None when it isn't a whole task list."""
    try:
        with gzip.open(copy, "rb") as f:
            raw = f.read()
        return raw if is_task_list(json.loads(raw)) else None
    except (OSError, ValueError, EOFError, zlib.error):
        return None


def last_copy_data(path):
    for c in reversed(copies_of(path)):
        raw = read_copy(c)
        if raw is not None:
            return json.loads(raw)
    # no copy, but its archive says whose it is
    return None if archive_file.is_archive(path) else look(archive_file.path_of(path))[1]


def problems_of(path):
    """(state, problems) of one list: [(path, "damaged" | "unreadable" | "lost")] when it is or should be a list, and
    the same of its archive (SF-172), under the archive's path."""
    state, data = look(path)
    if state in ("damaged", "unreadable"):
        return state, [(path, state)]
    if state != "ok":
        return state, [(path, "lost" if state == "missing" else "damaged")] if had_list(path) else []
    bad = archive_problem(path, data)
    return state, [(archive_file.path_of(path), bad)] if bad else []


def archive_problem(path, data):
    """What is wrong with the archive of the list at `path` (its data given): "damaged", "unreadable", "lost" or None.
    Its first line and size say it is whole; only when they don't is it read."""
    if archive_file.same(path, data):
        return None
    state, _ = look(archive_file.path_of(path))
    return {"ok": None, "missing": "lost", "other": "damaged"}.get(state, state)


FOUND = {}      # store folder -> the problems its last scan found (a tick says them without reading every list again)


def list_names(store):
    """The file names of the lists that are or were in `store`: there now, or only an archive or copies of one left."""
    try:
        files = os.listdir(store)
    except OSError:
        return set()
    try:
        files += os.listdir(os.path.join(store, ".copies"))
    except OSError:
        pass
    return {n for n in map(archive_file.list_of, files) if n.endswith(".json") and n not in OWN}


def scan(store):
    """(task list paths, problems): every list in `store`, and [(path, "damaged" | "unreadable" | "lost")] of those
    that were or should be one."""
    good, problems = [], []
    for name in sorted(list_names(store)):
        path = os.path.join(store, name)
        state, bad = problems_of(path)
        if state == "ok":
            good.append(path)
        problems += bad
    FOUND[store] = problems
    return good, problems


def set_aside_files(path):
    head = os.path.basename(path) + ".damaged-"
    try:
        return [os.path.join(os.path.dirname(path), n) for n in sorted(os.listdir(os.path.dirname(path))) if n.startswith(head)]
    except OSError:
        return []


def describe(path, state):
    """What is wrong with a list or an archive, for a person: its project (from a copy) and file, and how to bring it back."""
    archive = archive_file.is_archive(path)
    data = last_copy_data(path) or (look(archive_file.list_of(path))[1] if archive else None) or {}
    slug = os.path.basename(archive_file.list_of(path))[:-5]
    what = "archive of the task list" if archive else "task list"
    who = f"The {what} for {data.get('name') or slug} ({data.get('folder') or path})" if data else f"The {what} {path}"
    aside = set_aside_files(path)
    if state == "unreadable":
        return f"{who} can't be read: no permission to open {path}. Its tasks don't show, and nothing is written over it."
    if archive:
        gone = "is lost: its file is gone" if state == "lost" else f"is damaged. The file is {path}"
        how = (f"Bring back its last copy: herdr-task restore-list {slug} --archive" if copies_of(path) else
               f"It has no copy: repair the file by hand, or give it up with herdr-task restore-list {slug} --archive --forget")
        return f"{who} {gone}, so its archived tasks don't show; the others work as before. {how}"
    what = "is damaged" if state in ("damaged", "other") else "is lost: its file is gone"
    where = f" The damaged file is kept as {aside[-1]}." if aside else (f" The file is {path}." if state != "lost" else "")
    how = (f"Bring back its last copy: herdr-task restore-list {slug}" if copies_of(path) else
           f"It has no copy: repair the file by hand, or start it empty with herdr-task restore-list {slug} --forget")
    return f"{who} {what}, so its tasks don't show.{where} {how} (file {os.path.basename(path)})"


def aside_name(path, why):
    base = f"{path}.{why}-{time.strftime('%Y%m%dT%H%M%SZ', time.gmtime())}"
    name, n = base, 1
    while os.path.exists(name):
        n += 1
        name = f"{base}-{n}"
    return name


def make_copy_dir(path):
    for d in (os.path.dirname(copy_dir(path)), copy_dir(path)):
        os.makedirs(d, mode=0o700, exist_ok=True)
        os.chmod(d, 0o700)


def set_aside(path, why="damaged"):
    """Moves a list out of the way, never over another: <list>.<why>-<time>, readable by the person only. The list
    then counts as lost until it is restored or forgotten."""
    make_copy_dir(path)
    name = aside_name(path, why)
    os.rename(path, name)
    os.chmod(name, 0o600)
    return name


def keep_beside(path, why):
    """A copy of a list under <list>.<why>-<time>, the list itself left in place."""
    name = aside_name(path, why)
    with open(path, "rb") as f:
        write_whole(name, f.read(), 0o600)
    return name


def why_not_written(e):
    """What kept a file from being written, in words."""
    return {errno.ENOSPC: "the disk is full", errno.EDQUOT: "the disk quota is used up",
            errno.EFBIG: "the file is over this process's size limit (is the disk full?)",
            errno.EROFS: "the disk is read-only", errno.EACCES: "no permission to write there",
            errno.EPERM: "no permission to write there"}.get(e.errno) or e.strerror or str(e)


def write_whole(path, data, mode=0o666):
    """Replaces `path` with `data` in one step, on disk before it replaces (a power cut leaves the old file or the
    new one, never an empty one). A write that fails leaves no half file."""
    tmp = f"{path}.{os.getpid()}.tmp"
    try:
        fd = os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, mode)
        with os.fdopen(fd, "wb") as f:
            f.write(data)
            f.flush()
            os.fsync(f.fileno())
        os.replace(tmp, path)
    except BaseException:
        try:
            os.remove(tmp)
        except OSError:
            pass
        raise


def stamp_ms(copy):
    try:
        return calendar.timegm(time.strptime(os.path.basename(copy)[:-len(".json.gz")], STAMP)) * 1000
    except ValueError:
        return 0


def date_back(path):
    """A copy dated ahead means the clock was set back. It was taken before anything from now on, and after the copies
    not dated ahead: it is dated just after the last of those (else an hour ago), so the newest by name stays the
    newest taken."""
    have = copies_of(path)
    ahead = [c for c in have if stamp_ms(c) > now() + 60000]
    if not ahead:
        return
    before = [stamp_ms(c) for c in have if c not in ahead]
    at = before[-1] if before else now() - COPY_EVERY_MS - 1000 * len(ahead)
    for i, c in enumerate(ahead, 1):
        name = time.strftime(STAMP, time.gmtime(at / 1000 + i)) + ".json.gz"
        os.rename(c, os.path.join(copy_dir(path), name))


def take(path, due=False):
    """Takes a copy of the list (or archive) at `path` when one is due (see above; due: now, whatever the newest's age).
    Cheap when none is: two looks at the disk. Returns what kept a due copy from being written, else None (a copy never
    fails what saved the list)."""
    try:
        date_back(path)
        have = copies_of(path)
        if have and not due and now() - stamp_ms(have[-1]) < COPY_EVERY_MS:
            return None
        with open(path, "rb") as f:
            st = os.fstat(f.fileno())
            if have and os.stat(have[-1]).st_mtime_ns == st.st_mtime_ns:
                return None     # not written since
            raw = f.read()
        if not is_task_list(json.loads(raw)):
            return None
        times = (st.st_atime_ns, st.st_mtime_ns)    # the list's: a copy says which write it holds
        if have and read_copy(have[-1]) == raw:
            os.utime(have[-1], ns=times)
            return None
        make_copy_dir(path)
        # two in one second (due): the later one is named after the newest, never by a dropped one's name (it would go as the oldest)
        at = max(now() / 1000, stamp_ms(have[-1]) / 1000 + 1 if have else 0)
        copy = os.path.join(copy_dir(path), time.strftime(STAMP, time.gmtime(at)) + ".json.gz")
        write_whole(copy, gzip.compress(raw, 1), 0o600)
        os.utime(copy, ns=times)
        for old in copies_of(path)[:-COPY_KEEP]:
            os.remove(old)
    except (ValueError, FileNotFoundError):
        return None
    except OSError as e:
        return f"no copy of {path}: {why_not_written(e)}"
    return None


def alive(pid):
    try:
        os.kill(pid, 0)
    except ProcessLookupError:
        return False
    except OverflowError:
        return False
    except OSError:
        pass
    return True


def clean_leftovers(store):
    """Removes half files a dead writer of ours left, once older than TMP_OLD. Returns their paths."""
    folders = [store, os.path.join(store, ".merge")]
    try:
        folders += [os.path.join(store, ".copies", n) for n in os.listdir(os.path.join(store, ".copies"))]
    except OSError:
        pass
    gone = []
    for folder in folders:
        try:
            names = os.listdir(folder)
        except OSError:
            continue
        for name in names:
            m = LEFTOVER.match(name)
            path = os.path.join(folder, name)
            try:
                if m and time.time() - os.lstat(path).st_mtime > TMP_OLD and not alive(int(m.group(1))):
                    os.remove(path)
                    gone.append(path)
            except OSError:
                pass
    return gone
