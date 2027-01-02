"""SF-324: a new card's words are a title and a short text, never the brief. Where only people let in read (itsaplan) they
go at once; where anyone may read, or nobody can say, nothing goes until the person confirmed these very words in Skepr.
The public planner is test/fake_poor_planner.py."""
import home_guard  # noqa: F401  (first: every test on a throwaway home, never the real one)
import json
import os
import unittest
from unittest import mock

import fake_itsaplan
import test_planner
import test_planner_abilities

BRIEF = "Client Acme is leaving. Remove their discount before Friday."
TITLE, TEXT = "Tidy the discounts", "Old discounts stay on after they end."


class Private(test_planner_abilities.Case):
    """itsaplan: light, and the brief stays here."""
    def setUp(self):
        test_planner.Link.setUp(self)

    delegated = test_planner.Link.delegated

    def left(self):
        """Every byte of text that reached the server."""
        return json.dumps([b for _, _, b in self.server.calls if b is not None])

    def issue(self):
        i, = self.server.issues.values()
        return i

    def test_plan_sends_the_title_and_the_short_text_never_the_brief(self):
        ref = self.add(TITLE, None, "--prompt", BRIEF)
        self.json("plan", ref, "--text", TEXT, folder=self.repo)
        self.assertEqual((self.issue()["title"], self.issue()["description"]), (TITLE, TEXT))
        self.assertNotIn("Acme", self.left())
        t = self.task(ref)
        self.assertEqual((t["prompt"], "card" in t["planner"], t.get("plan_text")), (BRIEF, False, None))

    def test_plan_with_no_words_sends_the_title_alone(self):
        ref = self.add(TITLE, None, "--prompt", BRIEF)
        self.json("plan", ref, folder=self.repo)
        self.assertEqual((self.issue()["title"], self.issue()["description"]), (TITLE, ""))
        self.assertNotIn("Acme", self.left())

    def test_a_title_of_several_lines_sends_its_first(self):
        ref = self.add(f"{TITLE}\n{BRIEF}")
        self.json("plan", ref, folder=self.repo)
        self.assertEqual(self.issue()["title"], TITLE)
        self.assertNotIn("Acme", self.left())

    def test_new_tasks_go_by_themselves_with_their_short_text(self):
        self.run_cli("planner", "project", "add", "itsaplan", "MKT", "--new-tasks")
        ref = self.add(TITLE, None, "--prompt", BRIEF, "--plan-text", TEXT)
        self.sync()
        self.assertEqual((self.issue()["title"], self.issue()["description"]), (TITLE, TEXT))
        self.assertTrue(self.task(ref)["planner"]["issue"])
        self.add("Second", None, "--prompt", BRIEF)
        self.sync()
        self.assertEqual([i["description"] for i in self.server.issues.values()], [TEXT, ""])
        self.assertNotIn("Acme", self.left())
        self.assertFalse([t for t in self.tasks().values() if t.get("plan_note")], "nothing asked")

    def test_the_short_text_is_redacted_too(self):
        ref = self.add(TITLE)
        d = self.json("plan", ref, "--preview", "--text", f"Ask a@b.co, see {self.tmp}/shop/cart.py", folder=self.repo)
        self.assertEqual((d["text"], d["redacted"]), ("Ask <email>, see <path>", True))
        self.json("plan", ref, "--text", f"Ask a@b.co, see {self.tmp}/shop/cart.py", folder=self.repo)
        self.assertEqual(self.issue()["description"], "Ask <email>, see <path>")

    def test_a_preview_shows_all_that_goes_and_sends_nothing(self):
        ref = self.add(TITLE, None, "--prompt", BRIEF, "--priority", "high", "--goal", "Checkout")
        self.sync()
        before = self.server.calls[:]
        d = self.json("plan", ref, "--preview", folder=self.repo)
        self.assertEqual(d, {"ref": ref, "title": TITLE, "text": "", "redacted": False, "shown": {
            "place": {"service": "itsaplan", "project": "MKT", "name": d["shown"]["place"]["name"], "visibility": "private", "account": None},
            "labels": [], "priority": "high", "goal": "Checkout"}})
        self.assertEqual((self.server.calls, self.server.issues, self.task(ref).get("planner")), (before, {}, None))
        self.json("plan", ref, "--title", d["title"], "--text", d["text"], "--shown", json.dumps(d["shown"]), folder=self.repo)
        self.assertEqual((self.issue()["title"], self.issue()["priority"]), (TITLE, "high"))

    def test_what_changed_since_it_was_shown_is_shown_again(self):
        ref = self.add(TITLE)
        d = self.json("plan", ref, "--preview", folder=self.repo)
        self.run_cli("edit", ref, "--priority", "urgent", folder=self.repo)
        r = self.json("plan", ref, "--title", d["title"], "--text", "", "--shown", json.dumps(d["shown"]), folder=self.repo)
        self.assertEqual(r["again"]["shown"]["priority"], "urgent")
        self.assertEqual(self.server.issues, {})

    def test_words_that_wait_are_not_changed_under_the_person(self):
        ref = self.add(TITLE)
        self.server.down = True
        self.run_cli("plan", ref, "--text", TEXT, folder=self.repo)
        r = self.run_cli("plan", ref, "--text", "Other", folder=self.repo, ok=False)
        self.assertIn("already waits", r.stderr)
        self.server.down = False
        self.sync()
        self.assertEqual(self.issue()["description"], TEXT)

    def test_an_update_keeps_links_and_queued_writes_and_asks_nothing(self):
        """Settings and state as today's version leaves them: linked tasks, moves and a comment waiting, and a card
        asked for, pending with no words of its own."""
        self.run_cli("planner", "project", "add", "itsaplan", "MKT", "--new-tasks")
        moved, ref = self.delegated(title="Cart")
        quiet, other = self.delegated(title="Coupon")
        self.server.down = True
        self.set(ref, state="ready", summary="Totals add up")
        local = self.add("Local", None, "--prompt", BRIEF)
        self.sync()
        path = os.path.join(self.tmp, "store", ".planner.json")
        with open(path) as f:
            st = json.load(f)
        self.assertEqual(sorted(o["op"] for o in st["outbox"]), ["comment", "create", "move"])
        self.assertEqual(self.task(local)["planner"], {"service": "itsaplan", "project": "MKT", "pending": True}, "as today's version writes it")
        for p in st["projects"].values():
            self.assertNotIn("visibility", p)
        links = {r: self.task(r)["planner"] for r in (ref, other)}
        with open(self.settings) as f:
            settings = f.read()
        calls = len(self.server.calls)
        self.server.down = False
        self.sync()
        self.assertEqual((self.server.column(moved), self.server.said(moved)), ("In review", ["Ready for review. Totals add up"]))
        self.assertEqual(self.server.column(quiet), "Todo", "no card moved otherwise")
        self.assertEqual({r: self.task(r)["planner"] for r in (ref, other)}, links)
        made = next(i for i in self.server.issues.values() if i["title"] == "Local")
        self.assertEqual((self.task(local)["planner"]["issue"], made["description"]), (made["id"], ""))
        self.assertNotIn("Acme", json.dumps([b for _, _, b in self.server.calls[calls:]]))
        self.assertEqual([t["plan_note"] for t in self.tasks().values() if t.get("plan_note")], [])
        self.assertEqual(self.json("planner", "status")["outbox"], 0)
        with open(self.settings) as f:
            self.assertEqual(f.read(), settings)


