"""What a project holds, changed in one step (docs/projects/09-spec.md PC-5, PC-6, PC-36, PC-37, SF-245): several spaces added, moved or taken
out as one plan, one write and one undo, the next lead picked when the lead's space leaves, and the project gone with its last space.
Processes against the fakes; nothing touches the real ~/.config or ~/.local."""
import json
import os
import unittest
from unittest import mock

from projects.integration.test_lead_session import COORD, KEY, LeadSessionCase
from projects.integration.test_project_stale import DEAD, StaleCase
from projects.integration.test_project_undo import UndoCase
from projects.support.fixtures import AMBER, HPSPACE, INFRA, SITE

FAR = "box-east/spc32c2f70bd86e38ed47ade35f4a253a9"                   # demo-verify, a space of another machine
SITE_NAME, INFRA_NAME = "apricot-site", "apricot-infra"


class SpacesCase(UndoCase):
    def plan_of(self, *args, code=0):
        done = self.hp("project", *args, "--dry-run", "--json")
        self.assertEqual(done.returncode, code, done.stdout + done.stderr)
        return json.loads(done.stdout) if code == 0 else done.stderr

    def refused(self, *args):
        """The reason of a refused write that left every file as it was."""
        before, log, kept, copies = self.raw(), self.log_lines(), self.records(), self.backups()
        done = self.hp("project", *args, "--yes")
        self.assertEqual(done.returncode, 2, done.stdout + done.stderr)
        self.assertEqual((self.raw(), self.log_lines(), self.records(), self.backups()), (before, log, kept, copies))
        return done.stderr

    def once(self, *args):
        """A write that is one write: one backup, one record, one log line, and a valid file. The bytes from before it."""
        before, log, kept, copies = self.raw(), len(self.log_lines()), len(self.records()), len(self.backups())
        self.write(*args)
        self.assertEqual((len(self.log_lines()), len(self.records()), len(self.backups())), (log + 1, kept + 1, copies + 1))
        self.assertIn(self.hp("validate").returncode, (0, 1))              # 1: a warning, of a project that has only its lead's space
        return before

    def undone(self, before, *project):
        self.write("undo", *project)
        self.assertEqual(self.raw(), before)

    def star(self):
        """Apricot led by Amber's Assistant, with apricot-site and apricot-infra; Blog with herdr-projects."""
        self.put_projects("star")
        self.write("new", "Blog", "--space", "herdr-projects")

    def lead(self, slug="apricot"):
        return self.read()["projects"][slug].get("lead")


