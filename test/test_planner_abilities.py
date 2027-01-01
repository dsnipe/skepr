"""SF-323: a planner says what it can do, and a 404 never throws a waiting write away while the board can't be read.
A poor planner (test/fake_poor_planner.py: no history, comments, goals, queue or key; keys like #12) goes through
link, read, move, Ready and Done; itsaplan's fake answers 404 for a project for a while."""
import home_guard  # noqa: F401  (first: every test on a throwaway home, never the real one)
import json
import os
import unittest

import fake_itsaplan
import test_planner

BACKLOG, TODO, PROGRESS, REVIEW, DONE, CANCELED = 1, 2, 3, 4, 5, 6


class Case(unittest.TestCase):
    """test_planner's throwaway home and helpers, without running its tests again."""
    make_repo, run_cli, json = test_planner.Link.make_repo, test_planner.Link.run_cli, test_planner.Link.json
    sync, add, tasks, task, set = (test_planner.Link.sync, test_planner.Link.add, test_planner.Link.tasks,
                                   test_planner.Link.task, test_planner.Link.set)

    def state(self):
        with open(os.path.join(self.tmp, "store", ".planner.json")) as f:
            return json.load(f)

    def asked(self, ref):
        return (self.task(ref).get("planner") or {}).get("ask")


class PoorPlanner(Case):
    def setUp(self):
        test_planner.Link.setUp(self)
        self.file = os.path.join(self.tmp, "poor.json")
        self.env.update(TEST_PLANNER=os.path.join(test_planner.home_guard.ROOT, "test"), POOR_FILE=self.file)
        self.repo = self.make_repo("site")
        self.run_cli("planner", "project", "remove", "itsaplan", "MKT")
        self.run_cli("planner", "project", "add", "poor", "SHOP", "--folder", self.repo)

    def board(self):
        with open(self.file) as f:
            return json.load(f)

    def put(self, d):
        with open(self.file, "w") as f:
            json.dump(d, f)

    def person(self, number=None, **fields):
        """What somebody does on the planner's board: a new card, or a change of one."""
        d = self.board() if os.path.exists(self.file) else {"cards": {}, "lost": False, "calls": []}
        if number is None:
            number = len(d["cards"]) + 1
            d["cards"][str(number)] = {"id": number, "key": f"#{number}", "seq": number, "project": "SHOP", "title": "Card",
                                       "description": "", "priority": "none", "column": TODO, "due": None, "blocked": [],
                                       "group": None, "labels": [], "delegate": None, "creator": "person"}
        d["cards"][str(number)].update(fields)
        self.put(d)
        return number

    def column(self, number=1):
        return self.board()["cards"][str(number)]["column"]

    def linked(self, state="todo", **task):
        self.person(title="Fix the cart", description="Totals are wrong.")
        self.run_cli("planner", "link", "SHOP#1")
        ref = next(r for r, t in self.tasks().items() if t.get("planner"))
        if state != "todo":
            self.set(ref, state=state, **task)
            self.sync()
        return ref

    def move(self, column, number=1):
        self.person(number, column=column)
        self.sync()

    def test_link_reads_a_card_with_its_own_form_of_key(self):
        ref = self.linked()
        t = self.task(ref)
        self.assertEqual((t["state"], t["title"], t["planner"]["key"]), ("todo", "Fix the cart", "#1"))
        r = self.run_cli("planner", "link", "SHOP-1", ok=False)
        self.assertIn("isn't an issue key, like", r.stderr)
        self.person()
        self.run_cli("planner", "link", "#2")  # one mirrored project of that planner: no need to name it
        self.assertEqual(len(self.tasks()), 2)
        self.person(1, title="Fix the basket")
        self.sync()
        self.assertEqual(self.task(ref)["title"], "Fix the basket")
        calls = self.board()["calls"]
        self.assertIn("cards", calls, "one list")
        self.assertNotIn("claim", calls)

    def test_a_move_to_in_progress_is_asked_and_starts_only_on_the_yes(self):
        first = self.add("First")
        ref = self.linked()
        self.set(ref, after=[int(first.split("-")[1])], space="sp1")  # a start queues: nothing here can launch
        self.move(PROGRESS)
        self.assertEqual((self.task(ref)["state"], self.asked(ref)["kind"]), ("todo", "start"), "never started by itself")
        self.assertEqual(self.task(ref)["why"], "Start it from the planner? #1 was moved on the board.")
        self.sync()
        self.assertEqual((self.column(), self.task(ref)["state"]), (PROGRESS, "todo"), "the card stays while asked")
        self.run_cli("plan", ref, "--confirm", folder=self.repo)
        self.sync()
        self.assertEqual((self.task(ref)["state"], self.column(), self.asked(ref)), ("queued", PROGRESS, None))

    def test_a_start_not_wanted_puts_the_card_back(self):
        ref = self.linked()
        self.move(PROGRESS)
        self.run_cli("plan", ref, "--keep", folder=self.repo)
        self.assertEqual((self.task(ref)["state"], self.column(), self.asked(ref)), ("todo", TODO, None))

    def test_ready_and_done_move_the_card_with_no_comments(self):
        ref = self.linked("running")
        self.assertEqual(self.column(), PROGRESS)
        self.set(ref, state="ready", summary="Totals add up")
        self.sync()
        self.assertEqual(self.column(), REVIEW)
        self.set(ref, state="done")
        self.sync()
        self.assertEqual((self.column(), self.state()["outbox"], self.state()["agents"]), (DONE, [], {}))
        self.assertNotIn("not", str(self.json("planner", "status")["services"]["poor"].get("error")))

    def test_a_send_back_from_the_board_asks_what_to_change_at_once(self):
        ref = self.linked("ready")
        self.move(PROGRESS)
        self.assertEqual((self.task(ref)["state"], self.asked(ref)["kind"]), ("ready", "sendback"))
        self.run_cli("plan", ref, "--keep", folder=self.repo)
        self.assertEqual(self.column(), REVIEW)

    def test_who_moved_is_known_but_there_are_no_comments_so_a_send_back_asks_at_once(self):
        self.env["POOR_CAN"] = "history,member"
        ref = self.linked("ready")
        self.move(PROGRESS)
        self.assertEqual((self.task(ref)["state"], self.asked(ref)["kind"]), ("ready", "sendback"))

    def test_a_goal_stays_here_and_add_to_plan_makes_a_card(self):
        ref = self.add("Gift cards", None, "--goal", "Checkout")
        self.run_cli("plan", ref, folder=self.repo)
        self.assertEqual(self.board()["cards"]["1"]["title"], "Gift cards")
        self.run_cli("edit", ref, "--goal", "Payments", folder=self.repo)
        self.sync()
        self.assertEqual((self.task(ref)["goal"], self.state()["outbox"]), ("Payments", []))
        view = self.json("planner", "view")
        self.assertEqual((view["goals"], view["root"], view["health"]["ok"]), ([], None, True))
        self.assertEqual(view["projects"][-1]["board"], "https://plan.invalid/SHOP")

    def test_a_lost_board_loses_no_write_and_is_not_an_empty_one(self):
        ref = self.linked("running")
        d = self.board()
        d["lost"] = True
        self.put(d)
        self.set(ref, state="ready")
        for _ in range(7):  # more than the tries a refused write gets
            self.sync()
        self.assertEqual([(o["op"], o["tries"]) for o in self.state()["outbox"]], [("move", 0)])
        self.assertEqual(self.task(ref)["planner"]["key"], "#1")
        d = self.board()
        d["lost"] = False
        self.put(d)
        self.sync()
        self.assertEqual((self.column(), self.state()["outbox"]), (REVIEW, []))

    def test_connect_needs_no_address_and_check_asks_for_no_offers(self):
        self.assertIn("poor: connected.", self.run_cli("planner", "connect", "poor").stdout)
        out = self.run_cli("planner", "check").stdout
        self.assertIn("SHOP: reached.", out)
        self.assertNotIn("SHOP: reached. working → In Progress, review → In review, done → Done. Offer", out)


