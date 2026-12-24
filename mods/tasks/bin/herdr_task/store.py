"""Where a folder's tasks live (~/.herdr/tasks/<slug>.json) and the locked Store that edits them."""

import errno
import fcntl
import hashlib
import itertools
import json
import os
import re
import sys
import time
from contextlib import contextmanager

from .base import Fail, git, hc_json, HOME, LEGACY, MAX_RUNNING, now, run, STORE, TimedOut, title_line, waited, with_title_text
from .settings import settings_for
from .agents import agent_running
from .sessions import session_of
from .launch import retag_tabs
from .copies import Damaged, is_task_list
from . import copies


# ---- where a folder's tasks live ------------------------------------------------------------

def locate(path):
    """The task folder for a path: {folder, kind: repo|folder, name, common}."""
    path = os.path.realpath(os.path.expanduser(path or os.getcwd()))
    if not os.path.isdir(path):
        raise Fail(f"No such folder: {path}")
    ok, out, _ = git(path, "rev-parse", "--path-format=absolute", "--git-common-dir", "--show-toplevel")
    lines = out.split("\n") if ok else []
    if len(lines) == 2:
        common, top = lines
        main = common[:-5] if common.endswith("/.git") else top
        return {"folder": main, "kind": "repo", "name": os.path.basename(main) or "/", "common": common}
    name = "~" if path == HOME else (os.path.basename(path) or "/")
    return {"folder": path, "kind": "folder", "name": name, "common": None}


def bare_by_mistake(path):
    """#1052: a repo whose .git/config says core.bare = true though its files are checked out (a .git
    folder with work beside it): git then sees no work tree, so to herdr-task it looked like a plain
    folder and tasks quietly worked in it, Worktrees on or not. Returns what to say, else None."""
    ok, out, _ = git(path, "rev-parse", "--is-bare-repository", "--path-format=absolute", "--git-dir")
    lines = out.split("\n") if ok else []
    if len(lines) != 2 or lines[0] != "true" or os.path.basename(lines[1]) != ".git":
        return None
    folder = os.path.dirname(lines[1])
    return (f"{folder} is a git repo, but its .git/config says core.bare = true, so git sees no work tree here and "
            f"tasks would quietly skip their worktrees. If its files belong there, run: git -C {folder} config core.bare false")


def slug_of(folder):
    # Folders in home drop the home part: ~/dev/app -> dev-app, ~ -> home.
    rel = os.path.relpath(folder, HOME) if folder == HOME or folder.startswith(HOME + "/") else folder
    s = re.sub(r"[^A-Za-z0-9._-]+", "-", "home" if rel == "." else rel.strip("/")).strip("-")
    return s or "root"


# ---- a repo's stable id (SHEP-141) ------------------------------------------------------------
# A repo's tasks are kept by its folder's name (the slug), so renaming or moving the folder would lose them. Each
# repo gets an id of its own in its .git/config (`git config --local shepherdr.id`: never committed, shared by its
# worktrees, moved with it), recorded in its task list as "project_id": a folder with no list of its own finds the
# list whose repo it is, when the repo left that list's folder, and goes on with it (same file and slug, so its tasks'
# keys stay); from then on the list is found by the folder kept inside it (lists_of).

ID_KEY = "shepherdr.id"


def project_id(folder, make=False):
    """The repo's id (None outside git); make: give it one when it has none."""
    # read from its .git/config as git wrote it: looked at on every use, so without starting git where it can
    try:
        with open(os.path.join(folder, ".git", "config"), errors="replace") as f:
            m = re.search(r'(?m)^\[' + ID_KEY.split(".")[0] + r'\][ \t]*\n(?:[ \t]+[^\n]*\n)*?[ \t]+id = ([^\s#;"]+)', f.read())
        if m:
            return m.group(1)
    except OSError:
        pass
    ok, out, _ = git(folder, "config", "--local", "--get", ID_KEY) if make else (False, "", "")
    if ok and out.strip():
        return out.strip()
    if not make:
        return None
    import uuid
    new = str(uuid.uuid4())
    return new if git(folder, "config", "--local", ID_KEY, new)[0] else None


