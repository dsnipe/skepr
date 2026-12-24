#!/usr/bin/env python3
"""The fork's own Python tests (every test/test_*.py), in parallel (stdlib only, Python 3.9+).

    python3 test/tools/run_fork.py --bg      # "running, log at …" at once
    python3 test/tools/run_fork.py --wait    # up to 9 minutes; the result, or "still running"
    python3 test/tools/run_fork.py           # in the foreground
    python3 test/tools/run_fork.py --known test/known-failures/linux-fork.txt --shard 1/2    # CI: half the tests

* Each test file is split into units (a test class; a test for the slowest classes, SPLIT). Units run as separate
  processes, -j at a time, each with its own throwaway HOME and scratch folder, PATH without hc and herdr-app.
  Units with a tight timeout or a real sleep (SERIAL) run one at a time afterwards.
* -j: min(4, cores - 1); at a 1-minute load above 60, at most 2 (fewer workers instead of waiting).
* One suite of this repo at a time: it refuses while another run_fork, run_parallel or unittest run of this repo (any
  of its worktrees) goes on (--force). Another project's run is not waited for.
* Every unit reads warm bytecode (PYTHONPYCACHEPREFIX = <common git dir>/herdr-checks/pycache), compiled before the
  first one; entries of folders that are gone are dropped. Nothing is written in the tree.
* The log, per-test times (<log>.times.csv; --times prints the slowest) and the results are in <git dir>/herdr-checks/.
  A clean tree's result is kept by its tree hash in <common git dir>/herdr-checks/<tree>.json and reused (--again).
* A failure that the base (where this branch leaves --base, main) has too is "known"; the base's result comes from
  that cache, else from a run on a `git archive` of it. --known FILE takes the known failures from a list instead
  (test/known-failures/, for CI): no base run; a listed test that passes is named, so the list can shrink, and each new
  failure's traceback is printed (cut when long).
* Exit: 0 no new failures, 1 new ones (or the run broke), 2 refused or bad use, 3 still running (--wait).
"""
import argparse
import concurrent.futures
import csv
import fcntl
import glob
import json
import os
import shutil
import signal
import subprocess
import sys
import tempfile
import threading
import time
import unittest

SCRIPT = os.path.abspath(__file__)
PATH = "/usr/bin:/bin:/opt/homebrew/bin"   # no hc, no herdr-app (docs/testing.md, Rules)
UNIT_TIMEOUT = 900
WAIT = 540

# Run one at a time, after the parallel lane: a module, a class or one test, with the reason.
SERIAL = {
    "test_ask_hook.AskHook": "the hook's own waits of 1-2 s",
    "test_herdr_artifact_crop.Crop.test_reading_a_tall_picture_is_linear": "asserts under 0.5 s of processor time",
    "test_herdr_artifact_publish.Publish.test_a_hanging_checker_times_out": "CHECK_TIMEOUT 0.5 s",
    "test_herdr_browser_args.BrowserArgs.test_a_page_that_doesnt_answer_is_refused_with_why": "a connect limit of 0.5 s",
    "test_herdr_browser_args.BrowserAnswers": "herdr-browser's own waits of 2 s",
    "test_herdr_task.HerdrTask.test_tell_always_says_whether_it_arrived": "a wait of 1 s",
    "test_herdr_task.DoubleStart.test_reads_never_wait_for_a_busy_list_and_a_status_gives_up": "STATUS_WAIT 0.5 s",
    "test_herdr_task.DetachedActions": "HERDR_TASK_ACTION_WAIT 0.5 s",
    "test_restart.Detach.test_handoff": "a helper left running behind a command",
}
# Classes so slow that one class would be the longest job of the parallel lane: one unit per test.
SPLIT = {"test_planner.Link", "test_planner.Board", "test_install.Install"}


# ---- planning ----

def modules(root):
    return sorted(os.path.basename(p)[:-3] for p in glob.glob(os.path.join(root, "test", "test_*.py")))


def serial_key(tid):
    return next((k for k in SERIAL if tid == k or tid.startswith(k + ".")), None)


def unit_of(tid):
    cls = tid.rsplit(".", 1)[0]
    key = serial_key(tid)
    if (key and key.count(".") >= tid.count(".")) or cls in SPLIT:
        return tid
    return cls