class LostBoard(Case):
    """itsaplan answers 404 for a project for a while: access lost, or the board removed."""

    def setUp(self):
        test_planner.Link.setUp(self)

    def delegated(self, title="Fix the cart", state=None, **task):
        i = self.server.issue(title=title)
        self.server.delegate(i)
        self.sync()
        ref = next(ref for ref, t in self.tasks().items() if (t.get("planner") or {}).get("issue") == i["id"])
        if state:
            self.set(ref, state=state, **task)
            self.sync()
        return i, ref

    def status(self):
        return self.json("planner", "status")

    def tick(self):
        """An ordinary later pass: the board's columns are still kept from before, so a write meets the 404 itself."""
        d = self.state()
        d["ran"] = 0
        for had in d["marks"].values():
            had["at"] = 0
        with open(os.path.join(self.tmp, "store", ".planner.json"), "w") as f:
            json.dump(d, f)
        self.run_cli("tick")

    def test_writes_wait_with_one_note_and_go_out_when_it_is_back(self):
        i, ref = self.delegated(state="running")
        other, second = self.delegated(title="Add coupons", state="running")
        before = self.task(ref)
        self.server.gone.add("MKT")
        self.set(ref, state="ready", summary="Totals add up")
        self.set(second, state="done")
        for _ in range(7):  # more than the tries a refused write gets
            report = self.sync()["report"]
        self.assertEqual(self.status()["outbox"], 4)
        self.assertEqual({o["tries"] for o in self.state()["outbox"]}, {0})
        self.assertEqual(list(report["errors"]), ["itsaplan"], "one note, not one per write or card")
        self.assertIn("MKT: the board can't be read", report["errors"]["itsaplan"])
        self.assertFalse(self.status()["services"]["itsaplan"]["ok"])
        self.assertEqual(self.task(ref).get("planner"), before["planner"])
        self.assertIsNone(self.task(ref).get("plan_note"))
        self.server.gone.clear()
        self.sync()
        self.assertEqual((self.server.column(i), self.server.column(other), self.status()["outbox"]), ("In review", "Done", 0))
        self.assertEqual((len(self.server.said(i)), len(self.server.said(other))), (1, 1))
        self.assertTrue(self.status()["services"]["itsaplan"]["ok"])

    def test_a_write_that_meets_the_404_itself_is_kept(self):
        i, ref = self.delegated(state="running")
        self.server.gone.add("MKT")
        self.set(ref, state="ready")
        for _ in range(7):
            self.tick()
        self.assertEqual([(o["op"], o["tries"]) for o in self.state()["outbox"]], [("move", 0), ("comment", 0)])
        self.assertIn("can't be read", self.status()["services"]["itsaplan"]["error"])
        self.server.gone.clear()
        self.sync()
        self.assertEqual((self.server.column(i), len(self.server.said(i))), ("In review", 1))

    def test_a_card_deleted_on_a_board_that_reads_is_gone_as_before(self):
        i, ref = self.delegated(state="running")
        del self.server.issues[i["id"]]
        self.set(ref, state="ready")
        self.sync()
        self.assertEqual(self.status()["outbox"], 0)
        self.assertTrue(self.status()["services"]["itsaplan"]["ok"])

    def test_goals_a_delegation_and_add_to_plan_wait_too(self):
        self.server.initiative("MKT", "Checkout", None, 0, 1)
        self.delegated()
        goals = self.json("planner", "view")["goals"]
        self.assertEqual([g["title"] for g in goals], ["Checkout"])
        local = self.add("Gift cards")
        self.server.delegate(self.server.issue(title="Refunds"))
        self.server.gone.add("MKT")
        self.run_cli("plan", local, folder=self.repo)
        self.sync()
        self.assertEqual(self.json("planner", "view")["goals"], goals, "a lost board is not an empty one")
        self.assertNotIn("that issue is gone", str(self.server.results))
        self.assertTrue(self.task(local)["planner"]["pending"])
        self.assertIsNone(self.task(local).get("plan_note"))
        r = self.run_cli("planner", "link", "MKT-1", ok=False)
        self.assertIn("lost access", r.stderr)
        self.server.gone.clear()
        self.sync()
        self.assertTrue(self.task(local)["planner"]["issue"])


