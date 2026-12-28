"""The one place that talks to hc, herdr-app and herdr-task (CLI-5).

Tests replace the executables through HP_HC / HP_HERDR_APP. Skepr's own tools are not run any more:
the news loop, `hp status` and `hp doctor` call herdr_task by import (`tasks_module`), each call under a thread and a time limit
(`Adapter._imported`: a subprocess could be killed at its timeout, an import cannot); a hook reads only `herdr_task.directory`.
`assistants` and `hc ls` are cached for CACHE_TTL_S seconds (hooks run often).
"""
import importlib
import json
import os
import subprocess
import sys
import threading
import time

from hp.fsutil import atomic_write

CACHE_TTL_S = 10
DEFAULT_TIMEOUT_S = 5
# `herdr-task assistants` (now machines.directory()) measured 3.4-4.3 s live as a subprocess (the other calls: under 0.2 s), so it gets longer.
ASSISTANTS_TIMEOUT_S = 15
# machines.tell() can wait on a person who is typing and on a slow hop: herdr-task's own `tell-assistant` cut it at TELL_WAIT (60 s,
# machines.py) and a subprocess was killed at 90 s. The import runs in a thread that is given up on after the same 60 s (M5.5): the loop's
# tick is held back that long at most, and a late delivery after that is possible, so the timeout message says it may have been delivered (the digest is then sent again on a later tick)
SEND_TIMEOUT_S = 60
# `list --all` (commands.list_groups(); the news loop's one call per tick, 3.3 MB live as `herdr-task list --all --json`) is 0.4-1 s normally but passed 15 s three
# times in a row on 2026-11-21 (once right after a Skepr restart), so it has its own limit; a failure is a retry on the next tick
TASK_LIST_TIMEOUT_S = 30
# `hp status` asks once per folder, all at the same time; a folder that does not answer in this time is "unknown" (CLI-26)
STATUS_TASK_TIMEOUT_S = 8
LOOP_LABEL = ("herdr.projects", "loop")      # the news loop's terminal (docs/projects/09a 6.5)
LOOP_NAME = "herdr-projects-news"


def tasks_bin():
    """The sibling mod's folder that holds herdr_task, found from where hp itself is installed (<mods>/projects-sidebar/lib/hp/ here,
    <mods>/tasks/bin there), never from a home folder: the folder of the package, or herdr-task itself when that is a zipapp
    (herdr_task/ is inside it and Python imports from a zip on sys.path). None when the sibling is not there."""
    mods = os.path.dirname(os.path.dirname(os.path.dirname(os.path.dirname(os.path.realpath(__file__)))))
    bin_dir = os.path.join(mods, "tasks", "bin")
    if os.path.isdir(os.path.join(bin_dir, "herdr_task")):
        return bin_dir
    entry = os.path.join(bin_dir, "herdr-task")
    if os.path.isfile(entry):
        import zipfile
        if zipfile.is_zipfile(entry):
            return entry
    return None


_IMPORT_LOCK = threading.Lock()


def tasks_module(name):
    """`herdr_task.<name>`, imported when it is needed: before that nothing is added to sys.path or imported (a hook imports only
    `directory`: HK-PERF-1). Raises ImportError when herdr_task is not beside hp or has no such module (an older Skepr)."""
    with _IMPORT_LOCK:           # `hp status` asks from several threads: a first import of a module full of cross imports is done by one at a time
        path = tasks_bin()
        if path is not None and path not in sys.path:
            sys.path.append(path)     # last: nothing of ours is shadowed
        return importlib.import_module("herdr_task." + name)


def import_directory():
    """`herdr_task.directory` (the Assistants directory from the cached reach map), the one module a hook imports."""
    return tasks_module("directory")


class ExternalError(Exception):
    """An external command is missing, failed, timed out or printed garbage (exit code 6). `result` is what a hook trace
    records: error, timeout (its own limit) or deadline (the run's)."""

    def __init__(self, message="", result="error"):
        super().__init__(message)
        self.result = result


def _expect(ok, tool, what):
    if not ok:
        raise ExternalError("%s printed an unexpected shape (%s)" % (tool, what))


class NotFound(ExternalError):
    """`hc get` says the terminal does not exist."""