# Where a disk that isn't there now would be: a folder missing under one of these may be on a disk not mounted.
MOUNTS = ("/Volumes", "/media", "/run/media", "/mnt")


def away(folder):
    """Whether a missing folder's disk is not mounted now, rather than the folder moved or removed."""
    p = folder
    while not os.path.isdir(p) and os.path.dirname(p) != p:
        p = os.path.dirname(p)
    for m in MOUNTS:
        if p == m:
            return True
        if os.path.dirname(p) == m:
            if m.endswith("/media"):
                return not os.path.ismount(p)   # /media/<user> holds each disk's folder, gone while it is away
            try:                # an empty mount point left behind (/mnt/usb)
                return not os.listdir(p)
            except OSError:
                return True
    return False


def left(old, folder, pid, sure=True):
    """Whether the repo with id `pid`, now at `folder`, is the one that was at `old` and has left it: not a copy,
    whose original is still there, and not one on a disk that is away. sure False (a list that doesn't say which
    repo's it is): never while any repository stands at `old`."""
    if not os.path.isdir(old):
        return not away(old)
    if os.path.samefile(old, folder):
        return True     # only the case of a name changed, or a link
    # something stands there again: an empty folder, or another repository (a new clone without an id: left alone)
    if not os.path.exists(os.path.join(old, ".git")):
        return True
    if not sure:
        return False
    other = project_id(old)
    return bool(other) and other != pid


def owner(path):
    """(state, data) of the list at `path`; a damaged or lost one says whose it was through its last copy."""
    state, d = copies.look(path)
    if state != "ok" and copies.had_list(path):
        d = copies.last_copy_data(path)
    return state, d if isinstance(d, dict) else None


def slot_names(folder):
    """The names a folder's list may get: its slug; taken by another folder ("a-b/c", "a/b-c"), the slug and a hash."""
    slug = slug_of(folder)
    hashed = f"{slug}-{hashlib.sha1(folder.encode()).hexdigest()[:6]}"
    yield slug
    yield hashed
    for n in itertools.count(2):
        yield f"{hashed}-{n}"


def lists_of(folder):
    """[(path, data)] of every list that is this folder's: those under its name inside, then those its repo (by its
    id) left behind when it was moved or renamed. The first is the one in use; a list keeps its file name for good."""
    try:
        names = set(os.listdir(STORE))
    except OSError:
        return []
    try:
        names |= set(os.listdir(os.path.join(STORE, ".copies")))
    except OSError:
        pass
    pid = project_id(folder) if os.path.isdir(os.path.join(folder, ".git")) else None
    slots = list(itertools.islice(slot_names(folder), 2))
    found = []
    for name in sorted(n for n in names if n.endswith(".json") and n not in copies.OWN):
        path = os.path.join(STORE, name)
        d = owner(path)[1]
        old = d.get("folder") if d else None
        if not isinstance(old, str) or not isinstance(d.get("tasks"), list):
            continue
        theirs = d.get("project_id")
        if old == folder or (pid and theirs == pid and left(old, folder, pid)):
            slot = slots.index(name[:-5]) if name[:-5] in slots else len(slots)
            # never by anything a write changes: a repo's own before another's under this folder's name, then
            # the list under this folder's name, then the one named after the folder it holds (made there)
            foreign = bool(pid and theirs and theirs != pid)
            found.append(((foreign, old != folder, name[:-5] != slug_of(old), slot, name), path, d))
    return [(path, d) for _, path, d in sorted(found, key=lambda f: f[0])]


