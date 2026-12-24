"""SF-141: the figures behind Compare (Models, Before & after) and Pipeline, on hand-made rows. No hc, no network."""
import home_guard  # noqa: F401  (first: every test on a throwaway home, never the real one)
import datetime
import os
import sys
import unittest
from unittest import mock

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "mods", "tasks", "bin"))
from herdr_task import insights  # noqa: E402

H, M, D = 3600000, 60000, 24 * 3600000


class Compare(unittest.TestCase):
    def setUp(self):
        env = mock.patch.dict(os.environ, {"TZ": "UTC"})
        env.start()
        self.addCleanup(env.stop)
        self.at = int(datetime.datetime(2026, 12, 19, 12, tzinfo=datetime.timezone.utc).timestamp() * 1000)
        self.n = 0

    def row(self, days=1, project="Atlas", model="claude-sonnet-5-5", fresh=100, sent_back=0, rounds=1, ready=True, **more):
        self.n += 1
        done = self.at - days * D - 2 * H
        said = done - 10 * M if ready else None
        return {"ref": f"A-{self.n}", "project": project, "slug": project.lower(), "rounds": rounds, "found_rounds": [],
                "rounds_added": 0, "sent_back": sent_back, "reopened": 0, "attention": 0, "created": done - 2 * H,
                "queued_at": done - 90 * M, "started": done - H, "first_ready_at": said, "last_ready_at": said,
                "ready_at": said, "accepted_at": done if ready else None, "done_at": done,
                "state": "done" if ready else "never ready", "reviewers_counted": True,
                "tokens": {"input": fresh, "output": 0, "cache_write": 0, "cache_read": 9, "turns": 1},
                "reviewer_tokens": None, "title": "SECRET TITLE", "machine": "here", "model_id": model, **more}

    def run_(self, days, minutes, kind="full", on="merge", project="Atlas"):
        end = self.at - days * D - 2 * H
        return {"project": project, "slug": project.lower(), "start": end - minutes * M, "end": end, "kind": kind,
                "on": on, "folder": "/w", "tasks": []}

    def build(self, rows, runs=(), days=30):
        got = {"rows": rows, "runs": list(runs), "machines": [{"name": "here", "here": True, "answered": True}],
               "complete": True, "note": None}
        return insights.build(got, {}, days, self.at)

    def test_models_group_by_exact_id_and_unknown_is_never_a_neighbour(self):
        rows = [self.row(fresh=100), self.row(fresh=300, sent_back=2), self.row(project="Relay", fresh=900),
                self.row(model="claude-opus-5-5", fresh=500, ready=False), self.row(model=None, fresh=7)]
        out = self.build(rows)["models"][""]
        self.assertEqual(out["unknown"], 1)
        self.assertEqual(out["ids"], [{"id": "claude-sonnet-5-5", "ended": 3}, {"id": "claude-opus-5-5", "ended": 1}])
        pair = out["pairs"][0]
        self.assertEqual(pair["shared_projects"], ["Atlas"])
        self.assertEqual(pair["excluded"], [{"name": "Relay", "a": 1, "b": 0}])
        sonnet, opus = pair["shared"]
        self.assertEqual((sonnet["ended"], sonnet["fresh"], sonnet["sent_back"], sonnet["ready"]), (2, 200, 1, 2))
        self.assertEqual((opus["ended"], opus["ready"], opus["wait"]), (1, 0, None))
        self.assertEqual((pair["all"][0]["ended"], pair["all"][0]["fresh"]), (3, 300))
        self.assertEqual(pair["all"][0]["projects"], [{"name": "Atlas", "slug": "atlas", "ended": 2, "ready": 2},
                                                      {"name": "Relay", "slug": "relay", "ended": 1, "ready": 1}])

    def test_no_shared_project_leaves_the_shared_side_empty(self):
        out = self.build([self.row(), self.row(project="Relay", model="claude-opus-5-5")])["models"][""]
        self.assertEqual(out["pairs"][0]["shared"], None)
        self.assertEqual(out["pairs"][0]["shared_projects"], [])
        self.assertEqual(len(out["pairs"][0]["all"]), 2)

    def test_pipeline_is_there_only_with_run_times_and_uses_the_usual_kind(self):
        rows = [self.row()]
        self.assertEqual(self.build(rows)["pipeline"], {})
        runs = [self.run_(1, 7) for _ in range(10)] + [self.run_(40, 18) for _ in range(10)] + [self.run_(2, 1, "light")]
        line = self.build(rows, runs)["pipeline"][""]
        self.assertEqual((line["kind"], line["n"], line["median"], line["before"], line["n_before"], line["moved"]),
                         ("full", 10, 7 * M, 18 * M, 10, "better"))
        self.assertEqual([b["partial"] for b in line["buckets"]][:2], [True, False])
        self.assertEqual(sum(b["n"] for b in line["buckets"]), 10)
        self.assertEqual([(s["id"], s["n"]) for s in line["stages"]], [("slot", 1), ("light", 1), ("full", 10)])
        self.assertEqual(line["stages"][0]["median"], 30 * M)

    def test_the_finding_and_pipeline_agree_on_the_kind_base_runs_left_out(self):
        runs = [self.run_(1, 5, "light") for _ in range(40)] + [self.run_(1, 7) for _ in range(15)] + \
            [self.run_(1, 9, "full", "base") for _ in range(30)] + [self.run_(40, 12, "light") for _ in range(20)]
        out = self.build([self.row()], runs)
        self.assertEqual(out["pipeline"][""]["kind"], "light")
        self.assertEqual([f["run_kind"] for f in out["findings"] if f["kind"] == "checks"], ["light"])

    def test_today_is_marked_and_missing_usage_counted(self):
        rows = [self.row(days=20), self.row(days=1, tokens=None)]
        out = self.change(rows, "2026-12-05")
        self.assertEqual((out["partial"], out["unused"]), (True, 1))

    def test_seven_days_are_shown_day_by_day(self):
        line = self.build([self.row()], [self.run_(1, 3)], days=7)["pipeline"][""]
        self.assertEqual(len(line["buckets"]), 7)
        self.assertFalse(any(b["partial"] for b in line["buckets"]))

    def change(self, rows, date, runs=(), of=None, days=30):
        got = {"rows": rows, "runs": list(runs), "complete": True}
        return insights.change(got, days, self.at, date, of)

    def test_before_and_after_are_equal_runs_of_days_inside_the_period(self):
        # 30 days: 2026-11-20 .. 12-19; split on 12-05 leaves 15 days before and 15 after: the day counts as after
        rows = [self.row(days=20, rounds=3) for _ in range(10)] + [self.row(days=1, rounds=1) for _ in range(10)]
        out = self.change(rows, "2026-12-05", [self.run_(20, 18) for _ in range(10)] + [self.run_(1, 7) for _ in range(10)])
        self.assertEqual((out["len"], out["before"], out["after"]),
                         (15, {"from": "2026-11-20", "to": "2026-12-04"}, {"from": "2026-12-05", "to": "2026-12-19"}))
        by = {r["id"]: r for r in out["rows"]}
        self.assertEqual((by["ended"]["before"], by["ended"]["after"], by["ended"]["tone"]), (10, 10, None))
        self.assertEqual((by["full"]["before"], by["full"]["after"], by["full"]["tone"]), (18 * M, 7 * M, "better"))
        self.assertEqual(by["rounds"]["tone"], "better")
        self.assertIsNone(by["fresh"]["tone"])
        self.assertNotIn("light", by)

    def test_before_and_after_need_a_day_on_each_side_and_ten_to_colour(self):
        self.assertEqual(self.change([self.row()], "2026-11-20")["len"], 0)
        self.assertEqual(self.change([self.row()], "2027-01-01")["len"], 0)
        rows = [self.row(days=3, rounds=5), self.row(days=1, rounds=0)]
        out = self.change(rows, "2026-12-18", days=30)
        self.assertTrue(all(r["tone"] is None for r in out["rows"]))

    def test_one_project_only_when_named(self):
        rows = [self.row(days=20), self.row(days=20, project="Relay")]
        out = self.change(rows, "2026-12-05", of="Relay")
        self.assertEqual(out["rows"][0]["before"], 1)

    def test_a_title_never_reaches_compare(self):
        out = self.build([self.row()], [self.run_(1, 3)])
        self.assertNotIn("SECRET", repr((out["models"], out["pipeline"], self.change([self.row()], "2026-12-18"))))


if __name__ == "__main__":
    unittest.main()