class Several(SpacesCase):
    def test_pc5_several_spaces_are_added_in_one_write_and_one_undo(self):                          # T-PS-01
        plan = self.plan_of("add", "Apricot", "Amber", "herdr-projects")
        self.assertEqual(plan["plan"][0], "Plan: add Amber, herdr-projects to Apricot")
        self.assertEqual(plan["card"]["title"], "Add Amber and herdr-projects to Apricot?")
        before = self.once("add", "Apricot", "Amber", "herdr-projects")
        self.assertEqual(self.members("apricot"), [SITE, INFRA, AMBER, HPSPACE])
        self.assertEqual(self.plan("Apricot")["card"]["title"], "Undo adding Amber and herdr-projects to Apricot?")
        self.undone(before, "Apricot")

    def test_pc5_one_that_is_there_already_is_said_and_the_others_are_added(self):                   # T-PS-02
        plan = self.plan_of("add", "Apricot", SITE_NAME, "Amber")
        self.assertIn("  apricot-site is already in Apricot", plan["plan"])
        self.assertEqual(plan["card"]["title"], "Add Amber to Apricot?")
        self.write("add", "Apricot", SITE_NAME, "Amber")
        self.assertEqual(self.members("apricot"), [SITE, INFRA, AMBER])
        self.assertEqual(self.plan("Apricot")["undo"]["name"], "add Amber")
        self.assertIn("Nothing to do", self.write("add", "Apricot", SITE_NAME, "Amber").stdout)

    def test_pc6_several_spaces_are_taken_out_in_one_write_and_one_undo(self):                       # T-PS-03
        self.write("add", "Apricot", "Amber")
        self.assertEqual(self.plan_of("remove", "Apricot", SITE_NAME, INFRA_NAME)["card"]["title"], "Take apricot-site and apricot-infra out of Apricot?")
        before = self.once("remove", "Apricot", SITE_NAME, INFRA_NAME)
        self.assertEqual(self.members("apricot"), [AMBER])
        self.undone(before, "Apricot")

    def test_pc36_one_wrong_name_and_nothing_of_it_happens(self):                                    # T-PS-04
        self.assertIn('No space called "nowhere"', self.refused("add", "Apricot", "Amber", "nowhere"))
        self.assertIn("Amber is not in Apricot", self.refused("remove", "Apricot", SITE_NAME, "Amber"))
        for action in ("add", "remove"):
            self.assertIn("a space is named twice", self.refused(action, "Apricot", INFRA_NAME, INFRA_NAME))
        data = dict(self.read(), home=[HPSPACE])
        self.put_projects(json.dumps(data), raw=True)
        self.assertIn("herdr-projects is a home space", self.refused("add", "Apricot", "Amber", "herdr-projects"))

    def test_pc36_a_write_that_fails_halfway_leaves_both_projects(self):                             # T-PS-05
        self.star()
        before, kept, copies = self.raw(), self.records(), self.backups()
        from hp import projectcmd
        real = projectcmd.atomic_write

        def fails(path, *args, **kw):
            if path == self.projects_path:
                raise OSError("the disk is full")
            return real(path, *args, **kw)
        with mock.patch.object(projectcmd, "atomic_write", fails):
            done = self.hp("project", "add", "Blog", "Amber", INFRA_NAME, "--next-space", SITE_NAME, "--yes")
        self.assertNotEqual(done.returncode, 0)
        self.assertEqual((self.raw(), self.records(), self.backups()), (before, kept, copies))

    def test_pc5_spaces_of_two_projects_move_and_each_move_is_said(self):                            # T-PS-06
        self.write("new", "Blog", "--space", "Amber", "--space", "herdr-projects")
        plan = self.plan_of("add", "Blog", INFRA_NAME)
        self.assertIn("  moves apricot-infra out of Apricot", plan["plan"])
        self.assertEqual((plan["card"]["title"], plan["card"]["button"]), ("Move apricot-infra to Blog?", "Move"))
        self.write("new", "Docs", "--space", "demo-verify")
        plan = self.plan_of("add", "Docs", INFRA_NAME, "Amber")
        self.assertEqual([r for r in plan["card"]["rows"] if r[0] == "Goes"],
                         [["Goes", "the place of apricot-infra in Apricot."], ["Goes", "the place of Amber in Blog."]])
        before = self.once("add", "Docs", INFRA_NAME, "Amber")
        self.assertEqual([self.members(s) for s in ("apricot", "blog", "docs")], [[SITE], [HPSPACE], [FAR, INFRA, AMBER]])
        self.undone(before, "Apricot")

    def test_pc2_a_space_of_another_machine_is_added_moved_and_taken_out(self):                      # T-PS-07
        self.write("add", "Apricot", "demo-verify", "Amber")
        self.assertEqual(self.members("apricot"), [SITE, INFRA, FAR, AMBER])
        self.write("new", "Blog", "--space", "herdr-projects")
        before = self.once("add", "Blog", "demo-verify", INFRA_NAME)
        self.assertEqual((self.members("apricot"), self.members("blog")), ([SITE, AMBER], [HPSPACE, FAR, INFRA]))
        self.undone(before, "Blog")
        self.once("remove", "Apricot", "demo-verify")
        self.assertEqual(self.members("apricot"), [SITE, INFRA, AMBER])


