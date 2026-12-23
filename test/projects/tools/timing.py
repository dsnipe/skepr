#!/usr/bin/env python3
"""Time every test (stdlib only, Python 3.9+).  Usage from the repo root:

    python3 test/projects/tools/timing.py [--top N] [--json FILE] [module ...]

With no module it discovers the whole suite like `python3 -m unittest discover -s projects -t .` (run in test/).
Prints wall time and test count per module and the N slowest tests.
"""
import json
import os
import sys
import time
import unittest

TOP = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))      # test/


class TimingResult(unittest.TextTestResult):
    def startTest(self, test):
        self._t0 = time.perf_counter()
        super().startTest(test)

    def stopTest(self, test):
        super().stopTest(test)
        self.timings.append((test.id(), time.perf_counter() - self._t0))


def main(argv):
    top, out, mods = 15, None, []
    it = iter(argv)
    for a in it:
        if a == "--top":
            top = int(next(it))
        elif a == "--json":
            out = next(it)
        else:
            mods.append(a)
    os.chdir(TOP)
    sys.path.insert(0, TOP)
    loader = unittest.TestLoader()
    suite = loader.loadTestsFromNames(mods) if mods else loader.discover("projects", top_level_dir=".")
    TimingResult.timings = []
    t0 = time.perf_counter()
    res = unittest.TextTestRunner(resultclass=TimingResult, verbosity=0, stream=sys.stderr).run(suite)
    total = time.perf_counter() - t0
    per = {}
    for tid, dt in TimingResult.timings:
        mod = tid.rsplit(".", 2)[0]
        n, s = per.get(mod, (0, 0.0))
        per[mod] = (n + 1, s + dt)
    print("%-36s %6s %8s" % ("module", "tests", "seconds"))
    for mod, (n, s) in sorted(per.items(), key=lambda kv: -kv[1][1]):
        print("%-36s %6d %8.1f" % (mod, n, s))
    print("%-36s %6d %8.1f" % ("TOTAL", res.testsRun, total))
    print("\nslowest %d tests:" % top)
    for tid, dt in sorted(TimingResult.timings, key=lambda x: -x[1])[:top]:
        print("%7.2f  %s" % (dt, tid))
    if out:
        with open(out, "w") as f:
            json.dump({"total": total, "tests": res.testsRun, "modules": per, "timings": TimingResult.timings}, f)
    return 0 if res.wasSuccessful() else 1


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
