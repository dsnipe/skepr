"""Run `hp`, the hook wrapper and the fake tools inside the test process (HP-46: starting processes was most of the run time).

HP_TEST_PROCESS=inproc|real chooses how a test reaches `hp`:

* `inproc`: `hp.cli.main` runs here. Per call, os.environ, sys.stdin, sys.stdout and sys.stderr are swapped for the call's own
  and restored afterwards, and the hook wrapper hooks/hp-hook.sh is played in Python.
* `real`: every call is a process, as before.

Tests marked `@real_process(why)` (a method or a class) always start processes. test/projects/integration/test_wrapper_contract.py
holds the in-process play of the wrapper against the real `sh` wrapper.

herdr_task, which hp imports for the news loop, `hp status`, `hp doctor` and the nudge (M5.5), is imported afresh by each call: the
call's PYTHONPATH goes to the front of sys.path (the stand-in package of test/projects/support/fake_tasks, unless a test says otherwise),
and what the call imported is forgotten afterwards. Nothing is patched globally. A test reaches this module only through the helpers of SandboxTestCase, so its own
subprocess calls stay what they are. For the length of one in-process call, and in the two modules of hp that start
`hc`, `herdr-app` or `herdr-task` (hp.adapter, hp.herdrapp) plus hp.hookrole, the module's `subprocess` name points at a
stand-in: `run` answers a fake tool with fake_tool.respond (anything else is really run), and in hp.hookrole (where cli.py's code
for it went in M5.6) `Popen` remembers the background processes hp starts (`news --ensure`).

Those processes are real in both modes. A real `hp` that starts one has exited before the test goes on; the in-process call
returns sooner still, so a child that is still writing into the sandbox HOME can meet the removal of that directory
("Directory not empty"). The test therefore waits for its children before its temporary directory is removed.
"""
import contextlib
import faulthandler
import importlib.util
import io
import os
import shutil
import subprocess
import sys
import traceback
import types

from projects.support import fixtures
from projects.support.tiers import real_process, why_real      # noqa: F401  (tests import real_process from here too)

MODE_VAR = "HP_TEST_PROCESS"
MODES = ("inproc", "real")
DEFAULT_MODE = "inproc"

HP = os.path.join(fixtures.MOD, "bin", "hp")
HOOK_SH = os.path.join(fixtures.MOD, "hooks", "hp-hook.sh")
HOOK_EVENTS = ("session-start", "pre-tool-use", "user-prompt-submit")      # the wrapper's own list
FAKE_TOOL = os.path.realpath(os.path.join(fixtures.TESTS, "support", "fakes", "fake_tool.py"))
CHILD_WAIT_S = 30


def mode():
    value = os.environ.get(MODE_VAR) or DEFAULT_MODE
    if value not in MODES:
        raise ValueError("%s must be one of %s, not %r" % (MODE_VAR, ", ".join(MODES), value))
    return value


def in_process(case):
    return mode() == "inproc" and why_real(case) is None


# ---- the fake tools ----------------------------------------------------------------------------

_fake = None


def fake_module():
    global _fake
    if _fake is None:
        spec = importlib.util.spec_from_file_location("hp_fake_tool", FAKE_TOOL)
        module = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(module)
        _fake = module
    return _fake


def _fake_run(cmd, *args, **kwargs):
    """`subprocess.run` as hp.adapter and hp.herdrapp call it: a fake tool answers here, everything else is really run."""
    if isinstance(cmd, (list, tuple)) and cmd and not args and kwargs.get("text") and kwargs.get("capture_output"):
        env = kwargs.get("env")
        env = dict(os.environ) if env is None else dict(env)
        path = cmd[0] if os.path.dirname(cmd[0]) else shutil.which(cmd[0], path=env.get("PATH", ""))
        if path and os.path.realpath(path) == FAKE_TOOL:
            return fake_module().respond([path] + list(cmd[1:]), env, kwargs.get("timeout"))
    return subprocess.run(cmd, *args, **kwargs)


def _stand_in(**replaced):
    """The `subprocess` module with some names replaced."""
    space = types.SimpleNamespace(**{k: v for k, v in vars(subprocess).items() if not k.startswith("__")})
    space.__dict__.update(replaced)
    return space


@contextlib.contextmanager
def _replaced(wanted):
    """For the length of the block, each (module, stand-in) has the stand-in as its `subprocess` name."""
    saved = [(module, module.subprocess) for module, _ in wanted]
    try:
        for module, stand_in in wanted:
            module.subprocess = stand_in
        yield
    finally:
        for module, original in saved:
            module.subprocess = original


@contextlib.contextmanager
def waits_for_children(case):
    """Around code that calls `hp.cli` in the test process: the processes it starts are waited for in a cleanup of `case`,
    which runs before setUp's temporary directory is removed (cleanups run last in, first out). Yields their list."""
    from hp import hookrole
    children = []

    class Child(subprocess.Popen):
        def __init__(self, *args, **kwargs):
            super().__init__(*args, **kwargs)
            children.append(self)

    try:
        with _replaced([(hookrole, _stand_in(Popen=Child))]):
            yield children
    finally:
        for child in children:
            case.addCleanup(_wait, child)


