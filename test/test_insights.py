"""SF-110: `herdr-task stats --insights` (the Insights tab's numbers) on hand-made rows and a throwaway store, and the
installer adding the tab's block to a layout the person keeps. No hc, no network."""
import home_guard  # noqa: F401  (first: every test on a throwaway home, never the real one)
import argparse
import datetime
import importlib.util
import io
import json
import os
import shutil
import sys
import tempfile
import time
import unittest
from contextlib import redirect_stdout
from importlib.machinery import SourceFileLoader
from unittest import mock

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "mods", "tasks", "bin"))
from herdr_task import base, insights, stats, store  # noqa: E402

H, M, D = 3600000, 60000, 24 * 3600000


class Figures(unittest.TestCase):
    def setUp(self):
        env = mock.patch.dict(os.environ, {"TZ": "UTC"})
        env.start()
        self.addCleanup(env.stop)
        self.at = int(datetime.datetime(2026, 12, 19, 12, tzinfo=datetime.timezone.utc).timestamp() * 1000)

    def row(self, days, project="Atlas", rounds=0, wait=10 * M, accepted=True, usage=(100, 20, 30, 1000), **more):
        """A task done `days` local days back at 10:00, ready `wait` before that."""
        done = self.at - days * D - 2 * H
        tokens = dict(zip(("input", "output", "cache_write", "cache_read"), usage)) if usage else None
        tokens and tokens.update(turns=1)
        return {"ref": f"A-{days}-{id(more)}", "project": project, "slug": project.lower(), "rounds": rounds, "found_rounds": [],
                "rounds_added": 0, "sent_back": 0, "reopened": 0, "attention": 0, "created": done - H, "queued_at": None,
                "started": done - H, "first_ready_at": done - wait, "last_ready_at": done - wait, "ready_at": done - wait,
                "accepted_at": done if accepted else None, "done_at": done, "state": "done", "reviewers_counted": True,
                "tokens": tokens, "reviewer_tokens": None, "title": "SECRET TITLE", "machine": "here", **more}

    def build(self, rows, runs=(), order=None, days=30, complete=True):
        machines = [{"name": "here", "here": True, "answered": True}]
        if not complete:
            machines.append({"name": "mini", "here": False, "answered": False, "error": "its link is down"})
        got = {"rows": rows, "runs": list(runs), "machines": machines, "complete": complete, "note": None}
        return insights.build(got, {} if order is None else order, days, self.at)

    def test_the_periods_are_local_calendar_days_with_today_in(self):
        before, since = insights.periods(30, self.at)
        self.assertEqual(stats.local(since).isoformat()[:19], "2026-11-20T00:00:00")
        self.assertEqual(stats.local(before).isoformat()[:19], "2026-10-21T00:00:00")
        out = self.build([self.row(0), self.row(29), self.row(30), self.row(59), self.row(60)])
        self.assertEqual((out["total"]["now"]["ended"], out["total"]["before"]["ended"]), (2, 2))
        self.assertEqual((out["from"], out["to"]), ("2026-11-20", "2026-12-19"))

    def test_done_means_accepted_and_fresh_tokens_leave_cache_reads_out(self):
        never = self.row(2, accepted=False, state="never ready", usage=None)
        never.update(first_ready_at=None, last_ready_at=None, ready_at=None)
        out = self.build([self.row(1), never])
        now = out["total"]["now"]
        self.assertEqual((now["ended"], now["accepted"], now["never_ready"], now["usage_n"]), (2, 1, 1, 1))
        self.assertEqual((now["fresh"], now["cache_read"]), (150, 1000))
        self.assertEqual((now["day_n"], now["day_p90"], now["lead"]), (1, 10 * M, H))

    def test_usage_is_missing_where_a_task_ran_and_nothing_was_counted(self):
        lost = self.row(1, usage=(0, 0, 0, 0))   # no session log found
        uncounted = self.row(2, usage=None)
        unstarted = self.row(3, usage=None, started=None)
        now = self.build([self.row(4), lost, uncounted, unstarted])["total"]["now"]
        self.assertEqual((now["ended"], now["usage_n"], now["fresh"]), (4, 2, 150))

    def test_projects_keep_the_files_order_and_no_title_leaves(self):
        rows = [self.row(1, "Zed"), self.row(1, "Atlas"), self.row(2, "Atlas"), self.row(1, "loose", slug=None)]
        out = self.build(rows, order={"Zed": "zed-slug", "Quiet": "quiet", "Atlas": "atlas"})
        self.assertEqual([(p["name"], p["slug"], p["now"]["ended"]) for p in out["projects"]],
                         [("Zed", "zed-slug", 1), ("Quiet", "quiet", 0), ("Atlas", "atlas", 2), ("loose", None, 1)])
        # the drill-downs' rows carry the title, and nothing else does
        self.assertEqual({t["title"] for t in out["tasks"]}, {"SECRET TITLE"})
        self.assertNotIn("SECRET", json.dumps({k: v for k, v in out.items() if k != "tasks"}))
        self.assertNotIn("prompt", json.dumps(out["tasks"]))

    def test_the_drill_downs_rows_and_bins(self):
        never = self.row(2, accepted=False, state="never ready")
        never.update(first_ready_at=None, last_ready_at=None, ready_at=None)
        night = self.row(1, folder="/w/a", model="sonnet", model_id="claude-sonnet-5-5")
        ready = self.at - D - 13 * H  # 23:00 the day before
        night.update(first_ready_at=ready, last_ready_at=ready, ready_at=ready)
        far = self.row(3, rounds=6, machine="mini")
        out = self.build([never, night, far, self.row(4, rounds=2), self.row(40, rounds=1)])
        self.assertEqual([t["rounds"] for t in out["tasks"]], [0, 0, 6, 2])  # newest done first, this period only
        self.assertEqual([t["missed"] for t in out["tasks"]], [False, True, False, False])
        self.assertEqual(out["tasks"][0]["model"], "claude-sonnet-5-5")
        self.assertEqual((out["tasks"][0]["machine"], out["tasks"][0]["folder"], out["tasks"][2]["machine"]), (None, "/w/a", "mini"))
        self.assertEqual([t["ref"] for t in out["night"]], [night["ref"]])
        now, before = out["total"]["now"], out["total"]["before"]
        self.assertEqual((now["bins"], before["bins"]), ([2, 0, 1, 0, 1], [0, 1, 0, 0, 0]))
        self.assertEqual((now["waits"]["night"]["n"], now["waits"]["day"]["n"]), (1, 2))

    def test_the_daytime_bars(self):
        day = lambda *mins: [self.row(1, wait=m * M, n=i) for i, m in enumerate(mins)]
        now = self.build(day(1, 5, 12, 15, 30))["total"]["now"]
        self.assertEqual(now["day_buckets"], {"edge": 24 * M, "counts": [2, 2, 1]})
        self.assertEqual(self.build(day(1, 2, 3))["total"]["now"]["day_buckets"], {"edge": 10 * M, "counts": [3, 0]})
        self.assertIsNone(self.build([])["total"]["now"]["day_buckets"])

    def test_a_change_needs_ten_on_both_sides_and_enough_of_a_shift(self):
        def periods(before_rounds, now_rounds, n=10):
            return ([self.row(40, rounds=before_rounds) for _ in range(n)]
                    + [self.row(1, rounds=now_rounds) for _ in range(n)])

        found = self.build(periods(1, 2))["findings"]
        self.assertEqual([(f["kind"], f["before"], f["after"], f["worse"], f["n_after"]) for f in found],
                         [("rounds", 1.0, 2.0, True, 10)])
        self.assertEqual(self.build(periods(1, 2, n=9))["findings"], [])
        self.assertEqual(self.build(periods(1, 1))["findings"], [])
        self.assertFalse(self.build(periods(2, 1))["findings"][0]["worse"])

    def test_a_wait_counts_from_two_minutes_and_a_tenth(self):
        def findings(a, b):
            return self.build([self.row(40, wait=a) for _ in range(10)] + [self.row(1, wait=b) for _ in range(10)])["findings"]

        self.assertEqual(findings(10 * M, 11 * M), [])      # a tenth, but one minute
        self.assertEqual(findings(60 * M, 63 * M), [])      # three minutes, not a tenth
        self.assertEqual([(f["kind"], f["worse"]) for f in findings(10 * M, 13 * M)], [("day_wait", True)])

    def test_merge_checks_compare_one_kind_of_run_and_worse_comes_first(self):
        def run(days, minutes, kind="light"):
            end = self.at - days * D
            return {"end": end, "start": end - minutes * M, "on": "merge", "kind": kind, "project": "Atlas"}

        runs = ([run(40, 18) for _ in range(12)] + [run(1, 7) for _ in range(11)]
                + [run(40, 1, "full") for _ in range(12)] + [run(1, 30, "full") for _ in range(2)])
        rows = [self.row(40, rounds=1) for _ in range(10)] + [self.row(1, rounds=2) for _ in range(10)]
        found = self.build(rows, runs)["findings"]
        self.assertEqual([f["kind"] for f in found], ["rounds", "checks"])
        checks = found[1]
        self.assertEqual((checks["run_kind"], checks["before"], checks["after"], checks["n_before"], checks["n_after"],
                          checks["worse"]), ("light", 18 * M, 7 * M, 12, 11, False))
        self.assertEqual(self.build(rows, [])["findings"], found[:1])  # no run times: no pipeline finding
        # All stats' Pipeline row: the runs before a merge in this period, or none
        self.assertEqual(self.build(rows, runs)["checks"], {"n": 13, "median": 7 * M})
        self.assertEqual(self.build(rows, [])["checks"], {"n": 0, "median": None})

    def test_a_machine_that_did_not_answer_is_said(self):
        out = self.build([self.row(1)], complete=False)
        self.assertFalse(out["complete"])
        self.assertEqual(out["machines"][1], {"name": "mini", "here": False, "answered": False, "error": "its link is down"})


