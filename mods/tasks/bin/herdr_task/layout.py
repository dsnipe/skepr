"""Where Skepr keeps its own data, and the one-time move there (SHEP-141, SF-156).

Skepr's data lives in its own `skepr` folders (XDG, on macOS too; caches in ~/Library/Caches there), never under
Herdr's name:

  config  ~/.config/skepr/          settings.json, model-picks.json
  data    ~/.local/share/skepr/     tasks/, artifacts/, secrets/{vault.json,remote}, worktrees/ (new
                                    tasks' worktrees; a setting picks another root), tools.json, LAYOUT
  state   ~/.local/state/skepr/     service/ (the web service's token, socket, log, usage), browser/
                                    (task browsers' sign-ins), secret-drop/, cli-check.json,
                                    machine-hold.json, migrate.json (the move's journal), before-skepr/ (its backup)
  cache   ~/.cache/skepr/ (macOS: ~/Library/Caches/skepr/), with CACHEDIR.TAG

SKEPR_HOME=<root> puts all four under <root>/{config,data,state,cache}; else XDG_CONFIG_HOME, XDG_DATA_HOME,
XDG_STATE_HOME and XDG_CACHE_HOME are honoured. The name before, SHEPHERDR_HOME, still works: with only that one set
the data stays in that same root, and nothing moves.

The data was in two places before:
  layout 1  ~/.herdr/...                              (Shepherdr before 3.1.27)
  layout 2  ~/.config/shepherdr, ~/.local/share/shepherdr, ~/.local/state/shepherdr
  layout 3  the folders above
A machine on either moves straight to 3. Each folder's LAYOUT file says its own number: the one in the `shepherdr`
folder keeps saying 2, so an older copy (on this machine or reading it from another) goes on finding everything there,
through the links.

The move (migrate()) runs once per machine, by itself: the installer runs it on install and update, and herdr-task runs
it on its first start after a sync brought a new copy to another machine (never from a git checkout). First the small
files that can't be made again are copied (_backup). Then each kind moves in one step (same disk): the folder and a link
to its new place change places (renamex_np, renameat2), so the old path is never missing, not for an instant; where
that isn't there, a rename and then a link. So running agents, an older herdr-task, a Herdr window not yet reloaded,
another machine on an older copy and absolute paths in old briefs all keep working. On another disk, a file (settings,
the vault) is copied, checked, then swapped (the old copy kept beside as <old>.pre-skepr); a folder (tasks, artifacts,
browsers) stays where it is and the new path links to it instead. LAYOUT (in data) is written last: until it says 3,
every reader uses the old paths. A crash anywhere leaves a state the next run finishes (migrate.json records copies; a
half-made link is finished; a half-made copy is dropped and made again).

Worktrees never move: git keeps their absolute paths, and agents, editors and session logs key on them. A task keeps
the worktree it has; new ones go to the new root; the old roots drain.

Older code writing an old file path after the move (an older machine pushing settings, an old helper replacing its file
atomically) replaces the link with a plain file: heal() takes that file in (when it is newer) and puts the link back.
herdr-task heals at every start and on each scheduler round.

rollback() moves everything back where it was (layout 2, or 1 for a machine that came from there) and leaves
.layout-rollback there, which keeps this version on the old paths (no move by itself) until `skepr migrate` is run
again. The links stay until `skepr migrate --cleanup-legacy`.

Standalone on purpose (no other herdr_task module): the herdr-task entry runs it before anything reads a path, and
bin/skepr imports it from the source it installs.
"""

import errno
import fcntl
import hashlib
import json
import os
import shutil
import stat
import sys
import time

LAYOUT = 3                      # the layout this code knows; a higher one stops it ("update Skepr")
NAME, BEFORE = "skepr", "shepherdr"   # the folders' name now, and before (layout 2)
LEGACY = ".herdr"               # under home: the oldest place, the data under Herdr's name (layout 1)
ROLLBACK = ".layout-rollback"   # where the data was: rolled back; stay on the old paths until `skepr migrate`
BACKUP = ".pre-skepr"           # a copied kind's old copy, kept beside it until cleanup
BACKUPS = (BACKUP, ".pre-layout2")    # ... and the ones the move to layout 2 left
FS_SHARED = {"nfs", "nfs4", "cifs", "smbfs", "smb3", "afpfs", "fuse.sshfs", "9p", "davfs", "fuse.rclone"}

# kind: (old path under home, base, new path under base, "dir" | "file", big)
# big: on another disk it stays where it is (the new path links to it) instead of being copied.
KINDS = {
    "settings": (".herdr/shepherdr.json", "config", "settings.json", "file", False),
    "model-picks": (".herdr/model-picks.json", "config", "model-picks.json", "file", False),
    "tasks": (".herdr/tasks", "data", "tasks", "dir", False),
    "artifacts": (".herdr/artifacts", "data", "artifacts", "dir", True),
    "vault": (".herdr/vault.json", "data", "secrets/vault.json", "file", False),
    "secret-remote": (".herdr/secret-remote", "data", "secrets/remote", "file", False),
    "tools": (".herdr/tools.json", "data", "tools.json", "file", False),
    "service": (".herdr/shepherdr", "state", "service", "dir", False),
    "browser": (".herdr/browser", "state", "browser", "dir", True),
    "secret-drop": (".herdr/secret-drop", "state", "secret-drop", "dir", False),
    "secret-served": (".herdr/secret-served", "state", "secret-served", "dir", False),
    "cli-check": (".herdr/cli-check.json", "state", "cli-check.json", "file", False),
    "machine-hold": (".herdr/machine-hold.json", "state", "machine-hold.json", "file", False),
}
PRIVATE = {"vault", "secret-remote", "secret-drop", "secret-served", "service", "browser"}  # 0700 folders
LEGACY_WORKTREES = ".herdr/worktrees"


# ---- where ----------------------------------------------------------------------------------

def _abs(p):
    return p if p and os.path.isabs(p) else None   # XDG: a relative path is ignored