def plan(ids, times=None):
    """(parallel, serial): lists of (unit, [ids]), the parallel one longest first (by the last run's times)."""
    times = times or {}
    par, serial = {}, {}
    for t in ids:
        (serial if serial_key(t) else par).setdefault(unit_of(t), []).append(t)

    def cost(kv):
        known = sum(times.get(t, 0) for t in kv[1])
        return (-known, kv[0].rsplit(".", 1)[0] not in SPLIT, -len(kv[1]), kv[0])
    return sorted(par.items(), key=cost), sorted(serial.items())


BUSY_LOAD = 60   # a 1-minute load above this (docs/develop.md: at most two tasks at once) starts the run with fewer workers


def default_jobs(cores, load=0.0):
    jobs = max(1, min(4, cores - 1))
    return min(jobs, 2) if load > BUSY_LOAD else jobs


# ---- one unit (a child process) ----

class Timed(unittest.TextTestResult):
    def __init__(self, *a, **kw):
        super().__init__(*a, **kw)
        self.times, self.bad, self.started, self.fixtures, self.why = {}, set(), {}, [], {}

    def said(self, test, err, what=""):
        """Kept for --known's report (tracebacks): the test's traceback, a subtest's under its test."""
        text = what + self._exc_info_to_string(err, test)
        self.why[test.id()] = self.why.get(test.id(), "") + text

    def startTest(self, test):
        self.started[test.id()] = time.monotonic()
        super().startTest(test)

    def stopTest(self, test):
        super().stopTest(test)
        self.times[test.id()] = time.monotonic() - self.started.get(test.id(), time.monotonic())

    def addError(self, test, err):
        self.bad.add(test.id())
        self.said(test, err)
        self.fixture(test)
        super().addError(test, err)

    def addSkip(self, test, reason):
        self.fixture(test)
        super().addSkip(test, reason)

    def fixture(self, test):
        """A setUpClass or setUpModule that raised or skipped: unittest then never starts that class's tests."""
        name = test.id()
        if name.startswith(("setUpClass (", "setUpModule (")):
            self.fixtures.append(name.split("(", 1)[1].rstrip(")"))

    def addFailure(self, test, err):
        self.bad.add(test.id())
        self.said(test, err)
        super().addFailure(test, err)

    def addSubTest(self, test, subtest, err):
        if err is not None:
            self.bad.add(test.id())
            self.said(test, err, "%s\n" % subtest._subDescription())
        super().addSubTest(test, subtest, err)

    def addUnexpectedSuccess(self, test):
        self.bad.add(test.id())
        super().addUnexpectedSuccess(test)


def worker(result, ids):
    sys.path[0] = os.getcwd()          # as `python -m unittest` has it
    sys.argv = ["python -m unittest"]
    suite = unittest.defaultTestLoader.loadTestsFromNames(ids)
    r = unittest.TextTestRunner(resultclass=Timed, warnings="default").run(suite)
    never = [t for t in ids_of(unittest.defaultTestLoader.loadTestsFromNames(ids))[0]
             if t not in r.started and any(t.startswith(n + ".") for n in r.fixtures)]
    with open(result, "w") as f:
        json.dump({"ran": r.testsRun + len(never), "skipped": len(r.skipped), "failed": sorted(r.bad), "times": r.times,
                   "why": r.why}, f)
    return 0 if r.wasSuccessful() else 1


def ids_of(suite):
    """(test ids, the modules that do not import); a module that skips itself whole has neither."""
    ids, broken = [], []

    def walk(s):
        for t in s:
            if isinstance(t, unittest.TestSuite):
                walk(t)
            elif t.id().startswith("unittest.loader._FailedTest"):
                broken.append(t.id().split(".")[-1])
            elif not t.id().startswith("unittest.loader.ModuleSkipped"):
                ids.append(t.id())
    walk(suite)
    return ids, broken


def list_ids(names):
    sys.path[0] = os.getcwd()
    ids, broken = ids_of(unittest.defaultTestLoader.loadTestsFromNames(names))
    print(json.dumps({"ids": ids, "broken": broken}))
    return 0


# ---- running a suite ----

_running = set()
_running_lock = threading.RLock()
_scratch = set()   # this run's temporary folders, which stop() removes


def child_env(root, home, cache):
    # DONTWRITE: units only read the warm cache, so their temporary copies of the code never fill it
    # the caller's bun, by its path: it usually sits in ~/.bun/bin, which neither this PATH nor the new HOME reaches
    bun = os.environ.get("SKEPR_BUN") or shutil.which("bun") or ""
    return dict(os.environ, HOME=home, PATH=PATH, PYTHONPATH=os.path.join(root, "test"), PYTHONDONTWRITEBYTECODE="1",
                PYTHONPYCACHEPREFIX=cache, SKEPR_BUN=bun)