class Adapter:
    def __init__(self, tools, timeout=DEFAULT_TIMEOUT_S, cache_dir=None, now=None, use_cache=True, env=None,
                 assistants_timeout=ASSISTANTS_TIMEOUT_S, send_timeout=SEND_TIMEOUT_S, task_list_timeout=TASK_LIST_TIMEOUT_S,
                 status_timeout=STATUS_TASK_TIMEOUT_S, directory_home=None, directory_env=None):
        self.tools = tools
        self.directory_home = directory_home      # where assistants_cached() looks for the reach map: layout.Where's home and env
        self.directory_env = directory_env        # (None, None: this account's own; a scratch home passes its path and only HERDR_TASK_STORE)
        self.timeout = timeout
        self.assistants_timeout = assistants_timeout
        self.task_list_timeout = task_list_timeout
        self.status_timeout = status_timeout
        self.send_timeout = send_timeout
        self.cache_dir = cache_dir
        self.now = now
        self.use_cache = use_cache and cache_dir is not None
        self.env = env
        self.deadline = None     # time.monotonic() value after which no call is started and a running one is cut (HK-TO-2): the run's own
        self.deadline_hit = False    # a call was refused or cut by the deadline (HK-TO-3)
        self.trace = None            # a hooktrace.Trace of a hook run: every outside call is timed into it (HK-TO-4)
        self.window_timeout = None   # a hook run (HK-TO-5): `herdr-app ls` gets this limit and is asked once a run, whoever asks again
        self._window = None          # its answer, or its failure

    def _json(self, tool, args, timeout=None):
        t0, result = time.monotonic(), "ok"
        try:
            return self._json_call(tool, args, timeout)
        except ExternalError as e:
            result = getattr(e, "result", "error")
            raise
        finally:
            if self.trace is not None:
                self.trace.call(tool + " " + args[0], t0, result)

    def _json_call(self, tool, args, timeout=None):
        timeout = timeout or self.timeout
        capped = False
        if self.deadline is not None:
            remaining = self.deadline - time.monotonic()
            if remaining < 0.05:
                self.deadline_hit = True
                raise ExternalError("%s %s not started: the hook is out of time" % (tool, " ".join(args)), "deadline")
            capped = remaining < timeout
            timeout = min(timeout, remaining)
        cmd = [self.tools[tool]] + args
        try:
            done = subprocess.run(cmd, capture_output=True, text=True, timeout=timeout, env=self.env)
        except subprocess.TimeoutExpired:
            self.deadline_hit = self.deadline_hit or capped
            raise ExternalError("%s %s timed out after %s s" % (tool, " ".join(args), timeout), "deadline" if capped else "timeout")
        except OSError as e:
            raise ExternalError("cannot run %s: %s" % (tool, e))
        try:
            data = json.loads(done.stdout)
        except ValueError:
            data = None
        if done.returncode != 0:
            error = data.get("error") if isinstance(data, dict) else None
            if isinstance(error, dict) and error.get("kind") == "not_found":
                raise NotFound(error.get("message", "not found"))
            raise ExternalError("%s %s failed (exit %d): %s" % (tool, " ".join(args), done.returncode,
                                                                (done.stderr or done.stdout).strip()[:200]))
        if data is None:
            raise ExternalError("%s %s did not print JSON" % (tool, " ".join(args)))
        return data

    def _imported(self, label, module, call, timeout=None):
        """`call(herdr_task.<module>)` (a call into herdr_task) in a thread of its own, given up on after `timeout` seconds: an import cannot
        be killed as a subprocess was, so the caller is freed and a late answer is thrown away (the thread is a daemon and ends with the
        process; what it holds, a lock file for one, stays until then: the reach lock can be held for up to about 150 s by a probe, and a later call waits on it). The module is imported here first, outside the limit (a cold import
        is a few hundred ms of work, not a wait on anyone). Any failure of the call is an ExternalError, as a failed command was."""
        timeout = timeout or self.timeout
        box = {}

        def run():
            try:
                box["result"] = call(loaded)
            except BaseException as e:           # a thread must not die silently: the caller gets it as an ExternalError
                box["error"] = e

        t0, result = time.monotonic(), "ok"
        try:
            try:
                loaded = tasks_module(module)
            except Exception as e:               # not there (an older Skepr), or broken: the call is not made
                result = "error"
                raise ExternalError("%s: herdr_task.%s is not available: %s: %s" % (label, module, type(e).__name__, e))
            worker = threading.Thread(target=run, daemon=True)
            worker.start()
            worker.join(timeout)
            if worker.is_alive():
                result = "timeout"
                raise ExternalError("%s timed out after %s s (a late answer is dropped; a send may still have been delivered)" % (label, timeout), "timeout")
            if "error" in box:
                error = box["error"]
                result = "error"
                raise ExternalError("%s failed: %s" % (label, str(error).strip()[:300] or type(error).__name__))
            return box["result"]
        finally:
            if self.trace is not None:
                self.trace.call(label, t0, result)

    def _cached(self, name, fetch):
        path = os.path.join(self.cache_dir, name + ".json") if self.use_cache else None
        if path:
            try:
                with open(path, encoding="utf-8") as f:
                    entry = json.load(f)
                if 0 <= self.now() - entry["ts"] < CACHE_TTL_S:
                    if self.trace is not None:
                        self.trace.call(name, time.monotonic(), "cache")
                    return entry["data"]
            except (OSError, ValueError, KeyError, TypeError):
                pass
        data = fetch()
        if path:
            try:
                atomic_write(path, json.dumps({"ts": self.now(), "data": data}))
            except OSError:
                pass
        return data

    def hc_get(self, address):
        data = self._json("hc", ["get", address, "--json"])
        _expect(isinstance(data, dict) and isinstance(data.get("labels", {}), dict), "hc get", "an object with labels")
        return data

    def hc_ls(self):
        data = self._cached("hc-ls", lambda: self._json("hc", ["ls", "--json"]))
        _expect(isinstance(data, dict) and all(isinstance(t, dict) for t in data.get("terminals", [])),
                "hc ls", "an object with terminals")
        return data

    def herdr_app_ls(self):
        if self.window_timeout is None:
            return self._herdr_app_ls()
        if self._window is None:         # a failure is kept too: the three parts of a prompt's hook must not wait for the window one after another
            try:
                self._window = (self._herdr_app_ls(min(self.timeout, self.window_timeout)), None)
            except ExternalError as e:
                self._window = (None, e)
        data, error = self._window
        if error is not None:
            raise error
        return data

    def _herdr_app_ls(self, timeout=None):
        data = self._json("herdr-app", ["ls"], timeout)
        spaces = data.get("spaces") if isinstance(data, dict) else None
        _expect(isinstance(spaces, list) and all(
            isinstance(s, dict) and isinstance(s.get("id"), str) and all(
                isinstance(t, dict) and isinstance(t.get("id"), str) and all(
                    isinstance(x, dict) and isinstance(x.get("terminal"), str) for x in t.get("terminals", []))
                for t in s.get("tabs", []))
            for s in spaces), "herdr-app ls", "spaces with ids")
        return data

    def assistants(self):
        """The Assistants of every machine reachable from here, as `herdr-task assistants` listed them: `machines.directory()`, which reads
        the reach map and probes the other machines when the map is older than 30 s. Not for a hook (that is `assistants_cached`)."""
        data = self._cached("assistants", lambda: self._imported(
            "the assistants directory (machines.directory)", "machines", lambda machines: machines.directory()[1], self.assistants_timeout))
        _expect(isinstance(data, list) and all(isinstance(a, dict) for a in data), "machines.directory", "a list of objects")
        return data

    def assistants_cached(self):
        """The Assistants directory a hook sees: the reach map Skepr's scheduler keeps, read from its file, never a
        subprocess and never a probe. It can be behind by the scheduler's refresh interval (5 minutes) and older when no scheduler runs: a
        new Assistant may be missing, a closed or moved one still listed (WHO-19); its age is not checked. Raises ExternalError when there
        is no usable map (a fresh machine, a corrupt file, no herdr_task beside hp): the directory is then unknown, as when the call failed."""
        t0, result = time.monotonic(), "ok"
        try:
            try:
                found = import_directory().read(home=self.directory_home, env=self.directory_env)
            except ImportError as e:
                raise ExternalError("herdr_task.directory is not available: %s" % e)
            except Exception as e:          # never a hook's failure: an unreadable map is an unknown directory
                raise ExternalError("the reach map cannot be read: %s" % e)
            if found is None:
                raise ExternalError("there is no reach map to read the Assistants from (not made yet, empty or unreadable)")
            return found[0]
        except ExternalError as e:
            result = getattr(e, "result", "error")
            raise
        finally:
            if self.trace is not None:
                self.trace.call("reach map", t0, result)

    def hold_leads(self, path):
        """`herdr_task.leads.hold`: nobody else decides who leads until the function it returns is called."""
        return self._imported("which session leads", "leads", lambda leads: leads.hold(path, 20), self.send_timeout)

    def choose_lead(self, projects, slug, terminal, follow, path):
        """`herdr_task.leads.choose`: which session leads the project from now on (hp project)."""
        return self._imported("which session leads", "leads", lambda leads: leads.choose(projects, slug, terminal, follow, path), self.send_timeout)

    def lead_again(self, projects, slug, entry):
        """`herdr_task.leads.again`: whether the session that led is still there (hp project undo's plan; only looks)."""
        return self._imported("which session leads", "leads", lambda leads: bool(leads.again(projects, slug, entry)), self.send_timeout)

    def restore_leads(self, projects, entries, path):
        """`herdr_task.leads.restore`: the sessions that led before the change an undo takes back: {project: terminal or None}."""
        return self._imported("which session leads", "leads", lambda leads: leads.restore(projects, entries, path), self.send_timeout)

    def told(self):
        """The record of the messages `herdr-task tell` brought: a list, empty when there is none (a file read, never a process)."""
        try:
            directory = import_directory()
            found = directory.load(os.path.join(directory.store(home=self.directory_home, env=self.directory_env), directory.TOLD_FILE))
        except Exception:       # an older herdr_task, no herdr_task: nothing was passed on
            return []
        return [e for e in found.values() if isinstance(e, dict)] if isinstance(found, dict) else []

    def core_name(self):
        data = self._json("hc", ["server", "status", "--json"])
        core = data.get("core") if isinstance(data, dict) else None
        name = core.get("name") if isinstance(core, dict) else None
        _expect(isinstance(name, str) and name, "hc server status", "core.name")
        return name

    def machines_reach(self):
        """The machines this one reaches and their link names, as `herdr-task machines reach --json` listed them, from the cached reach map
        (herdr_task.directory: only a hook asks, and a hook never probes). Raises ExternalError when there is no usable map."""
        t0, result = time.monotonic(), "ok"
        try:
            try:
                directory = import_directory()
                found = directory.load(directory.reach_path(home=self.directory_home, env=self.directory_env))
                graph = found.get("graph") if isinstance(found, dict) else None
                machines = directory.machine_rows(graph) if isinstance(graph, dict) else None
            except ImportError as e:
                raise ExternalError("herdr_task.directory is not available: %s" % e)
            except Exception as e:          # never a hook's failure: an unreadable map is an unknown answer
                raise ExternalError("the reach map cannot be read: %s" % e)
            if machines is None:
                raise ExternalError("there is no reach map to read the machines from (not made yet, empty or unreadable)")
            return {"at": found.get("at"), "machines": machines}
        except ExternalError as e:
            result = getattr(e, "result", "error")
            raise
        finally:
            if self.trace is not None:
                self.trace.call("reach map", t0, result)

    def task_list_all(self):
        """Every folder's tasks in one call (`commands.list_groups()`, what `herdr-task list --all --json` printed: recon item 14); the shape is the caller's to check."""
        return self._imported("list --all", "commands", lambda commands: commands.list_groups(None), self.task_list_timeout)

    def task_list_folder(self, folder):
        """One folder's tasks (`commands.list_groups([folder])`, what `herdr-task list --folder <folder> --json` printed): {folder, name, kind, tasks,
        archived}; the caller checks the shape."""
        def read(commands):
            groups = commands.list_groups([folder])
            if not groups:
                raise ValueError("no such folder: %s" % folder)
            return groups[0]
        return self._imported("list --folder", "commands", read, self.status_timeout)

    def tell_assistant(self, target, text):
        """Send `text` to an Assistant. True when Skepr held the message back because the person is typing to it.
        Raises ExternalError when it was not sent (no such Assistant, not reachable, timed out)."""
        def send(machines):
            try:
                return machines.tell(target, text)
            except Exception as e:      # herdr_task's Fail: said as `herdr-task tell-assistant` said it
                raise RuntimeError("Not delivered to %s: %s" % (target, str(e).strip()))
        data = self._imported("tell-assistant (machines.tell)", "machines", send, self.send_timeout)
        return isinstance(data, dict) and bool(data.get("held"))

    def loop_terminals(self):
        """The live terminals that carry the news loop's label (`hc ls --label`, which does not print labels itself)."""
        data = self._json("hc", ["ls", "--label", "%s=%s" % LOOP_LABEL, "--json"])
        terminals = data.get("terminals") if isinstance(data, dict) else None
        _expect(isinstance(terminals, list) and all(isinstance(t, dict) for t in terminals), "hc ls --label",
                "an object with terminals")
        return [t for t in terminals if t.get("state") != "finished"]

    def kill(self, address):
        """Stop a terminal (`hc kill`); used to stop the news loop on uninstall (INS-16)."""
        self._json("hc", ["kill", address, "--json"])

    def start_loop(self, hp_path):
        """Start the news loop as a terminal of its own, not a child of whoever calls (`--no-parent`, docs/projects/09a 6.5)."""
        self._json("hc", ["run", "--bg", "--json", "--no-parent", "--keep", "--name", LOOP_NAME,
                          "--label", "%s=%s" % LOOP_LABEL, "--", "python3", hp_path, "news", "--loop"])
