"""HP-17: SessionStart for a project whose lead is a tab (docs/projects/09a HK-SS-14, HK-SS-15; docs/projects/09b PR-17..PR-19)."""
import json
import os
import re

from projects.integration.test_note import NoteCase, contexts, hook_input
from projects.support.inproc import real_process
from projects.support import fixtures
from projects.support.fixtures import COORD, COORD2, INFRA, MACHINE, SITE


class LeadTabNoteCase(NoteCase):
    def setUp(self):
        super().setUp()
        self.put_projects("tab-lead")
        self.scenario_tab()

    def scenario_tab(self, **extra):
        self.scenario(terminals=fixtures.lead_tab_scenario_terminals(), **extra)

    def started_loops(self):
        return [c for c in self.calls() if c.startswith("hc run ")]


class RolePerTerminalTests(LeadTabNoteCase):
    def test_hkss14_the_lead_tab_gets_one_lead_block(self):                                   # T-LT-80
        done = self.hook(terminal=COORD)
        self.assertEqual(done.returncode, 0, done.stderr)
        text = contexts(done.stdout)
        self.assertEqual([(p, r) for p, r, _ in self.roles(done.stdout)], [("apricot", "lead")])
        self.assertEqual(text.count("<hp-role"), 1)
        self.assertLessEqual(self.sized(text), 6000)
        self.assertIn("the person's own session in the space apricot-site", text)
        for name in ("apricot-infra", "Amber", "apricot-site"):
            self.assertIn(name, text)
        self.assertIn("<hp-news", text)

    def test_hkss14_the_lead_spaces_assistant_gets_a_member_block_that_names_the_lead_tab(self):   # T-LT-81
        done = self.hook(terminal="t18h")
        text = contexts(done.stdout)
        self.assertEqual([(p, r) for p, r, _ in self.roles(done.stdout)], [("apricot", "member")])
        self.assertIn("the lead of project apricot is the person's own session in your own space, in whatever tab they put it", text)
        self.assertLessEqual(self.sized(text), 2500)

    def test_hkss14_the_other_members_get_a_member_block_that_finds_the_lead(self):       # T-LT-82
        for terminal in ("t1cf", "t1v"):
            done = self.hook(terminal=terminal)
            text = contexts(done.stdout)
            self.assertEqual([(p, r) for p, r, _ in self.roles(done.stdout)], [("apricot", "member")], terminal)
            self.assertIn("the person's own session in the space apricot-site", text)
            self.assertIn('herdr-task tell "the lead"', text)

    def test_hkss14_both_terminals_of_the_lead_tab_get_the_block(self):                        # T-LT-83
        self.scenario_tab(data={"herdr_app_ls": fixtures.app_ls_fixture("lead-tab-two-terminals")})
        for terminal in (COORD, COORD2):
            self.assertEqual([r for _p, r, _ in self.roles(self.hook(terminal=terminal).stdout)], ["lead"], terminal)

    def test_hkss13_a_worker_of_the_lead_space_and_other_tabs_get_nothing(self):               # T-LT-84
        notes = {"labels": {"herdr.space": SITE, "herdr.tab": "tb330c2d8bdfa4c5669d48c5fae9964419"}}
        worker = {"labels": {"herdr.task": "apricot-site#7", "herdr.task.space": SITE}}
        self.scenario(terminals={**fixtures.lead_tab_scenario_terminals(), "t212": notes, "t5w": worker})
        for terminal in ("t212", "t5w"):
            done = self.hook(terminal=terminal)
            self.assertEqual((done.returncode, done.stdout), (0, ""), terminal)

    def test_hkss14_a_tab_whose_name_cannot_be_read_is_not_the_lead_and_gets_nothing(self):    # T-LT-85
        self.scenario_tab(data={"herdr_app_ls": fixtures.app_ls_fixture("lead-tab-missing"), "hc_ls": {"terminals": []}})
        done = self.hook(terminal=COORD)
        self.assertEqual((done.returncode, done.stdout), (0, ""))
        self.assertEqual(self.hook(terminal="t1cf").returncode, 0)        # the members still get their blocks
        self.assertEqual([r for _p, r, _ in self.roles(self.hook(terminal="t1cf").stdout)], ["member"])

    def test_hkss14_the_same_input_gives_the_same_output(self):
        self.assertEqual(self.hook(terminal=COORD).stdout, self.hook(terminal=COORD).stdout)

    def test_hkss14_a_bare_lead_project_gives_the_old_blocks(self):                             # T-LT-86
        self.put_projects("star")
        self.scenario(terminals={})
        lead = contexts(self.hook(terminal="t1v").stdout)
        self.assertIn("You are also the lead of project", lead)
        self.assertNotIn("<hp-news", lead)
        self.assertIn("<herdr-projects-news", lead)
        self.assertEqual([r for _p, r, _ in self.roles(self.hook(terminal="t18h").stdout)], ["member"])
        self.assertIn("is the Assistant of Amber", contexts(self.hook(terminal="t18h").stdout))

    def test_pr9_a_deployer_tab_of_a_tab_led_project_is_told_the_lead_is_a_tab(self):           # T-LT-87
        self.put_projects("tab-lead-links")
        self.scenario(terminals={**fixtures.lead_tab_scenario_terminals()})
        text = contexts(self.hook(terminal="t1bn").stdout)
        self.assertIn("tab", [r for _p, r, _ in self.roles(self.hook(terminal="t1bn").stdout)])
        self.assertIn("(lead: the person's own session in apricot-site)", text)
        self.assertIn('tab "Coordinator" in apricot-site: Deployer reports deploy results to the lead tab', text)


@real_process("SessionStart starts a detached `hp news --ensure`")
class NewsLoopStartTests(LeadTabNoteCase):
    def test_hkss15_the_lead_tabs_start_ensures_the_news_loop(self):                            # T-LT-88
        done = self.hook(terminal=COORD)
        self.assertEqual(done.returncode, 0)
        self.wait_for_loop()
        self.assertEqual(len(self.started_loops()), 1)

    def test_hkss15_a_member_start_does_not_start_the_loop(self):
        self.hook(terminal="t1cf")
        self.hook(terminal="t18h")
        self.assertEqual(self.started_loops(), [])

    def wait_for_loop(self):
        import time
        for _ in range(100):
            if self.started_loops():
                return
            time.sleep(0.1)


class NoteCommandTests(LeadTabNoteCase):
    def test_cli17_hp_note_prints_the_lead_block_for_the_lead_tab(self):
        done = self.hp("note", COORD, "--format", "text")
        self.assertEqual(done.returncode, 0, done.stderr)
        self.assertTrue(done.stdout.startswith('<hp-role v="1" project="apricot" role="lead"'))

    def test_cli17_a_paused_project_still_gives_the_role(self):
        self.put_projects("tab-lead-paused")
        self.assertTrue(self.hp("note", COORD, "--format", "text").stdout.startswith("<hp-role"))


if __name__ == "__main__":
    import unittest
    unittest.main()
