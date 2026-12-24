#!/usr/bin/env python3
"""Run the whole suite as many processes at once (stdlib only, Python 3.9+).

    python3 test/projects/tools/run_parallel.py [--fast | --real] [-j N] [--list] [-v] [selector ...]

* The test set is the one `python3 -m unittest discover -s projects -t .` (run in test/) finds: the parent discovers it,
  sorts every test into a unit and a lane, and each worker runs `python -m unittest <test ids>` with the
  same interpreter as this script.  A unit is a module of test/projects/unit, or a test class of test/projects/integration
  (a few very slow classes are split per test: SPLIT); under --fast a unit is always a whole module.  A module that fails to import is a failure.
* Tests listed in SERIAL have short timeouts or real sleeping.  They run one unit at
  a time AFTER the parallel lane, so load from other workers cannot erode their margins.
* --fast: the edit loop (test/projects/support/tiers.py): only the tests with no full-only or real-process mark, one unit per
  module, in-process (HP_TEST_PROCESS is set to inproc).  --real: every test, with every hp and hook call a process
  (HP_TEST_PROCESS=real).  Neither flag: every test, in the mode HP_TEST_PROCESS asks for (inproc by default).
  The summary says "selected N of M": N tests chosen out of the M that discovery finds.
* Exit status: 0 only when every unit passed and the number of tests run equals the number selected.
* --known FILE (test/known-failures/, for CI): a unit whose only failures are listed there does not fail the run; a unit
  with no test to blame (it did not import, or died) still does.
* A selector is a dotted module, class or test name (projects.integration.test_news.OnceCase); none = everything.
"""
import argparse
import collections
import concurrent.futures
import os
import re
import subprocess
import sys
import time
import unittest

TOP = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))      # test/: `projects` is imported from here

# Tests that must not share the machine with other workers: a module, a class or a single test, with the reason.
SERIAL = {
    "projects.integration.test_adapter.AdapterTests": "limits of 0.5-0.6 s next to fake delays of 1.2 s: the calls that must succeed inside the short limit",
    "projects.integration.test_pretool.FailOpenTests.test_pt12_garbage_and_hangs_from_the_tools_are_allowed":
        "HP_TIMEOUT=0.5: every call of the hook run must stay far inside it",
    "projects.integration.test_note.FailOpenTests.test_hk1_a_hanging_hc_is_cut_off_by_the_timeout": "HP_TIMEOUT=1 against a hung hc",
    "projects.integration.test_note.FailOpenTests.test_ss14_hc_failing_or_hanging_gives_empty_output_code_0_and_a_log_line":
        "HP_TIMEOUT=1 against a hung hc",
    "projects.integration.test_userprompt.FailOpenTests.test_up10_a_hanging_tool_passes_within_the_timeout":
        "HP_TIMEOUT=0.5 against a hung hc",
    "projects.integration.test_cli.ResolveCallerTests.test_who16_hung_hc_is_code_6": "HP_TIMEOUT=1 against a hung hc",
    "projects.integration.test_news.EnsureCase.test_parallel_calls_start_exactly_one": "fake delay 0.5 s against four parallel `--ensure` calls",
    "projects.integration.test_hooktimeout.RunDeadline": "asserts a run ends well before fake tools that sleep 8 s each would have answered",
    "projects.integration.test_rolerefresh.Budget.test_rr10_a_slow_hc_cannot_hold_the_prompt_past_the_deadline":
        "asserts the prompt returns well before fake calls of 2 s each would have finished",
    "projects.integration.test_news.LeadSessionStart.test_lead_starts_the_loop_without_waiting_for_it":
        "asserts the hook took under 2.5 s while a fake sleeps 3 s",
    "projects.integration.test_status.Unknowns.test_cli26_a_slow_folder_is_unknown_timed_out_and_the_others_are_shown":
        "HP_TIMEOUT=0.8 against a fake delay of 2.5 s: the other folders must answer inside the limit",
}
# Classes whose tests are so slow that one class would be the longest job of the parallel lane: one unit per test.
SPLIT = {"projects.integration.test_news.OnceCase", "projects.integration.test_cli.PeersTests"}
# Started first, before the largest units (the longest single tests), so they do not end up as the tail.
FIRST = {"projects.integration.test_cli.PeersTests.test_cli10_consistency_with_allowed_for_each_listed_peer",
         "projects.integration.test_news.OnceCase.test_failed_send_modes_keep_the_events_and_back_off"}