# ---- the warm bytecode cache ----

# What is precompiled besides the standard library: the code the tests start over and over
WARM = ("mods/tasks/bin/herdr_task", "test", "mods/projects-sidebar")
COMPILE = """import compileall, re, sys, sysconfig
if sys.argv[1]:
    compileall.compile_dir(sysconfig.get_path("stdlib"), quiet=2, rx=re.compile(r"[/\\\\](site-packages|test)[/\\\\]"))
ok = [compileall.compile_dir(d, quiet=2) for d in sys.argv[2:]]
sys.exit(0 if all(ok) else 1)   # the standard library's own result doesn't count: some of it never compiles
"""


def cache_dir(root):
    """Where every run of this repo keeps its bytecode (PYTHONPYCACHEPREFIX): files each source under its full path."""
    return os.path.join(checks_dir(root, "--git-common-dir"), "pycache")


def prune_cache(cache):
    """Drop the entries of folders that are gone (worktrees, merge worktrees, base-run copies)."""
    for d, subs, _ in os.walk(cache):
        kept = []
        for s in subs:
            path = os.path.join(d, s)
            if os.path.isdir(os.sep + os.path.relpath(path, cache)):
                kept.append(s)
            else:
                shutil.rmtree(path, ignore_errors=True)
        subs[:] = kept


def warm_cache(root, cache, python, say):
    """Precompile into `cache` with `python`; what is already up to date is skipped. A failure only costs the speed."""
    prune_cache(cache)
    env = dict(os.environ, PYTHONPYCACHEPREFIX=cache)
    env.pop("PYTHONDONTWRITEBYTECODE", None)
    # RUN_FORK_STDLIB=0: the runner's own tests, whose throwaway repos would each compile it anew
    stdlib = "" if os.environ.get("RUN_FORK_STDLIB") == "0" else "1"
    dirs = [d for d in (os.path.join(root, w) for w in WARM) if os.path.isdir(d)]
    try:
        code = subprocess.run([python, "-c", COMPILE, stdlib] + dirs, env=env, stdin=subprocess.DEVNULL,
                              stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=600).returncode
    except (OSError, subprocess.SubprocessError) as e:
        code = e
    if code != 0:
        say("the bytecode cache is not warm (%s): the run is only slower" % code)


def kill_group(p):
    try:
        os.killpg(p.pid, signal.SIGKILL)
    except OSError:
        pass


def spawn(args, root, scratch, timeout, cache):
    """(exit code or None on timeout, output). The child has its own HOME, cwd and process group."""
    home, cwd = os.path.join(scratch, "home"), os.path.join(scratch, "cwd")
    os.makedirs(home, exist_ok=True)
    os.makedirs(cwd, exist_ok=True)
    out = os.path.join(scratch, "out.txt")
    with open(out, "w") as f:   # a file, not a pipe: a process a test leaves behind cannot hold the run open
        p = subprocess.Popen([sys.executable, SCRIPT] + args, cwd=cwd, env=child_env(root, home, cache), stdin=subprocess.DEVNULL,
                             stdout=f, stderr=subprocess.STDOUT, start_new_session=True)
        with _running_lock:
            _running.add(p)
        try:
            code = p.wait(timeout=timeout)
        except subprocess.TimeoutExpired:
            kill_group(p)
            code = None
        finally:
            with _running_lock:
                _running.discard(p)
    with open(out, errors="replace") as f:
        return code, f.read()


def run_unit(root, scratch, name, ids, cache):
    d = tempfile.mkdtemp(dir=scratch)
    result = os.path.join(d, "result.json")
    t0 = time.monotonic()
    code, out = spawn(["--worker", result] + ids, root, d, UNIT_TIMEOUT, cache)
    u = {"unit": name, "ids": ids, "secs": time.monotonic() - t0, "out": out, "crashed": False}
    try:
        with open(result) as f:
            u.update(json.load(f))
    except (OSError, ValueError):
        why = "timed out after %d s" % UNIT_TIMEOUT if code is None else "exit %s with no result" % code
        u.update(ran=0, failed=list(ids), times={}, crashed=True, out=out + "\n" + why)
    if code not in (0, 1) and not u["crashed"]:   # results written, then the process broke
        u["crashed"] = True
        u["failed"] = sorted(set(u["failed"]) | set(ids))
    shutil.rmtree(d, ignore_errors=True)
    return u


