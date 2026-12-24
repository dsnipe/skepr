"""Running the news loop (docs/projects/09a 6.4, 6.5): the loop itself, its singleton and `--ensure`."""
import fcntl
import hashlib
import os
import sys
import time

from hp.adapter import ExternalError, NotFound
from hp.news import DEAD_AFTER_INTERVALS

FALLBACK_SLEEP_S = 60       # after a tick that raised: never exit, never spin
WATCH_EVERY_S = 15          # how often a sleeping loop looks at its own code (herdr-task's scheduler looks every 15 s too)
SETTLE_S = 1.0              # a changed code is read twice this far apart: an update still swapping files is not run
MOD_ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.realpath(__file__))))      # mods/projects-sidebar


def pid_alive(pid):
    try:
        os.kill(pid, 0)
    except ProcessLookupError:
        return False
    except PermissionError:
        return True
    return True


def _fresh_beat(store, now, interval_s):
    """(time, pid) of a heartbeat young enough to be a running loop's, else None."""
    beat = store.heartbeat()
    if beat and (now - beat[0]).total_seconds() <= DEAD_AFTER_INTERVALS * interval_s:
        return beat
    return None


def other_loop(store, me, now, interval_s):
    """The pid of another running loop on this computer (NEWS-18), or None. The heartbeat names the loop that ticked last."""
    beat = _fresh_beat(store, now, interval_s)
    return beat[1] if beat and beat[1] != me and pid_alive(beat[1]) else None


SHELLS = {"sh", "bash", "zsh", "fish", "dash", "ksh", "tcsh", "csh", "login", "nu", "pwsh", "xonsh", "elvish"}


def holds_shell(terminal):
    """A labelled terminal whose program is a login shell: what a kept terminal comes back as after a reboot, with no loop in it.
    A terminal whose program is not told is not called a shell (a second loop is worse than a late one)."""
    program = os.path.basename(str(terminal.get("agent") or "")).lstrip("-")
    return program in SHELLS


def loop_terminals(adapter, log):
    """(running, leftovers): the labelled terminals that may hold the loop, and those that hold only a shell. None when Herdr
    cannot be asked."""
    try:
        found = adapter.loop_terminals()
    except ExternalError as e:
        log("news: cannot look for the loop's terminal: %s" % e)
        return None
    return [t for t in found if not holds_shell(t)], [t for t in found if holds_shell(t)]