def discover(errors=None):
    """(ids, broken, full_only): every test id `unittest discover -s projects -t .` finds, the modules that do not import,
    and {id: reason} for the tests the fast tier leaves out. `errors` gets why each of those did not import."""
    loader = unittest.TestLoader()
    suite = loader.discover("projects", top_level_dir=".")
    if errors is not None:
        errors.extend(loader.errors)
    from projects.support import tiers
    ids, broken, full_only = [], [], {}

    def walk(s):
        for t in s:
            if isinstance(t, unittest.TestSuite):
                walk(t)
            elif t.id().startswith("unittest.loader._FailedTest"):
                broken.append(t.id().split(".")[-1])
            else:
                ids.append(t.id())
                why = tiers.why_full_only(t)
                if why:
                    full_only[t.id()] = why
    walk(suite)
    return ids, broken, full_only


def serial_key(tid):
    return next((k for k in SERIAL if tid == k or tid.startswith(k + ".")), None)


def unit_of(tid, fast=False):
    cls = tid.rsplit(".", 1)[0]
    if fast or tid.startswith("projects.unit."):      # the fast tier is one unit per module: each unit pays a python start
        return cls.rsplit(".", 1)[0]
    key = serial_key(tid)
    if (key and key.count(".") >= tid.count(".")) or cls in SPLIT:      # a single test is its own unit
        return tid
    return cls


def run_unit(name, ids, verbose=False):
    t0 = time.perf_counter()
    p = subprocess.run([sys.executable, "-m", "unittest"] + (["-v"] if verbose else []) + ids,
                       cwd=TOP, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, universal_newlines=True)
    m = re.search(r"^Ran (\d+) tests? in", p.stdout, re.M)
    return {"unit": name, "selected": len(ids), "ran": int(m.group(1)) if m else 0, "code": p.returncode,
            "secs": time.perf_counter() - t0, "out": p.stdout}


FAILED_TEST = re.compile(r"^(?:ERROR|FAIL|UNEXPECTED SUCCESS): (\S+) \(([\w.]+)\)", re.M)


def failed_tests(out):
    """The test ids unittest's report names as failed: "FAIL: test_x (mod.Class)", from 3.11 "(mod.Class.test_x)"."""
    return {cls if cls.endswith("." + name) else cls + "." + name for name, cls in FAILED_TEST.findall(out)}


def only_known(r, known):
    """Does this failed unit fail in listed tests and nothing else? Every test must have run, and unittest's count of
    failures and errors must be the number of reports we could name (a setUpClass error names no test)."""
    named = failed_tests(r["out"])
    total = sum(int(n) for n in re.findall(r"(?:failures|errors|unexpected successes)=(\d+)", r["out"]))
    reports = len(FAILED_TEST.findall(r["out"]))
    return bool(named) and named <= known and reports == total and r["ran"] == r["selected"]