def shard_of(ids, shard):
    """The tests of shard (k, n): every n-th by name, so each class's time is spread over the shards."""
    k, n = shard
    return sorted(ids)[k - 1::n]


def parse_shard(text):
    try:
        k, n = (int(x) for x in text.split("/"))
    except ValueError:
        k = n = 0
    if not 1 <= k <= n:
        raise argparse.ArgumentTypeError("a shard is K/N with 1 <= K <= N, not %r" % text)
    return k, n


def run_suite(root, jobs, say, times=None, cache=None, shard=None):
    """Every test of `root`: {ran, selected, failed, times, seconds, crashed}. `say` writes the log.
    `cache`: the bytecode folder (default `root`'s; a base copy gets the real repo's)."""
    t0, load = time.monotonic(), os.getloadavg()[0]
    cache = cache or cache_dir(root)
    warm_cache(root, cache, sys.executable, say)
    scratch = tempfile.mkdtemp(prefix="run-fork-")
    _scratch.add(scratch)
    try:
        d = tempfile.mkdtemp(dir=scratch)
        code, out = spawn(["--list"] + modules(root), root, d, 300, cache)
        try:
            found = json.loads(out.strip().splitlines()[-1])
        except (ValueError, IndexError):
            raise RuntimeError("discovery failed:\n" + out)
        ids, broken = found["ids"], found["broken"]
        if shard:
            say("shard %d/%d of %d tests" % (shard + (len(ids),)))
            ids = shard_of(ids, shard)
        par, serial = plan(ids, times)
        say("%d tests in %d files: %d units -j %d, then %d one at a time" % (len(ids), len(modules(root)), len(par), jobs, len(serial)))
        units = []

        def done(u):
            units.append(u)
            say("%-4s %-90s %4d tests %6.1f s" % ("FAIL" if u["failed"] else "ok", u["unit"], u["ran"], u["secs"]))
            if u["failed"]:
                say(u["out"])
        with concurrent.futures.ThreadPoolExecutor(max_workers=jobs) as ex:
            for f in concurrent.futures.as_completed([ex.submit(run_unit, root, scratch, n, t, cache) for n, t in par]):
                done(f.result())
        for n, t in serial:
            done(run_unit(root, scratch, n, t, cache))
        failed = {f for u in units for f in u["failed"]}
        why = {}
        for u in units:
            why.update(u.get("why", {}))
            if u["crashed"]:   # no result of their own: what the process said last
                why.update((t, u["out"]) for t in u["failed"])
        if broken:   # a file that does not import: by its module name
            code, out = spawn(["--worker", os.path.join(d, "broken.json")] + broken, root, d, 300, cache)
            say(out)
            failed |= {"import " + m for m in broken}
            why.update(("import " + m, out) for m in broken)
        ran = sum(u["ran"] for u in units)
        allt = {}
        for u in units:
            allt.update(u["times"])
        return {"ids": ids if shard else None, "ran": ran, "selected": len(ids), "failed": sorted(failed), "seconds": round(time.monotonic() - t0, 1),
                "skipped": sum(u.get("skipped", 0) for u in units),
                "load": [round(load, 1), round(os.getloadavg()[0], 1)],
                "crashed": any(u["crashed"] for u in units) or ran != len(ids), "jobs": jobs, "times": allt, "why": why,
                # tests with no result of their own (their unit timed out or died)
                "unread": sorted(t for u in units if u["crashed"] for t in u["ids"])}
    finally:
        shutil.rmtree(scratch, ignore_errors=True)


# ---- git and the cache ----

def git(root, *args):
    return subprocess.run(["git", "-C", root] + list(args), check=True, stdout=subprocess.PIPE,
                          stderr=subprocess.PIPE, universal_newlines=True).stdout.strip()


def checks_dir(root, which):
    d = git(root, "rev-parse", which)
    d = os.path.join(d if os.path.isabs(d) else os.path.join(root, d), "herdr-checks")
    os.makedirs(d, exist_ok=True)
    return d


def clean_tree(root):
    """HEAD's tree when the worktree has nothing uncommitted, else None."""
    if git(root, "status", "--porcelain"):
        return None
    return git(root, "rev-parse", "HEAD^{tree}")


def has_pty():
    try:
        import pty
        for fd in pty.openpty():
            os.close(fd)
        return True
    except OSError:
        return False


def environment():
    # a sandbox without terminals fails other tests than a plain shell: their results are not each other's
    return {"python": "%d.%d" % sys.version_info[:2], "platform": sys.platform, "pty": has_pty()}