def _wait(child):
    try:
        child.wait(CHILD_WAIT_S)
    except subprocess.TimeoutExpired:
        child.kill()
        child.wait()


# ---- one call ----------------------------------------------------------------------------------

def _text_stream(data=b"", errors="strict"):
    return io.TextIOWrapper(io.BytesIO(data), encoding="utf-8", errors=errors)


def _written(stream):
    stream.flush()
    return stream.buffer.getvalue().decode("utf-8", "replace").replace("\r\n", "\n").replace("\r", "\n")


def _call_main(case, argv, env, input_text, timeout):
    """What `python bin/hp ARGV` would answer under `env`: (exit code, stdout, stderr)."""
    from hp import adapter, cli, herdrapp
    out, err = _text_stream(), _text_stream(errors="backslashreplace")
    saved_env, saved_streams = dict(os.environ), (sys.stdin, sys.stdout, sys.stderr)
    saved_path = list(sys.path)
    had = {n for n in sys.modules if n == "herdr_task" or n.startswith("herdr_task.")}
    if timeout:         # a hang cannot be cut here as a process is: after `timeout` this test process dies with every thread's traceback
        faulthandler.dump_traceback_later(timeout, exit=True, file=sys.__stderr__)
    try:
        os.environ.clear()
        os.environ.update(env)
        sys.stdin, sys.stdout, sys.stderr = _text_stream((input_text or "").encode("utf-8")), out, err
        sys.path[:0] = [p for p in env.get("PYTHONPATH", "").split(os.pathsep) if p]       # a process would start with it: the stand-in herdr_task
        with _replaced([(m, _stand_in(run=_fake_run)) for m in (adapter, herdrapp)]), waits_for_children(case):
            try:
                code = cli.main(list(argv), os.environ)
            except SystemExit as e:
                code = e.code if isinstance(e.code, int) else 0 if e.code is None else 1
            except Exception:           # a process would die with a traceback and exit 1
                traceback.print_exc(file=err)
                code = 1
    finally:
        faulthandler.cancel_dump_traceback_later()
        sys.stdin, sys.stdout, sys.stderr = saved_streams
        os.environ.clear()
        os.environ.update(saved_env)
        sys.path[:] = saved_path
        for name in [n for n in sys.modules if (n == "herdr_task" or n.startswith("herdr_task.")) and n not in had]:
            del sys.modules[name]      # a new process imports herdr_task anew (its STORE and its stand-in are read at import)
    return code or 0, _written(out), _written(err)


def run_hp(case, args, env, input_text=None, timeout=60):
    """`hp ARGS` under `env`, as a CompletedProcess. A call that outlasts `timeout` fails: a real process raises
    TimeoutExpired, an in-process call ends its whole test process (the runner then reports the unit as failed)."""
    argv = [sys.executable, HP] + list(args)
    if not in_process(case) or list(args[:1]) == ["news"] and "--loop" in args:      # --loop takes over the process's signals
        return subprocess.run(argv, env=env, input=input_text, capture_output=True, text=True, timeout=timeout)
    code, out, err = _call_main(case, args, env, input_text, timeout)
    return subprocess.CompletedProcess(argv, code, out, err)


def _same_python(env):
    """The wrapper would run this very interpreter (a test that puts another python3 first on PATH gets the real wrapper)."""
    found = shutil.which("python3", path=env.get("PATH", ""))
    return bool(found) and os.path.realpath(found) == os.path.realpath(sys.executable)


def run_hook(case, event, env, input_text=None, timeout=60):
    """`sh hooks/hp-hook.sh EVENT` under `env`, as a CompletedProcess."""
    if not in_process(case) or not _same_python(env):
        return subprocess.run(["sh", HOOK_SH, event], env=env, input=input_text, capture_output=True, text=True, timeout=timeout)
    return play_wrapper(case, event, env, input_text, timeout)


def play_wrapper(case, event, env, input_text=None, timeout=60):
    """hooks/hp-hook.sh played in the test process. Change it together with the script: test_wrapper_contract compares them."""
    argv = ["sh", HOOK_SH, event]
    if event not in HOOK_EVENTS or not env.get("HC_TERMINAL_ID") or (env.get("HP_HOOK_RUN") and event == "session-start"):
        return subprocess.CompletedProcess(argv, 0, "", "")
    code, out, err = _call_main(case, ["hook", event], dict(env, PWD=os.getcwd()), input_text, timeout)      # sh sets PWD
    if event == "pre-tool-use":
        return subprocess.CompletedProcess(argv, 2 if code == 2 else 0, out, err)
    return subprocess.CompletedProcess(argv, 0, out, "")