def second_lists(folder, used):
    """[(path, data)] of this folder's other lists with tasks in them, beside the one at `used` (not another
    repository's, left under this folder's name)."""
    found = lists_of(folder)
    mine = next((d.get("project_id") for p, d in found if p == used), None)
    return [(p, d) for p, d in found
            if p != used and d.get("tasks") and (not mine or d.get("project_id") in (None, mine))]


def store_path(folder):
    """(slug, path) of a folder's task list, the same on every use after its repo was moved."""
    slug = slug_of(folder)
    p = os.path.join(STORE, slug + ".json")
    state, d = owner(p)
    # the plain case, with no look at the other lists; one that can't be told whose it was stays in the way, and is said
    if d is None and state in ("damaged", "unreadable"):
        return slug, p
    # (unless it is another repository's: this one was renamed onto that path, and may have a list of its own)
    if d and d.get("folder") == folder and (not d.get("project_id") or project_id(folder) in (None, d["project_id"])):
        return slug, p
    found = lists_of(folder)
    if found:
        return os.path.basename(found[0][0])[:-5], found[0][0]
    for slug in slot_names(folder):
        p = os.path.join(STORE, slug + ".json")
        d = owner(p)[1]
        if not d or d.get("folder") in (None, folder):
            return slug, p


def words_of(name):
    """A folder name's words: split on anything but letters, and at camelCase humps."""
    return [w for w in re.split(r"[^A-Za-z]+", re.sub(r"([a-z])([A-Z])", r"\1 \2", name)) if w]


def auto_prefix(name):
    """A task id prefix from a folder name: the initials of its words (herdr-app-ttt -> HAT, up
    to 5), or a single word's first 4 letters (skepr -> SHEP); at least 2 letters."""
    ws = words_of(name)
    p = "".join(w[0] for w in ws)[:5] if len(ws) > 1 else (ws[0][:4] if ws else "")
    if len(p) < 2:
        letters = "".join(ws)
        p = letters[:2] if len(letters) >= 2 else "TASK"
    return p.upper()


def prefixes_in_use(skip=None):
    """{prefix: folder} for every folder's tasks on this machine, but `skip` (a list's path)."""
    out = {}
    good, problems = copies.scan(STORE)
    # a damaged or lost list keeps its prefix: its last copy says which
    for path in [p for p, _ in problems] + good:
        d = (read_list(path) if path in good else copies.last_copy_data(path)) if path != skip else None
        if is_task_list(d) and d.get("prefix"):
            out[d["prefix"]] = d.get("folder")
    return out


def parse_ref(ref):
    """"HAT-1", "hat-1", "#1", "1" or a label key "<slug>#1" -> (prefix or None, number)."""
    r = str(ref).strip()
    if "#" in r[1:]:
        r = r.rsplit("#", 1)[-1]
    r = r.lstrip("#")
    m = re.fullmatch(r"([A-Za-z]+[0-9]*)-([0-9]+)", r)
    if m:
        return m.group(1).upper(), int(m.group(2))
    if r.isdigit():
        return None, int(r)
    raise Fail(f"{ref!r} isn't a task id; use one like HAT-4 or 4.")


# A task's priority (SF-42), most urgent first; none: not set, kept as no field at all. The planner link maps these
# 1:1 (itsaplan has the same set): another service's adapter maps its own words onto them. core/tasks.js has the same
# list for the rows' marks (a test holds them together).
PRIORITIES = ("urgent", "high", "medium", "low")


def priority_of(task):
    """A task's priority, "none" without one (an old list, or a word this version doesn't know)."""
    p = task.get("priority")
    return p if p in PRIORITIES else "none"


def goal_name(text):
    """A goal's name as kept (SF-62): one line, spaces collapsed; "" for none."""
    return " ".join(re.sub(r"[\x00-\x1f\x7f]", " ", str(text or "")).split())