class LastSpace(SpacesCase):
    def test_pc36_the_project_goes_with_its_last_space_and_undo_brings_both_back(self):              # T-PS-10
        self.write("new", "Blog", "--space", "Amber")
        card = self.plan_of("remove", "Blog", "Amber")["card"]
        self.assertEqual((card["title"], card["rows"], card["note"]), (
            "Take Amber out of Blog?", [["Stays", "its tabs, sessions, Assistant and tasks."], ["Goes", "Blog. It has no other space."]], "Undo brings both back."))
        before = self.once("remove", "Blog", "Amber")
        self.assertEqual(list(self.read()["projects"]), ["apricot"])
        self.assertEqual(self.plan("Blog")["card"]["title"], "Bring back Blog?")
        self.undone(before, "Blog")

    def test_pc36_all_its_spaces_at_once_is_the_same(self):                                         # T-PS-11
        card = self.plan_of("remove", "Apricot", SITE_NAME, INFRA_NAME)["card"]
        self.assertIn(["Goes", "Apricot. No space of it is left."], card["rows"])
        self.assertEqual(card["note"], "Undo brings all of it back.")
        before = self.once("remove", "Apricot", SITE_NAME, INFRA_NAME)
        self.assertEqual(self.read()["projects"], {})
        self.undone(before)

    def test_pc36_moved_to_another_project_it_leaves_none_behind(self):                              # T-PS-12
        self.write("new", "Blog", "--space", "Amber")
        plan = self.plan_of("add", "Apricot", "Amber")
        self.assertIn("  Blog has no other space: the project goes with it", plan["plan"])
        self.assertEqual((plan["card"]["title"], plan["card"]["note"]), ("Move Amber to Apricot?", "Undo brings both back."))
        self.assertIn(["Goes", "Blog. It has no other space."], plan["card"]["rows"])
        for name in ("Blog", "Apricot"):                                                        # from either side of the move
            before = self.once("add", "Apricot", "Amber")
            self.assertEqual((list(self.read()["projects"]), self.members("apricot")), (["apricot"], [SITE, INFRA, AMBER]))
            if name == "Blog":
                self.assertEqual(self.plan("Blog")["undo"]["name"], "move Amber to Apricot")
            self.undone(before, name)

    def test_pc36_a_new_project_that_takes_anothers_last_space_says_so(self):                        # T-PS-13
        self.write("new", "Blog", "--space", "Amber")
        card = self.plan_of("new", "Docs", "--space", "Amber", "--space", "herdr-projects")["card"]
        self.assertIn(["Goes", "Blog. It has no other space."], card["rows"])
        self.assertEqual(card["note"], "Undo brings Blog back.")
        before = self.once("new", "Docs", "--space", "Amber", "--space", "herdr-projects")
        self.assertEqual(list(self.read()["projects"]), ["apricot", "docs"])
        self.undone(before, "Docs")

    def test_pc36_a_project_that_goes_is_asked_no_next_lead(self):                                   # T-PS-14
        self.write("remove", "Apricot", INFRA_NAME)
        self.write("lead", "Apricot", "--space", SITE_NAME)
        plan = self.plan_of("remove", "Apricot", SITE_NAME)
        self.assertNotIn("next_lead", plan)
        self.assertEqual(plan["card"]["rows"][1:], [["Stops", "its Assistant is no longer the lead."], ["Goes", "Apricot. It has no other space."]])
        self.assertIn("Apricot goes with its last space, so nobody has to lead next", self.refused("remove", "Apricot", SITE_NAME, "--next-none"))
        before = self.once("remove", "Apricot", SITE_NAME)
        self.undone(before, "Apricot")

    def test_pc36_a_project_does_not_come_back_without_a_space(self):                                # T-PS-15
        self.write("new", "Blog", "--space", "Amber")
        self.write("new", "Docs", "--space", "herdr-projects")
        self.write("add", "Apricot", "Amber")
        self.write("add", "Docs", "Amber")
        self.assertIn("Amber in Docs: it was put there after Blog was deleted", self.refused("undo", "Blog"))
        self.write("undo", "Docs")                                                             # its last change first, then Blog's
        self.write("undo", "Blog")
        self.assertEqual((self.members("blog"), self.members("apricot"), self.members("docs")), ([AMBER], [SITE, INFRA], [HPSPACE]))