def roots(home=None, env=None, mac=None, before=False):
    """{config, data, state, cache} for this home (before: the ones the data had as Shepherdr). SKEPR_HOME first (then
    SHEPHERDR_HOME, its name before), then XDG_*, then defaults. A home that isn't the real one (an installer --root, a
    test) ignores the variables."""
    env = os.environ if env is None else env
    home = home or os.path.expanduser("~")
    mac = sys.platform == "darwin" if mac is None else mac
    one = _abs(env.get("SHEPHERDR_HOME")) if before else _abs(env.get("SKEPR_HOME")) or _abs(env.get("SHEPHERDR_HOME"))
    if one:
        return {k: os.path.join(one, k) for k in ("config", "data", "state", "cache")}
    name = BEFORE if before else NAME
    x = lambda var, *dflt: os.path.join(_abs(env.get(var)) or os.path.join(home, *dflt), name)
    cache = _abs(env.get("XDG_CACHE_HOME"))
    return {"config": x("XDG_CONFIG_HOME", ".config"), "data": x("XDG_DATA_HOME", ".local", "share"),
            "state": x("XDG_STATE_HOME", ".local", "state"),
            "cache": os.path.join(cache, name) if cache else os.path.join(home, *(("Library", "Caches") if mac else (".cache",)), name)}


def _number(data):
    """The layout number written in a data folder (0: none)."""
    try:
        with open(os.path.join(data, "LAYOUT")) as f:
            return int((f.read().split() or ["0"])[0])
    except (OSError, ValueError):
        return 0


class Where:
    """The paths for one home. Read fresh by each call: the move can happen any time.
      next     the folders the data belongs in; before: the ones it had as Shepherdr; legacy: ~/.herdr
      level()  where it is now: 3 in next, 2 in before, 1 in ~/.herdr
      roots    the folders in use now (before's on level 2)
      old(k)   where a kind was before the move here: before's when this home ever was on layout 2, else ~/.herdr's"""

    def __init__(self, home=None, env=None, mac=None):
        self.home = home or os.path.expanduser("~")
        self.env = os.environ if env is None else env
        self.next = roots(self.home, self.env, mac)
        self.before = roots(self.home, self.env, mac, before=True)
        self.same = self.next["data"] == self.before["data"]   # only SHEPHERDR_HOME is set: that root is both, and stays
        self.number = 2 if self.same else LAYOUT
        self.legacy = os.path.join(self.home, LEGACY)
        self.layout_file = os.path.join(self.next["data"], "LAYOUT")
        self.journal = os.path.join(self.next["state"], "migrate.json")
        self.lock = os.path.join(self.next["state"], "migrate.lock")

    def layout(self):
        """The layout number written here (0: none)."""
        return _number(self.next["data"])

    @property
    def was_named(self):
        """This home's data was in the `shepherdr` folders (layout 2)."""
        return not self.same and _number(self.before["data"]) >= 2

    @property
    def old_dir(self):
        return self.before["data"] if self.was_named else self.legacy

    def rolled_back(self):
        return os.path.lexists(os.path.join(self.legacy, ROLLBACK)) or \
            (not self.same and os.path.lexists(os.path.join(self.before["data"], ROLLBACK)))

    def level(self):
        if os.path.lexists(os.path.join(self.legacy, ROLLBACK)):
            return 1
        if self.layout() >= self.number and not self.rolled_back():
            return 3
        return 2 if self.was_named else 1

    @property
    def migrated(self):
        return self.level() == 3

    @property
    def roots(self):
        return self.before if self.level() == 2 else self.next

    def new(self, kind):
        _, base, rel, _, _ = KINDS[kind]
        return os.path.join(self.next[base], rel)

    def mid(self, kind):
        _, base, rel, _, _ = KINDS[kind]
        return os.path.join(self.before[base], rel)

    def oldest(self, kind):
        return os.path.join(self.home, KINDS[kind][0])

    def old(self, kind):
        return self.mid(kind) if self.was_named else self.oldest(kind)

    def path(self, kind):
        """Where `kind` is now."""
        return {3: self.new, 2: self.mid, 1: self.oldest}[self.level()](kind)

    def worktrees(self, setting=None):
        """Where new task worktrees go: the setting's folder (Settings > Tasks > Worktree folder), else
        the data folder's worktrees/, else (not moved from there yet) the old ~/.herdr/worktrees."""
        if setting:
            return os.path.expanduser(setting)
        return os.path.join(self.home, LEGACY_WORKTREES) if self.level() == 1 else os.path.join(self.roots["data"], "worktrees")

    def worktree_roots(self, setting=None):
        """Every root task worktrees may be in (the old ones drain as their tasks finish)."""
        out = [self.worktrees(setting), os.path.join(self.next["data"], "worktrees"), os.path.join(self.before["data"], "worktrees"),
               os.path.join(self.home, LEGACY_WORKTREES)]
        return list(dict.fromkeys(out))


def where(home=None, env=None, mac=None):
    return Where(home, env, mac)


def path(kind):
    """`kind`'s path on this machine now (the new one once migrated)."""
    return Where().path(kind)


# Shell: the same paths on any machine, old or new, for commands run there over herdr-core.
# Sets SHEP_CONFIG, SHEP_DATA, SHEP_STATE and one variable per kind (SHEP_TASKS, SHEP_SETTINGS, ...): Skepr's folders
# once that machine is migrated, else the shepherdr ones, else ~/.herdr's (Where.level()).
def _sh():
    var = lambda k: "SHEP_" + k.upper().replace("-", "_")
    three = lambda root, a: " ".join(f'{a}{v}="{root}/{k}";' for v, k in (("CONFIG", "config"), ("DATA", "data"), ("STATE", "state")))
    xdg = lambda name, a: (f'{a}CONFIG="${{XDG_CONFIG_HOME:-$HOME/.config}}/{name}"; {a}DATA="${{XDG_DATA_HOME:-$HOME/.local/share}}/{name}"; '
                           f'{a}STATE="${{XDG_STATE_HOME:-$HOME/.local/state}}/{name}";')
    lines = [f'if [ -n "${{SKEPR_HOME:-}}" ]; then {three("$SKEPR_HOME", "SHEP_")} '
             f'elif [ -n "${{SHEPHERDR_HOME:-}}" ]; then {three("$SHEPHERDR_HOME", "SHEP_")} else {xdg(NAME, "SHEP_")} fi',
             f'if [ -n "${{SHEPHERDR_HOME:-}}" ]; then {three("$SHEPHERDR_HOME", "SHEP_WAS_")} else {xdg(BEFORE, "SHEP_WAS_")} fi',
             'SHEP_N="$(cut -c1 "$SHEP_DATA/LAYOUT" 2>/dev/null)"; SHEP_WAS_N="$(cut -c1 "$SHEP_WAS_DATA/LAYOUT" 2>/dev/null)"; SHEP_ON=1',
             f'if [ -e "$HOME/{LEGACY}/{ROLLBACK}" ]; then SHEP_ON=',
             f'elif [ "$SHEP_N" = {LAYOUT} ] && [ ! -e "$SHEP_WAS_DATA/{ROLLBACK}" ]; then :',
             'elif [ "$SHEP_WAS_N" = 2 ]; then SHEP_CONFIG="$SHEP_WAS_CONFIG"; SHEP_DATA="$SHEP_WAS_DATA"; SHEP_STATE="$SHEP_WAS_STATE"',
             "else SHEP_ON=; fi",
             'if [ -n "$SHEP_ON" ]; then',
             " ".join(f'{var(k)}="$SHEP_{b.upper()}/{rel}";' for k, (_, b, rel, _, _) in KINDS.items()),
             "else", " ".join(f'{var(k)}="$HOME/{old}";' for k, (old, _, _, _, _) in KINDS.items()), "fi"]
    return "\n".join(lines) + "\n"


