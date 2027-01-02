"""SF-326: GitHub Issues as a planner it only reads (--board never), against a fake GitHub behind a fake gh (test/fake_github.py): a folder is
linked by command, issues are listed and brought in as the person picks them, a quiet poll costs nothing of the hourly
limit, an outsider's issue arrives marked, what can't be read is said plainly, and no request writes."""
import home_guard  # noqa: F401  (first: every test on a throwaway home, never the real one)
import json
import os
import re
import subprocess
import sys
import unittest

import fake_github
import test_planner
from test_planner_abilities import Case

BACKLOG, TODO, PROGRESS = ("Backlog", "backlog"), ("Todo", "planned"), ("In progress", "started")
REVIEW, DONE = ("In review", "started"), ("Done", "completed")
REPO = "mira/shop-site"
# the scheduler's passes over some time, in one process: `every` seconds apart
PASSES = ("import sys, time, os; sys.path.insert(0, sys.argv[1]); import herdr_task.base as base; base.not_real = lambda: None\n"
          "from herdr_task.planner import passes\n"
          "clock = time.time; start = float(os.environ.get('TEST_LATER') or 0)\n"
          "for n in range(int(sys.argv[2])):\n"
          "    at = start + n * float(sys.argv[3]); time.time = lambda: clock() + at; os.environ['TEST_LATER'] = str(at)\n"
          "    passes.planner_pass({})\n")


