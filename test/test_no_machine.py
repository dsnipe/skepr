"""SF-198: a check GitHub found no machine for is run again by itself and calls nobody. A fake gh stands in for GitHub:
runs with their attempts, jobs and annotations, in the shapes its API gives. hc is never run."""

import home_guard  # noqa: F401  (first: every test on a throwaway home, never the real one)

import datetime
import json
import os
import subprocess
import sys
import unittest
from unittest import mock

sys.path.insert(0, os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "mods", "tasks", "bin"))

from herdr_task import commands, ghnews, github, proof, systemic, tick  # noqa: E402

try:
    from herdr_task import nomachine
except ImportError:
    nomachine = None

MIN = 60000
NOT_ACQUIRED = "The job was not acquired by Runner of type hosted even after multiple attempts"
QUEUE_NOTE = "Due to capacity constraints, jobs targeting this runner may experience longer queue times."
TIMED = "The job has exceeded the maximum execution time of 25m0s"
BY_HAND = "The run was canceled by @someone."


class GitHub:
    """One repository. A run has jobs "unit", "lint", "mac" and the closing "all green", which wants every one of them.
    What becomes of each is one word: ok, bad (its tests failed), lost (no machine), hand (a person cancelled it), slow
    (its own time limit)."""

    def __init__(self, clock):
        self.clock, self.runs, self.notes, self.calls = clock, [], {}, []
        self.reruns, self.refuse, self.down = [], None, set()
        self.next_job, self.pr, self.unlisted = 100, None, []

    def at(self, ms):
        return datetime.datetime.fromtimestamp(ms / 1000, datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")

    def push(self, sha, event="push"):
        r = {"id": 9000 + len(self.runs), "sha": sha, "event": event, "made": self.at(self.clock[0]), "attempt": 1, "status": "queued", "conclusion": "", "jobs": []}
        self.runs.insert(0, r)
        return r

    def job(self, name, conclusion, steps, made, ended, note=None):
        self.next_job += 1
        self.notes[self.next_job] = ([{"annotation_level": "failure", "message": note}] if note else []) + \
            [{"annotation_level": "notice", "message": QUEUE_NOTE}]
        return {"id": self.next_job, "name": name, "status": "completed", "conclusion": conclusion, "created_at": self.at(made),
                "started_at": self.at(made), "completed_at": self.at(ended), "steps": [{"name": "s"}] * steps}

    def finish(self, r, gate=True, **jobs):
        """The run's attempt ends now, 15 minutes after it began."""
        words = {"ok": ("success", 5, None), "bad": ("failure", 5, "Process completed with exit code 1."),
                 "lost": ("cancelled", 0, NOT_ACQUIRED), "hand": ("cancelled", 0, BY_HAND), "slow": ("cancelled", 5, TIMED)}
        end = self.clock[0]
        r["stale"] = []
        what = {"unit": "ok", "lint": "ok", "mac": "ok", **jobs}
        r["jobs"] = [self.job(n, *words[x][:2], end - 15 * MIN, end if x in ("lost", "hand", "slow") else end - 9 * MIN, words[x][2])
                     for n, x in what.items()]
        clean = all(x == "ok" for x in what.values())
        if gate:
            r["jobs"].append(self.job("all green", "success" if clean else "failure", 3, end, end + 5000,
                                      None if clean else "Process completed with exit code 1."))
        r["status"], r["conclusion"] = "completed", "success" if clean else "failure"

    def url(self, r):
        return f"https://github.com/o/r/actions/runs/{r['id']}"

    def rows(self, sha):
        return [{"name": j["name"], "workflowName": "Check", "status": j["status"].upper(), "conclusion": j["conclusion"].upper(),
                 "startedAt": j["started_at"], "completedAt": j["completed_at"], "detailsUrl": f"{self.url(r)}/job/{j['id']}"}
                for r in self.runs if r["sha"] == sha for j in r["jobs"] + r.get("stale", [])]

    def answer(self, a):
        if a[:2] == ["run", "list"]:
            return [{"headSha": r["sha"], "status": r["status"], "conclusion": r["conclusion"], "url": self.url(r), "attempt": r["attempt"],
                     "workflowName": "Check", "databaseId": r["id"], "createdAt": r["made"],
                     "headBranch": r.get("branch", "main")} for r in self.runs if r["event"] == a[a.index("--event") + 1]]
        if a[:2] == ["run", "rerun"]:
            r = next(r for r in self.runs if str(r["id"]) == a[2])
            if "--failed" not in a or self.refuse:
                return None
            self.reruns.append((r["sha"], self.clock[0] // MIN))
            r.update(attempt=r["attempt"] + 1, status="queued", conclusion="")
            # as GitHub: the closing job is made anew only once the others ended; its old red row may still show
            r["stale"] = [j for j in r["jobs"] if j["name"] == "all green"]
            r["jobs"] = [j if j["conclusion"] == "success" else {**j, "status": "queued", "conclusion": "", "steps": []}
                         for j in r["jobs"] if j["name"] != "all green"]
            return ""
        if a[:2] == ["run", "view"]:
            return "the end of the log"
        if a[:2] == ["pr", "view"]:
            return {**self.pr, "statusCheckRollup": self.rows(self.pr["headRefOid"])}
        path = next((x for x in a if x.startswith("repos/")), "")
        one = next((r for r in self.runs if path.endswith(f"/actions/runs/{r['id']}")), None)
        if one:
            return {"status": one["status"], "conclusion": one["conclusion"] or None}
        if "/commits?sha=" in path:
            return self.unlisted + list(dict.fromkeys(r["sha"] for r in self.runs if r["event"] == "push"))
        if "/jobs" in path:
            r = next(r for r in self.runs if f"/runs/{r['id']}/" in path)
            page = {"total_count": len(r["jobs"]), "jobs": r["jobs"]}
            return [page] if "--slurp" in a else page
        if "/annotations" in path:
            return self.notes[int(path.split("/check-runs/")[1].split("/")[0])]
        if "/check-runs" in path:
            return {"check_runs": [{"name": x["name"], "status": x["status"], "conclusion": x["conclusion"]}
                                   for x in self.rows(path.split("/commits/")[1].split("/")[0])]}
        if "actions/runs?head_sha=" in path:
            return [{"id": r["id"], "name": "Check", "status": r["status"]} for r in self.runs if r["sha"] in path]
        if "/compare/" in path:
            return ["Work (#7)"]
        if path.endswith("/status"):
            return {"statuses": []}
        return None

    def run(self, cmd, **kw):
        a = [str(x) for x in cmd[1:]]
        self.calls.append(a)
        out = None if any(x in " ".join(a) for x in self.down) else self.answer(a)
        if out is None:
            return subprocess.CompletedProcess(cmd, 1, "", self.refuse or "HTTP 502")
        return subprocess.CompletedProcess(cmd, 0, out if isinstance(out, str) else json.dumps(out), "")


class List:
    """A task list as the passes use it; save() keeps what would be on disk."""

    def __init__(self, data):
        self.data, self.dirty, self.disk, self.loc, self.write = data, False, None, {"folder": "/shop", "kind": "repo"}, True

    def save(self):
        self.disk = json.dumps(self.data)

    def ref(self, t):
        return f"SHOP-{t['id']}"


class Base(unittest.TestCase):
    def setUp(self):
        self.clock = [1_800_000_000_000]
        self.gh = GitHub(self.clock)
        self.sent = []
        for mod in filter(None, (ghnews, github, systemic, tick, commands, nomachine)):
            self.patch(mod, "now", lambda: self.clock[0])
        self.patch(github, "run", self.gh.run)
        self.patch(ghnews, "coordinator_in", lambda space: "t1")
        self.patch(ghnews, "news_send", lambda to, text: self.sent.append(text) or True)
        self.patch(ghnews, "done", lambda to: None)

    def patch(self, mod, name, value):
        p = mock.patch.object(mod, name, value)
        p.start()
        self.addCleanup(p.stop)

    def reruns(self):
        return len(self.gh.reruns)


class Main(Base):
    """A watched base branch (ghnews.main_pass)."""

    def setUp(self):
        super().setUp()
        self.s = List({"tasks": [], "main_watch": {"main": {"repo": "o/r", "space": "sp1", "until": self.clock[0] + 180 * MIN}}})
        self.gh.finish(self.gh.push("aaa0000"))

    def pass_(self, minutes=0):
        """The tick, every 2 minutes, for this long."""
        for _ in range(max(1, minutes // 2)):
            self.clock[0] += 2 * MIN
            ghnews.main_pass(self.s, {})

    def test_no_machine_once_then_green(self):
        r = self.gh.push("bbb0000")
        self.gh.finish(r, mac="lost")
        self.pass_(8)
        self.assertEqual(self.gh.reruns, [], "a pause first")
        self.pass_(4)
        self.assertEqual(self.reruns(), 1)
        self.pass_(14)
        self.gh.finish(r)
        self.pass_(4)
        self.assertEqual((self.reruns(), self.sent), (1, []))
        self.assertEqual(self.s.data["main_watch"]["main"]["green"], "bbb0000")

    def test_three_tries_with_a_growing_pause_then_one_quiet_line(self):
        r = self.gh.push("bbb0000")
        self.gh.finish(r, mac="lost")
        for tries, pause in ((1, 10), (2, 30), (3, 60)):
            self.pass_(pause - 2)
            self.assertEqual(self.reruns(), tries - 1)
            self.pass_(4)
            self.assertEqual(self.reruns(), tries)
            self.assertEqual(self.sent, [])
            self.pass_(14)
            self.gh.finish(r, mac="lost")
        self.pass_(200)
        self.assertEqual(self.reruns(), 3)
        self.assertEqual(len(self.sent), 1)
        news = self.sent[0]
        self.assertTrue(news.startswith('<herdr-news event="main-no-machine" branch="main">'))
        self.assertNotIn("\n", news)
        for words in ("mac", "bbb0000", "not at fault", "Green: unit, lint."):
            self.assertIn(words, news)
        self.assertIn("all green, the last job, is red with it", news)

    def test_a_real_failure_after_it_gave_up_is_still_news(self):
        self.test_three_tries_with_a_growing_pause_then_one_quiet_line()
        self.s.data["main_watch"] = {"main": {"repo": "o/r", "space": "sp1", "until": self.clock[0] + 180 * MIN}}  # the next merge's watch
        self.gh.finish(self.gh.push("ccc0000"), unit="bad")
        self.pass_()
        self.assertIn('event="main-red"', self.sent[1])

    def test_no_machine_and_a_real_failure_is_news_at_once(self):
        self.gh.finish(self.gh.push("bbb0000"), mac="lost", unit="bad")
        self.pass_(20)
        self.assertEqual((self.gh.reruns, len(self.sent)), ([], 1))
        self.assertIn('event="main-red"', self.sent[0])

    def test_a_later_job_that_did_not_wait_for_every_other_is_a_real_failure(self):
        """Only a job made once all the earlier ones had ended can be red just because one got no machine."""
        r = self.gh.push("bbb0000")
        self.gh.finish(r, mac="lost")
        r["jobs"][0]["completed_at"] = self.gh.at(self.clock[0] + 3 * MIN)
        self.pass_()
        self.assertIn('event="main-red"', self.sent[0])

    def test_a_failure_late_in_a_chain_of_jobs_is_real(self):
        """e2e waits for unit alone and starts after mac was given up: its failure is its own, though all before it ended."""
        r = self.gh.push("bbb0000")
        self.gh.finish(r, mac="lost")
        late = self.gh.job("e2e", "failure", 5, self.clock[0] + MIN, self.clock[0] + 3 * MIN, "Process completed with exit code 1.")
        r["jobs"][-1].update(created_at=self.gh.at(self.clock[0] + 3 * MIN), completed_at=self.gh.at(self.clock[0] + 4 * MIN))
        r["jobs"].insert(3, late)
        self.pass_(20)
        self.assertEqual((self.gh.reruns, len(self.sent)), ([], 1))
        self.assertIn('event="main-red"', self.sent[0])

    def test_cancelled_by_a_person_is_never_started_again(self):
        self.gh.finish(self.gh.push("bbb0000"), mac="hand")
        self.pass_(20)
        self.assertEqual((self.gh.reruns, len(self.sent)), ([], 1))
        self.assertIn('event="main-red"', self.sent[0])

    def test_a_job_over_its_own_time_limit_is_a_real_failure(self):
        self.gh.finish(self.gh.push("bbb0000"), mac="slow")
        self.pass_(20)
        self.assertEqual((self.gh.reruns, len(self.sent)), ([], 1))

    def test_a_rerun_a_person_cancelled_stays_cancelled(self):
        r = self.gh.push("bbb0000")
        self.gh.finish(r, mac="lost")
        self.pass_(12)
        r.update(status="completed", conclusion="cancelled")
        self.pass_(100)
        self.assertEqual((self.reruns(), self.sent), (1, []))

    def test_a_newer_commit_with_a_result_ends_the_tries(self):
        self.gh.finish(self.gh.push("bbb0000"), mac="lost")
        self.pass_(4)
        self.gh.finish(self.gh.push("ccc0000"))
        self.pass_(30)
        self.assertEqual((self.gh.reruns, self.sent), ([], []))
        self.assertNotIn("retry", self.s.data["main_watch"]["main"])

    def test_a_newer_commit_still_running_is_waited_for(self):
        self.gh.finish(self.gh.push("bbb0000"), mac="lost")
        newer = self.gh.push("ccc0000")
        self.pass_(20)
        self.assertEqual(self.gh.reruns, [], "its result will decide")
        self.gh.finish(newer, mac="lost")
        self.pass_(12)
        self.assertEqual([sha for sha, _ in self.gh.reruns], ["ccc0000"])

    def test_a_restart_goes_on_where_it_was(self):
        r = self.gh.push("bbb0000")
        self.gh.finish(r, mac="lost")
        self.pass_(12)
        self.assertEqual(self.reruns(), 1)
        self.s = List(json.loads(self.s.disk))  # saved before GitHub was asked
        self.pass_(14)
        self.gh.finish(r, mac="lost")
        self.pass_(28)
        self.assertEqual(self.reruns(), 1, "the second pause, not the first again")
        self.pass_(4)
        self.assertEqual(self.reruns(), 2)

    def test_the_tries_go_on_past_the_end_of_the_watch(self):
        r = self.gh.push("bbb0000")
        self.gh.finish(r, mac="lost")
        self.s.data["main_watch"]["main"]["until"] = self.clock[0] + 5 * MIN
        self.pass_(12)
        self.assertEqual(self.reruns(), 1)
        self.gh.finish(r)
        self.pass_(4)
        self.assertNotIn("main_watch", self.s.data)

    def test_a_later_merge_never_starts_an_older_commit_again(self):
        """Its tries were over and the watch ended; the next merge's run isn't listed yet."""
        self.test_three_tries_with_a_growing_pause_then_one_quiet_line()
        self.assertNotIn("main_watch", self.s.data)
        self.s.data["main_watch"] = {"main": {"repo": "o/r", "space": "sp1", "until": self.clock[0] + 180 * MIN}}
        self.pass_(20)
        self.assertEqual((self.reruns(), len(self.sent)), (3, 1))

    def test_a_merge_whose_run_is_not_listed_yet_is_waited_for(self):
        self.gh.finish(self.gh.push("bbb0000"), mac="lost")
        self.clock[0] += 20 * MIN
        self.gh.unlisted = ["ccc0000"]
        self.s.data["main_watch"]["main"]["merged"] = [{"ref": "SHOP-1", "title": "x", "pr": 1, "at": self.clock[0], "sha": "ccc0000"}]
        self.pass_(4)
        self.assertEqual(self.gh.reruns, [])
        self.pass_(10)
        self.assertEqual(self.reruns(), 1, "a commit that never gets a run stops nothing")

    def test_no_right_to_start_it_again_is_news_as_before(self):
        self.gh.finish(self.gh.push("bbb0000"), mac="lost")
        self.gh.refuse = "run 9001 cannot be rerun; Must have admin rights to Repository."
        self.pass_(60)
        self.assertEqual(sum(a[:2] == ["run", "rerun"] for a in self.gh.calls), 1)
        self.assertEqual(len(self.sent), 1)
        self.assertIn('event="main-red"', self.sent[0])
        self.assertIn("found no machine", self.sent[0])

    def test_skipped_jobs_change_nothing(self):
        """One that needed the closing job, skipped after it; one that needed mac, skipped in the closing job's second."""
        r = self.gh.push("bbb0000")
        self.gh.finish(r, mac="lost")
        r["jobs"] += [self.gh.job("deploy", "skipped", 0, self.clock[0] + 6000, self.clock[0] + 6000),
                      self.gh.job("report", "skipped", 0, self.clock[0], self.clock[0])]
        self.pass_(12)
        self.assertEqual((self.reruns(), self.sent), (1, []))

    def test_a_red_run_with_no_failed_job_is_news(self):
        """GitHub failed the run outside its jobs."""
        r = self.gh.push("bbb0000")
        self.gh.finish(r)
        r["conclusion"] = "failure"
        self.pass_()
        self.assertIn('event="main-red"', self.sent[0])

    def test_a_run_that_never_made_a_job_is_news(self):
        r = self.gh.push("bbb0000")
        r.update(status="completed", conclusion="startup_failure")
        self.pass_()
        self.assertIn('event="main-red"', self.sent[0])

    def test_jobs_github_does_not_give_are_news_as_before(self):
        self.gh.finish(self.gh.push("bbb0000"), mac="lost")
        self.gh.down = {"/jobs"}
        self.pass_(60)
        self.assertEqual((self.gh.reruns, len(self.sent)), ([], 1))

    def test_already_started_by_someone_else_is_no_refusal(self):
        self.gh.finish(self.gh.push("bbb0000"), mac="lost")
        self.gh.refuse = "run 9001 cannot be rerun; This workflow is already running"
        self.pass_(20)
        self.assertEqual(self.sent, [])

    def test_a_run_with_no_closing_job(self):
        r = self.gh.push("bbb0000")
        self.gh.finish(r, gate=False, mac="lost")
        self.pass_(12)
        self.assertEqual((self.reruns(), self.sent), (1, []))

    def test_a_base_that_only_lacked_a_machine_holds_no_task(self):
        """systemic.look(): it isn't red, so no "one failure behind several tasks" goes out."""
        self.gh.finish(self.gh.push("bbb0000"), mac="lost")
        self.assertIsNone(systemic.look(self.s, "o/r", "main")["red"])
        self.gh.finish(self.gh.push("ccc0000"), unit="bad")
        self.clock[0] += 3 * MIN
        self.assertEqual(systemic.look(self.s, "o/r", "main")["red"], "ccc0000")

    def test_a_check_that_passed_since_holds_no_task(self):
        """An older commit failed unit; the newest passed it and only lacked a machine."""
        self.gh.finish(self.gh.push("bbb0000"), unit="bad", lint="bad")
        self.gh.finish(self.gh.push("ccc0000"), mac="lost", lint="ok")
        self.assertIsNone(systemic.look(self.s, "o/r", "main")["red"])


class PullRequest(Base):
    """The same on a Ready task's pull request (tick.facts, Accept)."""

    def setUp(self):
        super().setUp()
        self.task = {"id": 7, "title": "Shop", "state": "ready", "mode": "worktree", "worktree": "/nowhere", "branch": "task/7", "base": "main",
                     "space": "sp1", "agents": [], "ready_at": self.clock[0], "pr": {"number": 7, "url": "u7", "repo": "o/r"}}
        self.s = List({"tasks": [self.task]})
        self.gh.pr = {"state": "OPEN", "mergeable": "MERGEABLE", "mergeStateStatus": "BLOCKED", "headRefOid": "abc", "reviewDecision": ""}
        self.patch(ghnews, "resting", lambda s, t: {"address": "t1"})
        self.patch(ghnews, "pr_comments", lambda repo, n: [])
        for mod in (tick, commands):
            self.patch(mod, "expected_checks", lambda *a: "yes")
        self.run_ = self.gh.push("abc", event="pull_request")

    def pass_(self, minutes=0):
        report = {"attention": [], "done": []}
        for _ in range(max(1, minutes // 2)):
            self.clock[0] += 2 * MIN
            tick.facts(self.s, self.task, report)
        return report

    def test_no_machine_is_a_wait_and_calls_nobody(self):
        self.gh.finish(self.run_, mac="lost")
        self.pass_(4)
        self.assertEqual((self.task.get("attention"), self.task["pr"].get("wait"), self.task["pr"].get("news")), (None, "Checks running", None))
        self.assertEqual(proof.checks_of(self.task)["state"], "running")
        self.assertEqual(commands.merge_now(self.s, self.task, accept=True), commands.CHECKS_RUNNING)
        self.assertEqual(self.gh.reruns, [], "Accept starts nothing")
        self.pass_(8)
        self.assertEqual(self.reruns(), 1)
        self.pass_(8)
        self.assertEqual((self.task.get("attention"), self.task["pr"].get("news")), (None, None), "its old red row is no failure")
        self.gh.finish(self.run_)
        self.pass_()
        self.assertEqual((self.task.get("attention"), self.task["pr"].get("wait")), (None, None))

    def test_after_the_last_try_it_waits_on_the_person_not_the_agent(self):
        self.gh.finish(self.run_, mac="lost")
        for pause in (12, 32, 62):
            self.pass_(pause)
            self.clock[0] += 15 * MIN
            self.gh.finish(self.run_, mac="lost")
        self.pass_(100)
        self.assertEqual(self.reruns(), 3)
        self.assertTrue(self.task["attention"].startswith("Checks not starting on GitHub: "), self.task["attention"])
        self.assertIn("mac", self.task["attention"])
        self.assertIsNone(self.task["pr"].get("news"))
        self.assertEqual(proof.checks_of(self.task)["state"], "unknown")
        merges = []
        self.patch(commands, "gh", lambda *a, **k: (merges.append(a[:2]), (False, "", "not allowed"))[1])
        self.assertEqual(commands.merge_now(self.s, self.task, accept=True), commands.CHECKS_RUNNING, "GitHub still wants them")
        self.gh.pr["mergeStateStatus"] = "UNSTABLE"
        self.assertIn("not allowed", commands.merge_now(self.s, self.task, accept=True))
        self.assertEqual(merges, [("pr", "merge")] * 2, "Accept asks GitHub")

    def test_no_answer_while_it_runs_again_is_no_failure(self):
        self.gh.finish(self.run_, mac="lost")
        self.pass_(12)
        self.gh.down = {"/jobs"}
        self.pass_(4)
        self.assertEqual((self.reruns(), self.task.get("attention"), self.task["pr"].get("news")), (1, None, None))

    def test_merging_by_itself_a_long_rerun_is_waited_for(self):
        """Only the closing job is required: its old red row is all there is to see until the new one is made."""
        self.task["auto_merge"] = "checks"
        self.patch(github, "required_checks", lambda t: {"all green"})
        self.gh.finish(self.run_, mac="lost")
        self.pass_(100)
        self.assertEqual((self.reruns(), self.task.get("attention")), (1, None))
        self.gh.finish(self.run_, unit="bad")
        self.pass_()
        self.assertTrue(self.task["attention"].startswith("Checks failing"))

    def test_a_real_failure_beside_it_goes_to_the_agent(self):
        self.gh.finish(self.run_, mac="lost", unit="bad")
        self.pass_()
        self.assertTrue(self.task["attention"].startswith("Checks failing"))
        self.assertIn('Check "unit" failed', self.task["pr"]["news"]["text"])
        before = len(self.gh.calls)
        self.pass_()
        self.assertFalse([a for a in self.gh.calls[before:] if any("/jobs" in x or "/annotations" in x for x in a)], "asked once")

    def test_cancelled_by_a_person_is_as_before(self):
        self.gh.finish(self.run_, mac="hand")
        self.pass_(20)
        self.assertEqual(self.gh.reruns, [])
        self.assertTrue(self.task["attention"].startswith("Checks failing"))

    def test_no_right_to_start_it_again_is_as_before(self):
        self.gh.finish(self.run_, mac="lost")
        self.gh.refuse = "HTTP 403"
        self.pass_(30)
        self.assertEqual(sum(a[:2] == ["run", "rerun"] for a in self.gh.calls), 1)
        self.assertTrue(self.task["attention"].startswith("Checks failing"))

    def test_a_new_commit_begins_its_own_tries(self):
        self.gh.finish(self.run_, mac="lost")
        self.pass_(12)
        self.gh.pr["headRefOid"] = "def"
        self.gh.finish(self.gh.push("def", event="pull_request"), mac="lost")
        self.pass_(8)
        self.assertEqual(self.reruns(), 1)
        self.pass_(4)
        self.assertEqual([sha for sha, _ in self.gh.reruns], ["abc", "def"])

    def test_a_merge_queue_group_without_a_machine_is_queued_again(self):
        """With the same pauses, Merging meanwhile; after the last try it is the person's, never the agent's to fix."""
        self.gh.finish(self.run_)
        again, groups = [], []  # when it was queued again; its groups that failed
        self.patch(systemic, "queue_merge", lambda t, head: (again.append(self.clock[0]), (True, ""))[1])
        self.patch(tick, "queue_entry", lambda t: {"in": len(again) >= len(groups), "auto": False, "reason": "FAILED_CHECKS",
                                                        "state": "OPEN"})
        self.patch(tick, "seen_pr", lambda s, t: None)
        self.task["merge_queued"] = self.clock[0]

        def group(n):
            g = self.gh.push(f"g{n}", event="merge_group")
            g["branch"] = "gh-readonly-queue/main/pr-7-x"
            self.gh.finish(g, mac="lost")
            groups.append(g)
        for n, pause in enumerate((10, 30, 60)):
            self.clock[0] += 5 * MIN
            group(n)
            self.pass_()
            self.pass_(pause - 4)
            self.assertEqual(len(again), n)
            self.assertTrue(self.task.get("merge_queued"), "still Merging")
            self.pass_(8)
            self.assertEqual(len(again), n + 1)
            self.assertIsNone(self.task.get("attention"))
        self.clock[0] += 5 * MIN
        group(3)
        self.pass_(10)
        self.assertEqual(len(again), 3)
        self.assertIn("no machine was found for mac", self.task["attention"])
        self.assertEqual([k for k in ("queue_out", "queue_fail", "base_hold") if k in self.task], [])
        self.assertIsNone(self.task["pr"].get("news"))


if __name__ == "__main__":
    unittest.main()