SH = _sh()


# Python (3.8+), for scripts run on another machine (python3 -c): SHEP(".herdr/tools.json") is that
# path on that machine, wherever it is there. Needs `import os`.
def _py():
    table = {old: (base, rel) for old, base, rel, _, _ in KINDS.values()}
    return f"""
def SHEP(rel, _t={table!r}):
    H, E, J = os.path.expanduser("~"), os.environ, os.path.join
    a = lambda v: E.get(v) if (E.get(v) or "").startswith("/") else None
    R = lambda one, name: dict((k, J(one, k)) for k in ("config", "data", "state")) if one else {{
        "config": J(a("XDG_CONFIG_HOME") or J(H, ".config"), name),
        "data": J(a("XDG_DATA_HOME") or J(H, ".local", "share"), name),
        "state": J(a("XDG_STATE_HOME") or J(H, ".local", "state"), name)}}
    new, was = R(a("SKEPR_HOME") or a("SHEPHERDR_HOME"), "{NAME}"), R(a("SHEPHERDR_HOME"), "{BEFORE}")
    def on(r, n, *marks):
        try:
            with open(J(r["data"], "LAYOUT")) as f:
                return int((f.read().split() or ["0"])[0]) >= n and not any(os.path.lexists(m) for m in marks)
        except (OSError, ValueError):
            return False
    back = J(H, "{LEGACY}", "{ROLLBACK}")
    r = new if new != was and on(new, {LAYOUT}, back, J(was["data"], "{ROLLBACK}")) else was if on(was, 2, back) else None
    for old, (base, sub) in _t.items():
        if r and (rel == old or rel.startswith(old + "/")):
            return J(r[base], sub + rel[len(old):])
    return J(H, rel)
"""


PY = _py()


# ---- the move ---------------------------------------------------------------------------------

def _fs_type(p):
    """The filesystem type `p` is on (Linux: /proc/mounts; macOS: `mount`), or None."""
    p = os.path.realpath(p)
    rows = []
    try:
        with open("/proc/mounts") as f:
            rows = [(parts[1].replace("\\040", " "), parts[2]) for parts in (line.split() for line in f) if len(parts) >= 3]
    except OSError:
        try:
            import re
            import subprocess
            out = subprocess.run(["mount"], stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, universal_newlines=True, timeout=5).stdout
            # "//server/share on /Volumes/x (smbfs, nodev, ...)"
            rows = [(m.group(1), m.group(2)) for m in (re.match(r".* on (.+) \(([^,)]+)", line) for line in out.splitlines()) if m]
        except (OSError, ValueError):
            return None
    best = ("", None)
    for mnt, typ in rows:
        if (p == mnt or p.startswith(mnt.rstrip("/") + "/")) and len(mnt) >= len(best[0]):
            best = (mnt, typ)
    return best[1]


def shared_disk(w):
    """The home or a new root is on a network filesystem (locks unreliable there): no move by itself."""
    for p in [w.home] + list(w.next.values()):
        q = p
        while not os.path.exists(q) and os.path.dirname(q) != q:
            q = os.path.dirname(q)
        t = _fs_type(q)
        if t and t.lower() in FS_SHARED:
            return f"{q} is on {t}"
    return None


def _sha(p):
    h = hashlib.sha256()
    with open(p, "rb") as f:
        for b in iter(lambda: f.read(1 << 20), b""):
            h.update(b)
    return h.hexdigest()


def _tree(top):
    """{relative path: (kind, size, sha or link target)} of a file or a folder, links not followed."""
    out = {}
    if not os.path.isdir(top) or os.path.islink(top):
        st = os.lstat(top)
        out["."] = ("link", 0, os.readlink(top)) if stat.S_ISLNK(st.st_mode) else ("file", st.st_size, _sha(top)) if stat.S_ISREG(st.st_mode) else ("other", 0, "")
        return out
    for d, dirs, files in os.walk(top):
        for n in dirs + files:
            p = os.path.join(d, n)
            r = os.path.relpath(p, top)
            st = os.lstat(p)
            if stat.S_ISLNK(st.st_mode):
                out[r] = ("link", 0, os.readlink(p))
            elif stat.S_ISDIR(st.st_mode):
                out[r] = ("dir", 0, "")
            elif stat.S_ISREG(st.st_mode):
                out[r] = ("file", st.st_size, _sha(p))
            else:
                out[r] = ("other", 0, "")  # sockets, fifos: not copied (runtime; made again)
    return out


def _copy(src, dst):
    """src copied to dst (links kept as links, sockets and fifos left out), then checked file by file."""
    if os.path.isdir(src) and not os.path.islink(src):
        def ignore(d, names):
            return [n for n in names if not (os.path.islink(os.path.join(d, n)) or os.path.isdir(os.path.join(d, n))
                                             or os.path.isfile(os.path.join(d, n)))]
        shutil.copytree(src, dst, symlinks=True, ignore=ignore)
    else:
        shutil.copy2(src, dst, follow_symlinks=False)
    a = {k: v for k, v in _tree(src).items() if v[0] != "other"}
    b = _tree(dst)
    if a != b:
        bad = sorted(set(a.items()) ^ set(b.items()))[:3]
        raise OSError(f"the copy of {src} doesn't match it ({bad})")