class Board(test_planner_abilities.Case):
    """A planner whose boards say themselves who can read them: here, anyone."""
    can = ""

    def setUp(self):
        test_planner.Link.setUp(self)
        self.file = os.path.join(self.tmp, "poor.json")
        self.env.update(TEST_PLANNER=os.path.join(test_planner.home_guard.ROOT, "test"), POOR_FILE=self.file, POOR_VISIBILITY="varies", POOR_CAN=self.can)
        self.say(visibility="public", account="mira-shop")
        self.repo = self.make_repo("site")
        self.run_cli("planner", "project", "add", "poor", "SHOP", "--folder", self.repo)
        self.sync()

    def board(self):
        with open(self.file) as f:
            return json.load(f)

    def say(self, **fields):
        d = self.board() if os.path.exists(self.file) else {"cards": {}, "lost": False, "calls": []}
        d.update(fields)
        with open(self.file, "w") as f:
            json.dump(d, f)

    def made(self):
        return [(c["title"], c["description"]) for c in self.board()["cards"].values()]

    def show(self, ref, *more):
        return self.json("plan", ref, "--preview", *more, folder=self.repo)

    def confirm(self, ref, d, **other):
        d = {**d, **other}
        return self.json("plan", ref, "--title", d["title"], "--text", d["text"], "--shown", json.dumps(d["shown"]), folder=self.repo)


