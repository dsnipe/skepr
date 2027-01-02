"""SF-327: GitHub Issues as a planner that sets the status of its linked issues, against the fake GitHub: each row of the
table in docs/planner.md ("What happens at each step"), with no question that isn't one; an issue closed by hand is never
opened by Skepr; a repository made public stops the next write; "never" sends none; a broken connection doubles none."""
import home_guard  # noqa: F401  (first: every test on a throwaway home, never the real one)
import json
import os
import unittest

import test_planner
import test_planner_github as base
from test_planner_abilities import Case

REPO = base.REPO
PLAN = "mira/shop-plan"


class Writes(Case):
    brought, bring, later_, health = base.GitHub.brought, base.GitHub.bring, base.GitHub.later, base.GitHub.health

    def setUp(self):
        base.GitHub.setUp(self)
        self.hub.repo(REPO, private=True)

    def only_reads(self):
        """After every test here: what is not a question is a PATCH of an issue's status, and nothing else."""
        for c in self.hub.calls():
            self.assertIn(c["method"], ("GET", "POST", "PATCH"), c)
            self.assertEqual(c["argv"][0], "api")
            if c["method"] == "POST":
                self.assertEqual(c["path"], "graphql")
            if c["method"] == "PATCH":
                self.assertRegex(c["path"], r"^repos/[^/]+/[^/]+/issues/\d+$")
                self.assertEqual([x.split("=")[0] for x in c["argv"][c["argv"].index(c["path"]) + 1:] if x != "-f"], ["status"])

    def connect(self, repo=REPO, *more):
        return self.run_cli("planner", "project", "add", "github", repo, "--folder", self.repo, *more)

    def later(self, minutes=0, seconds=0):
        self.later_(minutes, seconds)
        self.hub.later = float(self.env["TEST_LATER"])

    def at_work(self, state="running", repo=REPO, **more):
        """A linked task at work whose issue says so: (number, ref)."""
        n = self.hub.issue(repo, title="Cart")
        ref = self.json("planner", "import", repo, "--issue", str(n))["added"][0]
        self.go(ref, "running", **more)
        if state != "running":
            self.go(ref, state)
        return n, ref

    def go(self, ref, state, **more):
        self.set(ref, state=state, started=1, **more)
        self.sync()

    def pr(self, ref, url):
        self.set(ref, pr={"number": int(url.rsplit("/", 1)[1]), "url": url, "repo": "/".join(url.split("/")[3:5])})

    def answer(self, ref, how):
        return self.run_cli("plan", ref, *how.split(), folder=self.repo)

    def calm(self, ref, n, status, writes, repo=REPO):
        """No question, the issue where it belongs, and these writes in all."""
        self.assertIsNone(self.asked(ref))
        self.assertEqual((self.hub.status(repo, n), self.hub.writes()), (status, writes))
        self.assertEqual(self.state()["outbox"], [])

    # ---- the table, row by row -------------------------------------------------------------
    def test_linking_says_what_is_written_and_who_reads_it(self):
        said = self.connect().stdout
        self.assertIn("Skepr sets the status of its linked issues on GitHub as their tasks move, and writes nothing else. Only people let in can read it. "
                      "To never write there: --board never.", said)
        p = self.json("planner", "status")["projects"][0]
        self.assertEqual((p.get("reads_only"), p["no_cards"], p["board"]), (None, True, ""))

    def test_work_ready_and_back_with_no_pull_request(self):
        self.connect()
        n, ref = self.at_work()
        self.calm(ref, n, "In progress", [(n, "In progress")])
        self.go(ref, "ready")
        self.go(ref, "running")
        self.go(ref, "done")
        self.calm(ref, n, "Done", [(n, "In progress"), (n, "In review"), (n, "In progress"), (n, "Done")])
        self.sync()
        self.later(10)
        self.sync()
        self.assertEqual(len(self.hub.writes()), 4)

    def test_ready_with_its_pull_request_is_githubs_move(self):
        self.connect()
        n, ref = self.at_work()
        self.pr(ref, self.hub.pull(REPO, [f"{REPO}#{n}"]))
        self.go(ref, "ready")
        self.calm(ref, n, "In review", [(n, "In progress")])
        self.go(ref, "running")
        self.calm(ref, n, "In progress", [(n, "In progress")] * 2)

    def test_a_pull_request_before_ready_is_no_persons_move(self):
        self.connect()
        n, ref = self.at_work()
        self.pr(ref, self.hub.pull(REPO, [f"{REPO}#{n}"]))
        self.sync()
        self.later(5)
        self.sync()
        self.calm(ref, n, "In review", [(n, "In progress")])
        self.go(ref, "ready")
        self.calm(ref, n, "In review", [(n, "In progress")])

    def test_a_pull_request_its_agent_opened_itself_is_known_before_ready(self):
        """Skepr sees such a one every few minutes (pr_seen), and until then only the branch tells."""
        self.connect()
        for seen in (False, True):
            for end in ("pull", "commit"):
                n, ref = self.at_work(branch="task/cart", mode="worktree")
                url = self.hub.pull(REPO, [f"{REPO}#{n}"], branch="task/cart")
                if seen:
                    self.set(ref, pr_seen={"number": 1, "url": url, "repo": REPO})
                before = len(self.hub.writes())
                self.later(5)
                self.sync()
                self.assertEqual((self.hub.status(REPO, n), self.asked(ref)), ("In review", None), (seen, end))
                at = f"{REPO}#{url.rsplit('/', 1)[1]}"
                self.hub.close(REPO, n, closer=at if end == "pull" else "@" + at)
                self.later(5)
                self.sync()
                self.assertEqual((self.asked(ref), self.hub.writes()[before:]), (None, []), (seen, end))
                self.go(ref, "done")

    def test_a_fork_with_the_same_branch_name_is_not_the_tasks_pull_request(self):
        self.connect()
        n, ref = self.at_work(branch="task/cart", mode="worktree")
        self.hub.pull(REPO, [f"{REPO}#{n}"], branch="task/cart", fork=True)
        self.sync()
        self.assertEqual(self.asked(ref)["kind"], "moved")

    def test_the_same_branch_name_in_another_repository_is_not_it_either(self):
        self.connect()
        self.hub.repo("mira/other", private=True)
        n, ref = self.at_work(branch="task/cart", mode="worktree")
        url = self.hub.pull("mira/other", [f"{REPO}#{n}"], branch="task/cart")
        self.hub.close(REPO, n, closer=f"mira/other#{url.rsplit('/', 1)[1]}")
        self.sync()
        self.assertIn("by pull request mira/other#", self.asked(ref)["text"])

    def test_a_second_pull_request_in_place_of_a_closed_one_is_the_tasks(self):
        self.connect()
        n, ref = self.at_work(branch="task/cart", mode="worktree")
        first = self.hub.pull(REPO, [f"{REPO}#{n}"], branch="task/cart")
        self.hub.pull(REPO, number=int(first.rsplit("/", 1)[1]), event="closed")
        self.hub.pull(REPO, [f"{REPO}#{n}"], branch="task/cart")
        self.sync()
        self.calm(ref, n, "In review", [(n, "In progress")])

    def test_planned_on_github_just_before_its_start_here_asks_nothing(self):
        self.connect()
        for state in ("running", "ready"):
            n, ref = self.brought()
            self.hub.put(REPO, n, "Todo")
            self.go(ref, state)
            self.assertEqual((self.hub.status(REPO, n), self.asked(ref), self.state()["outbox"]), ("In progress" if state == "running" else "In review", None, []))

    def test_a_reopened_tasks_question_isnt_lost_while_github_is_away(self):
        self.connect()
        n, ref = self.at_work()
        url = self.hub.pull(REPO, [f"{REPO}#{n}"])
        self.pr(ref, url)
        self.hub.pull(REPO, number=int(url.rsplit("/", 1)[1]), event="merged")
        self.sync()
        self.go(ref, "done")
        self.hub.set(down=True)
        self.go(ref, "running")
        self.go(ref, "ready")
        self.hub.set(down=False)
        self.sync()
        self.assertEqual((self.hub.status(REPO, n), self.asked(ref)["kind"]), ("Done", "opened"))

    def test_accept_with_a_merge_that_closes_writes_and_asks_nothing(self):
        for first in ("merged", "done"):  # whichever Skepr sees first
            with self.subTest(first):
                if first == "merged":
                    self.connect()
                n, ref = self.at_work()
                url = self.hub.pull(REPO, [f"{REPO}#{n}"])
                self.pr(ref, url)
                self.go(ref, "ready")
                before = len(self.hub.writes())
                if first == "merged":  # merged with the button on GitHub
                    self.hub.pull(REPO, number=int(url.rsplit("/", 1)[1]), event="merged")
                    self.sync()
                    self.assertIsNone(self.asked(ref))
                    self.go(ref, "done")
                else:
                    self.hub.pull(REPO, number=int(url.rsplit("/", 1)[1]), event="merged", lag=True)
                    self.go(ref, "done")
                    self.assertEqual([o["op"] for o in self.state()["outbox"]], ["move"], "GitHub closes it in a moment: waited for")
                    self.hub.close(REPO, n, closer=f"{REPO}#{url.rsplit('/', 1)[1]}")
                    self.sync()
                self.assertEqual((self.hub.writes()[before:], self.hub.status(REPO, n), self.asked(ref), self.state()["outbox"]), ([], "Done", None, []))

    def test_where_github_doesnt_close_it_skepr_sets_done(self):
        self.connect()
        for closes in (True, False):  # not the main branch, or closing turned off; the agent wrote no "Closes"
            n, ref = self.at_work()
            url = self.hub.pull(REPO, [f"{REPO}#{n}"] if closes else [])
            self.pr(ref, url)
            self.go(ref, "ready")
            self.hub.pull(REPO, number=int(url.rsplit("/", 1)[1]), event="merged", lag=True)
            self.go(ref, "done")
            self.later(2)
            self.sync()
            self.assertEqual((self.hub.status(REPO, n), self.hub.writes()[-1], self.asked(ref)), ("Done", (n, "Done"), None))

    def test_an_issue_in_another_repository_than_the_pull_requests(self):
        self.hub.repo(PLAN, private=True)
        self.connect(PLAN)
        n, ref = self.at_work(repo=PLAN)
        url = self.hub.pull(REPO, [f"{PLAN}#{n}"])
        self.pr(ref, url)
        self.go(ref, "ready")
        self.calm(ref, n, "In review", [(n, "In progress"), (n, "In review")], PLAN)
        self.hub.pull(REPO, number=int(url.rsplit("/", 1)[1]), event="merged")
        self.sync()
        self.go(ref, "done")
        self.calm(ref, n, "Done", [(n, "In progress"), (n, "In review")], PLAN)

    def test_a_draft_or_closed_pull_request_of_a_ready_task_is_put_right_without_a_question(self):
        self.connect()
        n, ref = self.at_work()
        url = self.hub.pull(REPO, [f"{REPO}#{n}"])
        number = int(url.rsplit("/", 1)[1])
        self.pr(ref, url)
        self.go(ref, "ready")
        for event in ("draft", "ready", "closed", "reopened"):
            self.later(5)
            self.hub.pull(REPO, number=number, event=event)
            self.assertEqual(self.hub.status(REPO, n), "In progress" if event in ("draft", "closed") else "In review")
            self.sync()
            self.assertEqual((self.hub.status(REPO, n), self.asked(ref)), ("In review", None), event)
        self.assertEqual(self.hub.writes(), [(n, "In progress"), (n, "In review"), (n, "In review")])

    def test_closed_by_hand_while_at_work_is_asked_and_never_opened_by_skepr(self):
        self.connect()
        for name in ("Done", "Not planned"):
            n, ref = self.at_work()
            self.hub.close(REPO, n, name)
            self.sync()
            before = len(self.hub.writes())
            q = self.asked(ref)
            self.assertEqual((q["kind"], q["text"]), ("closed", f"#{n} was closed on GitHub by hand, and {ref} isn't finished. What now? Keep working leaves it closed."))
            self.assertEqual([x["label"] for x in q["choices"]], ["Keep working", "Open the issue again", "Cancel task"])
            self.assertEqual(self.task(ref)["state"], "running", "the work goes on")
            for state in ("ready", "running", "ready"):
                self.go(ref, state)
                self.later(6)
                self.sync()
            self.assertEqual([x["label"] for x in self.asked(ref)["choices"]], ["Accept", "Open the issue again", "Cancel task"])
            self.go(ref, "done")
            self.assertEqual((self.asked(ref), self.hub.status(REPO, n), self.hub.writes()[before:], self.state()["outbox"]), (None, name, [], []))

    def test_the_answers_to_a_closed_issue(self):
        self.connect()
        for how, state, status, wrote in (("--answer go", "running", "Done", []), ("--keep", "running", "Done", []),
                                          ("--answer open", "running", "In progress", ["In progress"]), ("--answer cancel", None, "Done", [])):
            n, ref = self.at_work()
            self.hub.close(REPO, n)
            self.sync()
            before = len(self.hub.writes())
            self.assertIn("Say which: --answer go (Keep working), --answer open", self.run_cli("plan", ref, "--confirm", folder=self.repo, ok=False).stderr)
            self.answer(ref, how)
            self.assertEqual(((self.tasks().get(ref) or {}).get("state"), self.hub.status(REPO, n), [s for _, s in self.hub.writes()[before:]]), (state, status, wrote), how)
            if state and not wrote:
                self.go(ref, "ready")
                self.assertEqual((self.hub.status(REPO, n), self.asked(ref)), ("Done", None), "left closed: not asked again, not written to")
                self.hub.reopen(REPO, n)
                self.sync()
                self.assertEqual((self.hub.status(REPO, n), self.asked(ref)), ("In review", None), "opened by hand: it follows its task again")

    def test_closed_by_another_pull_request_and_by_somebody_else_is_said(self):
        self.connect()
        for more, words in (({"closer": f"{REPO}#7"}, "by pull request #7"), ({"closer": "mira/other#8"}, "by pull request mira/other#8"), ({"by": "sam-k"}, "by sam-k")):
            n, ref = self.at_work()
            self.pr(ref, self.hub.pull(REPO, []))
            self.hub.close(REPO, n, **more)
            self.sync()
            self.assertIn(f"#{n} was closed on GitHub {words}, and", self.asked(ref)["text"])

    def test_who_closed_it_is_waited_for_not_guessed(self):
        self.connect()
        n, ref = self.at_work()
        self.hub.close(REPO, n)
        self.hub.set(graphql_down=True)
        self.sync()
        self.assertEqual((self.asked(ref), self.health()["ok"]), (None, False))
        self.hub.set(graphql_down=False)
        self.sync()
        self.assertEqual(self.asked(ref)["kind"], "closed")

    def test_opened_again_asks_whether_to_reopen_the_task(self):
        self.connect()
        n, ref = self.at_work("done")
        before = len(self.hub.writes())
        self.hub.reopen(REPO, n)
        self.sync()
        self.assertEqual(self.asked(ref)["text"], f"#{n} was opened again on GitHub. Reopen {ref}? Keep done leaves the issue open.")
        self.assertIn("its card stays where it is", self.answer(ref, "--keep").stdout)
        self.later(6)
        self.sync()
        self.assertEqual((self.hub.status(REPO, n), self.hub.writes()[before:], self.asked(ref), self.task(ref)["state"]), ("Backlog", [], None, "done"))
        self.hub.close(REPO, n)
        self.sync()
        self.assertIsNone(self.asked(ref))
        self.hub.reopen(REPO, n)
        self.sync()
        self.answer(ref, "--confirm")
        self.assertEqual((self.task(ref)["state"], self.hub.status(REPO, n), self.asked(ref)), ("running", "In progress", None))

    def test_a_task_reopened_here_asks_before_its_issue_is_opened(self):
        self.connect()
        for how, status in (("--keep", "Done"), ("--confirm", "In progress")):
            n, ref = self.at_work("done")
            self.run_cli("reopen", ref, folder=self.repo)
            self.sync()
            self.assertEqual((self.hub.status(REPO, n), self.asked(ref)["text"]), ("Done", f"{ref} is open again, and #{n} is still closed on GitHub. Open the issue too?"))
            self.answer(ref, how)
            self.assertEqual((self.hub.status(REPO, n), self.asked(ref)), (status, None))

    def test_an_outsider_who_closes_or_opens_their_issue_is_a_question_at_most(self):
        self.hub.repo(REPO, private=False)
        self.connect()
        n, ref = self.at_work()
        before = len(self.hub.writes())
        self.hub.close(REPO, n, by="lee")
        self.sync()
        self.assertIn(f"#{n} was closed on GitHub by lee (an outsider), and", self.asked(ref)["text"])
        self.go(ref, "done")
        self.hub.reopen(REPO, n)
        self.sync()
        self.assertEqual((self.asked(ref)["kind"], self.task(ref)["state"], self.hub.status(REPO, n), self.hub.writes()[before:]), ("reopen", "done", "Backlog", []))

    # ---- a card dragged by hand ------------------------------------------------------------
    def test_every_move_by_hand_is_asked_about_and_planning_is_none(self):
        self.connect()
        n, ref = self.brought(title="Cart")
        self.hub.put(REPO, n, "Todo")
        self.sync()
        self.assertIsNone(self.asked(ref), "planning")
        for state, to, kind, goes in (("todo", "In progress", "start", "Todo"), ("todo", "In review", "moved", "Todo"), ("running", "In review", "moved", "In progress"),
                                      ("running", "Todo", "stop", "In progress"), ("ready", "In progress", "sendback", "In review"), ("ready", "Backlog", "moved", "In review")):
            with self.subTest(f"{state} to {to}"):
                if state != "todo":
                    self.go(ref, state)
                self.assertEqual(self.hub.status(REPO, n), goes)
                before = len(self.hub.writes())
                self.hub.put(REPO, n, to)
                self.sync()
                self.assertEqual((self.asked(ref) or {}).get("kind"), kind)
                self.assertEqual((self.hub.status(REPO, n), self.hub.writes()[before:]), (to, []), "it stays while asked")
                self.answer(ref, "--confirm" if kind == "moved" else "--keep")
                self.assertEqual((self.hub.status(REPO, n), self.hub.writes()[before:], self.asked(ref)), (goes, [(n, goes)], None))

    def test_a_move_left_where_it_was_put(self):
        self.connect()
        n, ref = self.at_work()
        self.hub.put(REPO, n, "In review")
        self.sync()
        self.assertEqual(self.asked(ref)["text"], f"#{n} was moved to In review on GitHub, and {ref} isn't there. Put it back to In progress?")
        self.answer(ref, "--keep")
        self.later(6)
        self.sync()
        self.calm(ref, n, "In review", [(n, "In progress")])

    def test_an_old_pull_request_doesnt_excuse_a_later_move_by_hand(self):
        self.connect()
        n, ref = self.at_work()
        self.pr(ref, self.hub.pull(REPO, [f"{REPO}#{n}"]))
        self.sync()
        self.assertIsNone(self.asked(ref))
        self.later(10)
        self.hub.put(REPO, n, "In progress")
        self.sync()
        self.later(10)
        self.hub.put(REPO, n, "In review")
        self.sync()
        self.assertEqual(self.asked(ref)["kind"], "moved")

    def test_a_read_only_board_puts_every_move_back_by_itself_but_never_opens_an_issue(self):
        self.connect(REPO, "--board", "readonly")
        n, ref = self.at_work()
        self.hub.put(REPO, n, "Todo")
        self.sync()
        self.calm(ref, n, "In progress", [(n, "In progress")] * 2)
        self.hub.close(REPO, n)
        self.sync()
        self.assertEqual((self.hub.status(REPO, n), self.asked(ref)["kind"], len(self.hub.writes())), ("Done", "closed", 2))

    # ---- taken off the list ----------------------------------------------------------------
    def test_a_started_task_deleted_closes_its_issue_as_not_planned_once(self):
        self.connect()
        n, ref = self.at_work()
        said = self.run_cli("rm", ref, folder=self.repo).stdout
        self.assertIn(f"#{n} on GitHub is closed as Not planned", said)
        self.hub.set(cut=1)
        self.sync()
        self.sync()
        self.sync()
        self.assertEqual((self.hub.status(REPO, n), self.hub.writes()), ("Not planned", [(n, "In progress"), (n, "Not planned")]))
        self.assertEqual(self.state()["outbox"], [])

    def test_what_a_delete_leaves_alone(self):
        self.connect()
        todo, r1 = self.brought()
        done, r2 = self.at_work("done")
        off, r3 = self.at_work()
        shut, r4 = self.at_work()
        self.hub.issue(REPO, off, labels=["skepr: hands off"])
        self.hub.close(REPO, shut)
        before = len(self.hub.writes())
        for ref in (r1, r2, r3, r4):
            self.run_cli("rm", ref, folder=self.repo)
        self.sync()
        self.assertEqual(([self.hub.status(REPO, n) for n in (done, off, shut)], self.hub.writes()[before:]), (["Done", "In progress", "Done"], []))
        self.assertEqual(self.hub.load()["repos"][REPO]["issues"][str(todo)]["state"], "open")

    def test_hands_off_is_left_alone_and_followed_again(self):
        self.connect()
        n, ref = self.at_work()
        self.hub.issue(REPO, n, labels=["skepr: hands off"])
        self.sync()
        self.hub.put(REPO, n, "Todo")
        self.go(ref, "ready")
        self.calm(ref, n, "Todo", [(n, "In progress")])
        self.hub.issue(REPO, n, labels=[])
        self.sync()
        self.calm(ref, n, "In review", [(n, "In progress"), (n, "In review")])

    # ---- who can read it -------------------------------------------------------------------
    def stopped(self, **repo):
        """Two tasks at work in a private repository that changes while writes wait: (numbers, refs, writes before)."""
        self.connect()
        one, two = self.at_work(), self.at_work()
        self.hub.set(down=True)
        self.go(two[1], "ready")
        self.go(one[1], "ready")
        self.hub.set(down=False)
        self.hub.repo(REPO, **repo)
        before = len(self.hub.writes())
        self.sync()
        return (one[0], two[0]), (one[1], two[1]), before

    def question(self, refs):
        return next(((r, self.asked(r)) for r in refs if self.asked(r)), (None, None))

    def test_a_repository_made_public_stops_the_next_write_and_asks_once(self):
        (a, b), refs, before = self.stopped(private=False)
        self.assertEqual(self.hub.writes()[before:], [])
        ref, q = self.question(refs)
        self.assertEqual((q["kind"], q["text"]), ("public", f"The repository {REPO} is public now: anyone can read it. Skepr stopped writing there, and 2 changes wait. "
                                                            "Go on setting the status of its issues? Only the status is ever written."))
        self.assertEqual(sum(bool(self.asked(r)) for r in refs), 1, "one question for the repository")
        self.assertIn(f"Nothing is written to {REPO} until you answer on {ref}: it is public now", self.run_cli("planner", "status").stdout)
        self.assertIn("is public now", self.json("planner", "view")["projects"][0]["stopped"])
        self.later(20)
        self.sync()
        self.assertEqual((self.hub.writes()[before:], self.question(refs)[1]["at"]), ([], q["at"]), "the same question stays")
        self.answer(ref, "--confirm")
        self.assertEqual(self.hub.writes()[before:], [(b, "In review"), (a, "In review")], "in the order they waited")
        self.later(20)
        self.sync()
        self.assertEqual(self.question(refs), (None, None))

    def test_never_is_an_answer_too_and_holds(self):
        (a, b), refs, before = self.stopped(private=False)
        self.answer(self.question(refs)[0], "--keep")
        self.go(refs[0], "done")
        self.assertEqual((self.hub.writes()[before:], self.state()["outbox"], self.question(refs)), ([], [], (None, None)))
        self.assertTrue(self.json("planner", "status")["projects"][0]["reads_only"])
        self.connect(REPO, "--board", "requests")
        self.sync()
        self.assertEqual(self.hub.writes()[before:], [(b, "In review")], "turned on again: what is at work is said, what was finished stays")

    def test_nobody_can_tell_who_reads_it_stops_too(self):
        _, refs, before = self.stopped(mute=True)
        self.assertEqual(self.hub.writes()[before:], [])
        self.assertIn(f"GitHub doesn't say who can read {REPO} any more.", self.question(refs)[1]["text"])

    def test_private_again_takes_the_question_back_and_public_again_asks_anew(self):
        _, refs, before = self.stopped(private=False)
        self.hub.repo(REPO, private=True)
        self.sync()
        self.assertEqual((len(self.hub.writes()[before:]), self.question(refs)), (2, (None, None)))
        self.hub.repo(REPO, private=False)
        self.sync()
        self.assertEqual(self.question(refs)[1]["kind"], "public", "found in the ordinary poll, with nothing to write")

    def test_the_question_moves_on_when_its_task_is_finished(self):
        _, refs, _ = self.stopped(private=False)
        first = self.question(refs)[0]
        self.go(first, "done")
        second = self.question([r for r in refs if r != first])
        self.assertEqual(second[1]["kind"], "public")
        self.assertFalse(self.asked(first))

    def test_a_repository_public_when_it_was_linked_is_written_to(self):
        self.hub.repo(REPO, private=False)
        self.assertIn("Anyone can read it.", self.connect().stdout)
        n, ref = self.at_work()
        self.calm(ref, n, "In progress", [(n, "In progress")])

    # ---- never, and no right ---------------------------------------------------------------
    def test_never_sends_no_writing_request_whatever_happens(self):
        self.connect(REPO, "--board", "never")
        n, ref = self.at_work()
        url = self.hub.pull(REPO, [f"{REPO}#{n}"])
        self.pr(ref, url)
        for state in ("ready", "running", "ready"):
            self.go(ref, state)
        self.hub.pull(REPO, number=int(url.rsplit("/", 1)[1]), event="draft")
        self.sync()
        self.assertIsNone(self.asked(ref), "its own pull request's doing")
        self.hub.pull(REPO, number=int(url.rsplit("/", 1)[1]), event="merged")
        self.sync()
        self.assertIsNone(self.asked(ref))
        self.go(ref, "done")
        self.hub.reopen(REPO, n)
        self.sync()
        self.answer(ref, "--keep")
        m, other = self.at_work()
        self.hub.close(REPO, m)
        self.sync()
        self.assertEqual(self.asked(other)["kind"], "cancel", "it can't offer to open the issue")
        self.answer(other, "--keep")
        self.run_cli("rm", other, folder=self.repo)
        self.sync()
        self.assertEqual((self.hub.writes(), self.state()["outbox"]), ([], []))
        self.assertEqual({c["method"] for c in self.hub.calls()} - {"GET", "POST"}, set())

    def test_turning_it_to_never_drops_what_waits_and_naming_it_again_keeps_it(self):
        self.connect()
        n, ref = self.at_work()
        self.hub.set(down=True)
        self.go(ref, "ready")
        self.assertEqual(len(self.state()["outbox"]), 1)
        self.hub.set(down=False)
        self.connect(REPO, "--board", "never")
        self.connect(REPO, "--review-column", "In review")
        self.sync()
        self.assertEqual((self.hub.writes(), self.state()["outbox"]), ([(n, "In progress")], []))

    def test_never_is_refused_where_taking_a_card_answers_it(self):
        r = self.run_cli("planner", "project", "add", "itsaplan", "MKT", "--folder", self.repo, "--board", "never", ok=False)
        self.assertIn("can't be linked without writing to it", r.stderr)

    def test_a_missing_right_is_named_when_linking(self):
        self.hub.repo(REPO, push=False)
        said = self.connect().stdout
        self.assertIn(f"gh's login (mira) may only read {REPO}. Changing a status there takes the Triage role or higher", said)
        r = self.run_cli("planner", "project", "add", "github", REPO, "--board", "requests", ok=False)
        self.assertIn("takes the Triage role or higher: its owner can give it. Nothing was changed.", r.stderr)
        n, ref = self.at_work()
        self.assertEqual((self.hub.writes(), self.state()["outbox"]), ([], []))
        self.hub.repo(REPO, triage=True)
        self.connect(REPO, "--board", "requests")
        self.sync()
        self.calm(ref, n, "In progress", [(n, "In progress")])

    def test_a_right_lost_later_keeps_what_waits_and_says_which(self):
        self.connect()
        n, ref = self.at_work()
        self.hub.repo(REPO, push=False)
        self.go(ref, "ready")
        self.assertEqual((self.hub.writes(), len(self.state()["outbox"])), ([(n, "In progress")], 1))
        self.assertIn("Triage role", self.json("planner", "view")["projects"][0]["stopped"])
        self.hub.repo(REPO, push=True)
        self.sync()
        self.calm(ref, n, "In review", [(n, "In progress"), (n, "In review")])
        self.assertNotIn("stopped", self.json("planner", "view")["projects"][0])

    def test_an_archived_repository_keeps_what_waits(self):
        self.connect()
        n, ref = self.at_work()
        self.hub.repo(REPO, archived=True)
        self.go(ref, "ready")
        self.assertEqual((len(self.hub.writes()), len(self.state()["outbox"])), (1, 1))
        self.assertIn("is archived on GitHub", self.json("planner", "view")["projects"][0]["stopped"])

    # ---- a broken connection ---------------------------------------------------------------
    def test_a_lost_answer_doubles_no_write_and_the_order_stays(self):
        self.connect()
        rows = [self.at_work() for _ in range(3)]
        before = len(self.hub.writes())
        self.hub.set(down=True)
        for _, ref in rows:
            self.go(ref, "ready")
        self.hub.set(down=False, cut=1)
        self.sync()
        self.assertEqual(self.hub.writes()[before:], [(rows[0][0], "In review")], "done there, its answer lost: the round stops")
        self.hub.set(cut_before=1)
        self.sync()
        self.sync()
        self.assertEqual(self.hub.writes()[before:], [(n, "In review") for n, _ in rows])
        self.assertEqual(([self.asked(r) for _, r in rows], self.state()["outbox"]), ([None] * 3, []))

    def test_a_lost_answer_to_opening_and_closing_isnt_a_persons_hand(self):
        self.connect()
        n, ref = self.at_work("ready")
        self.hub.close(REPO, n)
        self.sync()
        self.hub.set(cut=1)
        self.answer(ref, "--answer open")
        self.sync()
        self.assertEqual((self.hub.status(REPO, n), self.asked(ref)), ("In review", None))
        self.hub.set(cut=1)
        self.go(ref, "done")
        self.sync()
        self.assertEqual((self.hub.status(REPO, n), self.asked(ref), [s for _, s in self.hub.writes()]), ("Done", None, ["In progress", "In review", "In review", "Done"]))

    def test_a_renamed_repository_keeps_what_waits(self):
        self.connect()
        n, ref = self.at_work()
        self.hub.rename(REPO, "mira/web-shop")
        self.go(ref, "ready")
        self.assertEqual(len(self.state()["outbox"]), 1)
        self.run_cli("planner", "project", "add", "github", "mira/web-shop")
        self.sync()
        self.assertEqual((self.hub.status("mira/web-shop", n), self.asked(ref)), ("In review", None))