def _fsync_dir(d):
    try:
        fd = os.open(d, os.O_RDONLY)
        try:
            os.fsync(fd)
        finally:
            os.close(fd)
    except OSError:
        pass


def _link(target, at):
    """`at` becomes a link to `target`, in one step (a link left half-made is finished next run)."""
    tmp = at + ".shep-link"
    if os.path.lexists(tmp):
        os.remove(tmp)
    os.symlink(target, tmp)
    os.replace(tmp, at)
    _fsync_dir(os.path.dirname(at))


def _links_to(p, target):
    return os.path.islink(p) and not _own_loop(p) and os.path.realpath(p) == os.path.realpath(target)


def _own_loop(p):
    """p is a link to itself: what a move left when it stopped between making it and the swap (_swap_in)."""
    return os.path.islink(p) and os.readlink(p) == p


def _exchange(a, b):
    """a and b change places in one step (macOS renamex_np, Linux renameat2). False: this system or disk can't."""
    try:
        import ctypes   # only here: every hook imports this module, and few runs move anything
        # None: the C library this process already has. find_library("c") starts ldconfig on Linux, with no HOME
        libc = ctypes.CDLL(None, use_errno=True)
        if sys.platform == "darwin":
            return libc.renamex_np(os.fsencode(a), os.fsencode(b), 2) == 0                  # RENAME_SWAP
        return libc.renameat2(-100, os.fsencode(a), -100, os.fsencode(b), 2) == 0            # AT_FDCWD, RENAME_EXCHANGE
    except (ImportError, AttributeError, OSError, TypeError):
        return False


def _swap_in(old, new):
    """old moves to new and a link to new is at old, in one step: a link to new is made at new itself, then the two
    change places. False (nothing changed): it can't here (another disk, an old system)."""
    if os.path.lexists(new):
        return False
    os.symlink(new, new)
    if _exchange(old, new):
        return True
    os.remove(new)
    return False


def _empty(p):
    return os.path.isdir(p) and not os.path.islink(p) and not os.listdir(p)


def _journal(w):
    try:
        with open(w.journal) as f:
            return json.load(f) or {}
    except (OSError, ValueError):
        return {}


def _save_journal(w, j):
    os.makedirs(os.path.dirname(w.journal), exist_ok=True)
    tmp = w.journal + f".{os.getpid()}.tmp"
    with open(tmp, "w") as f:
        json.dump(j, f, indent=1)
        f.flush()
        os.fsync(f.fileno())
    os.replace(tmp, w.journal)


class Locked(Exception):
    pass


class _Lock:
    def __init__(self, w, wait):
        self.w, self.wait = w, wait

    def __enter__(self):
        os.makedirs(os.path.dirname(self.w.lock), exist_ok=True)
        self.f = open(self.w.lock, "a")
        end = time.time() + self.wait
        while True:
            try:
                fcntl.flock(self.f, fcntl.LOCK_EX | fcntl.LOCK_NB)
                return self
            except OSError:
                if time.time() >= end:
                    self.f.close()
                    raise Locked("another Skepr process is moving the data now")
                time.sleep(0.2)

    def __exit__(self, *_):
        fcntl.flock(self.f, fcntl.LOCK_UN)
        self.f.close()


def _aside(w, kind):
    return os.path.join(w.next["state"], "taken-in", time.strftime("%Y%m%d-%H%M%S"), kind)


def _take_in(src, dst, aside):
    """src (a file or a folder an older writer made at an old path) into dst: what dst lacks moves in; on a clash
    the newer stays at dst and the other goes to `aside`. src is gone after."""
    if not os.path.isdir(src) or os.path.islink(src) or (os.path.lexists(dst) and not os.path.isdir(dst)):
        if not os.path.lexists(dst) or os.lstat(src).st_mtime >= os.lstat(dst).st_mtime:
            if os.path.lexists(dst):
                os.makedirs(os.path.dirname(aside), exist_ok=True)
                _replace_across(dst, aside)
            os.makedirs(os.path.dirname(dst), exist_ok=True)
            _replace_across(src, dst)
        else:
            os.makedirs(os.path.dirname(aside), exist_ok=True)
            _replace_across(src, aside)
        return
    os.makedirs(dst, exist_ok=True)
    for n in os.listdir(src):
        _take_in(os.path.join(src, n), os.path.join(dst, n), os.path.join(aside, n))
    os.rmdir(src)


def _catch_up(backup, new):
    """After a copy's swap: anything an older writer changed in the old copy since it was checked (newer there and
    different) is brought into the new place. The old copy stays as it is."""
    if os.path.isdir(backup) and not os.path.islink(backup):
        for d, _dirs, files in os.walk(backup):
            for n in files:
                a = os.path.join(d, n)
                _catch_up(a, os.path.join(new, os.path.relpath(a, backup)))
        return
    if not os.path.isfile(backup) or os.path.islink(backup):
        return
    if os.path.isfile(new) and (os.lstat(backup).st_mtime <= os.lstat(new).st_mtime or _sha(backup) == _sha(new)):
        return
    os.makedirs(os.path.dirname(new), exist_ok=True)
    shutil.copy2(backup, new + ".shep-tmp")
    os.replace(new + ".shep-tmp", new)


class _held_locks:
    """Every task list's lock (.<list>.json.lock) in a folder held while a copy is made and swapped: a writer already
    saving finishes first. Process-long locks (the scheduler's) aren't taken. Folders are no longer copied (another
    disk keeps them in place), so this guards only what a later kind might copy."""

    def __init__(self, folder):
        self.folder, self.held = folder, []

    def __enter__(self):
        names = sorted(n for n in os.listdir(self.folder) if n.endswith(".json.lock")) if os.path.isdir(self.folder) and not os.path.islink(self.folder) else []
        for n in names:
            try:
                f = open(os.path.join(self.folder, n), "a")
            except OSError:
                continue
            end = time.time() + 30
            while True:
                try:
                    fcntl.flock(f, fcntl.LOCK_EX | fcntl.LOCK_NB)
                    self.held.append(f)
                    break
                except OSError:
                    if time.time() >= end:
                        f.close()
                        self.__exit__()
                        raise Locked(f"{n} stays locked: a task is being saved")
                    time.sleep(0.1)
        return self

    def __exit__(self, *_):
        for f in self.held:
            try:
                fcntl.flock(f, fcntl.LOCK_UN)
                f.close()
            except OSError:
                pass
        self.held = []


