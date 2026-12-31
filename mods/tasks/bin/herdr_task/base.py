"""Shared ground: paths, Fail, the clock, this herdr-task's own files, and running programs
(hc, herdr-app, git) only in the real environment."""

import contextlib
import io
import json
import os
import pwd
import re
import signal
import subprocess
import sys
import threading
import time
import zipfile


from . import layout

VERSION = "1"
HOME = os.path.expanduser("~")
# GitHub #1117: a herdr-core started by launchd or systemd hands what it runs (hc exec --on from another machine) a bare
# PATH (/usr/bin:/bin), so hc, gh and the agents' CLIs wouldn't be found. When hc isn't on it, their usual folders go
# at the end: the person's own order still wins.
if not __import__("shutil").which("hc"):
    os.environ["PATH"] = os.pathsep.join([p for p in os.environ.get("PATH", "").split(os.pathsep) if p] + [
        d for d in (os.path.join(HOME, ".local", "bin"), "/opt/homebrew/bin", "/usr/local/bin")
        if d not in os.environ.get("PATH", "").split(os.pathsep)])
# Skepr's own folders (layout.py): ~/.local/share/skepr/tasks once this machine's data moved
# there, else the old ~/.herdr/tasks (the entry moves it first, so a run sees one or the other).
WHERE = layout.Where()
# HERDR_TASK_STORE: another task list (a test's own), as HERDR_TASK_SETTINGS for settings.
STORE = os.environ.get("HERDR_TASK_STORE") or WHERE.path("tasks")
# Where new task worktrees go (a task keeps the one it has; Settings > Tasks > Worktree folder picks another).
WORKTREES = WHERE.worktrees()


def beside_store(kind, name):
    """A herdr-task file kept beside the task lists: its own place in Skepr's folders, or beside a
    test's own HERDR_TASK_STORE."""
    if os.environ.get("HERDR_TASK_STORE"):
        return os.path.join(os.path.dirname(STORE.rstrip("/")), name)
    return WHERE.path(kind)
LEGACY = os.path.join(HOME, ".config", "herdr-app", "data", "tasks")
SHELLS = {"bash", "zsh", "fish", "sh", "dash", "ksh", "tcsh", "csh", "nu", "xonsh", "pwsh", "powershell", "elvish"}
RANK = {"blocked": 4, "done": 3, "working": 2, "idle": 1}
MAX_RUNNING = 10
GH = os.environ.get("HERDR_TASK_GH") or "gh"
# How often tick asks GitHub about a pull request (ms).
PR_EVERY = 60000


class Fail(Exception):
    pass


class TimedOut(Fail):
    """A program gave no answer within its limit and was stopped. Never an empty answer: code that reads "no
    terminals" or "not merged" from hc or git must not reach that conclusion from a hang."""


def title_lines(title):
    """A title as given -> (its line, the rest): the first line with words, without its markdown heading
    marks ("# "), and the text after it. ("", "") for none."""
    lines = str(title or "").splitlines()
    for i, x in enumerate(lines):
        head = " ".join(re.sub(r"^\s*#{1,6}(?=\s|$)", "", x).split())
        if head:
            return head, "\n".join(lines[i + 1:]).strip("\n").rstrip()
    return "", ""


def title_line(title, n=None):
    """A title on one line, as every screen and message shows it (at most n characters, cut with "…")."""
    s = title_lines(title)[0]
    return s if not n or len(s) <= n else s[:n - 1].rstrip() + "…"


def with_title_text(title, prompt):
    """A brief that keeps what a title of several lines says beyond its first: with no brief, the whole
    title is the brief (as the agent was given it); else the other lines go first, under "Title text"."""
    rest, prompt = title_lines(title)[1], str(prompt or "")
    # Kept already: the whole title is in the brief, or its "Title text" block is (a bare "in" would take a short
    # line for one of the brief's own words and drop it).
    if not rest.strip() or str(title).strip() in prompt or f"## Title text\n\n{rest}\n" in prompt + "\n":
        return prompt
    if not prompt.strip():
        return str(title).strip()
    return f"## Title text\n\n{rest}\n\n{prompt}"


def retitle(task, title):
    """A task's new title, one line of it, losing nothing: an old title of several lines, and the new
    one's other lines, go to the brief."""
    line = title_line(title)
    if not line:
        return
    task["prompt"] = with_title_text(title, with_title_text(task.get("title"), task.get("prompt")))
    task["title"] = line