class Before(Case):
    """A folder linked to GitHub by the version that only read, from the files its own code wrote."""
    only_reads = Writes.only_reads

    def test_it_goes_on_only_reading_until_the_person_says_otherwise(self):
        self.goes_on_reading("")

    def test_so_does_one_whose_moves_were_to_be_put_back(self):
        self.goes_on_reading("readonly")

    def goes_on_reading(self, board):
        base.GitHub.setUp(self)
        store = self.json("where", folder=self.repo)["store"]
        self.add("x")
        with open(store) as f:
            slug = json.load(f)["slug"]
        with open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "fixtures", "planner-before-status-github.json")) as f:
            old = f.read()
        for a, b in (("@TMP@", self.tmp), ("@URL@", self.server.url), ("@SLUG@", slug)):
            old = old.replace(a, b)
        old = json.loads(old)
        old["settings"]["planner"]["projects"][0]["board"] = board
        for name, path in (("list", store), ("planner", os.path.join(self.tmp, "store", ".planner.json")), ("settings", self.settings)):
            with open(path, "w") as f:
                json.dump(old[name], f)
        self.hub.set(repos=old["hub"]["repos"])
        before = self.tasks()
        for _ in range(3):
            self.sync()
        self.assertEqual((self.tasks(), self.hub.writes(), self.state()["outbox"]), (before, [], []), "the same tasks and the same question")
        said = self.run_cli("planner", "status").stdout
        self.assertIn(f"It was linked when Skepr only read. To let Skepr set the status of its issues: herdr-task planner project add github {REPO} --board requests", said)
        with open(self.settings) as f:
            self.assertEqual(json.load(f), old["settings"], "an update writes nothing into the settings")
        self.run_cli("plan", "SHOP-2", "--keep", folder=self.repo)
        self.sync()
        self.assertEqual(self.hub.writes(), [])
        # naming the link again for something else, or to follow a renamed repository, is no word about writing
        self.assertIn("Skepr only reads it", self.run_cli("planner", "project", "add", "github", REPO, "--review-column", "In review").stdout)
        self.hub.rename(REPO, "mira/web-shop")
        self.run_cli("planner", "project", "add", "github", "mira/web-shop")
        self.sync()
        self.assertEqual(self.hub.writes(), [])
        self.assertIn("linked when Skepr only read", self.run_cli("planner", "status").stdout)
        self.run_cli("planner", "project", "add", "github", "mira/web-shop", "--board", "requests")
        self.sync()
        self.assertEqual(self.hub.writes(), [(1, "In progress"), (3, "In progress")], "the closed one is left closed")
        self.assertEqual(self.hub.load()["repos"]["mira/web-shop"]["issues"]["2"]["state"], "closed")
        self.assertEqual([t["state"] for t in self.tasks().values()], ["running"] * 3)


if __name__ == "__main__":
    unittest.main()