class Command(unittest.TestCase):
    def test_stats_insights_prints_the_answer_from_the_store(self):
        root = tempfile.mkdtemp()
        self.addCleanup(shutil.rmtree, root, True)
        now = int(time.time() * 1000)
        task = {"id": 1, "title": "SECRET TITLE", "prompt": "SECRET PROMPT", "state": "done", "created": now - 2 * D,
                "done_at": now - D, "accepted_at": now - D, "agents": []}
        with open(os.path.join(root, "app.json"), "w") as f:
            json.dump({"folder": "/work/app", "name": "app", "prefix": "A", "tasks": [task]}, f)
        projects = os.path.join(root, "projects.json")
        for mod in (base, stats, store):
            p = mock.patch.object(mod, "STORE", root)
            p.start()
            self.addCleanup(p.stop)
        env = mock.patch.dict(os.environ, {"HERDR_TASK_STORE": root, "HP_PROJECTS": projects})
        env.start()
        self.addCleanup(env.stop)
        args = argparse.Namespace(insights=7, here=True, feed=None, artifact=False, folder=None, project=None)
        out = io.StringIO()
        with redirect_stdout(out):
            stats.cmd_stats(args)
        got = json.loads(out.getvalue())
        self.assertEqual((got["days"], got["total"]["now"]["ended"], [p["name"] for p in got["projects"]]), (7, 1, ["app"]))
        self.assertEqual(got["tasks"], [{"ref": "A-1", "folder": "/work/app", "machine": None, "project": "app",
                                         "title": "SECRET TITLE", "model": None, "exact": None, "accepted": True,
                                         "done": stats.local(now - D).date().isoformat(), "rounds": 0, "missed": True}])
        self.assertNotIn("SECRET PROMPT", out.getvalue())