def read_json(path):
    try:
        with open(path) as f:
            return json.load(f)
    except (OSError, ValueError):
        return None


def write_json(path, value):
    tmp = "%s.%d.tmp" % (path, os.getpid())
    with open(tmp, "w") as f:
        json.dump(value, f, indent=1)
    os.replace(tmp, path)


def cached(root, tree):
    r = read_json(os.path.join(checks_dir(root, "--git-common-dir"), tree + ".json")) if tree else None
    return r if r and r.get("env") == environment() else None


def keep(root, tree, r):
    if tree and not r["crashed"]:
        write_json(os.path.join(checks_dir(root, "--git-common-dir"), tree + ".json"),
                   dict({k: v for k, v in r.items() if k not in ("times", "why")}, tree=tree, env=environment(),
                        when=time.strftime("%Y-%m-%d %H:%M")))


def default_base():
    """What failures are compared with: main, or the commit herdr-task's merge check names (the last green main)."""
    return os.environ.get("HERDR_MERGE_BASE") or "main"


def base_of(root, base):
    """(commit, tree) the branch left `base` at, or (None, None) when there is no such branch."""
    try:
        commit = git(root, "merge-base", "HEAD", base)
    except subprocess.CalledProcessError:
        return None, None
    return commit, git(root, "rev-parse", commit + "^{tree}")


def run_base(root, commit, jobs, say, times, cache=None):
    """The suite on a `git archive` of `commit`, made a repo of its own (tests that ask git get an answer)."""
    scratch = tempfile.mkdtemp(prefix="run-fork-base-")
    _scratch.add(scratch)
    try:
        tar = os.path.join(scratch, "base.tar")
        where = os.path.join(scratch, "base")
        os.makedirs(where)
        git(root, "archive", "-o", tar, commit)
        subprocess.run(["tar", "-x", "-f", tar, "-C", where], check=True)
        git(where, "init", "-q", "-b", "main")
        git(where, "add", "-A")
        git(where, "-c", "user.name=run_fork", "-c", "user.email=run_fork@example.invalid", "-c", "core.hooksPath=/dev/null",
            "commit", "-q", "--no-gpg-sign", "-m", "base")
        return run_suite(where, jobs, say, times, cache or cache_dir(root))
    finally:
        shutil.rmtree(scratch, ignore_errors=True)


# ---- one suite at a time ----

def repo_roots(root):
    """Every checkout of this repo (its worktrees), real paths."""
    try:
        out = subprocess.run(["git", "-C", root, "worktree", "list", "--porcelain"], stdout=subprocess.PIPE,
                             stderr=subprocess.DEVNULL, universal_newlines=True).stdout
    except OSError:
        out = ""
    roots = {os.path.realpath(root)}
    roots.update(os.path.realpath(l[9:]) for l in out.splitlines() if l.startswith("worktree "))
    return sorted(roots)


def cwd_of(pid):
    """A process's working folder (lsof), or None when it can't be read."""
    try:
        out = subprocess.run(["lsof", "-a", "-d", "cwd", "-p", str(pid), "-Fn"], stdout=subprocess.PIPE,
                             stderr=subprocess.DEVNULL, universal_newlines=True, timeout=10).stdout
    except (OSError, subprocess.SubprocessError):
        return None
    for l in out.splitlines():
        if l.startswith("n"):
            return l[1:]
    return None


def of_repo(argv, pid, roots, cwd=cwd_of):
    """Does this test run belong to the repo (one of its checkouts)? Another project's run never does; one whose folder
    can't be told doesn't either (a run_fork run of this repo is held by suite.lock anyway)."""
    inside = lambda p: any(os.path.realpath(p) == r or os.path.realpath(p).startswith(r + os.sep) for r in roots)
    if any(os.path.isabs(a) and inside(a) for a in argv[1:]):
        return True
    c = cwd(pid)
    return bool(c) and inside(c)


def other_suites(ps, me, roots=None, cwd=cwd_of):
    """The test runs in `ps -axo pid=,ppid=,command=` output that are not `me`, its parents or its children. With `roots`
    (the repo's checkouts), only those of this repo: another project's run is not a reason to wait."""
    procs, parent = [], {}
    for line in ps.splitlines():
        f = line.split(None, 2)
        if len(f) == 3 and f[0].isdigit() and f[1].isdigit():
            parent[int(f[0])] = int(f[1])
            procs.append((int(f[0]), f[2].split()))

    def chain(pid):
        seen = []
        while pid > 1 and pid not in seen:
            seen.append(pid)
            pid = parent.get(pid, 0)
        return seen
    mine = set(chain(me))
    found = []
    for pid, argv in procs:
        if pid in mine or me in chain(pid) or not os.path.basename(argv[0]).lower().startswith("python"):
            continue
        unittest_run = any(a == "-m" and b == "unittest" for a, b in zip(argv, argv[1:]))
        if unittest_run or any(os.path.basename(a) in ("run_fork.py", "run_parallel.py") for a in argv[1:]):
            if roots is None or of_repo(argv, pid, roots, cwd):
                found.append((pid, " ".join(argv[:6])[:200]))
    return found