# Skepr's installer (bin/skepr) puts this file here while it replaces helpers or templates,
# and removes it once `skepr doctor` finds the install whole. Until then nothing copies a helper
# to another machine: not the sync, not a command's self-copy (cli.remote, herdr-artifact's,
# herdr-secret's install --on), so a half-done or wrong copy never reaches every machine.
# It is in Skepr's state folder; an older installer's is at ~/.herdr/sync-hold: either holds.
SYNC_HOLD = os.path.join(WHERE.roots["state"], "sync-hold")
SYNC_HOLDS = (SYNC_HOLD, os.path.join(HOME, ".herdr", "sync-hold"))


def sync_held():
    """Why copies to other machines wait now (the hold's first line), or None."""
    for p in SYNC_HOLDS:
        try:
            with open(p) as f:
                return f.readline().strip() or "held by Skepr's installer"
        except OSError:
            continue
    return None


# Skepr's add-ons (lib/addons.json): one the person switched off in Skepr settings >
# Window is in Everywhere's "off" (the settings file, or HERDR_TASK_SETTINGS), and its
# background work here stops (browsers, the sync to other machines). An experiment ("experiment" there) is off until
# it is turned on (addons.py cmd_experiments): Everywhere's "experiments" has the ones that are on.
EXPERIMENTS = ("autopilot", "calls", "insights")


def off_in(everywhere, name):
    """Whether Everywhere's settings have the add-on off. The usage log's had the id "insights" before there were experiments: an
    off of that time still holds for it, unless it was turned on since as an experiment (lib/addons.js and service/window.ts say
    the same)."""
    off, tried = (x if isinstance(x, list) else [] for x in (everywhere.get("off"), everywhere.get("experiments")))
    if name in EXPERIMENTS:
        return name not in tried
    return name in off or (name == "usage" and "insights" in off and "usage" not in tried)


def addon_off(name):
    path = os.environ.get("HERDR_TASK_SETTINGS") or WHERE.path("settings")
    try:
        with open(path) as f:
            return off_in(json.load(f).get("everywhere") or {}, name)
    except (OSError, ValueError, AttributeError):
        return off_in({}, name)


def now():
    return int(time.time() * 1000)


# ---- the stop log (SHEP-189) ----------------------------------------------------------------------
# Every time an agent goes (Skepr ends it, or its terminal is gone while its task is running),
# one line here: when, what, which terminal, and what Herdr knew then. Kept small: the last
# STOP_LOG_LINES lines. Never raises: logging must not stop the work it records.
STOP_LOG = os.path.join(STORE, ".stops.jsonl")
STOP_LOG_LINES = 500


def stop_note(kind, **fields):
    """Appends {at, kind, ...fields} to the stop log (a JSON line)."""
    try:
        os.makedirs(os.path.dirname(STOP_LOG), exist_ok=True)
        try:
            with open(STOP_LOG) as f:
                lines = f.readlines()
        except OSError:
            lines = []
        lines = lines[-(STOP_LOG_LINES - 1):] + [json.dumps({"at": now(), "kind": kind, **fields}, ensure_ascii=False) + "\n"]
        tmp = f"{STOP_LOG}.{os.getpid()}.tmp"
        with open(tmp, "w") as f:
            f.writelines(lines)
        os.replace(tmp, STOP_LOG)
    except Exception:  # noqa: BLE001 - a log line never stops the agent work it records
        pass


# ---- the real environment -------------------------------------------------------------------
# With a changed HOME, HERDR_APP_HOME or another herdr-core session (a test's), herdr-app and hc
# could still reach the person's real window and core and overwrite every machine's spaces. So
# herdr-task then refuses to run them at all, with why (HERD-55).
GUARDED = {"hc", "herdr-core", "herdr-app"}


def real_home():
    try:
        return pwd.getpwuid(os.getuid()).pw_dir
    except KeyError:
        return os.path.expanduser("~")


