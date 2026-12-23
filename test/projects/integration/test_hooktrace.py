"""HP-38: the breakdown of a slow hook run (docs/projects/09a HK-TO-4..5, docs/projects/09b DOC-22)."""
import json
import os
import time
import unittest
from datetime import timedelta

from hp import hooktrace
from projects.integration import test_hooktimeout as ht
from projects.integration.test_leadtab_news import NOON
from projects.support.tiers import full_only


class TraceUnit(unittest.TestCase):
    def test_hkto4_phases_add_up_by_name_and_calls_keep_their_order(self):                      # T-HT-01
        t = hooktrace.Trace(time.monotonic())
        with t.phase("receive"):
            pass
        with t.phase("receive"):
            pass
        with t.phase("role-refresh"):
            pass
        t.call("hc get", time.monotonic() - 0.25, "ok")
        t.call("herdr-task assistants", time.monotonic() - 3.0, "timeout")
        d = t.as_dict()
        self.assertEqual(list(d["phases"]), ["receive", "role-refresh"])
        self.assertEqual([c["c"] for c in d["calls"]], ["hc get", "herdr-task assistants"])
        self.assertEqual([c["r"] for c in d["calls"]], ["ok", "timeout"])
        self.assertTrue(240 <= d["calls"][0]["ms"] <= 600, d)
        self.assertTrue(all(isinstance(v, int) for v in d["phases"].values()))

    def test_hkto4_the_calls_are_bounded(self):                                                   # T-HT-02
        t = hooktrace.Trace(time.monotonic())
        for _ in range(hooktrace.MAX_CALLS + 30):
            t.call("hc get", time.monotonic(), "ok")
        d = t.as_dict()
        self.assertEqual(len(d["calls"]), hooktrace.MAX_CALLS)
        self.assertEqual(d["calls_dropped"], 30)

    @full_only("a wall-time bound of 1 ms: it depends on the machine's load")
    def test_hkto4_the_instrumentation_costs_under_a_millisecond_a_run(self):                      # T-HT-03
        best = None
        for _ in range(5):
            t0 = time.perf_counter()
            t = hooktrace.Trace(time.monotonic())
            for name in ("receive", "lead-news", "role-refresh", "offer", "commit", "confirm"):
                with t.phase(name):
                    pass
            for _ in range(8):
                t.call("hc get", time.monotonic(), "ok")
            t.as_dict()
            spent = time.perf_counter() - t0
            best = spent if best is None else min(best, spent)
        self.assertLess(best, 0.001)


def inherits_no_tests(namespace, base):
    """Reuse a test class's helpers without running its tests a second time."""
    for name in dir(base):
        if name.startswith("test_"):
            namespace[name] = None


class Breakdown(ht.RunDeadline):
    inherits_no_tests(locals(), ht.RunDeadline)

    def test_hkto4_the_line_names_the_phases_and_the_outside_calls(self):                           # T-HT-10
        self.box.append("apricot", self.digest(), NOON)
        self.slow_tools(1)
        self.prompt(HP_HOOK_SLOW_S="0")
        row = self.lines()[-1]
        for key in ("ts", "event", "elapsed_s", "deadline"):            # the old keys are still there
            self.assertIn(key, row)
        self.assertIn("phases", row)
        self.assertIn("calls", row)
        self.assertIn("import_ms", row)
        self.assertTrue(row["calls"], row)
        for c in row["calls"]:
            self.assertEqual(sorted(c), ["c", "ms", "r"])
        self.assertTrue({"hc", "herdr-app", "herdr-task"} & {c["c"].split()[0] for c in row["calls"]})
        self.assertGreaterEqual(max(c["ms"] for c in row["calls"]), 900)

    def test_hkto4_a_call_cut_by_the_deadline_says_so(self):                                         # T-HT-11
        self.box.append("apricot", self.digest(), NOON)
        self.slow_tools(8)
        self.prompt(HP_HOOK_DEADLINE="0.6")
        row = self.lines()[-1]
        self.assertTrue(row["deadline"])
        self.assertIn("deadline", {c["r"] for c in row["calls"]})



class LogBound(ht.RunDeadline):
    inherits_no_tests(locals(), ht.RunDeadline)

    def test_hkto3_a_log_of_long_lines_is_cut_below_the_size_limit_in_one_go(self):                       # T-HT-04
        from hp import hooklimits
        os.makedirs(os.path.dirname(self.timing), exist_ok=True)
        line = json.dumps({"ts": "2026-11-19T00:00:00Z", "event": "user-prompt-submit", "elapsed_s": 4.0, "deadline": False,
                           "phases": {"role-refresh": 4000}, "calls": [{"c": "hc get", "ms": 100, "r": "ok"}] * 20})
        with open(self.timing, "w", encoding="utf-8") as f:
            f.write((line + "\n") * 400)
        self.assertGreater(os.path.getsize(self.timing), hooklimits.MAX_LOG_BYTES)
        self.prompt(HP_HOOK_SLOW_S="0")
        self.assertLess(os.path.getsize(self.timing), hooklimits.MAX_LOG_BYTES // 2 + 4000)
        self.assertEqual(self.lines()[-1]["event"], "user-prompt-submit")


class SlowestRow(ht.SlowRow):
    inherits_no_tests(locals(), ht.SlowRow)

    def test_doc22_the_row_names_the_slowest_phase_and_call_of_the_slow_runs(self):                  # T-HT-20
        def with_breakdown(minutes, phases, calls):
            r = self.row(timedelta(minutes=minutes))
            r.update({"phases": phases, "calls": [{"c": c, "ms": ms, "r": res} for c, ms, res in calls]})
            return r
        self.log(with_breakdown(1, {"role-refresh": 3000, "receive": 10}, [("herdr-task assistants", 3000, "timeout")]),
                 with_breakdown(2, {"role-refresh": 2800, "receive": 20}, [("herdr-task assistants", 2800, "ok"), ("hc ls", 100, "ok")]),
                 self.row(timedelta(minutes=3)))
        row, _ = self.check("DOC-HOOK-SLOW")
        self.assertIn("role-refresh", row["message"])
        self.assertIn("herdr-task assistants", row["message"])
        self.assertIn("2 of 3", row["message"])         # how many of the slow runs have a breakdown
        self.assertIn("1 timed out", row["message"])

    def test_doc22_old_lines_without_a_breakdown_give_the_old_message(self):                          # T-HT-21
        self.log(self.row(timedelta(minutes=1)))
        row, _ = self.check("DOC-HOOK-SLOW")
        self.assertNotIn("slowest", row["message"])

    def test_doc22_a_damaged_breakdown_is_ignored(self):                                              # T-HT-22
        r = self.row(timedelta(minutes=1))
        r.update({"phases": "x", "calls": [1, {"c": 3}]})
        self.log(r)
        row, _ = self.check("DOC-HOOK-SLOW")
        self.assertEqual(row["level"], "INFO")
        self.assertNotIn("slowest", row["message"])


if __name__ == "__main__":
    unittest.main()