class FromTodaysFiles(Case):
    """Settings and state as a link made before abilities left them: nothing is unlinked, lost, moved or asked."""

    def setUp(self):
        test_planner.Link.setUp(self)

    def test_an_update_changes_nothing(self):
        cards = [self.server.issue(title=t, column=PROGRESS) for t in ("Fix the cart", "Add coupons")]
        refs = []
        for card in cards:
            ref = self.add(card["title"])
            url = f"{self.server.url}/acme/issue/MKT-{card['sequenceNumber']}"
            self.set(ref, state="running",
                     planner={"service": "itsaplan", "project": "MKT", "issue": card["id"], "key": card["identifier"], "url": url})
            refs.append(ref)
        folder = self.json("where", folder=self.repo)["folder"]
        entry = lambda card, ref, phase, column: {
            "project": "MKT", "issue": card["id"], "key": card["identifier"], "folder": folder, "machine": "", "ref": ref,
            "phase": phase, "column": column, "goal": "", "snap_goal": "", "info": {"due": None, "after": [], "unsure": []},
            "snap": {"title": card["title"], "description": card["description"], "priority": card["priority"]}}
        write = lambda n, op, card, ref, **more: {
            "n": n, "issue": f"itsaplan:{card['id']}", "op": op, "service": "itsaplan", "project": "MKT", "folder": folder,
            "machine": "", "ref": ref, "tries": 0, "at": 1, **more}
        self.set(refs[0], state="ready")
        a, b = cards
        today = {"issues": {f"itsaplan:{a['id']}": entry(a, refs[0], "review", PROGRESS),
                            f"itsaplan:{b['id']}": entry(b, refs[1], "working", PROGRESS)},
                 "outbox": [write(1, "move", a, refs[0], phase="review"), write(2, "comment", a, refs[0], text="Ready for review.")],
                 "health": {"itsaplan": {"ok": False, "error": "no answer", "unread": {}, "failed": {}, "at": 1}},
                 "marks": {}, "projects": {}, "rows": {}, "goals": {}, "agents": {"itsaplan": fake_itsaplan.AGENT[0]}, "n": 2}
        with open(os.path.join(self.tmp, "store", ".planner.json"), "w") as f:
            json.dump(today, f)
        with open(self.settings, "rb") as f:
            settings = f.read()
        links = {r: t["planner"] for r, t in self.tasks().items()}
        self.sync()
        self.assertEqual({r: t["planner"] for r, t in self.tasks().items()}, links)
        self.assertEqual((self.server.column(a), self.server.column(b)), ("In review", "In Progress"))
        self.assertEqual((self.server.said(a), self.server.said(b)), (["Ready for review."], []))
        self.assertEqual(len([c for c in self.server.calls if c[0] == "PATCH"]), 1, "no other card moved")
        self.assertEqual((self.state()["outbox"], [self.asked(r) for r in refs]), ([], [None, None]))
        with open(self.settings, "rb") as f:
            self.assertEqual(f.read(), settings)


if __name__ == "__main__":
    unittest.main()