def _move_kind(w, kind, j, notes, dry):
    """One kind to its new place, from wherever an earlier run stopped. Returns what happened."""
    old, new = w.old(kind), w.new(kind)
    typ, big = KINDS[kind][3], KINDS[kind][4]
    done = j.setdefault("kinds", {})
    tmp_link = old + ".shep-link"
    # A run that stopped after the rename (the journal says "renaming" before it): finish. An older writer may have
    # made the old path again meanwhile (its tasks folder, a settings file): what it wrote is taken in, never set aside
    # in place of what moved.
    if done.get(kind) == "renaming" and os.path.lexists(new) and not (os.path.islink(old) and _links_to(old, new)):
        if dry:
            return "linked"
        if os.path.lexists(old) and not os.path.islink(old):
            _take_in(old, new, _aside(w, kind))
        elif os.path.lexists(old):
            os.remove(old)
        _link(new, old)
        if os.path.lexists(tmp_link):
            os.remove(tmp_link)
        done[kind] = "moved"
        _save_journal(w, j)
        return "linked"
    if done.get(kind) == "swapping" and not dry:
        backup = (j.get("backups") or {}).get(kind)
        if backup and os.path.lexists(backup) and os.path.lexists(new):
            # stopped between a copy's swap and its catch-up: finish both
            if not os.path.lexists(old) and os.path.lexists(tmp_link):
                os.replace(tmp_link, old)
            if _links_to(old, new):
                _catch_up(backup, new)
                done[kind] = "swapped"
                _save_journal(w, j)
                return "copied"
        if os.path.lexists(old) and not os.path.islink(old):
            done[kind] = "copied"   # the old copy wasn't swapped out yet: check it again and swap
            _save_journal(w, j)
    # A run that stopped between the rename and the link: finish the link.
    if not os.path.lexists(old) and os.path.lexists(tmp_link) and os.path.lexists(new):
        if not dry:
            os.replace(tmp_link, old)
        return "linked"
    if os.path.lexists(tmp_link) and not dry:
        os.remove(tmp_link)
    if _own_loop(new) and not dry:
        os.remove(new)   # a run that stopped just before the swap (below): nothing moved yet
    if _links_to(old, new) or (os.path.islink(new) and os.path.realpath(new) == os.path.realpath(old)):
        return "done"
    partial = new + ".partial"
    if os.path.lexists(partial) and not dry:
        (shutil.rmtree if os.path.isdir(partial) and not os.path.islink(partial) else os.remove)(partial)
    if os.path.islink(old) and os.path.exists(old):
        # The person's own link (their artifacts on a bigger disk): it stays, and the new path leads
        # to the same place. Nothing is moved off the disk they chose.
        if dry:
            return "kept"
        if os.path.lexists(new) and not _empty(new):
            aside = f"{new}.aside-{time.strftime('%Y%m%d-%H%M%S')}"
            notes.append(f"{new} was already there (not from this move): set aside as {aside}")
            os.rename(new, aside)
        elif _empty(new):
            os.rmdir(new)
        os.makedirs(os.path.dirname(new), exist_ok=True)
        _link(os.path.realpath(old), new)
        done[kind] = "kept"
        _save_journal(w, j)
        notes.append(f"{_short(old)} is your own link to {os.path.realpath(old)}: kept, and the new path leads there too")
        return "kept"
    old_here = os.path.lexists(old) and not os.path.islink(old)  # a link to nothing: nothing there
    if not old_here:
        # Nothing here to move: the new place is all there is. The old path links to it, for
        # older code and other machines (a link to a file not made yet works for writing too).
        if dry:
            return "new"
        os.makedirs(os.path.dirname(new), exist_ok=True)
        if typ == "dir":
            os.makedirs(new, exist_ok=True)
        if j.get("fresh"):
            return "done"   # a first install: no older copy here knows an old path
        os.makedirs(os.path.dirname(old), exist_ok=True)
        if os.path.islink(old):
            os.remove(old)
        _link(new, old)
        return "new"
    # Something already at the new place before this run moved anything there.
    if os.path.lexists(new) and done.get(kind) != "copied" and not _own_loop(new):
        if _empty(new):
            if not dry:
                os.rmdir(new)
        elif typ == "file" and os.path.isfile(new) and os.path.isfile(old) and _sha(new) == _sha(old):
            if not dry:
                os.remove(new)
        else:
            aside = f"{new}.aside-{time.strftime('%Y%m%d-%H%M%S')}"
            notes.append(f"{new} was already there (not from this move): set aside as {aside}")
            if not dry:
                os.rename(new, aside)
    if dry:
        return "move"
    os.makedirs(os.path.dirname(new), exist_ok=True)
    if done.get(kind) != "copied":
        if _swap_in(old, new):
            _fsync_dir(os.path.dirname(new))
            _fsync_dir(os.path.dirname(old))
            done[kind] = "moved"
            _save_journal(w, j)
            return "moved"
        try:
            os.symlink(new, tmp_link)
            done[kind] = "renaming"   # from here a crash is finished by the next run (see the top)
            _save_journal(w, j)
            os.rename(old, new)
            _fsync_dir(os.path.dirname(new))
            os.replace(tmp_link, old)
            _fsync_dir(os.path.dirname(old))
            done[kind] = "moved"
            _save_journal(w, j)
            return "moved"
        except OSError as e:
            if os.path.lexists(tmp_link):
                os.remove(tmp_link)
            if done.get(kind) == "renaming" and not os.path.lexists(new):
                done.pop(kind)   # the rename didn't happen
                _save_journal(w, j)
            if e.errno != errno.EXDEV:
                raise
        # Another disk.
        if big or typ == "dir":
            # Stays where it is: the new path leads to it. No copying of gigabytes, and a folder's live locks (a task
            # list being saved, the scheduler's) stay the one file every writer, old or new, takes.
            _link(old, new)
            done[kind] = "kept"
            _save_journal(w, j)
            notes.append(f"{_short(old)} is on another disk than {new}: kept where it is, linked from the new place")
            return "kept"
        with _held_locks(old):
            _copy(old, partial)
            os.rename(partial, new)
        _fsync_dir(os.path.dirname(new))
        done[kind] = "copied"
        _save_journal(w, j)
    # Copied: check again (a run that stopped here finds the copy whole), then swap the old one out.
    a = {k: v for k, v in _tree(old).items() if v[0] != "other"}
    if a != _tree(new):
        # The old one changed since (an older process wrote it): copy again.
        (shutil.rmtree if os.path.isdir(new) and not os.path.islink(new) else os.remove)(new)
        done.pop(kind, None)
        _save_journal(w, j)
        return _move_kind(w, kind, j, notes, dry)
    backup = old + BACKUP
    if os.path.lexists(backup):
        backup = f"{backup}-{int(time.time())}"
    os.symlink(new, tmp_link)
    done[kind] = "swapping"           # a crash from here on: the next run catches up from the backup (see the top)
    j.setdefault("backups", {})[kind] = backup
    _save_journal(w, j)
    with _held_locks(old):            # no writer is mid-save in the old copy while it is swapped out
        os.rename(old, backup)
        os.replace(tmp_link, old)
    # An older writer that wrote the old copy between the check and the swap: its change comes along.
    _catch_up(backup, new)
    done[kind] = "swapped"
    _save_journal(w, j)
    return "copied"