class NextLead(SpacesCase):
    def setUp(self):
        super().setUp()
        self.star()

    def test_pc37_without_an_answer_the_plan_is_the_question_and_yes_writes_nothing(self):           # T-PS-20
        before = self.raw()
        plan = self.plan_of("remove", "Apricot", "Amber")
        self.assertEqual((plan["changed"], plan["written"], plan["card"], plan["diff"]), (True, False, None, []))
        self.assertEqual(plan["next_lead"], {
            "project": "Apricot", "question": "Its Assistant leads Apricot. Who leads after that?", "picked": None,
            "choices": [{"label": "Nobody: Apricot goes on without a lead", "kind": "none"},
                        {"label": "apricot-site's Assistant", "kind": "space", "space": SITE_NAME},
                        {"label": "apricot-infra's Assistant", "kind": "space", "space": INFRA_NAME}]})
        said = self.hp("project", "remove", "Apricot", "Amber").stdout
        self.assertIn("Amber's Assistant leads Apricot. Who leads after that?", said)
        self.assertIn("--next-space apricot-site  apricot-site's Assistant", said)
        self.assertEqual(self.raw(), before)
        self.assertIn("Amber's Assistant leads Apricot. Who leads after that? Nothing was written", self.refused("remove", "Apricot", "Amber"))
        self.assertIn("Who leads after that?", self.refused("add", "Blog", "Amber"))
        self.assertIn("Who leads after that?", self.refused("new", "Docs", "--space", "Amber"))

    def test_pc37_nobody_leads_next(self):                                                          # T-PS-21
        plan = self.plan_of("remove", "Apricot", "Amber", "--next-none")
        self.assertEqual(plan["next_lead"]["picked"], {"kind": "none"})
        self.assertEqual(plan["card"]["rows"], [["Stays", "its tabs, sessions, Assistant and tasks."],
                                                ["Stops", "its Assistant is no longer the lead, and no one gets the news of tasks in Apricot."]])
        before = self.once("remove", "Apricot", "Amber", "--next-none")
        self.assertEqual((self.lead(), self.members("apricot")), (None, [SITE, INFRA]))
        self.undone(before, "Apricot")

    def test_pc37_another_assistant_leads_next(self):                                               # T-PS-22
        plan = self.plan_of("remove", "Apricot", "Amber", "--next-space", SITE_NAME)
        self.assertEqual(plan["next_lead"]["picked"], {"kind": "space", "space": SITE_NAME})
        self.assertEqual([r[0] for r in plan["card"]["rows"]], ["Stays", "Stops", "Starts"])
        self.assertTrue(plan["card"]["rows"][2][1].startswith("apricot-site's Assistant leads Apricot: "))
        before = self.once("remove", "Apricot", "Amber", "--next-space", SITE_NAME)
        self.assertEqual((self.lead(), self.members("apricot")), (SITE, [INFRA]))
        self.undone(before, "Apricot")

    def test_pc37_a_move_takes_the_leads_space_along_with_others(self):                              # T-PS-23
        before = self.once("add", "Blog", "Amber", INFRA_NAME, "--next-space", SITE_NAME)
        self.assertEqual((self.lead(), self.members("apricot"), self.members("blog")), (SITE, [], [HPSPACE, AMBER, INFRA]))
        self.assertEqual(self.lead("blog"), None)
        self.assertEqual(self.plan("Apricot")["undo"]["name"], "move Amber and apricot-infra to Blog")
        self.undone(before, "Apricot")

    def test_pc37_the_next_lead_stays_in_the_project(self):                                          # T-PS-24
        self.assertIn("apricot-infra leaves Apricot too", self.refused("remove", "Apricot", "Amber", INFRA_NAME, "--next-space", INFRA_NAME))
        self.assertIn("herdr-projects is not in Apricot", self.refused("remove", "Apricot", "Amber", "--next-space", "herdr-projects"))
        self.assertIn("no lead leaves with this change", self.refused("remove", "Apricot", SITE_NAME, "--next-none"))

    def test_pc37_two_projects_that_lose_their_lead_go_on_without_or_one_at_a_time(self):            # T-PS-25
        self.write("add", "Blog", "demo-verify")
        self.write("lead", "Blog", "--space", "herdr-projects")
        plan = self.plan_of("new", "Docs", "--space", "Amber", "--space", "herdr-projects")
        self.assertEqual((plan["next_lead"]["project"], [c["kind"] for c in plan["next_lead"]["choices"]]), ("Apricot and Blog", ["none"]))
        self.assertIn("Apricot and Blog both lose their lead", self.refused("new", "Docs", "--space", "Amber", "--space", "herdr-projects", "--next-space", SITE_NAME))
        before = self.once("new", "Docs", "--space", "Amber", "--space", "herdr-projects", "--next-none")
        self.assertEqual((self.lead(), self.lead("blog"), self.members("docs")), (None, None, [AMBER, HPSPACE]))
        self.undone(before, "Docs")