def ensure(store, adapter, hp_path, now, interval_s, log):
    """Start the loop unless one runs: a fresh heartbeat of a live process, or a live labelled terminal with a program in it,
    not a shell (a label alone is not a loop: after a reboot a kept terminal holds a login shell and a stale beat). Returns "running" or "started". Parallel calls start exactly one: the whole
    check-and-start runs under a file lock, so a second caller finds the first one's terminal (NEWS-16)."""
    os.makedirs(store.directory, exist_ok=True)
    with open(os.path.join(store.directory, "ensure.lock"), "a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        beat = _fresh_beat(store, now, interval_s)
        if beat and pid_alive(beat[1]):
            return "running"
        found = loop_terminals(adapter, log)
        running, leftovers = found or ([], [])      # Herdr cannot be asked: as before, nothing is known to run
        if running:
            return "running"
        for terminal in leftovers:      # a shell wearing the loop's label (and name): replaced, so there is never a second loop
            address = terminal.get("address")
            try:
                adapter.kill(address)
            except NotFound:
                pass        # gone since it was listed
            except ExternalError as e:
                log("news: cannot close the leftover shell %s, so the loop is not started: %s" % (address, e))
                return "running"
            log("news: closed a leftover shell (%s) that held no loop" % address)
        adapter.start_loop(hp_path)
        log("news: started the news loop%s" % (" (replacing the leftover shell)" if leftovers else ""))
        return "started"


def code_signature(mod_root=None):
    """A sha1 over the code a loop runs from: bin/hp, every .py under lib/hp of its mod folder and herdr_task beside it, by name and content (not
    mtimes: an update swaps the folder in one step and keeps nothing's mtime in order). Prompts and the sidebar's files are
    not part of it: the loop does not import them. None while bin/hp or lib/hp/cli.py is missing."""
    mod_root = mod_root or MOD_ROOT
    if not (os.path.isfile(os.path.join(mod_root, "bin", "hp")) and os.path.isfile(os.path.join(mod_root, "lib", "hp", "cli.py"))):
        return None         # the code is gone or not there yet (a swap in progress, an uninstall): never a reason to start again
    paths = [os.path.join("bin", "hp")]
    # herdr_task of the tasks mod beside it too: hp holds it for as long as it runs (SF-174)
    tasks = os.path.join(mod_root, "..", "tasks", "bin")
    for top in (os.path.join(mod_root, "lib", "hp"), os.path.join(tasks, "herdr_task")):
        for directory, folders, files in os.walk(top):
            folders[:] = sorted(d for d in folders if d != "__pycache__")
            paths += [os.path.relpath(os.path.join(directory, f), mod_root) for f in sorted(files) if f.endswith(".py")]
    digest = hashlib.sha1()
    for rel in paths:
        try:
            with open(os.path.join(mod_root, rel), "rb") as f:
                body = f.read()
        except OSError:
            body = b"\0missing"
        digest.update(rel.encode() + b"\0" + body + b"\0")
    return digest.hexdigest()


def reexec_argv():
    """This process again, as it was started (`python3 .../bin/hp news --loop`)."""
    return [sys.executable, os.path.realpath(sys.argv[0])] + sys.argv[1:]


class CodeWatch:
    """The loop's look at its own code (NEWS-36). `signature` is read when the loop starts; `moved()` says the code on disk now
    differs from it and has stayed so for `settle_s`. The loop then starts itself again with `reexec()` (os.execv: the same
    process, so the same pid, the same terminal and label, no lock to give back: ensure.lock is only held inside ensure()).
    The new process reads its own signature at its start, so it re-execs again only for a further change: no storm."""

    def __init__(self, signature=code_signature, reexec=None, settle_s=SETTLE_S, sleep=time.sleep):
        self.signature, self.settle_s, self.sleep = signature, settle_s, sleep
        self.reexec = reexec or (lambda: os.execv(sys.executable, reexec_argv()))
        self.started = signature()

    def moved(self):
        now = self.signature()
        if now is None or now == self.started:
            return False
        self.sleep(self.settle_s)
        return self.signature() == now


def run_loop(step, stop, log, watch=None, watch_every_s=WATCH_EVERY_S):
    """Call `step()` until `stop` (a threading.Event) is set; it returns the seconds to sleep, or None when this loop
    must give way to another one. An exception in a step is logged and the loop sleeps on (NEWS-11). With a `watch`
    (CodeWatch) the sleep is cut into `watch_every_s` pieces; when the code changed, the loop starts itself again between two
    ticks (never inside one). If that fails the old code runs on and the change is not tried again until it changes once more."""
    while not stop.is_set():
        try:
            pause = step()
        except Exception as e:      # the loop's whole job is to keep going
            log("news: tick failed: %s: %s" % (type(e).__name__, e))
            pause = FALLBACK_SLEEP_S
        if pause is None:
            return
        left = pause
        while True:
            if watch is None:
                stop.wait(left)
                break
            piece = min(left, watch_every_s)
            if stop.wait(piece) or stop.is_set():
                break
            left -= piece
            if watch.moved() and not stop.is_set():      # a SIGTERM that came during the settle wait ends the loop, not restarts it
                log("news: its code changed, starting again on the new code")
                try:
                    watch.reexec()
                except Exception as e:      # a failed exec leaves this process as it was
                    log("news: cannot start again (%s: %s); running on the old code" % (type(e).__name__, e))
                    watch.started = watch.signature()
            if left <= 0:
                break