class KeptLayout(unittest.TestCase):
    """A layout the person changed is kept on update: it still gets the Insights block, once."""

    @classmethod
    def setUpClass(cls):
        loader = SourceFileLoader("skepr_installer_insights", os.path.join(ROOT, "bin", "skepr"))
        cls.installer = importlib.util.module_from_spec(importlib.util.spec_from_loader(loader.name, loader))
        loader.exec_module(cls.installer)

    def test_the_block_is_added_to_an_older_layout_and_nothing_else_changes(self):
        for name in ("skepr", "skepr-projects"):
            with open(os.path.join(ROOT, "layouts", name + ".json")) as f:
                shipped = json.load(f)
            old = json.loads(json.dumps(shipped))
            body = self.find(old, "panel-body")
            body["children"] = [c for c in body["children"] if c["id"] != "skepr-insights"]
            body["active"] = "files"
            moved, said = self.installer.move_layout_blocks(json.dumps(old), name)
            self.assertEqual(said, ["Insights, a tab beside Tasks"], name)
            new = json.loads(moved)
            self.assertEqual(self.find(new, "skepr-insights"),
                             {"id": "skepr-insights", "type": "block", "content": {"mod": "skepr-insights"}})
            self.find(new, "panel-body")["children"].pop()
            self.assertEqual(new, old, name)
            self.assertEqual(self.installer.move_layout_blocks(moved, name), (None, []), "only once")
            self.assertEqual(self.installer.move_layout_blocks(json.dumps(shipped), name), (None, []), "shipped has it")

    def find(self, node, id):
        if node.get("id") == id:
            return node
        for c in node.get("children") or []:
            found = self.find(c, id)
            if found:
                return found
        return None


if __name__ == "__main__":
    unittest.main()