def _private(w):
    for k in PRIVATE:
        p = w.new(k)
        d = p if KINDS[k][3] == "dir" else os.path.dirname(p)
        if os.path.isdir(d) and not os.path.islink(d):
            os.chmod(d, 0o700)


def _cache_tag(w):
    c = w.next["cache"]
    os.makedirs(c, exist_ok=True)
    tag = os.path.join(c, "CACHEDIR.TAG")
    if not os.path.exists(tag):
        with open(tag, "w") as f:
            f.write("Signature: 8a477f597d28d172789f06886806bc55\n# Skepr's cache: safe to delete, skipped by backups.\n")


KEEP_KINDS = ("settings", "model-picks", "vault", "secret-remote", "tools", "cli-check", "machine-hold")
KEEP_LISTS = ("tasks", "artifacts")   # their lists (the files right in the folder), not the artifacts' own folders


def _backup(w, j):
    """Copies of what can't be made again, before anything moves: settings, the vault, the task and artifact lists. In
    <state>/before-skepr/<time> (0700, each file 0600), once per move (a run that stopped here makes it again).
    Artifacts' files and browsers aren't copied: they only change their folder's place."""
    if j.get("backup") and os.path.isdir(j["backup"]):
        return j["backup"]
    top = os.path.join(w.next["state"], "before-skepr")
    os.makedirs(top, mode=0o700, exist_ok=True)
    for n in os.listdir(top):
        if n.endswith(".partial"):
            shutil.rmtree(os.path.join(top, n), ignore_errors=True)
    dest = at = os.path.join(top, time.strftime("%Y%m%d-%H%M%S"))
    n = 1
    while os.path.lexists(dest):   # moved, rolled back and moved again within a second
        n += 1
        dest = f"{at}-{n}"
    tmp = dest + ".partial"
    os.makedirs(tmp, mode=0o700)
    n = 0
    for k in KEEP_KINDS + KEEP_LISTS:
        src = w.old(k)
        if os.path.isdir(src):
            files = [(os.path.join(src, f), os.path.join(tmp, k, f)) for f in sorted(os.listdir(src)) if not f.endswith(".lock")]
        else:
            files = [(src, os.path.join(tmp, KINDS[k][2].replace("/", "-")))]
        for a, b in files:
            if not os.path.isfile(a):
                continue
            os.makedirs(os.path.dirname(b), mode=0o700, exist_ok=True)
            shutil.copy2(a, b)
            os.chmod(b, 0o600)
            n += 1
    if not n:
        os.rmdir(tmp)
        return None
    os.rename(tmp, dest)
    j["backup"] = dest
    _save_journal(w, j)
    return dest


# What isn't data but shouldn't be fetched again: (base, name). Moved as it is when the new place has none.
EXTRA = (("data", "agent-browser"),)


def _extras(w, back=False):
    if w.same:
        return
    for base, name in EXTRA:
        a, b = os.path.join(w.before[base], name), os.path.join(w.next[base], name)
        try:
            if back:
                if _links_to(a, b):
                    _swap_out(a, b)
            elif os.path.lexists(a) and not os.path.islink(a) and not os.path.lexists(b):
                _swap_in(a, b) or os.rename(a, b)
        except OSError:
            continue


def migrate(home=None, env=None, mac=None, dry=False, force=False, wait=30, again=False):
    """Moves this home's data to the new layout. Safe to run again (and after a crash: it finishes).
    Returns {state, moved: {kind: how}, notes, roots, backup}. state: done (already), migrated, refused (why in notes),
    rolled-back (stays on the old paths until `again`: the person's own `skepr migrate`), newer (a later
    layout: update Skepr). force: also on a network disk."""
    w = Where(home, env, mac)
    out = {"state": "done", "moved": {}, "notes": [], "roots": w.next, "old": w.old_dir, "backup": None}
    n = w.layout()
    if n > LAYOUT:
        out["state"] = "newer"
        out["notes"].append(f"this machine's data is on layout {n}, newer than this Skepr knows ({LAYOUT}): update Skepr")
        return out
    if w.rolled_back() and not again:
        out["state"] = "rolled-back"
        out["notes"].append(f"rolled back to {_short(w.old_dir)}: run `skepr migrate` to move again")
        return out
    if w.migrated and not dry:
        heal(w)
        return out
    why = shared_disk(w)
    if why and not force:
        out["state"] = "refused"
        out["notes"].append(f"not moved by itself: {why} (a network disk; file locks aren't safe there). "
                            "`skepr migrate --force` moves it when no other machine uses this home.")
        return out
    if dry:
        j = _journal(w)
        for k in KINDS:
            how = _move_kind(w, k, j, out["notes"], True)
            if how != "done":
                out["moved"][k] = how
        out["state"] = "would migrate"
        return out
    with _Lock(w, wait):
        if w.migrated:
            return out
        j = _journal(w)
        if j.get("finished"):
            j = {}          # an earlier move, rolled back since: this one is a new one, with its own backup
        if "fresh" not in j:
            j["fresh"] = not w.was_named and not any(os.path.lexists(w.oldest(k)) for k in KINDS)
        for r in w.next.values():
            os.makedirs(r, exist_ok=True)
        if not j["fresh"]:
            os.makedirs(w.old_dir, exist_ok=True)
        j.setdefault("started", int(time.time() * 1000))
        _save_journal(w, j)
        out["backup"] = _backup(w, j)
        for k in KINDS:
            how = _move_kind(w, k, j, out["notes"], False)
            if how != "done":
                out["moved"][k] = how
        _extras(w)
        _oldest_links(w)
        _private(w)
        _cache_tag(w)
        os.makedirs(os.path.join(w.next["data"], "worktrees"), exist_ok=True)
        for d in {w.legacy, w.before["data"]}:
            rb = os.path.join(d, ROLLBACK)
            if os.path.lexists(rb):
                os.remove(rb)
        j["finished"] = int(time.time() * 1000)
        j["notes"] = out["notes"]
        _save_journal(w, j)
        tmp = w.layout_file + ".tmp"
        with open(tmp, "w") as f:
            f.write(f"{w.number}\n")
            f.flush()
            os.fsync(f.fileno())
        os.replace(tmp, w.layout_file)   # last: until now every reader used the old paths
        _fsync_dir(os.path.dirname(w.layout_file))
    out["state"] = "migrated"
    return out