class Public(Board):
    def test_the_terminal_is_refused_and_told_what_to_do(self):
        ref = self.add(TITLE, None, "--prompt", BRIEF)
        r = self.run_cli("plan", ref, folder=self.repo, ok=False)
        self.assertNotEqual(r.returncode, 0)
        for said in ("Nothing was sent.", "Anyone can read SHOP (poor).", "press \"Add to plan\"", f"herdr-task plan {ref} --title"):
            self.assertIn(said, r.stderr)
        self.sync()
        self.assertEqual((self.made(), self.task(ref).get("planner")), ([], None))

    def test_an_agents_words_are_kept_for_the_person_to_read(self):
        ref = self.add(TITLE, None, "--prompt", BRIEF)
        r = self.run_cli("plan", ref, "--title", "Discounts", "--text", TEXT, folder=self.repo, ok=False)
        self.assertIn("are kept for them to read there", r.stderr)
        self.sync()
        self.assertEqual(self.made(), [])
        d = self.show(ref)
        self.assertEqual((d["title"], d["text"]), ("Discounts", TEXT))
        self.assertEqual(d["shown"]["place"], {"service": "poor", "project": "SHOP", "name": "SHOP", "visibility": "public", "account": "mira-shop"})
        self.confirm(ref, d)
        self.assertEqual(self.made(), [("Discounts", TEXT)])

    def test_confirming_one_text_allows_no_other(self):
        ref, other = self.add(TITLE, None, "--prompt", BRIEF), self.add("Second", None, "--prompt", BRIEF)
        d = self.show(ref, "--text", TEXT)
        self.say(lost=True)  # it waits: between the yes and the sending anything may happen
        self.confirm(ref, d)
        for argv in ((ref, "--text", BRIEF), (other,), (other, "--text", TEXT)):
            self.assertNotEqual(self.run_cli("plan", *argv, folder=self.repo, ok=False).returncode, 0)
        self.run_cli("edit", ref, "--title", "Acme leaves", folder=self.repo)
        self.set(ref, plan_text={"title": "Acme leaves", "text": BRIEF})
        self.say(lost=False)
        self.sync()
        self.assertEqual(self.made(), [(TITLE, TEXT)], "the words confirmed, and only those")
        self.assertIsNone(self.task(other).get("planner"))

    def test_pending_without_a_yes_is_held_back_by_the_link_itself(self):
        ref = self.add(TITLE, None, "--prompt", BRIEF)
        self.set(ref, planner={"service": "poor", "project": "SHOP", "pending": True})  # written around the command
        self.sync()
        t = self.task(ref)
        self.assertEqual((self.made(), t["planner"]["pending"]), ([], False))
        self.assertIn("nobody confirmed its words", t["plan_note"]["text"])
        self.sync()
        self.assertEqual((self.made(), self.state()["outbox"]), ([], []))
        self.confirm(ref, self.show(ref))
        self.assertEqual((self.made(), self.task(ref).get("plan_note")), ([(TITLE, "")], None))

    def test_words_redaction_changes_are_shown_again_not_sent(self):
        ref = self.add(TITLE)
        d = self.show(ref)
        r = self.confirm(ref, d, text="Ask a@b.co")
        self.assertEqual((r["again"]["text"], self.made(), self.task(ref).get("planner")), ("Ask <email>", [], None))
        self.confirm(ref, r["again"])
        self.assertEqual(self.made(), [(TITLE, "Ask <email>")])

    def test_another_account_or_a_board_made_public_asks_again(self):
        self.say(visibility="private")
        self.sync()
        ref, other = self.add(TITLE), self.add("Second")
        private = self.show(ref)
        self.assertEqual(private["shown"]["place"]["visibility"], "private")
        self.say(visibility="public")  # opened since; this machine has not looked yet
        self.confirm(ref, private)
        self.assertEqual(self.made(), [])
        self.assertIn("SHOP was private when they were confirmed. Anyone can read SHOP (poor).", self.task(ref)["plan_note"]["text"])
        seen = self.show(other)
        self.say(account="sam-shop")
        self.confirm(other, seen)
        self.assertEqual(self.made(), [])
        self.assertIn("confirmed to go as mira-shop, and would now go as sam-shop", self.task(other)["plan_note"]["text"])

    def test_confirmed_before_the_place_was_known_to_be_public_or_whose_account_it_is_asks_again(self):
        ref, other = self.add(TITLE), self.add("Second")
        for r, place in ((ref, {"visibility": "unknown"}), (other, {"account": None})):
            d = self.show(r)
            d["shown"]["place"].update(place)
            self.set(r, planner={"service": "poor", "project": "SHOP", "pending": True,
                                 "card": {"title": d["title"], "text": "", "shown": d["shown"], "at": 1}})
        self.sync()
        self.assertEqual(self.made(), [])
        self.assertIn("couldn't tell who can read SHOP when they were confirmed. Anyone can read SHOP", self.task(ref)["plan_note"]["text"])
        self.assertIn("nobody was told they would go as mira-shop", self.task(other)["plan_note"]["text"])

    def test_the_link_machine_asks_who_reads_a_board_it_has_not_seen_yet(self):
        os.remove(os.path.join(self.tmp, "store", ".planner.json"))
        self.assertEqual(self.show(self.add(TITLE))["shown"]["place"]["visibility"], "public")

    def test_a_machine_that_does_not_run_the_link_is_told_by_it(self):
        ref = self.add(TITLE)
        with open(self.settings) as f:
            d = json.load(f)
        d.update(pushed_from="herdr-app", here="vm-demo")  # a copy of the hub's: all it knows is what the link tells it
        d["planner"]["projects"][-1]["machine"] = "vm-demo"
        with open(self.settings, "w") as f:
            json.dump(d, f)
        self.assertEqual(self.show(ref)["shown"]["place"]["visibility"], "unknown")
        told = {"poor:SHOP": {"name": "Shop board", "visibility": "public", "account": "mira-shop"}}
        self.run_cli("plan-tasks", "--places", json.dumps(told), "--json", folder=self.repo)
        place = self.show(ref)["shown"]["place"]
        self.assertEqual((place["name"], place["visibility"], place["account"]), ("Shop board", "public", "mira-shop"))
        # and by the note of a card held back
        told["poor:SHOP"]["account"] = "sam-shop"
        self.run_cli("plan-apply", ref, "--data", json.dumps({"places": told}), folder=self.repo)
        self.assertEqual(self.show(ref)["shown"]["place"]["account"], "sam-shop")

    def test_a_board_that_cannot_say_counts_as_public(self):
        self.say(visibility=None)
        self.sync()
        ref = self.add(TITLE)
        r = self.run_cli("plan", ref, folder=self.repo, ok=False)
        self.assertIn("can't tell who can read SHOP (poor), so it counts as public", r.stderr)
        self.assertEqual(self.show(ref)["shown"]["place"]["visibility"], "unknown")

    def test_new_tasks_cannot_be_turned_on_and_stay_here_if_they_are(self):
        r = self.run_cli("planner", "project", "add", "poor", "SHOP", "--new-tasks", ok=False)
        self.assertIn("--new-tasks can't be on here. Anyone can read SHOP (poor).", r.stderr)
        self.assertFalse(self.json("planner", "status")["projects"][-1]["new_tasks"])
        with open(self.settings) as f:
            d = json.load(f)
        d["planner"]["projects"][-1]["new_tasks"] = True  # by hand, or the board was opened since
        with open(self.settings, "w") as f:
            json.dump(d, f)
        r = self.run_cli("add", TITLE, "--here", "--prompt", BRIEF, folder=self.repo)
        self.assertIn("was not sent to the plan. Anyone can read SHOP", r.stdout)
        self.sync()
        self.assertEqual(self.made(), [])
        self.assertIn("new tasks stay here", self.run_cli("planner", "status").stdout)

    def test_new_tasks_can_be_on_for_a_board_that_says_it_is_private(self):
        self.say(visibility="private")
        self.run_cli("planner", "project", "add", "poor", "SHOP", "--new-tasks")
        self.sync()
        self.add(TITLE, None, "--prompt", BRIEF)
        self.say(visibility="public")  # the command's memory is older than this: the link looks again
        self.sync()
        self.assertEqual(self.made(), [])