def not_real():
    """Why this environment isn't the account's own, or None when it is."""
    env, home = os.environ, real_home()
    same = lambda a, b: os.path.realpath(a) == os.path.realpath(b)
    if env.get("HOME") and not same(env["HOME"], home):
        return f"HOME is {env['HOME']}, not {home}"
    app = env.get("HERDR_APP_HOME")
    if app and not same(app, os.path.join(home, ".config", "herdr-app")):
        return f"HERDR_APP_HOME is {app}"
    if env.get("HC_SESSION") not in (None, "", "default"):
        return f"HC_SESSION is {env['HC_SESSION']}"
    sock = env.get("HC_SOCKET")
    if sock and not any(same(sock, s) for s in (env.get("HC_TERMINAL_SOCKET"), f"/run/user/{os.getuid()}/herdr-core/default.sock") if s):
        return f"HC_SOCKET is {sock}"
    return None


def guard(args):
    """Refuses herdr-app and hc outside the real environment (see not_real)."""
    name = os.path.basename(args[0])
    why = not_real() if name in GUARDED else None
    if why:
        raise Fail(f"refusing to run {name}: {why}. Run herdr-task with the real HOME, HERDR_APP_HOME, "
                   "HC_SESSION and HC_SOCKET: changed ones can reach the real window and wipe its spaces.")


# ---- time limits (SF-135) ---------------------------------------------------------------------------
# Nothing waits for ever: every program run() starts has a limit, chosen by limit_of() unless the caller states one
# (timeout=, None for none, on purpose). Past it the program and everything it started are killed and TimedOut is
# raised. A local hc call normally takes milliseconds (SF-138: 0.55 s at most in 11,544 at a load of 8 to 202), so its
# 20 s and one question to the core (PROBE) also leave a change that waited for a lock time to answer within 30 (waited()).
#
# A limit says only that no answer came. What was asked may still happen (SF-138, measured on hc 0.1.23): a core that is
# frozen carries out every send, run, label and kill it was given once it wakes, though their hc was killed long ago; a core
# that is well holds a send behind a person's unfinished draft for a minute and more, and drops it once its hc is killed. So
# before an hc call is stopped the core that does it (this machine's, and for vm/t3 vm's too) is asked whether it is there,
# and the error says which it was: NotAsked, NotTaken, or a plain TimedOut (asked, no answer: it may be done yet). sent.py
# and launch.py keep what that leaves open.
def _seconds(name, default):
    try:
        return float(os.environ.get(name) or default)
    except ValueError:
        return default


HC_LIMIT = _seconds("HERDR_TASK_HC_LIMIT", 20)
PROBE = min(5, HC_LIMIT)  # the core's time to say it is there, before a local hc call past its limit is stopped
RUN_LIMIT = 30
START_LIMIT = 120      # hc run: an agent's start, its shell and CLI included
GIT_LONG = 600         # the network, and hooks that run tests (pre-push, post-checkout)
GH_CHANGE = 120        # a merge, a pull request or a comment made
HUNG_FOR = 60          # once hc (or gh) didn't answer, its next calls here fail at once for this long
BUDGET = 28            # what a change that waited for a lock still has, waiting included
GIT_SLOW = {"push", "fetch", "pull", "clone", "ls-remote", "merge", "rebase", "worktree", "checkout", "commit", "reset", "clean",
            "cherry-pick"}
_hung = {}             # program -> (when it didn't answer, the words)
_deadline = []         # [since, until] of the last lock wait here


class NotAsked(TimedOut):
    """hc didn't answer a moment ago, so this wasn't even asked: nothing happened, and nothing will."""


class NotTaken(TimedOut):
    """hc send was held (a person's unfinished draft) by a core that is well: nothing was typed, and nothing will be."""


class MaybeStarted(TimedOut):
    """hc run didn't answer: the agent may be running, or start yet. launch.settle_start() finds out."""


def waited(since):
    """A lock was waited for from `since` (time.monotonic()): hc calls after it get only what is left of BUDGET."""
    _deadline[:] = [since, since + BUDGET]


def _hc_verb(args):
    return args[1] if len(args) > 1 else ""


