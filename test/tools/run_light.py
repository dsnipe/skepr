#!/usr/bin/env python3
"""The light merge check (stdlib only, Python 3.9+): what `herdr-task merge-run` runs before a merge whose branch rebased
cleanly onto a main that touched none of its files. The full merge check follows on main in the background.

    python3 test/tools/run_light.py [base]     # base: $HERDR_MERGE_BASE, else main

sync-shared --check, `node --check` of the shared and mod scripts, `bash -n` of the shell scripts the branch changed,
tsc, and the tests of the files it changed where that is cheap to tell: a changed test file, and test/test_<name>.py or
<name>.test.ts|js beside a changed file. Not the modules in SLOW: minutes long, or failing on main on this Mac. The Python tests read run_fork's warm bytecode
cache (PYTHONPYCACHEPREFIX).
"""
import os
import shutil
import subprocess
import sys
import tempfile

sys.dont_write_bytecode = True   # no __pycache__ beside run_fork.py
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import run_fork  # noqa: E402

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
SLOW = {"test_herdr_task", "test_install", "test_layout"}
BUN_DIRS = ("service/", "core/", "web/")
# 6 files at a time; xargs exits non-zero when any of them fails, and each names itself
NODE_CHECK = """find mods lib core -name '*.js' -print0 | xargs -0 -P 6 -n 1 sh -c 'node --input-type=module --check < "$0" || { echo "node --check failed: $0"; exit 1; }'"""


def changed_files(base):
    out = subprocess.run(["git", "-C", ROOT, "diff", "--name-only", "--no-renames", "--diff-filter=d", "-z", base + "...HEAD"],
                         check=True, stdout=subprocess.PIPE).stdout.decode()
    return [f for f in out.split("\0") if f]


def is_shell(path):
    if path.endswith(".sh"):
        return True
    try:
        with open(os.path.join(ROOT, path), "rb") as f:
            first = f.readline(128)
    except OSError:
        return False
    return first.startswith(b"#!") and first.strip().split(b"/")[-1].split(b" ")[-1] in (b"sh", b"bash")


def python_tests(files, exists):
    """The unittest modules to run for these changed files."""
    out = set()
    for f in files:
        d, name = os.path.split(f)
        stem = os.path.splitext(name)[0]
        if d == "test" and name.startswith("test_") and name.endswith(".py"):
            out.add(stem)
        elif not f.startswith("test/") and name.endswith((".py", ".js", ".sh")):
            out.add("test_" + stem.replace("-", "_"))
    return sorted(m for m in out if m not in SLOW and exists("test/%s.py" % m))


def bun_tests(files, exists):
    out = set()
    for f in files:
        if not f.startswith(BUN_DIRS):
            continue
        stem, ext = os.path.splitext(f)
        if ext not in (".ts", ".tsx", ".js"):
            continue
        if stem.endswith(".test"):
            out.add(f)
        else:
            out.update(t for t in (stem + ".test.ts", stem + ".test.js") if exists(t))
    return sorted(out)


def steps(files, exists):
    """[(name, argv)], in order."""
    out = [("sync-shared --check", ["bin/sync-shared", "--check"]),
           ("node --check", ["/bin/sh", "-c", NODE_CHECK])]
    out += [("bash -n " + f, ["bash", "-n", f]) for f in files if exists(f) and is_shell(f)]
    out += [("bun install", ["bun", "install"]), ("web plugins", ["bun", "web/build-plugins.ts"]),
            ("tsc", ["bunx", "tsc", "--noEmit", "-p", "."])]
    bt = bun_tests(files, exists)
    if bt:
        out.append(("bun test (%d files)" % len(bt), [sys.executable, "test/tools/run_bun.py"] + ["./" + t for t in bt]))
    return out


def main():
    base = sys.argv[1] if len(sys.argv) > 1 else os.environ.get("HERDR_MERGE_BASE") or "main"
    files = changed_files(base)
    os.environ["PYTHONDONTWRITEBYTECODE"] = "1"   # sync-shared --check imports layout.py: no __pycache__ in its mod
    exists = lambda p: os.path.isfile(os.path.join(ROOT, p))
    for name, argv in steps(files, exists):
        print("== " + name, flush=True)
        if subprocess.run(argv, cwd=ROOT).returncode:
            print("light check failed at: " + name)
            return 1
    mods = python_tests(files, exists)
    if mods:
        print("== python tests: " + " ".join(mods), flush=True)
        home = tempfile.mkdtemp(prefix="run-light-")
        cache = run_fork.cache_dir(ROOT)
        # this python runs the tests; the first python3 of their PATH runs what they start
        for py in {sys.executable, shutil.which("python3", path=run_fork.PATH) or sys.executable}:
            run_fork.warm_cache(ROOT, cache, py, print)
        env = run_fork.child_env(ROOT, home, cache)
        try:
            code = subprocess.run([sys.executable, "-m", "unittest"] + mods, cwd=os.path.join(ROOT, "test"), env=env).returncode
        finally:
            shutil.rmtree(home, ignore_errors=True)
        if code:
            print("light check failed at: python tests")
            return 1
    print("light check passed")
    return 0


if __name__ == "__main__":
    sys.exit(main())