def lock(path):
    f = open(path, "a")
    try:
        fcntl.flock(f, fcntl.LOCK_EX | fcntl.LOCK_NB)
    except OSError:
        f.close()
        return None
    return f


def take_locks(root, force):
    """(the two lock files, why not). One for this repo (every worktree), one for this worktree's run (--wait)."""
    mine = lock(os.path.join(checks_dir(root, "--git-dir"), "run.lock"))
    repo = lock(os.path.join(checks_dir(root, "--git-common-dir"), "suite.lock"))
    held = [f for f in (repo, mine) if f]
    if force:
        return held, None
    if not repo or not mine:
        return held, "a run_fork run of this repo is going on"
    try:
        ps = subprocess.run(["ps", "-axo", "pid=,ppid=,command="], stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
                            universal_newlines=True).stdout
    except OSError:
        ps = ""   # a sandbox without ps: the lock alone
    found = other_suites(ps, os.getpid(), repo_roots(root))
    return held, ("another test run is going on (pid %d: %s)" % found[0]) if found else None


# ---- the whole check ----

def summary(r, base, log, cached_at, unread=(), itself=False):
    """(text, exit code). `base`: the base's failing names, or None when there is no base; `unread`: the tests the base
    run gave no result for, never known; `itself`: the tree under test is the base."""
    failed = set(r["failed"])
    known = failed & (set(base or []) - set(unread))
    new = sorted(failed - known)
    lines = ["ran %d tests (discovery finds %d), %s skipped, in %.0f s with -j %d; 1-minute load %s at the start, %s at the end"
             % ((r["ran"], r["selected"], r.get("skipped", "?"), r["seconds"], r.get("jobs", 0)) + tuple(r.get("load", ("?", "?"))))]
    if cached_at:
        lines.append("cached: this tree was already run at %s (--again runs it anew)" % cached_at)
    lines.append("%d new failures%s, %d known" % (len(new), ": " + ", ".join(new) if new else "", len(known)))
    if base is None and failed:
        lines.append("no base to compare with: every failure counts as new")
    if itself and known:
        lines.append("this tree is the base itself: nothing was compared")
    if failed & set(unread):
        lines.append("%d of the failures could not be compared (their tests got no result on the base): counted as new"
                     % len(failed & set(unread)))
    broken = r["ran"] != r["selected"]
    if broken:
        lines.append("the run broke: %d of %d tests ran" % (r["ran"], r["selected"]))
    if log:
        lines.append("log: " + log)
    return "\n".join(lines), 1 if new or broken else 0


def answer_from_cache(root, base_ref):
    """(text, code) when nothing needs to run."""
    tree = clean_tree(root)
    r = cached(root, tree)
    if not r:
        return None
    commit, base_tree = base_of(root, base_ref)
    base = None
    if r["failed"] and commit:
        b = r if base_tree == tree else cached(root, base_tree)
        if not b:
            return None
        base = b["failed"]
    return summary(r, base, None, r.get("when"), itself=bool(commit) and base_tree == tree)


WHY_ONE, WHY_ALL = 3000, 60000   # characters of one traceback, and of them all: CI's job output


def tracebacks(why, new):
    """Why the new failures failed, for the job's own output (CI's log file is lost with the runner). Tests with the same
    text share it, a long one keeps its start and end, and every line is prefixed: GitHub reads "::" lines and "##[" as commands."""
    texts = {}
    for t in new:
        texts.setdefault(why.get(t, "(no traceback kept)"), []).append(t)
    out, size, left = [], 0, 0
    for text, tests in texts.items():
        if size >= WHY_ALL:
            left += len(tests)
            continue
        if len(text) > WHY_ONE:
            head, tail = WHY_ONE // 4, WHY_ONE * 3 // 4
            text = "%s\n... %d characters cut ...\n%s" % (text[:head], len(text) - head - tail, text[-tail:])
        block = "\n".join(["", "--- " + ", ".join(tests)] + ["| " + l.replace("##[", "# #[") for l in text.splitlines()])
        size += len(block)
        out.append(block)
    if left:
        out.append("\n%d more not shown (the total limit)" % left)
    return "\n".join(out)