def main(argv):
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("-j", type=int, default=min(8, os.cpu_count() or 1), help="parallel workers (default min(8, cpus))")
    ap.add_argument("--list", action="store_true", help="show the lanes and exit")
    ap.add_argument("--known", metavar="FILE", help="failures listed there do not fail the run")
    ap.add_argument("-v", action="store_true", help="pass -v to each worker (output is shown for failing units only)")
    tier = ap.add_mutually_exclusive_group()
    tier.add_argument("--fast", action="store_true", help="the edit-loop tier: no full-only or real-process tests, one unit per module")
    tier.add_argument("--real", action="store_true", help="every test, every hp and hook call a process (HP_TEST_PROCESS=real)")
    ap.add_argument("selectors", nargs="*", help="only these modules, classes or tests (dotted names)")
    a = ap.parse_args(argv)
    known = set()
    if a.known:
        with open(a.known) as f:
            known = {x for x in (l.split("#", 1)[0].strip() for l in f) if x}
    if a.fast or a.real:
        os.environ["HP_TEST_PROCESS"] = "inproc" if a.fast else "real"      # the workers inherit it
    os.chdir(TOP)
    sys.path.insert(0, TOP)
    errors = []
    all_ids, broken, full_only = discover(errors)
    ids = all_ids
    if a.selectors:
        ids = [t for t in all_ids if any(t == s or t.startswith(s + ".") for s in a.selectors)]
        unknown = [s for s in a.selectors if not any(t == s or t.startswith(s + ".") for t in all_ids)]
        if unknown:
            print("unknown selector(s): %s" % ", ".join(unknown), file=sys.stderr)
            return 2
    left_out = []
    if a.fast:
        left_out, ids = [t for t in ids if t in full_only], [t for t in ids if t not in full_only]
        if a.selectors and not ids:
            print("every selected test is full-only: run it without --fast", file=sys.stderr)
            return 2
    lanes = {"par": {}, "serial": {}}
    for t in ids:
        lanes["serial" if serial_key(t) else "par"].setdefault(unit_of(t, a.fast), []).append(t)
    par = sorted(lanes["par"].items(), key=lambda kv: (kv[0] not in FIRST, kv[0].rsplit(".", 1)[0] not in SPLIT, -len(kv[1]), kv[0]))
    serial = sorted(lanes["serial"].items())
    tier_name = "fast" if a.fast else "full"
    selected = "selected %d of %d" % (len(ids), len(all_ids)) + (" (%d full-only left out)" % len(left_out) if a.fast else "")
    if a.list:
        print("tier %s: %s" % (tier_name, selected))
        print("parallel lane (-j %d), largest units first (the two slowest tests before them):" % a.j)
        for n, t in par:
            print("  %-60s %4d tests" % (n, len(t)))
        print("serial lane (after the parallel lane, one unit at a time):")
        for n, t in serial:
            print("  %-60s %4d tests  (%s)" % (n, len(t), SERIAL[serial_key(t[0])]))
        if a.fast:
            print("left out (full-only), tests per reason:")
            reasons = collections.Counter(full_only[t] for t in left_out)
            for why, n in reasons.most_common():
                print("  %4d  %s" % (n, why))
        return 0
    t0 = time.perf_counter()
    results = []

    def done(r):
        results.append(r)
        print("%-4s %-70s %4d tests %6.1f s" % ("ok" if r["code"] == 0 else "FAIL", r["unit"], r["ran"], r["secs"]), flush=True)

    with concurrent.futures.ThreadPoolExecutor(max_workers=max(1, a.j)) as ex:
        for f in concurrent.futures.as_completed([ex.submit(run_unit, n, t, a.v) for n, t in par]):
            done(f.result())
    for n, t in serial:
        done(run_unit(n, t, a.v))
    wall = time.perf_counter() - t0
    ran = sum(r["ran"] for r in results)
    bad = [r for r in results if r["code"] != 0]
    forgiven = [r for r in bad if only_known(r, known)] if known else []
    bad = [r for r in bad if r not in forgiven]
    if forgiven:
        print("\nknown failures (%s): %s" % (a.known, ", ".join(sorted(t for r in forgiven for t in failed_tests(r["out"])))))
    for r in bad:
        print("\n" + "=" * 70 + "\nFAILED UNIT %s (exit %d)\n" % (r["unit"], r["code"]) + "=" * 70)
        print(r["out"])
    if broken and not a.selectors:
        print("\n" + "\n".join(errors))
    print("\nHP_TEST_PROCESS=%s (test/projects/support/inproc.py)" % (os.environ.get("HP_TEST_PROCESS") or "inproc"))
    print("tier %s: %s" % (tier_name, selected))
    print("Ran %d tests in %d units in %.1f s (discover finds %d)" % (ran, len(results), wall, len(all_ids) if not a.selectors else len(ids)))
    problems = []
    if not ids:
        problems.append("discovery found no tests")
    if bad:
        problems.append("failing units: " + ", ".join(r["unit"] for r in bad))
    if ran != len(ids):
        problems.append("test count differs from the selection (%d vs %d)" % (ran, len(ids)))
    if broken and not a.selectors:
        problems.append("modules that do not import: " + ", ".join(broken))
    if problems:
        print("FAILED: " + "; ".join(problems))
        return 1
    print("OK")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