class PublicTalks(Board):
    """The same with comments and goals: neither a summary nor a goal's name reaches a public board."""
    can = "comments,goals,make_goals,history,member"

    def test_summaries_and_goals_stay_here(self):
        ref = self.add(TITLE, None, "--goal", "Acme leaves", "--priority", "urgent")
        d = self.show(ref)
        self.assertEqual((d["shown"]["goal"], d["shown"]["priority"]), ("", "none"))
        self.confirm(ref, d)
        self.set(ref, state="ready", summary="Acme's discount is gone")
        self.sync()
        self.run_cli("edit", ref, "--goal", "Acme again", folder=self.repo)
        self.set(ref, state="done")
        self.sync()
        b = self.board()
        self.assertEqual((b.get("said"), b.get("groups"), b["cards"]["1"]["priority"], b["cards"]["1"]["column"]), (None, None, "none", 5))
        self.assertNotIn("Acme", json.dumps(b))
        self.assertEqual(self.state()["outbox"], [])


class OtherMachine(unittest.TestCase):
    """The link's side for a folder on another machine, in this process."""
    def link(self, rows):
        import fake_poor_planner  # noqa: F401  (registers it)
        from herdr_task.planner import passes
        st = {"projects": {"poor:SHOP": {"id": "SHOP", "key": "SHOP", "name": "SHOP", "visibility": "private", "columns": []}}, "rows": {}, "issues": {}, "outbox": [],
              "lost": {}, "agents": {}, "health": {}, "n": 0}
        c = {"projects": [{"service": "poor", "project": "SHOP", "folder": "/w/shop", "machine": "vm-demo"}], "machine": "", "here": ""}
        l = passes.Link(c, "poor", st, {"added": [], "sent": 0, "errors": {}}, False)
        l.client = mock.Mock()
        l.rows[0] = rows
        return passes, l

    def test_words_taken_back_there_since_do_not_go(self):
        old = {"ref": "SHOP-1", "title": TITLE, "state": "todo", "priority": "none", "planner": {"service": "poor", "project": "SHOP", "pending": True}}
        passes, l = self.link([old])
        op = {"op": "create", "ref": "SHOP-1", "folder": "/w/shop", "machine": "vm-demo", "project": "SHOP", "tries": 0, "at": 1}
        with mock.patch.object(passes.tasks, "rows", return_value=[{**old, "planner": None}]) as read:
            passes.create(l, {}, op)
        self.assertEqual(read.call_args.args[:2], ("vm-demo", "/w/shop"))
        l.client.create.assert_not_called()

    def test_it_tells_that_machine_who_reads_the_board_and_says_nothing_of_itsaplan(self):
        import fake_poor_planner
        passes, l = self.link([])
        with mock.patch.object(fake_poor_planner.Poor, "visibility", "unknown"):
            self.assertEqual(passes.place_facts(l, "SHOP"), {"poor:SHOP": {"name": "SHOP", "visibility": "private", "account": None}})
            with mock.patch.object(passes.tasks, "rows", return_value=[]) as read:
                passes.read_rows(l)
            self.assertEqual(read.call_args.args, ("vm-demo", "/w/shop", passes.place_facts(l, "SHOP")))
        l.st["projects"]["poor:SHOP"]["account"] = "mira-shop"  # the same for every board, but it posts as somebody
        self.assertEqual(passes.place_facts(l, "SHOP")["poor:SHOP"]["account"], "mira-shop")
        l.service = "itsaplan"
        l.st["projects"]["itsaplan:SHOP"] = {"name": "SHOP"}
        self.assertIsNone(passes.place_facts(l, "SHOP"))

    def test_an_older_herdr_task_there_is_read_without_the_places(self):
        passes, _ = self.link([])
        older = mock.Mock(side_effect=[passes.PlannerError("usage: unknown --places", "machine"), {"tasks": [], "archived": True}])
        with mock.patch.object(passes.tasks, "herdr_task", older):
            self.assertEqual(passes.tasks.rows("vm-demo", "/w/shop", {"poor:SHOP": {}}), [])
        self.assertEqual(older.call_args.args[1], ["plan-tasks", "--folder=/w/shop", "--json"])


if __name__ == "__main__":
    unittest.main()