def limit_of(args):
    """The limit in seconds for this command, or None: it may rightly take any time."""
    name = os.path.basename(args[0])
    if args[0] == sys.executable:
        return None  # herdr-task itself (planner: add, start): its own calls are limited
    if name == "hc":
        verb = _hc_verb(args)
        if verb == "exec":
            # another machine: its own --timeout and a margin; without one, what runs there has its own limits
            return int(args[args.index("--timeout") + 1]) + 30 if "--timeout" in args[:-1] else None
        if verb == "run":
            return START_LIMIT
        if verb in ("wait", "attach") or args[1:3] == ["machine", "login"]:
            return None
        if verb == "file":
            return START_LIMIT
        limit = HC_LIMIT
        now_ = time.monotonic()  # (near 0 at a process's start on some Pythons: never compared with a zero)
        if _deadline and _deadline[0] <= now_ < _deadline[1]:
            limit = min(limit, max(5, _deadline[1] - now_))
        return limit
    if name == "git":
        rest = list(args[1:])
        while rest and rest[0] in ("-C", "-c"):
            rest = rest[2:]
        return GIT_LONG if rest and rest[0] in GIT_SLOW else RUN_LIMIT
    if name == os.path.basename(GH):
        return GH_CHANGE if len(args) > 2 and args[2] in ("merge", "create", "edit", "comment") else RUN_LIMIT
    return RUN_LIMIT


def _group(args):
    """Which calls fail at once after one of them hung: local hc (one server), gh (one service)."""
    name = os.path.basename(args[0])
    if name == "hc" and _hc_verb(args) not in ("exec", "run", "wait", "attach", "file"):
        there = _machine(args)
        return f"hc {there}" if there else "hc"
    return "gh" if name == os.path.basename(GH) else None


def _machine(args):
    """The other machine whose core does what this hc call asks (`hc kill vm/t3`), or None: this one's."""
    if _hc_verb(args) not in ("get", "read", "label", "kill", "rm", "keys"):  # (no send: far.py)
        return None
    address = next((a for a in args[2:] if not a.startswith("-")), "")
    return address.split("/")[0] if "/" in address else None


STATUS = ["hc", "server", "status", "--json"]


def status_there(machine):
    return ["hc", "exec", "--on", machine, "--timeout", "5", "--", *STATUS]


def core_answers(machine=None):
    """Whether this machine's herdr-core (or that one's, through this one) answers at all now (within PROBE)."""
    try:
        p = subprocess.Popen(status_there(machine) if machine else STATUS, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, universal_newlines=True)
    except OSError:
        return False
    try:
        p.communicate(timeout=PROBE)
    except subprocess.TimeoutExpired:
        kill_tree(p.pid)
        p.communicate()
        return False
    return p.returncode == 0


def hc_froze():
    """Notes that this machine's core doesn't answer: the next hc calls fail at once for a while, as after one that hung."""
    _hung["hc"] = (time.monotonic(), "herdr-core here doesn't answer")


def hung():
    """What didn't answer in this process lately (hc), or None."""
    hit = _hung.get("hc")
    return hit[1] if hit and time.monotonic() - hit[0] < HUNG_FOR else None


def kill_tree(pid):
    """SIGKILL to pid and everything it started (they would else keep its pipes and go on)."""
    kids = {}
    try:
        out = subprocess.run(["ps", "-A", "-o", "pid=,ppid="], stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
                             universal_newlines=True, timeout=10).stdout
        for line in out.split("\n"):
            p = line.split()
            if len(p) == 2:
                kids.setdefault(int(p[1]), []).append(int(p[0]))
    except (OSError, ValueError, subprocess.SubprocessError):
        pass
    todo = [pid]
    while todo:
        p = todo.pop()
        todo += kids.get(p, [])
        try:
            os.kill(p, signal.SIGKILL)
        except OSError:
            pass


_AUTO = object()