def read_known(path):
    """The test ids in a known-failures list: one a line, # starts a comment."""
    with open(path) as f:
        return [x for x in (l.split("#", 1)[0].strip() for l in f) if x]


def with_list(text, r, known):
    """The summary plus the listed tests that did not fail (drop them from the list; a skipped one did not fail either)."""
    gone = sorted(set(known) - set(r["failed"]))
    return text + ("\nlisted as known but did not fail here: " + ", ".join(gone) if gone else "")


def check(root, jobs, base_ref, again, log, known=None, shard=None):
    """Run (or reuse) the suite for `root`; writes the log; returns (text, code)."""
    times_file = os.path.join(checks_dir(root, "--git-common-dir"), "times.json")
    times = read_json(times_file) or {}
    with open(log, "a") as f:
        def say(line):
            f.write(line + "\n")
            f.flush()
        say("load %.1f %.1f %.1f" % os.getloadavg())
        # a shard is a part of the suite: never a kept result of the tree, neither way
        tree = None if shard else clean_tree(root)
        r = None if again else cached(root, tree)
        cached_at = r.get("when") if r else None
        if not r:
            r = run_suite(root, jobs, say, times, shard=shard)
            if tree and clean_tree(root) == tree:
                keep(root, tree, r)
            elif not shard:
                say("uncommitted changes: this result is not kept")
            write_times(log, r["times"])
            times.update(r["times"])
            write_json(times_file, times)
        base, unread, itself = None, [], False
        if known is not None:
            base = read_known(known)
        elif r["failed"]:
            commit, base_tree = base_of(root, base_ref)
            if commit:
                itself = base_tree == tree
                b = r if itself else cached(root, base_tree)
                if not b:
                    say("\n--- the base, %s ---" % commit[:12])
                    b = run_base(root, commit, jobs, say, times, cache_dir(root))
                    keep(root, base_tree, b)
                base, unread = b["failed"], [] if itself else b.get("unread", [])
        prune_cache(cache_dir(root))   # the base copy's entries, when one ran
        text, code = summary(r, base, log, cached_at, unread, itself)
        if known is not None:
            text = with_list(text, r, [k for k in base if not shard or k in r["ids"]])
            new = sorted(set(r["failed"]) - set(base))
            if new:
                text += "\n" + tracebacks(r["why"], new) if "why" in r else \
                    "\nno tracebacks in a kept result: --again runs the tests and prints them"
        say("\n" + text)
    return text, code


def times_csv(log):
    return log[:-4] + ".times.csv"


def write_times(log, times):
    with open(times_csv(log), "w", newline="") as f:
        w = csv.writer(f)
        w.writerow(["seconds", "test"])
        for t, s in sorted(times.items(), key=lambda kv: -kv[1]):
            w.writerow(["%.2f" % s, t])


def slowest(log, n=20):
    try:
        with open(times_csv(log)) as f:
            return "\nslowest tests (all in %s):\n" % times_csv(log) + "".join(f.readlines()[1:n + 1]).replace(",", " s  ")
    except OSError:
        return "\nno times: nothing was run"


def note(mine, name, text, code):
    """An answer with no run behind it, for --wait: unless this worktree's own run goes on (it keeps waiting for that)."""
    free = lock(os.path.join(mine, "run.lock"))
    if not free:
        return
    result = os.path.join(mine, name + ".json")
    write_json(result, {"text": text, "code": code})
    write_json(os.path.join(mine, "last.json"), {"result": result, "log": ""})
    free.close()


def wait(root, show_times, limit=WAIT):
    mine = checks_dir(root, "--git-dir")
    last = read_json(os.path.join(mine, "last.json"))
    if not last:
        print("no run to wait for: start one with --bg")
        return 2
    end = time.monotonic() + limit
    while True:
        free = lock(os.path.join(mine, "run.lock"))   # held for as long as the run goes
        if free:
            free.close()
        r = read_json(last["result"])
        if r:
            print(r["text"] + (slowest(last["log"]) if show_times else ""))
            return r["code"]
        if free:
            print("the run ended with no result; see %s" % last["log"])
            return 1
        if time.monotonic() >= end:
            print("still running, log at %s (--wait again)" % last["log"])
            return 3
        time.sleep(min(2, max(0.1, end - time.monotonic())))