class NextSession(LeadSessionCase, SpacesCase):
    """The lead is a session of the person's (PJ-46): it goes with its space, and undo gives it the lead back."""

    def setUp(self):
        super().setUp()
        self.window(lead_in="Coordinator")
        self.bind()

    def kept(self):
        with open(self.record, encoding="utf-8") as f:
            return json.load(f)

    def test_pc37_the_session_stops_leading_and_comes_back_with_undo(self):                          # T-PS-30
        self.assertEqual(self.plan_of("remove", "Apricot", SITE_NAME)["next_lead"]["question"], "Its tab Coordinator leads Apricot. Who leads after that?")
        entry = self.kept()["apricot"]
        before = self.once("remove", "Apricot", SITE_NAME, "--next-space", INFRA_NAME)
        self.assertEqual((self.lead(), self.kept()), (INFRA, {}))
        self.undone(before, "Apricot")
        self.assertEqual((entry["lead"], self.kept()["apricot"]), (KEY, entry))

    def test_pc37_moved_to_another_project_the_session_does_not_lead_on_by_its_old_words(self):      # T-PS-31
        self.write("new", "Blog", "--space", "herdr-projects")
        before, entry = self.raw(), self.kept()["apricot"]
        self.write("add", "Blog", SITE_NAME, "--next-tab", "Amber#Notes Review")
        self.assertEqual(self.lead(), "tab:%s#Notes Review" % AMBER)
        self.assertIn("herdr_task.leads choose apricot -", self.calls())
        self.assertNotIn("apricot", self.kept())
        self.undone(before, "Blog")
        self.assertEqual(self.kept()["apricot"], entry)

    def test_pc37_the_session_of_a_project_that_goes_comes_back(self):                               # T-PS-32
        self.write("remove", "Apricot", INFRA_NAME, "Amber")
        self.write("new", "Blog", "--space", "herdr-projects")
        before, entry = self.raw(), self.kept()["apricot"]
        self.write("add", "Blog", SITE_NAME)
        with open(self.record, "w", encoding="utf-8") as f:                                     # what herdr-task's tick does once the project is gone
            f.write("{}")
        self.assertEqual(self.plan("Apricot")["undo"]["leads"], {"Apricot": "back"})
        self.undone(before, "Apricot")
        self.assertEqual(self.kept()["apricot"], entry)

    def test_pc37_a_session_is_picked_by_its_terminal(self):                                         # T-PS-33
        self.put_projects("no-lead-two-spaces")
        self.write("lead", "Apricot", "--space", INFRA_NAME)
        self.write("remove", "Apricot", INFRA_NAME, "--next-session", COORD)
        self.assertEqual((self.lead(), self.kept()["apricot"]["at"]), ("tab:%s#Coordinator" % SITE, COORD))


class Closed(StaleCase, SpacesCase):
    def test_pc26_a_closed_space_goes_together_with_an_open_one_and_the_project_with_them(self):      # T-PS-40
        card = self.plan_of("remove", "Apricot", SITE_NAME, INFRA_NAME)["card"]
        self.assertEqual(card["title"], "Take the closed apricot-site and apricot-infra out of Apricot?")
        before = self.once("remove", "Apricot", SITE_NAME, INFRA_NAME)
        self.assertEqual(self.read()["projects"], {})
        self.undone(before, "Apricot")

    def test_pc37_a_closed_leads_space_goes_too_once_it_is_said_who_leads_next(self):                 # T-PS-41
        self.stale_file(lead=DEAD, members=[INFRA])
        self.assertIn("Who leads after that?", self.refused("remove", "Apricot", SITE_NAME))
        rows = self.plan_of("remove", "Apricot", SITE_NAME, "--next-space", INFRA_NAME)["card"]["rows"]
        self.assertEqual([r[0] for r in rows], ["Stays", "Stops", "Starts"])
        self.once("remove", "Apricot", SITE_NAME, "--next-space", INFRA_NAME)
        self.assertEqual((self.lead(), self.members()), (INFRA, []))
        self.assertNotIn(DEAD, self.read()["names"])

    def test_pc36_the_last_closed_space_takes_the_project_with_it(self):                              # T-PS-42
        self.stale_file(members=[DEAD])
        card = self.plan_of("remove", "Apricot", SITE_NAME)["card"]
        self.assertEqual(card["rows"], [["Stays", "every open space, as it is."], ["Goes", "Apricot. It has no other space."]])
        before = self.once("remove", "Apricot", SITE_NAME)
        self.assertEqual(self.read()["projects"], {})
        self.undone(before, "Apricot")

    def test_pc26_add_of_several_puts_a_reopened_one_in_its_old_place(self):                          # T-PS-43
        self.write("add", "Apricot", "Amber", SITE_NAME)
        self.assertEqual(self.members(), [SITE, INFRA, AMBER])


del StaleCase, UndoCase, LeadSessionCase          # their own tests run in their own modules


if __name__ == "__main__":
    unittest.main()