def _oldest_links(w, back=False):
    """The links in ~/.herdr that led to the shepherdr folders lead straight to where the data is now, so they outlive
    those folders."""
    if not w.was_named:
        return
    for k in KINDS:
        p, to = w.oldest(k), (w.mid(k) if back else w.new(k))
        try:
            if os.path.islink(p) and os.readlink(p) in (w.mid(k), w.new(k)) and os.readlink(p) != to:
                _link(to, p)
        except OSError:
            continue


def summary(res):
    """The one plain line the person reads about the move."""
    if res["state"] == "migrated":
        moved = [k for k, how in res["moved"].items() if how in ("moved", "copied", "kept", "linked")]
        r = res["roots"]
        return (f"Skepr's data is in its own folders ({_short(r['config'])}, {_short(r['data'])}, {_short(r['state'])}). "
                + (f"The old paths ({_short(res['old'])} and beside it) link there; nothing to do." if moved else "Nothing to move.")
                + (f" A copy of the settings, task lists and secrets from before: {_short(res['backup'])}." if res.get("backup") else ""))
    if res["state"] in ("refused", "newer", "rolled-back"):
        return f"Skepr's data stays in {_short(res['old'])}: " + "; ".join(res["notes"])
    return ""


def _short(p):
    h = os.path.expanduser("~")
    return "~" + p[len(h):] if p.startswith(h + "/") else p


# ---- healing: older code wrote an old path after the move ----------------------------------------

def heal(w=None):
    """A plain file or folder at an old path (an older writer replaced its link): taken in, link put
    back. A file is taken when it is newer than the new one (else set aside); a folder's entries move
    in one by one (on a clash the newer stays, the other is set aside). Returns what it took."""
    w = w or Where()
    if not w.migrated:
        return []
    took = []
    j = _journal(w)
    relink = not j.get("cleaned") and not j.get("fresh")   # links this move made; a first install made none
    for k in KINDS:
        new, last = w.new(k), w.old(k)
        for old in dict.fromkeys((last, w.oldest(k))):
            try:
                if not os.path.lexists(old) or os.path.islink(old):
                    if not os.path.lexists(old) and not os.path.lexists(old + ".shep-link") and old == last and relink and os.path.isdir(os.path.dirname(old)):
                        _link(new, old)   # removed by hand or by an older uninstall: put the link back
                    continue
                if os.path.islink(new) and os.path.realpath(new) == os.path.realpath(old):
                    continue  # kept on another disk: the old path is the real one
                _take_in(old, new, _aside(w, k))
                _link(new, old)
                if k not in took:
                    took.append(k)
            except OSError:
                continue  # tried again next time
    return took


def heal_back(w=None):
    """Rolled back: a window or service that still had the new paths for a moment wrote there; that is taken back to
    the old place (the newer of each wins), so nothing written just after a rollback is hidden."""
    w = w or Where()
    if not w.rolled_back():
        return []
    took = []
    for k in KINDS:
        old, new = w.old(k), w.new(k)
        try:
            if os.path.lexists(new) and not os.path.islink(new) and not os.path.islink(old):
                _take_in(new, old, os.path.join(w.old_dir, ".rollback-aside", time.strftime("%Y%m%d-%H%M%S"), k))
                took.append(k)
        except OSError:
            continue
    return took


def _replace_across(a, b):
    try:
        os.replace(a, b)
    except OSError as e:
        if e.errno != errno.EXDEV:
            raise
        if os.path.isdir(a) and not os.path.islink(a):
            if os.path.lexists(b):
                shutil.rmtree(b)
            shutil.copytree(a, b, symlinks=True)
            shutil.rmtree(a)
        else:
            shutil.copy2(a, b, follow_symlinks=False)
            os.remove(a)


# ---- rollback and cleanup ---------------------------------------------------------------------

def _swap_out(old, new):
    """The other way (_swap_in): old, a link to new, and new change places in one step; the link then at new goes."""
    if _exchange(old, new):
        os.remove(new)
        return True
    return False