def run(args, cwd=None, check=False, env=None, timeout=_AUTO, input=None):
    guard(args)
    limit = limit_of(args) if timeout is _AUTO else timeout
    group = _group(args)
    there = _machine(args) if group and group != "gh" else None
    hit = _hung.get(group) or (there and _hung.get("hc"))
    if hit and time.monotonic() - hit[0] < HUNG_FOR:
        raise NotAsked(hit[1])
    p = subprocess.Popen(args, cwd=cwd, env=env, stdin=None if input is None else subprocess.PIPE,
                         stdout=subprocess.PIPE, stderr=subprocess.PIPE, universal_newlines=True)
    core = (group or "").startswith("hc") or (os.path.basename(args[0]) == "hc" and _hc_verb(args) == "run")
    here = well = False
    send = core and _hc_verb(args) == "send"
    try:
        try:
            out, err = p.communicate(input, timeout=limit)
        except subprocess.TimeoutExpired:
            here = core and core_answers()
            well = here and (not there or core_answers(there))
            if not well:
                raise
            # the core is well: a slow call gets a little more, a held send no more than a moment
            out, err = p.communicate(timeout=0.1 if send else PROBE)
    except subprocess.TimeoutExpired:
        kill_tree(p.pid)
        try:
            p.communicate(timeout=5)
        except (subprocess.TimeoutExpired, OSError, ValueError):
            pass
        name = os.path.basename(args[0])
        words = " ".join([name, *[a for a in args[1:4] if not a.startswith("-") and "\n" not in a and len(a) < 30][:2]])
        if well and send:
            raise NotTaken(f"`{words}` waited {limit:.0f} s for a person's unfinished draft there and was stopped: nothing was typed.")
        why = f"`{words}` didn't answer in {limit:.0f} s and was stopped. Try again in a minute."
        if group:
            _hung[group] = (time.monotonic(), why)
        if core and not here:
            _hung["hc"] = (time.monotonic(), why)
        raise TimedOut(why)
    except BaseException:
        kill_tree(p.pid)
        raise
    r = subprocess.CompletedProcess(args, p.returncode, out, err)
    if check and r.returncode != 0:
        raise Fail((r.stderr or r.stdout).strip() or f"{args[0]} failed")
    return r


def keep(s):
    """The list on disk now, not only when it closes: what was just done, or is about to be, survives a pass cut short."""
    s.dirty = True
    getattr(s, "save", lambda: None)()


def git(cwd, *args):
    r = run(["git", "-C", cwd, *args])
    return r.returncode == 0, r.stdout.strip(), r.stderr.strip()


class Unreachable(TimedOut):
    """hc answered, but not what was asked: mostly the link to another machine is down. That is not "nothing there"."""


def no_answer(r):
    """Whether this hc call failed for the link to another machine, or for no reason hc names: it says nothing of what was
    asked about. (hc 0.1.23: exit 3 no such terminal, 4 no such machine, 5 "unavailable".)"""
    return r.returncode not in (0, 3, 4)


def terminal(address):
    """What hc knows of this terminal, or None: there is none. Unreachable when hc can't say, as while the link to its
    machine is down (hc_json() says None for both, which reads as "gone")."""
    r = run(["hc", "get", address, "--json"])
    if no_answer(r):
        raise Unreachable(f"{address.split('/')[0]} can't be reached now." if "/" in address else f"hc can't say what {address} is now.")
    try:
        return json.loads(r.stdout) if r.returncode == 0 else None
    except ValueError:
        return None


# ---- one look at this machine (SF-173) --------------------------------------------------------
# A list of every folder's tasks asked herdr-core about each task and each agent, and read the processes for each: a
# hundred programs on a busy machine. While one_look() holds, every terminal is read once (`hc connect`,
# terminal.list) and `hc get` and `hc ls` are answered from it as hc itself answers them; what once() keeps (the
# processes) is read once too. Only for reading: nothing in it may act and then look again.

_local = threading.local()      # each thread's own: hp status lists several folders at once


def _kept():
    return getattr(_local, "look", None)


@contextlib.contextmanager
def one_look():
    if looking():
        yield
        return
    _local.look = {}
    try:
        yield
    finally:
        _local.look = None


def looking():
    return _kept() is not None


def once(key, read):
    """read(), kept for the rest of this look (every time, outside one)."""
    kept = _kept()
    if kept is None:
        return read()
    if key not in kept:
        kept[key] = read()
    return kept[key]


def _terminals():
    """Every live terminal's record by address, or None: this hc can't say it in one call."""
    request = {"jsonrpc": "2.0", "id": 1, "method": "terminal.list", "params": {}}
    r = run(["hc", "connect"], input=json.dumps(request) + "\n")
    try:
        for line in r.stdout.split("\n"):
            answer = json.loads(line) if line.strip() else {}
            if answer.get("id") == 1:
                return {t["address"]: t for t in answer["result"]["terminals"]}
    except (ValueError, KeyError, TypeError, AttributeError):
        pass
    return None


def live_records():
    """This look's live terminals' records ([] outside one, or when hc can't say them in one call)."""
    terminals = once("terminals", _terminals) if looking() else None
    return [t for t in (terminals or {}).values() if t.get("state") == "live"]


def process_rows(run_):
    """`ps` of every process: "pid ppid started args" lines, read once in a look. run_: the caller's run()."""
    return once("processes", lambda: run_(["ps", "-axo", "pid=,ppid=,lstart=,args="],
                                          env=dict(os.environ, LC_ALL="C", LANG="C")).stdout)


