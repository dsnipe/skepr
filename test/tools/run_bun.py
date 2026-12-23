#!/usr/bin/env python3
"""bun test in parallel, for the merge check, the light check and by hand (stdlib only, Python 3.9+).

    python3 test/tools/run_bun.py [paths...]     # bun test --parallel=4 paths

* The time limit of one test is bun's 5 s when the machine is calm, and grows with the load per core (the larger of the
  1- and 5-minute load, taken at the start of each run), at most 60 s: a real hang still fails. The tests get it as
  SHEPHERDR_TEST_TIMEOUT (ms) and stretch their own waits by it (test/limit.ts).
* A failed parallel run is run once more, one file at a time, and that run's result counts: a test that waits can fail
  only because others run beside it. Only the files that failed are run again, each in its own process. Which failed
  comes from bun's JUnit report, which leaves out a file that could not be imported: so the report is held against the
  test files found here, and a file it lacks is run again too. The whole run is repeated when that can't be trusted: no
  report, another number of files than bun says it ran, an error that no left-out file accounts for, or more failures in
  bun's count than the report and those files hold.
* 4 workers: on this Mac 8 were about 1 s faster (11 s against 12, serial 42) and took the cores the other checks and
  agents need.
"""
import os
import re
import subprocess
import sys
import tempfile
import xml.etree.ElementTree as ET

WORKERS = 4
CALM_MS = 5000      # bun's own limit
MOST_MS = 60000
TEST_FILE = re.compile(r"(\.test|_test|\.spec|_spec)\.[cm]?[jt]sx?$")


def time_limit(load, cores):
    """ms for one test at this load: CALM_MS up to one runnable process a core, then in step with it."""
    return int(min(MOST_MS, CALM_MS * max(1.0, load / cores)))


def load_now():
    one, five, _ = os.getloadavg()
    return max(one, five)


def test_files(paths, root="."):
    """The files `bun test paths` runs, as its report names them: a path starting ./ or / is that file or folder, any
    other is a part of the name."""
    found = []
    for d, subs, files in os.walk(root):
        subs[:] = sorted(s for s in subs if s != "node_modules" and not s.startswith("."))
        for f in sorted(files):
            if TEST_FILE.search(f):
                found.append(os.path.relpath(os.path.join(d, f), root).replace(os.sep, "/"))

    def wanted(name):
        for p in paths:
            if p.startswith(("./", "/")):
                at = os.path.relpath(os.path.join(root, p), root).replace(os.sep, "/")
                if at == "." or name == at or name.startswith(at + "/"):
                    return True
            elif p in name:
                return True
        return not paths
    return [n for n in found if wanted(n)]


def run(args, limit):
    """(exit code, output): `bun test args`, its output printed as it comes."""
    env = dict(os.environ, SHEPHERDR_TEST_TIMEOUT=str(limit))
    p = subprocess.Popen(["bun", "test", "--timeout", str(limit)] + args, env=env, stdout=subprocess.PIPE,
                         stderr=subprocess.STDOUT, universal_newlines=True, errors="replace")
    said = []
    for line in p.stdout:
        sys.stdout.write(line)
        sys.stdout.flush()
        said.append(line)
    return p.wait(), "".join(said)


def again(report, said, files):
    """(the files to run once more, None), or (None, why the whole run must be repeated)."""
    try:
        suites = ET.parse(report).getroot().findall("testsuite")
    except (OSError, ET.ParseError):
        return None, "bun wrote no report"
    reported = {s.get("file") for s in suites}
    failed = {s.get("file") for s in suites if next(s.iter("failure"), None) is not None or next(s.iter("error"), None) is not None}
    listed = sum(1 for s in suites for e in s.iter() if e.tag in ("failure", "error"))
    ran = re.findall(r"^Ran \d+ tests? across (\d+) files?\.", said, re.M)
    if not ran or int(ran[-1]) != len(files) or not reported <= set(files):
        return None, "bun ran %s files, %d test files were found" % (ran[-1] if ran else "?", len(files))
    left_out = [f for f in files if f not in reported]   # could not be imported, or has no tests
    errors = sum(int(n) for n in re.findall(r"^ *(\d+) errors?$", said, re.M))
    # an error outside any test is printed under its file's name
    under = set(re.findall(r"^(\S+):\n\n# Unhandled error between tests$", said, re.M))
    if errors and (errors > len(under) or not under <= set(left_out)):
        return None, "an error outside any test"
    # bun counts a file that would not import as one failure; anything else it counted and did not list is not lost
    counted = re.findall(r"^ *(\d+) fail$", said, re.M)
    if not counted or int(counted[-1]) != listed + len(under):
        return None, "bun counted %s failures, its report accounts for %d" % (counted[-1] if counted else "?", listed + len(under))
    todo = sorted(failed | set(left_out))
    if not failed and not under:
        return None, "no failed file in the report"
    return todo, None


def main(paths):
    cores = os.cpu_count() or 1
    start = os.getloadavg()[0]
    limit = time_limit(load_now(), cores)
    print("bun test: 1-minute load %.1f at the start, %d cores, %.1f s a test" % (start, cores, limit / 1000), flush=True)
    code = once_or_twice(paths, limit, cores)
    print("bun test: 1-minute load %.1f at the start, %.1f at the end" % (start, os.getloadavg()[0]), flush=True)
    return code


def once_or_twice(paths, limit, cores):
    with tempfile.TemporaryDirectory(prefix="run-bun-") as tmp:
        report = os.path.join(tmp, "junit.xml")
        code, said = run(["--parallel=%d" % WORKERS, "--reporter=junit", "--reporter-outfile=" + report] + paths, limit)
        if not code:
            return 0
        todo, why = again(report, said, test_files(paths))
    limit = time_limit(load_now(), cores)
    if todo is None:
        print("bun test failed in parallel; running it all once more, one file at a time (%s), %.1f s a test"
              % (why, limit / 1000), flush=True)
        code = run(paths, limit)[0]
    else:
        print("bun test failed in parallel; running these %d files once more, one at a time, %.1f s a test: %s"
              % (len(todo), limit / 1000, " ".join(todo)), flush=True)
        bad = [f for f in todo if run(["./" + f], limit)[0]]
        code = 1 if bad else 0
        if bad:
            print("still failing: " + " ".join(bad), flush=True)
    if code:
        print("bun test failed one at a time too", flush=True)
    else:
        print("bun test passed one at a time: the parallel run's failures came from running side by side (flaky)", flush=True)
    return code


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