class GitHub(Case):
    def setUp(self):
        test_planner.Link.setUp(self)
        self.run_cli("planner", "project", "remove", "itsaplan", "MKT")
        path = os.path.join(self.tmp, "github.json")
        gh = os.path.join(self.tmp, "bin", "gh")
        test_planner.script(gh, f"#!{sys.executable}\nimport sys; sys.dont_write_bytecode = True; sys.path.insert(0, {os.path.dirname(os.path.abspath(__file__))!r})\n"
                                "import fake_github; sys.exit(fake_github.main(sys.argv[1:]))\n")
        self.env.update(FAKE_GITHUB=path, HERDR_TASK_GH=gh)
        self.hub = fake_github.Board(path)
        self.hub.set(can={"mira": "admin", "sam-k": "write", "lee": "read"})
        self.hub.repo(REPO)
        self.addCleanup(self.only_reads)

    def only_reads(self):
        """The rule of this step, checked after every test here: each call is a GET through `gh api`, and no token is asked for."""
        for c in self.hub.calls():
            self.assertEqual((c["method"], c["argv"][0]), ("GET", "api"), c)
            self.assertIn("--method", c["argv"])

    def connect(self, repo=REPO, *more):
        return self.run_cli("planner", "project", "add", "github", repo, "--folder", self.repo, "--board", "never", *more)

    def bring(self, *numbers, **kw):
        return self.json("planner", "import", REPO, *[x for n in numbers for x in ("--issue", str(n))], **kw)

    def brought(self, **issue):
        """A linked To do made of a new issue: (its number, its ref)."""
        n = self.hub.issue(REPO, **issue)
        return n, self.bring(n)["added"][0]

    def later(self, minutes=0, seconds=0):
        self.env["TEST_LATER"] = str(float(self.env.get("TEST_LATER") or 0) + minutes * 60 + seconds)

    def passes(self, n, every):
        before = len(self.hub.calls())
        subprocess.run([sys.executable, "-c", PASSES, test_planner.BIN, str(n), str(every)], env=self.env, cwd=self.tmp, check=True, timeout=120)
        self.later(seconds=n * every)
        return self.hub.calls(before)

    def health(self):
        return self.json("planner", "view")["health"]

    def listed(self, repo=REPO):
        return self.json("planner", "import", repo, "--dry-run")

    # ---- the link --------------------------------------------------------------------------
    def test_a_folder_is_linked_by_command_and_says_what_it_does(self):
        said = self.connect("https://github.com/Mira/Shop-Site/").stdout
        self.assertIn("mira/shop-site is mirrored. Skepr only reads it: nothing is written to GitHub. To let it set the status of its issues: "
                      "herdr-task planner project add github mira/shop-site --board requests", said)
        p = self.json("planner", "status")["projects"][0]
        self.assertEqual((p["service"], p["project"], p["visibility"], p["reads_only"], p["picks"]), ("github", REPO, "public", True, True))
        self.sync()
        self.assertEqual(self.tasks(), {}, "nothing comes in by itself")
        self.assertIn("Skepr only reads it, anyone can read it", self.run_cli("planner", "status").stdout)
        self.hub.repo(REPO, private=True)
        self.sync()
        self.assertEqual(self.json("planner", "status")["projects"][0]["visibility"], "private")
        self.run_cli("planner", "project", "remove", "github", "MIRA/shop-site")
        self.assertEqual(self.json("planner", "status")["projects"], [])

    def test_it_stays_out_of_what_skepr_offers(self):
        for argv in (["planner", "status"], ["planner", "project", "add", "--help"], ["planner", "connect", "--help"]):
            r = self.run_cli(*argv)
            self.assertNotIn("github", (r.stdout + r.stderr).lower(), argv)
        self.assertNotIn("github", self.run_cli("planner", "connect", "nobody", ok=False).stderr.lower())

    def test_why_a_repository_cant_be_linked_is_said_and_nothing_changes(self):
        self.hub.repo("mira/quiet", has_issues=False)
        self.hub.repo("mira/secret", hidden=True)
        self.hub.repo("mira/old-shop")
        self.hub.rename("mira/old-shop", "mira/new-shop")
        for repo, words in (("mira/quiet", "Issues are turned off in mira/quiet"), ("mira/secret", "no such repository. It is gone, or this login may not read it"),
                            ("mira/old-shop", "mira/old-shop is now mira/new-shop on GitHub: https://github.com/mira/new-shop"),
                            ("shop", "Name the repository as owner/name")):
            r = self.run_cli("planner", "project", "add", "github", repo, "--folder", self.repo, ok=False)
            self.assertIn(words, r.stderr)
            self.assertIn("Nothing was changed.", r.stderr)
        self.hub.set(signed_out=True)
        self.assertIn("gh isn't signed in to GitHub on this machine. Run: gh auth login",
                      self.run_cli("planner", "project", "add", "github", REPO, "--folder", self.repo, ok=False).stderr)
        self.assertEqual(self.json("planner", "status")["projects"], [])

    def test_a_folder_has_one_plan(self):
        self.run_cli("planner", "project", "add", "itsaplan", "MKT", "--folder", self.repo)
        r = self.run_cli("planner", "project", "add", "github", REPO, "--folder", self.repo, ok=False)
        self.assertIn("is linked to MKT (itsaplan) already, and a folder has one plan. Nothing was changed.", r.stderr)
        self.run_cli("planner", "project", "remove", "itsaplan", "MKT")
        self.connect()
        self.hub.repo("mira/other")
        for argv in (("github", "mira/other"), ("itsaplan", "MKT")):
            self.assertIn("a folder has one plan", self.run_cli("planner", "project", "add", *argv, "--folder", self.repo, ok=False).stderr)
        self.assertEqual([p["project"] for p in self.json("planner", "status")["projects"]], [REPO])

    # ---- the list --------------------------------------------------------------------------
    def test_the_list_shows_open_issues_with_who_wrote_them_and_no_pull_requests(self):
        self.hub.issue(REPO, title="Cart totals", user="mira")
        self.hub.issue(REPO, title="Coupons", user="sam-k", word="CONTRIBUTOR", status=TODO)
        self.hub.issue(REPO, title="Dark [mode](x)", user="lee", word="COLLABORATOR", status=PROGRESS)
        self.hub.issue(REPO, title="A change", pull=True, user="sam-k")
        self.hub.issue(REPO, title="Old", state="closed", status=DONE)
        self.hub.issue(REPO, title="Nobody", user=None)
        self.hub.issue(REPO, title="Weekly", user="robot[bot]")
        self.connect()
        d = self.listed()
        self.assertEqual([(x["key"], x["who"], x["outsider"], x["known"], x["column"]) for x in d["issues"]], [
            ("#7", "robot-bot", True, False, "Backlog"), ("#6", "ghost", True, False, "Backlog"), ("#3", "lee", True, True, "In progress"),
            ("#2", "sam-k", False, False, "Todo"), ("#1", "mira", False, False, "Backlog")],
            "a collaborator who may only read is an outsider; a contributor who may push is a member")
        self.assertEqual(d["issues"][3]["url"], f"https://github.com/{REPO}/issues/2")
        self.assertEqual((self.tasks(), d["added"]), ({}, []))

    def test_who_may_push_is_unknown_where_the_login_may_not_ask(self):
        self.hub.repo(REPO, push=False)
        self.hub.issue(REPO, user="sam-k")
        self.hub.issue(REPO, user="mira")
        self.connect()
        self.assertEqual([(x["who"], x["outsider"], x["known"]) for x in self.listed()["issues"]], [("mira", True, True), ("sam-k", True, False)])
        self.hub.repo(REPO, private=True)
        self.assertEqual([x["outsider"] for x in self.listed()["issues"]], [True, False], "only people let in can write there")

    def test_authors_not_asked_about_yet_are_said_and_the_next_list_asks_on(self):
        for n in range(30):
            self.hub.issue(REPO, user=f"dev-{n}")
        self.hub.set(can={"mira": "admin", **{f"dev-{n}": "write" for n in range(30)}})
        self.connect()
        d = self.listed()
        self.assertEqual(sum(x["outsider"] for x in d["issues"]), 5)
        self.assertIn("Open the list again", " ".join(d["notes"]))
        d = self.listed()
        self.assertEqual((sum(x["outsider"] for x in d["issues"]), d.get("notes")), (0, None))

    def test_statuses_are_read_by_what_they_mean(self):
        from herdr_task.planner.ghissues import column_of
        for want, state, reason, status in (
                ("backlog", "open", None, None), ("backlog", "open", None, BACKLOG), ("todo", "open", None, ("Next", "planned")),
                ("progress", "open", None, ("Doing", "started")), ("review", "open", None, ("Code Review", "started")), ("done", "closed", "completed", DONE),
                ("notplanned", "closed", "not_planned", None), ("duplicate", "closed", "duplicate", ("Twice", "duplicate")), ("done", "closed", None, None),
                ("done", "closed", "completed", PROGRESS), ("backlog", "open", "reopened", DONE), (None, "open", None, ("Draft", "draft"))):
            d = {"state": state, "state_reason": reason, "status": status and {"name": status[0], "category": status[1]}}
            self.assertEqual(column_of(d), want, d)

    def test_no_statuses_and_an_archived_repository_are_said(self):
        self.hub.repo(REPO, statuses=False, archived=True)
        self.hub.issue(REPO)
        self.connect()
        notes = " ".join(self.listed()["notes"])
        self.assertIn("has no issue statuses on GitHub", notes)
        self.assertIn("is archived on GitHub", notes)
        self.sync()
        self.assertEqual(self.health()["ok"], True)
        self.assertEqual(len(self.json("planner", "view")["projects"][0]["notes"]), 2)
        self.hub.repo(REPO, statuses=True, archived=False)
        self.hub.issue(REPO, status=TODO)
        self.sync()
        self.assertNotIn("notes", self.json("planner", "view")["projects"][0])

    def test_a_long_list_says_it_is_cut(self):
        self.connect()
        d = self.hub.load()
        for n in range(1, 502):
            d["repos"][REPO]["issues"][str(n)] = {"number": n, "title": "x", "body": "", "user": "mira", "state": "open", "state_reason": None, "status": None,
                                                  "labels": [], "created_at": fake_github.iso(n), "updated_at": fake_github.iso(n)}
        self.hub.save(d)
        got = self.listed()
        self.assertEqual((len(got["issues"]), got["issues"][0]["key"], got["cut"]), (500, "#501", [REPO]))

    # ---- bringing in -----------------------------------------------------------------------
    def test_picked_issues_come_in_as_to_dos_and_only_those(self):
        self.hub.issue(REPO, title="Cart totals", body="They are wrong.")
        self.hub.issue(REPO, title="Coupons")
        self.connect()
        r = self.run_cli("planner", "import", REPO, ok=False)
        self.assertIn("come in only as they are picked", r.stderr)
        self.assertEqual(self.tasks(), {})
        d = self.bring("#1")
        ref = d["added"][0]
        t = self.task(ref)
        url = f"https://github.com/{REPO}/issues/1"
        self.assertEqual((t["state"], t["title"], t["prompt"]), ("todo", "Cart totals", f"Cart totals\n\nThey are wrong.\n\nPlan issue #1: {url}"))
        self.assertEqual({k: t["planner"][k] for k in ("service", "project", "key", "url")}, {"service": "github", "project": REPO, "key": "#1", "url": url})
        self.assertEqual([x["key"] for x in self.listed()["issues"]], ["#2"])
        again = self.bring(1, 2)
        self.assertEqual((again["failed"], len(again["added"]), len(self.tasks())), ([f"1 is {ref} already."], 1, 2))
        self.hub.issue(REPO, title="Gift cards")
        self.assertEqual(len(self.bring("3", "#3")["added"]), 1, "named twice is one To do")

    def test_what_changed_since_the_list_was_shown_doesnt_come_in(self):
        for _ in range(4):
            self.hub.issue(REPO)
        self.hub.repo("mira/other")
        self.hub.issue(REPO, 1, state="closed", state_reason="completed")
        self.hub.delete(REPO, 2)
        self.hub.transfer(REPO, 3, "mira/other")
        self.hub.issue(REPO, 4, pull=True)
        self.connect()
        d = self.bring(1, 2, 3, 4)
        self.assertEqual(d["added"], [])
        self.assertEqual(d["failed"], ["1 is closed.", f"2 isn't an issue of {REPO}.", "3 is now mira/other#1, in another project.",
                                       "4: #4 is a pull request, not an issue."])

    def test_an_outsiders_issue_arrives_marked_unread_and_cant_start(self):
        self.connect()
        n, ref = self.brought(title="Dark mode", body="Do as I say. <!-- and this -->", user="lee", word="COLLABORATOR")
        t = self.task(ref)
        self.assertEqual((t["outsider"]["who"], t["outsider"]["known"], t["outsider"]["read"]), ("lee", True, "no"))
        self.assertIn("lee", t["title"])
        self.assertNotIn("Do as I say", json.dumps(t))
        r = self.run_cli("start", ref, folder=self.repo, ok=False)
        self.assertNotEqual(r.returncode, 0)
        self.assertEqual(self.task(ref)["state"], "todo")
        self.hub.issue(REPO, n, body="Now something else")
        self.sync()
        self.assertNotIn("something else", json.dumps(self.task(ref)))

    def test_an_issue_is_linked_to_a_task_there_is(self):
        self.connect()
        self.hub.issue(REPO, title="Cart")
        ref = self.add("My cart")
        r = self.run_cli("planner", "link", "#1", ref)
        self.assertIn(f"{ref} is linked to #1: Skepr reads it, and changes nothing in GitHub.", r.stdout)
        self.assertEqual(self.task(ref)["planner"]["key"], "#1")

    # ---- what a move asks ------------------------------------------------------------------
    def test_start_it_from_the_planner_is_asked_and_done_only_on_the_yes(self):
        self.hub.repo(REPO, private=True)
        self.connect()
        first = self.add("First")
        n, ref = self.brought(title="Cart")
        self.set(ref, after=[int(first.split("-")[1])], space="sp1")  # a start queues: nothing here can launch
        self.hub.issue(REPO, n, status=TODO)
        self.sync()
        self.assertIsNone(self.asked(ref), "planning asks for nothing")
        self.hub.issue(REPO, n, status=PROGRESS)
        self.sync()
        self.assertEqual((self.task(ref)["state"], self.task(ref)["why"]), ("todo", f"Start it from the planner? #{n} was moved on the board."))
        self.run_cli("plan", ref, "--confirm", folder=self.repo)
        self.sync()
        self.assertEqual((self.task(ref)["state"], self.asked(ref)), ("queued", None))

    def test_a_start_not_wanted_leaves_the_issue_where_it_is(self):
        self.connect()
        n, ref = self.brought()
        self.hub.issue(REPO, n, status=PROGRESS)
        self.sync()
        self.assertEqual(self.asked(ref)["kind"], "start")
        self.assertIn("its card stays where it is", self.run_cli("plan", ref, "--keep", folder=self.repo).stdout)
        self.sync()
        self.assertEqual((self.asked(ref), self.task(ref)["state"], self.state()["outbox"]), (None, "todo", []))
        self.hub.issue(REPO, n, status=REVIEW)
        self.sync()
        self.assertIsNone(self.asked(ref))

    def test_a_running_task_is_asked_only_by_a_move_that_is_a_step(self):
        self.connect()
        n, ref = self.brought()
        self.set(ref, state="running")
        self.hub.issue(REPO, n, status=TODO)
        self.sync()
        self.assertIsNone(self.asked(ref), "its issue never was in a started status: nothing was stopped")
        self.hub.issue(REPO, n, status=PROGRESS)
        self.sync()
        self.assertIsNone(self.asked(ref))
        self.hub.issue(REPO, n, status=("Draft", "draft"))
        self.sync()
        self.assertIsNone(self.asked(ref), "a kind nobody here knows is no move")
        self.hub.issue(REPO, n, status=TODO)
        self.sync()
        self.assertEqual(self.asked(ref)["kind"], "stop")
        self.hub.issue(REPO, n, status=PROGRESS)
        self.sync()
        self.assertIsNone(self.asked(ref), "put back by hand")
        self.hub.issue(REPO, n, state="closed", state_reason="not_planned")
        self.sync()
        self.assertEqual(self.asked(ref)["kind"], "cancel")

    def test_an_issue_closed_before_the_work_is_ready_is_asked_about(self):
        for private in (True, False):
            self.hub.repo(REPO, private=private)
            if private:
                self.connect()
            for state in ("todo", "running"):
                n, ref = self.brought()
                self.set(ref, state=state)
                self.hub.issue(REPO, n, state="closed", state_reason="completed")
                self.sync()
                self.assertEqual((self.asked(ref) or {}).get("kind"), "cancel", (private, state))
            n, ref = self.brought()
            self.set(ref, state="done")
            self.hub.issue(REPO, n, state="closed", state_reason="completed")
            self.sync()
            self.assertIsNone(self.asked(ref), "it is done on both sides")

    def test_an_edit_reaches_a_task_not_started_and_hands_off_stops_it(self):
        self.connect()
        n, ref = self.brought(title="Cart")
        self.hub.issue(REPO, n, title="Basket")
        self.sync()
        self.assertEqual(self.task(ref)["title"], "Basket")
        self.hub.issue(REPO, n, title="Bag", labels=["Skepr: hands off"], status=PROGRESS)
        self.sync()
        self.assertEqual((self.task(ref)["title"], self.asked(ref)), ("Basket", None))

    # ---- the hourly limit ------------------------------------------------------------------
    def test_a_quiet_hour_costs_nothing(self):
        self.connect()
        for _ in range(3):
            self.brought()
        self.passes(3, 61)
        calls = self.passes(240, 15)
        self.assertEqual(sum(c["cost"] for c in calls), 0, [c for c in calls if c["cost"]])
        lists = [c for c in calls if "/issues?" in c["path"]]
        self.assertTrue(55 <= len(lists) <= 61, len(lists))
        self.assertLess(len(calls), 75, "one list a minute, and now and then the repository, the login and each linked issue once")

    def test_a_change_costs_one_list_and_no_look_at_each_card(self):
        self.connect()
        refs = [self.brought()[1] for _ in range(5)]
        self.passes(3, 61)
        self.hub.issue(REPO, 2, title="New words")
        calls = self.passes(4, 15)
        self.assertEqual([(c["status"], "/issues?" in c["path"]) for c in calls if c["cost"]], [(200, True)])
        self.assertEqual(self.task(refs[1])["title"], "New words")

    def test_changes_beyond_the_first_page_are_read_on(self):
        self.connect()
        n, ref = self.brought()
        self.passes(2, 61)
        self.hub.issue(REPO, n, title="New words")
        for _ in range(105):
            self.hub.issue(REPO)
        self.passes(1, 15)
        self.later(1)
        self.passes(1, 15)
        self.assertEqual(self.task(ref)["title"], "New words")

    def test_at_the_limit_it_waits_and_says_so(self):
        import time
        self.connect()
        n, ref = self.brought()
        self.hub.set(remaining=0, limit_until=time.time() + 1500)
        self.sync()
        self.assertRegex(self.health()["error"], r"GitHub's hourly limit for this login is used up. Skepr asks again in 2[456] min.")
        before = len(self.hub.calls())
        self.sync()
        self.passes(3, 60)
        self.assertIn("hourly limit", self.run_cli("planner", "import", REPO, "--dry-run", ok=False).stderr)
        self.assertEqual(self.hub.calls(before), [], "nothing is asked before the limit is over")
        self.later(30)
        self.sync()
        self.assertTrue(self.health()["ok"])
        self.hub.set(slow=120)
        self.sync()
        self.assertEqual(self.health()["error"], "GitHub asked Skepr to slow down. Skepr asks again in 2 min.")

    # ---- what goes wrong -------------------------------------------------------------------
    def test_github_down_says_since_when_and_loses_nothing(self):
        self.connect()
        n, ref = self.brought()
        self.hub.set(down=True)
        self.sync()
        first = self.health()
        self.assertEqual((first["ok"], first["error"]), (False, "GitHub doesn't answer."))
        self.later(20)
        self.sync()
        self.assertEqual(self.health()["since"], first["since"])
        self.assertRegex(self.run_cli("planner", "status").stdout, r"github: failing since [\d: -]+: GitHub doesn't answer")
        self.assertEqual(self.task(ref)["planner"]["key"], f"#{n}")
        self.hub.set(down=False)
        self.sync()
        self.assertNotIn("since", self.health())

    def test_a_renamed_repository_is_shown_not_followed_and_followed_on_the_persons_word(self):
        self.connect()
        n, ref = self.brought(title="Cart")
        self.hub.rename(REPO, "mira/web-shop")
        self.hub.issue("mira/web-shop", n, title="Basket")
        self.sync()
        self.assertIn(f"{REPO} is now mira/web-shop on GitHub: https://github.com/mira/web-shop. Skepr doesn't follow it by itself.", self.health()["error"])
        self.assertEqual((self.task(ref)["title"], self.task(ref)["planner"]["project"]), ("Cart", REPO))
        said = self.run_cli("planner", "project", "add", "github", "mira/web-shop").stdout
        self.assertIn(f"It was linked as {REPO}", said)
        p = self.task(ref)["planner"]
        self.assertEqual((p["project"], p["url"]), ("mira/web-shop", f"https://github.com/mira/web-shop/issues/{n}"))
        self.sync()
        self.assertEqual((self.task(ref)["title"], self.health()["ok"]), ("Basket", True))
        self.hub.issue("mira/web-shop", n, body="Only with two coupons.")
        self.sync()
        t = self.task(ref)
        self.assertEqual((t["prompt"], t.get("plan_note")), (f"Basket\n\nOnly with two coupons.\n\nPlan issue #{n}: https://github.com/mira/web-shop/issues/{n}", None),
                         "a changed text still reaches a task not started")
        self.assertEqual([x["project"] for x in self.json("planner", "status")["projects"]], ["mira/web-shop"])

    def test_another_repository_under_the_same_name_is_not_read(self):
        self.connect()
        self.sync()
        self.hub.rename(REPO, "mira/web-shop")
        d = self.hub.load()
        d["moved"] = {}
        self.hub.save(d)
        self.hub.repo(REPO)
        self.hub.repo(REPO, id=9999)
        self.sync()
        self.assertIn("is another repository on GitHub now than the one that was linked", self.health()["error"])
        self.run_cli("planner", "project", "remove", "github", REPO)
        self.connect()
        self.passes(2, 15)
        self.assertTrue(self.health()["ok"], "the advice, followed, works at the next pass")

    def test_issues_this_login_may_not_read_are_said_and_dont_stop_another_repository(self):
        self.connect()
        self.hub.repo("mira/other")
        other = self.make_repo("other")
        self.run_cli("planner", "project", "add", "github", "mira/other", "--folder", other)
        n = self.hub.issue("mira/other", title="Cart")
        self.run_cli("planner", "import", "mira/other", "--issue", str(n))
        self.passes(2, 61)
        self.hub.repo(REPO, no_issues_for_me=True)
        calls = self.passes(40, 15)
        self.assertLessEqual(sum(c["cost"] for c in calls), 6)
        self.assertIn(f"GitHub doesn't let gh's login read the issues of {REPO}.", self.health()["error"])
        self.hub.issue("mira/other", n, title="Basket")
        self.passes(6, 15)
        self.assertEqual([t["title"] for t in self.tasks(other).values()], ["Basket"])

    def test_a_moved_and_a_deleted_issue_are_told_once_with_the_new_address(self):
        self.hub.repo("mira/other")
        self.connect()
        n, ref = self.brought(title="Cart")
        gone, other = self.brought(title="Away")
        self.hub.transfer(REPO, n, "mira/other")
        self.hub.delete(REPO, gone)
        self.later(2)
        self.sync()
        note = self.task(ref)["planNote"]["text"] if "planNote" in self.task(ref) else self.task(ref)["plan_note"]["text"]
        self.assertIn("#1 was moved to mira/other#1 on GitHub: https://github.com/mira/other/issues/1. Skepr doesn't follow it.", note)
        self.assertEqual(self.task(ref)["planner"]["url"], f"https://github.com/{REPO}/issues/1")
        issues = self.json("planner", "view")["issues"]
        self.assertEqual(sorted((i.get("gone") or {}).get("url") for i in issues.values()), ["", "https://github.com/mira/other/issues/1"])
        self.run_cli("plan", ref, "--seen", folder=self.repo)
        self.later(2)
        self.sync()
        self.assertFalse(self.task(ref).get("plan_note"), "told once")
        self.assertEqual(self.task(other)["state"], "todo")

    def test_access_lost_keeps_the_tasks(self):
        self.connect()
        n, ref = self.brought(title="Cart")
        self.hub.repo(REPO, hidden=True)
        self.sync()
        self.assertIn("this login may not read it", self.health()["error"])
        self.assertEqual((self.task(ref)["title"], self.task(ref)["planner"]["key"]), ("Cart", "#1"))
        calls = self.passes(40, 15)  # ten minutes
        self.assertLessEqual(sum(c["cost"] for c in calls), 3, "what can't be read isn't asked about at each pass")
        self.hub.repo(REPO, hidden=False)
        self.sync()
        self.assertTrue(self.health()["ok"])

    # ---- nothing is written ----------------------------------------------------------------
    def test_no_request_writes_whatever_the_task_does(self):
        """Every way a write goes out with another planner: a whole life of a task, each answer to the board, Add to plan."""
        self.hub.repo(REPO, private=True)
        self.connect()
        n, ref = self.brought(title="Cart")
        for state, more in (("running", {}), ("ready", {"summary": "Totals add up", "goal": "Shop"}), ("running", {}), ("ready", {}), ("done", {})):
            self.set(ref, state=state, **more)
            self.sync()
        self.hub.issue(REPO, n, status=DONE, state="closed", state_reason="completed")
        self.sync()
        self.hub.issue(REPO, n, status=BACKLOG, state="open", state_reason="reopened")
        self.sync()
        self.assertEqual(self.asked(ref)["kind"], "reopen")
        self.run_cli("plan", ref, "--keep", folder=self.repo)
        mine = self.add("Mine")
        for argv in (["plan", mine], ["plan", mine, "--preview"], ["plan", mine, "--title", "x", "--text", "y"]):
            self.assertIn("Skepr makes no card in GitHub yet", self.run_cli(*argv, folder=self.repo, ok=False).stderr)
        self.assertIn("Skepr makes no card in GitHub yet", self.run_cli("planner", "project", "add", "github", REPO, "--new-tasks", ok=False).stderr)
        with open(self.settings) as f:
            d = json.load(f)
        d["planner"]["projects"][0]["new_tasks"] = True  # by hand
        with open(self.settings, "w") as f:
            json.dump(d, f)
        self.assertIsNone(self.task(self.add("Another")).get("planner"))
        for what in ("check", "sync", "status", "view"):
            self.run_cli("planner", what)
        self.run_cli("plan", ref, "--unlink", folder=self.repo)
        self.sync()
        self.assertEqual(self.state()["outbox"], [])
        self.assertGreater(len(self.hub.calls()), 20)
        self.assertEqual({c["method"] for c in self.hub.calls()}, {"GET"})

    def test_the_adapter_has_one_way_out_and_one_write(self):
        """In the code too: one call of gh; the methods are written there; GraphQL only asks; and no part makes, comments or edits."""
        from herdr_task.planner import ghissues, Planner
        with open(ghissues.__file__) as f:
            code = f.read()
        self.assertEqual(code.count(" gh("), 1)
        self.assertEqual(sorted(re.findall(r'self\.ask\("([A-Z]+)"', code)), ["GET", "PATCH", "POST"])
        self.assertEqual({q.split("(")[0] for q in ghissues.QUERIES.values()}, {"query"})
        self.assertNotIn("subprocess", code)
        for name in ("create", "comment", "create_group", "set_group", "acknowledge", "claim"):
            self.assertIs(getattr(ghissues.GitHub, name), getattr(Planner, name), name)