def stop(*_):
    with _running_lock:
        for p in list(_running):
            kill_group(p)
    for d in list(_scratch):
        shutil.rmtree(d, ignore_errors=True)
    os._exit(1)


def main(argv):
    if argv[:1] == ["--worker"]:
        return worker(argv[1], argv[2:])
    if argv[:1] == ["--list"]:
        return list_ids(argv[1:])
    # the python the tests run with: the first python3 of their PATH (on the Mac 3.9, whichever python started this)
    py = shutil.which("python3", path=PATH)
    if py and not os.environ.get("RUN_FORK_PY"):
        os.environ["RUN_FORK_PY"] = "1"
        os.execv(py, [py, SCRIPT] + argv)
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("-j", type=int, help="units at once (default: min(4, cores - 1))")
    ap.add_argument("--bg", action="store_true", help="start and return at once")
    ap.add_argument("--wait", action="store_true", help="wait up to 9 minutes for the --bg run")
    ap.add_argument("--again", action="store_true", help="run even when this tree's result is kept")
    ap.add_argument("--force", action="store_true", help="run beside another test run")
    ap.add_argument("--times", action="store_true", help="print the slowest tests")
    ap.add_argument("--base", default=default_base(), help="the branch or commit whose failures are known (default main, or $HERDR_MERGE_BASE)")
    ap.add_argument("--known", metavar="FILE", help="take the known failures from this list, not from a run of the base")
    ap.add_argument("--shard", type=parse_shard, metavar="K/N", help="run the K-th of N parts (CI; needs --known)")
    ap.add_argument("--root", default=os.path.dirname(os.path.dirname(os.path.dirname(SCRIPT))), help="the checkout to test")
    ap.add_argument("--run", metavar="RESULT", help=argparse.SUPPRESS)   # the --bg child: LOG RESULT
    ap.add_argument("--log", help=argparse.SUPPRESS)
    a = ap.parse_args(argv)
    root = os.path.abspath(a.root)
    if a.shard and not a.known:
        ap.error("--shard needs --known: a part of the suite has no base to compare with")
    jobs = a.j or default_jobs(os.cpu_count() or 1, os.getloadavg()[0])
    signal.signal(signal.SIGTERM, stop)
    signal.signal(signal.SIGINT, stop)   # Ctrl-C ends the run at once, not after the queued units
    if a.known:
        a.known = os.path.abspath(a.known)
        read_known(a.known)   # a list that can't be read fails now, not after the run
    if a.run:
        text, code = check(root, jobs, a.base, a.again, a.log, a.known, a.shard)
        write_json(a.run, {"text": text, "code": code})
        return code
    if a.wait:
        return wait(root, a.times)
    mine = checks_dir(root, "--git-dir")
    hit = None if a.again or a.known else answer_from_cache(root, a.base)
    if hit:
        note(mine, "cached", hit[0], hit[1])   # --wait after --bg finds it like any run's
        print(hit[0])
        return hit[1]
    locks, why = take_locks(root, a.force)
    if why:
        for x in locks:
            x.close()
        text = "not started: %s. Wait for it, or --force." % why
        note(mine, "refused", text, 2)
        print(text)
        return 2
    logs = os.path.join(mine, "logs")
    os.makedirs(logs, exist_ok=True)
    log = os.path.join(logs, "%s-%d.log" % (time.strftime("%Y%m%d-%H%M%S"), os.getpid()))
    open(log, "w").close()
    result = log[:-4] + ".result.json"
    write_json(os.path.join(mine, "last.json"), {"result": result, "log": log})
    print("running, log at %s" % log, flush=True)
    if a.bg:
        more = ["-j", str(jobs), "--base", a.base, "--root", root, "--run", result, "--log", log] + (["--again"] if a.again else [])
        more += ["--known", a.known] if a.known else []
        more += ["--shard", "%d/%d" % a.shard] if a.shard else []
        with open(log, "a") as f:   # the child keeps the locks: they are its file descriptors now
            subprocess.Popen([sys.executable, SCRIPT] + more, stdin=subprocess.DEVNULL, stdout=f, stderr=f,
                             pass_fds=[x.fileno() for x in locks], start_new_session=True)
        print("python3 %s --wait" % os.path.relpath(SCRIPT))
        return 0
    text, code = check(root, jobs, a.base, a.again, log, a.known, a.shard)
    write_json(result, {"text": text, "code": code})
    print(text + (slowest(log) if a.times else ""))
    return code


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
