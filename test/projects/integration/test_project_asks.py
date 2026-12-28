"""The table "what asks and how it comes back" of the design (SF-248, docs/projects/09-spec.md PC-39): every change of what projects
hold, with a lead and without one, against what hp says of it (`ask`), the card's rows, and one undo that puts the file back.
Closing a space is the window's own question and changes no project. Processes against the fakes."""
import unittest

from projects.integration.test_project_spaces import INFRA_NAME, SITE_NAME, SpacesCase
from projects.support.fixtures import AMBER, INFRA, SITE


class Table(SpacesCase):
    """Apricot holds apricot-site and apricot-infra; `led()` gives it the lead apricot-site."""

    def led(self):
        self.write("lead", "Apricot", "--space", SITE_NAME)

    def both(self, check):
        for lead in (False, True):
            with self.subTest(lead=lead):
                self.setUp()
                if lead:
                    self.led()
                check(lead)

    def asked(self, *args):
        """(hp's `ask`, its card) of a plan; the file is as it was."""
        before = self.raw()
        plan = self.plan_of(*args)
        self.assertEqual(self.raw(), before)
        return plan["ask"], plan["card"]

    def back(self, *args, undo="Apricot"):
        before = self.once(*args)
        self.assertNotEqual(self.raw(), before)
        self.undone(before, undo)

    def rows(self, card):
        return dict(card["rows"])

    def test_row_make_a_project_name_and_colour_are_undone_at_once(self):
        def check(_lead):
            self.back("new", "--from-space", "--space", "Amber", "Amber", undo="Amber")
            self.back("rename", "Apricot", "Peach")
            self.back("set", "Apricot", "color", "teal")
        self.both(check)

    def test_row_add_without_a_lead_asks_nothing_and_with_one_asks(self):
        def check(lead):
            ask, card = self.asked("add", "Apricot", "Amber")
            self.assertEqual(ask, lead)
            self.assertEqual("to the lead of Apricot" in self.rows(card)["Starts"], lead)
            self.back("add", "Apricot", "Amber")
        self.both(check)

    def test_row_take_out_without_a_lead_asks_nothing_and_with_one_says_what_stays_and_stops(self):
        def check(lead):
            ask, card = self.asked("remove", "Apricot", INFRA_NAME)
            self.assertEqual(ask, lead)
            self.assertIn("Stays", self.rows(card))
            self.assertEqual("Stops" in self.rows(card), lead)
            self.back("remove", "Apricot", INFRA_NAME)
        self.both(check)

    def test_row_move_asks_when_either_project_has_a_lead_and_one_undo_puts_both_back(self):
        def check(lead):
            self.write("new", "Blog", "--space", "Amber", "--space", "herdr-projects")
            for target, space in (("Blog", INFRA_NAME), ("Apricot", "Amber")):      # out of the led project, and into it
                with self.subTest(target=target):
                    ask, card = self.asked("add", target, space)
                    self.assertEqual(ask, lead)
                    if lead:
                        self.assertIn("Stays", self.rows(card))
            self.back("add", "Blog", INFRA_NAME)
            self.back("add", "Blog", INFRA_NAME, undo="Blog")
        self.both(check)

    def test_row_the_leads_space_leaves_and_the_card_names_the_next_lead(self):
        self.led()
        plan = self.plan_of("remove", "Apricot", SITE_NAME)
        self.assertTrue(plan["ask"])
        self.assertIsNone(plan["card"])
        self.assertEqual([c["kind"] for c in plan["next_lead"]["choices"]], ["none", "space"])
        self.back("remove", "--next-space", INFRA_NAME, "Apricot", SITE_NAME)
        self.back("remove", "--next-none", "Apricot", SITE_NAME)

    def test_row_pause_says_what_waited_is_lost_and_undo_resumes(self):
        def check(lead):
            card = self.asked("pause", "Apricot")[1]
            self.assertEqual("News that waits now is lost" in card["toast"], lead)
            self.back("pause", "Apricot")
        self.both(check)

    def test_row_naming_or_changing_the_lead_asks_who_writes_to_whom(self):
        def check(lead):
            ask, card = self.asked("lead", "Apricot", "--space", INFRA_NAME)
            self.assertTrue(ask)
            self.assertIn("can write to", self.rows(card)["Starts"])
            self.back("lead", "Apricot", "--space", INFRA_NAME)
        self.both(check)

    def test_row_the_last_space_takes_the_project_with_it_and_undo_brings_both_back(self):
        def check(lead):
            self.write("remove", "Apricot", INFRA_NAME)
            args = ("remove", "Apricot", SITE_NAME)
            ask, card = self.asked(*args)
            self.assertTrue(ask)                                                   # with no lead too
            self.assertEqual(self.rows(card)["Goes"], "Apricot. It has no other space.")
            self.assertEqual(card["note"], "Undo brings both back.")
            before = self.once(*args)
            self.assertNotIn("apricot", self.read()["projects"])
            said = self.hp("project", "undo", "--next", "--json")
            self.assertIn('"name": "take apricot-site out of Apricot"', said.stdout)
            back = self.plan("apricot", "--id")["card"]
            self.assertEqual(back["title"], "Bring back Apricot?")
            self.assertIn("Apricot went when its last space left it.", back["note"])
            self.undone(before, "Apricot")
        self.both(check)

    def test_row_delete_leaves_every_space_and_comes_back(self):
        def check(_lead):
            ask, card = self.asked("delete", "Apricot")
            self.assertTrue(ask)
            self.assertIn("open as plain spaces", self.rows(card)["Stays"])
            self.back("delete", "Apricot")
        self.both(check)

    def test_the_card_of_a_move_and_of_a_take_out_shows_now_and_after(self):
        self.write("new", "Blog", "--space", "Amber")
        lists = self.asked("add", "Blog", INFRA_NAME)[1]["lists"]
        said = lambda side: [r.get("title") or r["space"] for r in lists[side]]
        self.assertEqual(said("now"), ["Apricot", SITE_NAME, INFRA_NAME, "Blog", "Amber"])
        self.assertEqual(said("after"), ["Apricot", SITE_NAME, "Blog", "Amber", INFRA_NAME])
        out = self.asked("remove", "Apricot", INFRA_NAME)[1]["lists"]["after"]
        self.assertEqual(out[-1], {"space": INFRA_NAME, "moving": True, "loose": True})
        self.write("remove", "Apricot", INFRA_NAME)
        self.assertNotIn("lists", self.asked("remove", "Apricot", SITE_NAME)[1])    # the project goes: the rows say it


if __name__ == "__main__":
    unittest.main()