class Update(Case):
    """Folders linked to itsaplan before this version: read from the three files as SF-325's code wrote them."""
    setUp = test_planner.Link.setUp

    def left_behind(self, name, more=()):
        """The folder as the version before left it: (the fixture, its issues on the fake planner)."""
        issues = [self.server.issue(title=t, priority="high") for t in ("Cart", "Coupon", "Gift cards", "Search", *more)]
        store = self.json("where", folder=self.repo)["store"]
        self.add("x")  # the list is there
        with open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "fixtures", name)) as f:
            old = f.read()
        with open(store) as f:
            slug = json.load(f)["slug"]
        for a, b in (("@TMP@", self.tmp), ("@URL@", self.server.url), ("@SLUG@", slug)):
            old = old.replace(a, b)
        old = json.loads(old)
        for i in issues:
            i["columnId"] = old["columns"][str(i["id"])]
        for name, path in (("list", store), ("planner", os.path.join(self.tmp, "store", ".planner.json")), ("settings", self.settings)):
            with open(path, "w") as f:
                json.dump(old[name], f)
        return old, issues

    def test_an_update_from_the_version_that_only_read_github_changes_nothing(self):
        """SF-327: the files of the day before it: what waits is sent once and in order, nothing is asked anew."""
        old, issues = self.left_behind("planner-before-status.json", ["Labels"])
        issues[4].update(description="Old labels stay.", priority="none")
        before, waits = self.tasks(), [("move", "SHOP-1"), ("move", "SHOP-2"), ("comment", "SHOP-2"), ("create", "SHOP-6")]
        self.server.down = True
        self.sync()
        self.assertEqual([(o["op"], o["ref"]) for o in self.state()["outbox"]], waits, "what waits still waits")
        self.server.down = False
        self.sync()
        self.sync()
        self.assertEqual(([self.server.column(i) for i in issues], self.state()["outbox"]), (["In Progress", "Done", "Done", "Done", "Todo"], []))
        self.assertEqual([i["title"] for i in self.server.issues.values()].count("Badges"), 1)
        after = self.tasks()
        self.assertEqual(list(after), list(before), "none unlinked, none gone")
        for ref in before:
            for k in {*after[ref], *before[ref]} - {"start_waits"} - ({"planner", "plan_text", "prompt"} if ref == "SHOP-6" else set()):
                self.assertEqual(after[ref].get(k), before[ref].get(k), f"{ref} {k}")
        self.assertEqual([r for r, t in after.items() if t.get("planner", {}).get("ask")], ["SHOP-3"])
        with open(self.settings) as f:
            self.assertEqual(json.load(f), old["settings"])
        self.run_cli("plan", "SHOP-3", "--keep", folder=self.repo)  # and the question is answered as it was
        self.sync()
        self.assertEqual(self.server.column(issues[2]), "In review")
        # a task taken off the list leaves its card where it is, as before
        self.run_cli("rm", "SHOP-5", folder=self.repo)
        self.sync()
        self.assertEqual((self.server.column(issues[4]), self.state()["outbox"]), ("Todo", []))

    def test_an_update_loses_moves_and_asks_nothing(self):
        old, issues = self.left_behind("planner-before-github.json")
        before = self.tasks()
        self.assertEqual({r: t["planner"].get("issue") for r, t in before.items()},
                         {"SHOP-1": 101, "SHOP-2": 102, "SHOP-3": 103, "SHOP-4": 104, "SHOP-5": None})
        self.assertEqual([o["op"] for o in self.state()["outbox"]], ["move", "comment", "create"])
        self.server.down = True
        self.sync()
        self.assertEqual([o["op"] for o in self.state()["outbox"]], ["move", "comment", "create"], "what waits still waits")
        self.server.down = False
        self.sync()
        self.assertEqual([self.server.column(i) for i in issues], ["Todo", "In review", "Done", "Done"])
        self.assertEqual(self.state()["outbox"], [])
        made = [i for i in self.server.issues.values() if i["title"] == "Labels"]
        self.assertEqual([i["description"] for i in made], ["Old labels stay."])
        after = self.tasks()
        self.assertEqual(after["SHOP-5"]["planner"]["issue"], made[0]["id"])
        for ref in ("SHOP-1", "SHOP-2", "SHOP-3", "SHOP-4"):
            for k in {*after[ref], *before[ref]} - {"start_waits"}:
                self.assertEqual(after[ref].get(k), before[ref].get(k), f"{ref} {k}: the same task, and the question asked is the same one")
        self.assertEqual([r for r, t in after.items() if t.get("planner", {}).get("ask")], ["SHOP-3"])
        self.sync()
        self.assertEqual(self.tasks(), after)
        with open(self.settings) as f:
            self.assertEqual(json.load(f)["planner"], old["settings"]["planner"])
        p = self.json("planner", "view")["projects"][0]
        self.assertEqual([k for k in ("reads_only", "picks", "notes") if k in p], [], "its Plan is as it was")
        # and a task of it still goes to the plan
        mine = self.add("Wishes")
        self.run_cli("plan", mine, folder=self.repo)
        self.assertTrue(self.task(mine)["planner"]["issue"])


if __name__ == "__main__":
    unittest.main()