def rollback(home=None, env=None, mac=None, wait=30):
    """Everything back where it was (an older copy then finds it as it left it). Marks the old
    layout first, so readers switch to the old paths (still links) before anything moves."""
    w = Where(home, env, mac)
    out = {"state": "rolled-back", "moved": {}, "notes": [], "to": w.old_dir}
    with _Lock(w, wait):
        os.makedirs(w.old_dir, exist_ok=True)
        with open(os.path.join(w.old_dir, ROLLBACK), "w") as f:
            f.write(f"rolled back at {time.strftime('%Y-%m-%d %H:%M:%S')}: `skepr migrate` moves the data again\n")
        _fsync_dir(w.old_dir)
        done = _journal(w).get("kinds", {})
        for k in KINDS:
            old, new = w.old(k), w.new(k)
            if _own_loop(new):
                os.remove(new)      # an undo that stopped just after this kind went back (_swap_out)
                out["moved"][k] = "back"
                continue
            if done.get(k) is None and _links_to(old, new) and _empty(new):
                os.remove(old)      # it wasn't there before the move, and still holds nothing
                os.rmdir(new)
                continue
            if os.path.islink(new) and os.path.realpath(new) == os.path.realpath(old):
                os.remove(new)  # was kept on the other disk
                out["moved"][k] = "unlinked"
                continue
            if not os.path.lexists(new) or os.path.islink(new):
                if _links_to(old, new) or (os.path.islink(old) and not os.path.exists(old)):
                    os.remove(old)
                continue
            if os.path.lexists(old) and not os.path.islink(old):
                # an older writer put a plain copy back at the old path: both are merged there, the newer of each wins
                _take_in(new, old, os.path.join(w.old_dir, ".rollback-aside", time.strftime("%Y%m%d-%H%M%S"), k))
                out["moved"][k] = "merged back"
                continue
            os.makedirs(os.path.dirname(old), exist_ok=True)
            if _links_to(old, new) and _swap_out(old, new):
                out["moved"][k] = "back"
                continue
            tmp = old + ".shep-back"
            if os.path.lexists(tmp):
                (shutil.rmtree if os.path.isdir(tmp) and not os.path.islink(tmp) else os.remove)(tmp)
            try:
                if os.path.lexists(old):
                    os.remove(old)
                os.rename(new, old)
            except OSError as e:
                if e.errno != errno.EXDEV:
                    raise
                _copy(new, tmp)
                if os.path.lexists(old):
                    os.remove(old)
                os.rename(tmp, old)
                kept = new + ".rolled-back"
                os.rename(new, kept)
                out["notes"].append(f"{new} copied back to {old} (another disk); the new copy is kept as {kept}")
            out["moved"][k] = "back"
        _extras(w, back=True)
        _oldest_links(w, back=True)
        _fsync_dir(w.old_dir)
        try:
            os.remove(w.layout_file)
        except FileNotFoundError:
            pass
    return out


def cleanup_legacy(home=None, env=None, mac=None):
    """The old paths' links removed (and copies kept from another disk, and the backup from before the move). Only on
    the person's word. Worktrees and anything else in the old folders stay."""
    w = Where(home, env, mac)
    if not w.migrated:
        return ["not on the new layout: nothing to clean up"]
    gone = []
    j = _journal(w)
    for k in KINDS:
        for old in dict.fromkeys((w.mid(k), w.oldest(k))):
            if w.same and old == w.new(k):
                continue
            if _links_to(old, w.new(k)):
                os.remove(old)
                gone.append(old)
            for end in BACKUPS:
                p = old + end
                if os.path.lexists(p):
                    (shutil.rmtree if os.path.isdir(p) and not os.path.islink(p) else os.remove)(p)
                    gone.append(p)
    if not w.same:
        for base, name in EXTRA:
            a = os.path.join(w.before[base], name)
            if _links_to(a, os.path.join(w.next[base], name)):
                os.remove(a)
                gone.append(a)
        if _number(w.before["data"]):
            os.remove(os.path.join(w.before["data"], "LAYOUT"))   # nothing is found there any more
        for d in (os.path.join(w.before["data"], "secrets"), w.before["config"], w.before["state"], w.before["data"]):
            try:
                os.rmdir(d)   # only an empty one goes
                gone.append(d)
            except OSError:
                pass
    if j.get("backup") and os.path.isdir(j["backup"]):
        shutil.rmtree(j["backup"])
        gone.append(j["backup"])
    j["cleaned"] = int(time.time() * 1000)
    _save_journal(w, j)
    return gone


# ---- state, for `skepr where` and `skepr doctor` ------------------------------------------

def status(home=None, env=None, mac=None):
    """{layout, migrated, rolled_back, roots, kinds: {kind: {path, old, state}}, worktrees, journal}."""
    w = Where(home, env, mac)
    kinds, level, j = {}, w.level(), _journal(w)
    for k in KINDS:
        old, new = w.old(k), w.new(k)
        if level != 3:
            st = "old place"
        elif os.path.islink(new) and os.path.realpath(new) == os.path.realpath(old):
            st = "kept on the other disk (new path links to it)"
        elif _links_to(old, new):
            st = "moved (old path links here)"
        elif os.path.islink(old):
            st = "moved (old path links elsewhere!)"
        elif os.path.lexists(old):
            st = "moved, but an old plain copy is back at the old path (taken in on the next herdr-task run)"
        elif j.get("fresh"):
            st = "here from the start"
        else:
            st = "moved (no link at the old path)"
        kinds[k] = {"path": w.path(k), "old": old, "state": st}
    left = []
    for d in w.worktree_roots()[1:]:
        try:
            n = sum(len([b for b in os.listdir(os.path.join(d, r)) if os.path.isdir(os.path.join(d, r, b))])
                    for r in os.listdir(d) if os.path.isdir(os.path.join(d, r)))
        except OSError:
            n = 0
        if n and d != w.worktrees(None):
            left.append({"path": d, "n": n})
    return {"layout": w.layout() if level == 3 else level, "knows": LAYOUT, "migrated": level == 3, "rolled_back": w.rolled_back(), "roots": w.roots,
            "old": w.old_dir, "kinds": kinds,
            "worktrees": {"new": w.worktrees(None), "old": left, "old_left": sum(x["n"] for x in left)},
            "journal": j, "shared_disk": shared_disk(w)}


def _checkout():
    """This file runs from a git checkout (a contributor's clone, a task's worktree), not from an installed or synced copy."""
    top = os.path.realpath(__file__)
    for _ in range(5):   # mods/tasks/bin/herdr_task/layout.py
        top = os.path.dirname(top)
    return os.path.lexists(os.path.join(top, ".git"))


def ensure(quiet=True):
    """herdr-task's start: moves the data once (the first run after an update brought this code), and
    heals old-path writes. Never in a test's world (HERDR_TASK_STORE / SKEPR_NO_MIGRATE), never by a copy run from a git
    checkout (trying a branch must not move the data of the installed one), and never fails the command: on any problem
    it stays on the old paths and `skepr doctor` says why."""
    if any(os.environ.get(v) for v in ("HERDR_TASK_STORE", "SKEPR_NO_MIGRATE", "SHEPHERDR_NO_MIGRATE", "HERDR_TASK_SETTINGS")):
        return None
    try:
        w = Where()
        if w.layout() > LAYOUT:
            return "newer"
        if w.rolled_back():
            heal_back(w)
            return None
        if w.migrated:
            heal(w)
            return None
        if _checkout():
            return None
        res = migrate(wait=5)
        line = summary(res)
        if line and not quiet:
            print(line, file=sys.stderr)
        return res["state"]
    except Exception:   # Locked, a full disk, anything: next run tries again
        return None