def queue_order(tasks):
    """The queued tasks in the order the tick starts them (it skips those still waiting for another task, a slot
    or room on the machine): the higher priority first, else as they joined the queue."""
    rank = {p: i for i, p in enumerate((*PRIORITIES, "none"))}
    return sorted((t for t in tasks if t.get("state") == "queued"),
                  key=lambda t: (rank[priority_of(t)], t.get("queued_at") or 0, t.get("id") or 0))


def number_queue(data):
    """Writes each queued task's place in that order as its "position" (1 first; the Tasks panel's project view
    reads it from the list, SF-40) and takes it off the others. Whether anything changed."""
    tasks = data.get("tasks") or []
    at = {id(t): n for n, t in enumerate(queue_order(tasks), 1)}
    changed = False
    for t in tasks:
        n = at.get(id(t))
        if t.get("position") != n:
            changed = True
            if n is None:
                del t["position"]
            else:
                t["position"] = n
    return changed


def note_history(data):
    """SF-101: what a task drops as it moves on, kept for `stats`: how often it needed attention or was sent back
    (ready takes both marks off)."""
    for t in data.get("tasks") or []:
        if t.get("attention"):
            if not t.get("attention_open"):
                t["attention_open"], t["attentions"] = True, int(t.get("attentions") or 0) + 1
        else:
            t.pop("attention_open", None)
        back = t.get("back") or {}
        if back and not back.get("auto") and t.get("back_seen") != back.get("at"):
            t["back_seen"], t["sent_back"] = back.get("at"), int(t.get("sent_back") or 0) + 1


def open_lock(path):
    """(a list's lock file, writable): opened to write, else, where nothing can be written (a
    read-only sandbox: a Codex reviewer's, #841), to read (a shared lock still works on it), else
    None when it doesn't exist yet."""
    try:
        return open(path, "a"), True
    except OSError as e:
        if e.errno not in (errno.EROFS, errno.EACCES, errno.EPERM):
            raise
    try:
        return open(path), False
    except OSError:
        return None, False


LOCK_WAIT = float(os.environ.get("HERDR_TASK_LOCK_WAIT") or 25)  # a change waits this long for a list (SF-135)
LONG_WAIT = 600     # for what nobody would run again: a background record, the list taken back after slow work
_busy = {}          # list lock -> when it was found held: a tick's later passes don't wait for it again
_DEFAULT = object()


@contextmanager
def skipping(report=None):
    """One list's turn in a pass over them all: a list that is busy, or whose program doesn't answer, is left for the
    next round and the others go on (SF-135). Say it first: `with skipping(report), Store(...) as s`."""
    try:
        yield
    except (Busy, TimedOut, Damaged) as e:
        if report is None:
            print(e, file=sys.stderr, flush=True)
        else:
            report.setdefault("skipped_lists", []).append(str(e))


class Busy(Fail):
    """Another herdr-task held the list too long."""


