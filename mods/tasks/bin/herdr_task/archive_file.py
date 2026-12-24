"""SF-172: a list's archived tasks live in a file of their own beside it, <slug>.json.archive, so that reading and
changing the live ones never costs their weight.

The two files, both written whole and in one step (copies.write_whole), under the list's one lock:

  <slug>.json           the live tasks, and "archive": {rev, n, size}: which archive goes with it, how many tasks it
                        holds and its size in bytes
  <slug>.json.archive   {"rev": ..., then on a new line the folder and "tasks"}: the archived tasks

The rev is a new random word at each write of the archive. A list and an archive that name the same one belong together,
which is told from the archive's first line without reading the rest. When they differ, a write stopped half way or an
older herdr-task put another list there: Store.reconcile() puts the two together again, nothing dropped.

Which file is written first, so that a task is always in at least one of them: a task on its way to the archive is
written there before it leaves the list; one coming back is in the list before it leaves the archive. A reader without
the lock reads the list first, then the archive.

An older herdr-task, window or service reads only *.json: it sees the live tasks, never a second list, and keeps
"archive" as it found it. ONE_FILE beside the lists (herdr-task archive-files --one) keeps everything in one file, for
going back to such a version."""

import json
import os
import re

SUFFIX = ".archive"
ONE_FILE = ".one-file"      # beside the lists: archived tasks stay in the list's own file
REV = re.compile(rb'^\{"rev":"([0-9a-f]+)",')


def path_of(path):
    return path + SUFFIX


def is_archive(path):
    return path.endswith(".json" + SUFFIX)


def list_of(path):
    """The list a path belongs to: itself, or the one its archive is beside."""
    return path[:-len(SUFFIX)] if is_archive(path) else path


def one_file(store):
    return os.path.exists(os.path.join(store, ONE_FILE))


def new_rev():
    return os.urandom(6).hex()


def dump(rev, data, tasks):
    """An archive's bytes, its rev alone on the first line."""
    rest = {"version": 1, **{k: data[k] for k in ("folder", "name", "prefix") if data.get(k)}, "tasks": tasks}
    return ('{"rev":"%s",\n' % rev + json.dumps(rest, separators=(",", ":"))[1:] + "\n").encode()


def mark(data):
    """What a list says of its archive: {rev, n, size}, or {}."""
    m = data.get("archive") if isinstance(data, dict) else None
    return m if isinstance(m, dict) else {}


def count(data):
    n = mark(data).get("n")
    return n if isinstance(n, int) else 0


def same(path, data):
    """Whether the archive on disk is the one this list was saved with (none, and none named, too). Reads its first
    line only."""
    m, at = mark(data), path_of(path)
    try:
        with open(at, "rb") as f:
            hit = REV.match(f.read(64))
            size = os.fstat(f.fileno()).st_size
    except FileNotFoundError:
        return not m
    except OSError:
        return False
    return bool(hit and m) and hit.group(1).decode() == m.get("rev") and size == m.get("size")


def put_away(t):
    """A task for the archive's file: archived, and still done (one back at work is on its way out of it)."""
    return isinstance(t, dict) and bool(t.get("archived")) and t.get("state") == "done"


def ending(t):
    """A Done task whose agents may still have to end (tick's end_done_pass())."""
    return t.get("state") == "done" and (t.get("ended_at") or 0) <= (t.get("done_at") or 1)


def lost_log(t, a):
    """An agent of task t that ended with no log recorded, not looked for yet (tick's lost_logs_pass())."""
    gone = a.get("ended") or (t.get("state") == "done" and (t.get("ended_at") or 0) > (t.get("done_at") or 0))
    return bool(gone and not a.get("log") and not a.get("log_looked"))


def unfinished(t):
    """The tick still has something to do for this archived task: its agents to end, a log to find, its worktree to
    remove (tried again each hour), a start or a retry to settle. Those passes look only in the list's file, so
    it stays there until then."""
    wt = t.get("worktree")
    return bool(ending(t) or t.get("starting") or t.get("ending") or t.get("retry") or any(lost_log(t, a) for a in t.get("agents") or [])
                or (wt and t.get("mode") == "worktree" and (t.get("merged") or t.get("nothing_to_merge")) and os.path.isdir(wt)))


def same_task(a, b):
    """Whether two tasks with one number are one task: made at the same moment."""
    made = lambda t: t.get("created_at") or t.get("created")
    return made(a) == made(b)


def touched(t, now):
    """The last moment (ms) anything on the task says, up to now."""
    times = [v for x in [t, *[a for a in t.get("agents") or [] if isinstance(a, dict)]] for v in x.values()]
    return max([v for v in times if isinstance(v, (int, float)) and not isinstance(v, bool) and 10**12 < v <= now] or [0])