def _brief(t):
    """A record as `hc ls` gives it: no labels or foreground, the status as a word, and its agent's name."""
    out = {k: t[k] for k in ("address", "name", "parent", "cwd", "state", "template", "turn") if t.get(k) is not None}
    st = t.get("status")
    if st:
        out["status"] = st.get("state") if isinstance(st, dict) else st
    # hc names it after the app the agent reported (still there once it died), else the program it was started with
    agent = (st.get("app") if isinstance(st, dict) else None) or os.path.basename((t.get("argv") or [""])[0])
    if agent:
        out["agent"] = agent
    return out


def _seen(args):
    """This look's answer to `hc <args> --json`, or None: hc itself has to be asked."""
    get = len(args) == 2 and args[0] == "get"
    wanted = args[1:]
    ls = args[:1] == ("ls",) and len(wanted) % 2 == 0 and all(a == "--label" for a in wanted[::2])
    if not get and not ls:
        return None
    terminals = once("terminals", _terminals)
    if terminals is None:
        return None
    if get:
        return dict(terminals[args[1]]) if args[1] in terminals else None   # a finished one: ask
    labels = [a.split("=", 1) for a in wanted[1::2]]
    return {"terminals": [_brief(t) for t in terminals.values()
                          if t.get("state") == "live" and all((t.get("labels") or {}).get(k) == v for k, v in labels)]}


def hc_json(*args):
    if looking():
        seen = _seen(args)
        if seen is not None:
            return seen
    r = run(["hc", *args, "--json"])
    if r.returncode != 0:
        return None
    try:
        return json.loads(r.stdout)
    except ValueError:
        return None
APP_HOME = os.path.join(HOME, ".config", "herdr-app")
# Where a machine that only runs tasks keeps the chat's question-card hook (mods/chat/ask-hook.sh
# with ask-end.py and codex-review.py), synced there beside herdr-task (machines.manifest; launch.ask_hook runs it).
ASK_HOME = os.path.join(".local", "share", "herdr", "ask")
# ---- this herdr-task ------------------------------------------------------------------------
# herdr-task is a thin entry beside this package; on another machine it is one zipapp holding
# both (remote installs it as ~/.local/bin/herdr-task). ENTRY is what runs it again (agents' own
# commands, _track, the scheduler); bundle() is all of it as that one file.
PACKAGE = os.path.dirname(os.path.realpath(__file__))
_OUTER = os.path.dirname(PACKAGE)
ENTRY = _OUTER if os.path.isfile(_OUTER) else os.path.join(_OUTER, "herdr-task")


# What herdr-task read of itself at its start (its hold(), SF-174); none: imported some other way.
_HELD = getattr(globals().get("__loader__"), "held", None)


def package_files(disk=False):
    """herdr_task's own .py files, its subpackages' too, as paths under PACKAGE."""
    found = _HELD if _HELD and not disk else (os.path.join(d, f) for d, _, files in os.walk(PACKAGE) for f in files)
    return sorted(os.path.relpath(p, PACKAGE).replace(os.sep, "/")
                  for p in found if p.endswith(".py") and p.startswith(PACKAGE + os.sep))


def _source(path, disk):
    if _HELD and path in _HELD and not disk:
        return _HELD[path][0]
    with open(path, "rb") as f:
        return f.read()


def bundle(disk=False):
    """This herdr-task as one runnable file (a zipapp), the same bytes for the same code: the version this command
    runs, or with disk the one installed now (the scheduler starts again when that changes)."""
    if zipfile.is_zipfile(ENTRY):
        with open(ENTRY, "rb") as f:
            return f.read()
    entry = _source(ENTRY, disk)
    buf = io.BytesIO()
    buf.write(b"#!/usr/bin/env python3\n")
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as z:
        z.writestr(zipfile.ZipInfo("__main__.py", (1980, 1, 1, 0, 0, 0)), entry, zipfile.ZIP_DEFLATED)
        for name in package_files(disk):
            z.writestr(zipfile.ZipInfo(f"herdr_task/{name}", (1980, 1, 1, 0, 0, 0)), _source(os.path.join(PACKAGE, name), disk),
                       zipfile.ZIP_DEFLATED)
    return buf.getvalue()