class Store:
    """One folder's tasks, locked while open. `with Store(loc) as s: s.data[...]; s.dirty = True`.
    write: True (refused where nothing can be written), False (read only), or "try" (a read that
    saves what it learns when it can: show, list)."""

    def __init__(self, loc, write=True, wait=_DEFAULT):
        self.loc, self.write, self.best_effort = loc, bool(write), write == "try"
        self.slug, self.path = store_path(loc["folder"])
        self.dirty = self.read_only = False
        # seconds a change waits for the lock before it gives up (None: as long as it takes, only on purpose)
        self.wait = LOCK_WAIT if wait is _DEFAULT else wait

    def __enter__(self):
        try:
            os.makedirs(STORE, exist_ok=True)
        except OSError:
            pass
        self.lock, can = open_lock(os.path.join(STORE, "." + os.path.basename(self.path) + ".lock"))
        if not can:
            if self.write and not self.best_effort:
                if self.lock:
                    self.lock.close()
                raise Fail(f"Can't change the task list here: {STORE} is read-only (a sandbox?). Run this outside it.")
            self.write, self.read_only = False, True
        # #1130: a read never waits for the lock. Every save replaces the list whole (os.replace), so a read sees the old
        # list or the new one, never half: a plain read takes no lock, and one that would save what it learns (show,
        # list) saves only when the lock is free now; else it reads like any other. A change waits, up to `wait`.
        if self.lock and not self.write:
            self.lock.close()
            self.lock = None
        elif self.lock:
            self.take_lock()
        self.data = self.read_data()
        d = self.data
        d.setdefault("version", 1)
        if self.write and d.get("folder") not in (None, self.loc["folder"]) and os.path.exists(self.path):
            self.dirty = True   # its repo moved (lists_of): kept under its new folder from now on
        d["folder"], d["kind"], d["name"] = self.loc["folder"], self.loc["kind"], self.loc["name"]
        if d.get("slug") != self.slug and os.path.exists(self.path):
            d["slug"] = self.slug
            self.dirty = True
        d["slug"] = self.slug
        d.setdefault("next", 1)
        d.setdefault("tasks", [])
        self.new_prefix = False
        if self.write and self.loc["kind"] == "repo" and not d.get("project_id"):
            pid = project_id(self.loc["folder"], make=True)
            if pid:
                d["project_id"] = pid
                self.dirty = self.dirty or os.path.exists(self.path)
        if self.write:
            self.migrate()
            if not d.get("prefix"):
                # Its id prefix, unique on this machine; lists made before prefixes get one too.
                taken, base = prefixes_in_use(self.path), auto_prefix(os.path.basename(self.loc["folder"]))
                n = 1
                while (base if n == 1 else f"{base}{n}") in taken:
                    n += 1
                d["prefix"] = base if n == 1 else f"{base}{n}"
                self.dirty = self.new_prefix = bool(d["tasks"]) or os.path.exists(self.path)
        return self

    def read_data(self):
        """The list's data; {} only for a folder that never had one. A damaged, unreadable or lost list raises
        Damaged, and is never written over: a damaged one is set aside first (when this may write)."""
        state, data = copies.look(self.path)
        # a list short of its folder or name is filled in below, as long as it holds its tasks
        if state == "ok" or (state == "other" and isinstance(data, dict) and isinstance(data.get("tasks"), list)):
            return data
        if state == "missing" and not copies.had_list(self.path):
            return {}
        try:
            if state in ("damaged", "other") and self.lock and self.write:
                try:
                    copies.set_aside(self.path)
                except OSError:
                    pass    # refused all the same, so still not written over
            raise Damaged(copies.describe(self.path, "lost" if state == "missing" else state))
        finally:
            if self.lock:
                self.lock.close()
                self.lock = None

    def take_lock(self):
        try:
            fcntl.flock(self.lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
            return
        except BlockingIOError:
            pass
        if self.best_effort:
            self.lock.close()
            self.lock, self.write = None, False
            return
        try:
            self.lock_within(self.wait)
        except Busy:
            self.lock.close()
            self.lock = None
            raise

    def lock_within(self, wait):
        """The lock, waited for at most `wait` s (None: however long), else Busy."""
        if wait is None:
            fcntl.flock(self.lock, fcntl.LOCK_EX)
            return
        since = time.monotonic()
        seen = _busy.get(self.path)
        # found held a moment ago (a tick's next pass): one look, not the whole wait again
        end = since + (0 if seen and since - seen < 60 and wait <= LOCK_WAIT else wait)
        while True:
            try:
                fcntl.flock(self.lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
                _busy.pop(self.path, None)
                if time.monotonic() - since > 1:
                    waited(since)
                return
            except BlockingIOError:
                if time.monotonic() >= end:
                    _busy[self.path] = time.monotonic()
                    raise Busy(f"The task list for {self.loc['name']} is busy: another herdr-task has held it for over "
                               f"{wait:g} s (the scheduler, or a slow command), so nothing was changed. Try again in a minute.")
                time.sleep(0.2)

    def save(self):
        if self.write and self.dirty:
            number_queue(self.data)
            note_history(self.data)
            # compact (#1175: the panels read every list through one capped exec; indented, a busy list was
            # a third spaces); ASCII-escaped still, since readers open it in the locale's encoding
            text = json.dumps(self.data, separators=(",", ":")) + "\n"
            try:
                copies.write_whole(self.path, text.encode())
            except OSError as e:
                raise Fail(f"The task list for {self.loc['name']} was not saved: {copies.why_not_written(e)}. "
                           f"{self.path} holds what it did before.")
            self.dirty = False
            copies.take(self.path)

    @contextmanager
    def released(self):
        """The lock let go while slow work outside the list runs (#1007: a git push through the repo's
        pre-push hook can take many minutes, and every other command here waited on it): what changed
        is saved first, and the list read again after, since others may have changed it meanwhile.
        Each task's dict stays the same object, updated in place, so a caller's `t` sees the new state.
        Never inside a loop over the tasks (the list itself is a new one after)."""
        if not (self.lock and self.write):
            yield
            return
        self.save()
        fcntl.flock(self.lock, fcntl.LOCK_UN)
        try:
            yield
        finally:
            # Longer than a change waits: what ran meanwhile (a push) is done and must be recorded.
            self.lock_within(LONG_WAIT)
            # damaged or lost meanwhile: set aside and said, never saved over
            fresh = self.read_data()
            if isinstance(fresh.get("tasks"), list):
                mine = {t.get("id"): t for t in self.data.get("tasks") or []}
                tasks = []
                for t in fresh["tasks"]:
                    old = mine.get(t.get("id")) if isinstance(t, dict) else None
                    if old is not None:
                        old.clear()
                        old.update(t)
                        t = old
                    tasks.append(t)
                fresh["tasks"] = tasks
                self.data.clear()
                self.data.update(fresh)
            # Saved again on the way out: the caller goes on changing its task without saying so.
            self.dirty = True

    def __exit__(self, kind, *_):
        try:
            if kind is None:
                self.save()
        finally:
            if self.lock:
                fcntl.flock(self.lock, fcntl.LOCK_UN)
                self.lock.close()
        if kind is None and self.new_prefix:
            # A list that just got its prefix: its running tasks' tabs say it too.
            try:
                retag_tabs(self)
            except TimedOut:
                pass  # what was to be saved is; a tab keeps its old id

    def key(self, task):
        return f"{self.slug}#{task['id']}"

    @property
    def prefix(self):
        return self.data.get("prefix") or auto_prefix(os.path.basename(self.loc["folder"]))

    def ref(self, task):
        """What people and agents call it: HAT-4."""
        return f"{self.prefix}-{task['id']}"

    def find(self, ref):
        pre, n = parse_ref(ref)
        if pre and pre != self.prefix:
            raise Fail(f"{pre}-{n} isn't a task in {self.loc['folder']} (its tasks are {self.prefix}-n).")
        for t in self.data["tasks"]:
            if t["id"] == n:
                return t
        raise Fail(f"No task {self.prefix}-{n} in {self.loc['folder']}.")

    def max_running(self):
        return int(settings_for(self)["tasks"].get("max_running") or MAX_RUNNING)

    def new(self, title, prompt="", mode="here"):
        d = self.data
        prompt, title = with_title_text(title, prompt), title_line(title)
        t = {"id": d["next"], "title": title, "prompt": prompt, "mode": mode, "state": "todo",
             "created": now(), "created_at": now(), "agents": []}
        d["next"] += 1
        d["tasks"].append(t)
        self.dirty = True
        return t

    # The Tasks panel's old lists: <repo>/.git/herdr-tasks.json, and data/tasks/<slug>.json in the
    # app's home for folders outside git. Read once, then set aside as *.migrated.
    def migrate(self):
        old = []
        if self.loc["common"]:
            old.append(os.path.join(self.loc["common"], "herdr-tasks.json"))
        old.append(os.path.join(LEGACY, re.sub(r"[^\w.-]+", "_", "local" + self.loc["folder"]) + ".json"))
        for p in old:
            if not os.path.isfile(p):
                continue
            try:
                with open(p) as f:
                    items = json.load(f).get("tasks") or []
            except (OSError, ValueError):
                continue
            for o in items:
                if not isinstance(o, dict) or not o.get("title"):
                    continue
                state = {"started": "running", "complete": "done"}.get(o.get("state"), "todo")
                t = self.new(o["title"], o.get("prompt") or "", "here")
                t.update(state=state, created=o.get("created") or now(), legacy_id=o.get("id"))
                if o.get("started"):
                    t["started"] = o["started"]
                if o.get("completed"):
                    t["done_at"] = o["completed"]
                if o.get("terminal"):
                    a = {"address": o["terminal"], "agent": o.get("agent") or "", "at": o.get("started") or now()}
                    k = hc_json("get", o["terminal"])
                    if k and k.get("state") == "live":
                        # Still running: label it so it shows as this task's agent.
                        run(["hc", "label", o["terminal"], f"herdr.task={self.key(t)}"])
                        labels = k.get("labels") or {}
                        t["space"], t["tab"] = labels.get("herdr.space"), labels.get("herdr.tab")
                        pid = (k.get("foreground") or {}).get("pid")
                        sid, log = session_of(pid) if pid and agent_running(k) else (None, None)
                        if sid:
                            a["session"], a["log"] = sid, log
                    t["agents"].append(a)
            os.replace(p, p + ".migrated")
            self.dirty = True


def open_store(args, write=True, wait=_DEFAULT, either=False):
    """The list a command works on: --folder's, else the one whose prefix the id names (HAT-4
    from anywhere), else the current folder's."""
    folder = getattr(args, "folder", None)
    ref = getattr(args, "id", None)
    if not folder and ref:
        m = re.fullmatch(r"([A-Za-z]+[0-9]*)-[Aa]?[0-9]+", str(ref).strip())
        if m:
            folder = prefixes_in_use().get(m.group(1).upper())
    if folder and ref and not getattr(args, "folder", None) and not os.path.isdir(folder):
        folder = None   # the id's list still says where its repo was: the current folder's lists may hold it
    st = Store(locate(folder), write, wait)
    # A folder with two lists (one made after a move, before SF-163): either (show alone): an id's prefix picks its
    # own, to read only. Anything else would ask again by folder and number, and reach the list in use.
    if ref and either:
        m = re.fullmatch(r"([A-Za-z]+[0-9]*)-[Aa]?[0-9]+", str(ref).strip())
        if m and (owner(st.path)[1] or {}).get("prefix") not in (None, m.group(1).upper()):
            for path, d in second_lists(st.loc["folder"], st.path):
                if d.get("prefix") == m.group(1).upper():
                    st.slug, st.path = os.path.basename(path)[:-5], path
                    st.write = st.best_effort = False
                    break
    return st


def lock_list(path, wait=LOCK_WAIT):
    """A list's lock, held until the file returned is closed: what a change waits for, waited for at most `wait` s."""
    lock = open(os.path.join(os.path.dirname(path), "." + os.path.basename(path) + ".lock"), "a")
    end = time.monotonic() + wait
    while True:
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
            return lock
        except BlockingIOError:
            if time.monotonic() >= end:
                lock.close()
                raise Busy(f"{path} is busy: another herdr-task holds it. Try again in a minute.")
            time.sleep(0.2)


def store_files(folder=None):
    """`folder`'s list path, or every task list in STORE (see is_task_list)."""
    if folder:
        return [store_path(locate(folder)["folder"])[1]]
    return copies.scan(STORE)[0]


def read_list(p):
    try:
        with open(p) as f:
            return json.load(f)
    except (OSError, ValueError):
        return None
