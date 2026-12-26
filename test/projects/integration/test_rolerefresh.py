"""HP-21 (R3): a changed role reaches a running session with its next prompt (docs/projects/09a 5.5, HK-RR-*; decision Q-33)."""
import json
import os
import re
import shutil
import time
import unittest

from hp import roles
from hp.leadinbox import LeadInbox
from projects.integration.test_note import NoteCase, contexts
from projects.integration.test_userprompt import hook_input as prompt_input, tag, STRAY_ROW
from projects.support.inproc import real_process
from projects.support import fixtures
from projects.support.fixtures import AMBER, COORD, INFRA, MACHINE, SITE

NONE_RE = re.compile(r'<hp-role project="([^"]*)" role="none">You are no longer in project ([^;]*); this replaces your earlier project role\. '
                     r'No project rules apply to you now\.</hp-role>')


class RefreshCase(NoteCase):
    def setUp(self):
        super().setUp()
        self.put_projects("star")
        self.states = os.path.join(self.data, "state", "roles")

    def prompt(self, text="what is going on?", terminal="t1v", wrapper=True, **env):
        env.setdefault("HP_ROLE_REFRESH", "1")
        env.setdefault("HP_REFRESH_BUDGET", "60")            # these tests run on a loaded machine: only the Budget tests look at the clock
        e = self.env(terminal, **env)
        if terminal is None:
            e.pop("HC_TERMINAL_ID", None)
        if wrapper:
            done = self.run_wrapper("user-prompt-submit", e, prompt_input(text))
        else:
            done = self.run_hp(["hook", "user-prompt-submit"], e, prompt_input(text))
        self.assertEqual(done.returncode, 0, done.stderr)
        return done.stdout

    def added(self, stdout):
        """The additionalContext of a UserPromptSubmit output, or None for no output."""
        if not stdout.strip():
            return None
        self.assertEqual(len(stdout.strip().splitlines()), 1)
        data = json.loads(stdout)
        self.assertEqual(list(data), ["hookSpecificOutput"])
        self.assertEqual(sorted(data["hookSpecificOutput"]), ["additionalContext", "hookEventName"])
        self.assertEqual(data["hookSpecificOutput"]["hookEventName"], "UserPromptSubmit")
        return data["hookSpecificOutput"]["additionalContext"]

    def state(self, terminal="t1v"):
        try:
            with open(os.path.join(self.states, terminal + ".json"), encoding="utf-8") as f:
                return json.load(f)
        except OSError:
            return None

    def start(self, terminal="t1v"):
        done = self.hook(terminal=terminal)
        self.assertEqual(done.returncode, 0, done.stderr)
        return done

    def edit_projects(self, fn):
        data = fixtures.project_data("star")
        fn(data)
        self.put_projects(json.dumps(data), raw=True)

    def retitle(self, title="Apricot Two"):
        self.edit_projects(lambda d: d["projects"]["apricot"].update(title=title))

    def due(self, terminal="t1v"):
        """Make an undecided judging due again (HK-RR-13 waits a minute of real time)."""
        state = self.state(terminal)
        state["retry_after"] = 0
        with open(os.path.join(self.states, terminal + ".json"), "w", encoding="utf-8") as f:
            json.dump(state, f)

    def hc_calls(self):
        return [c for c in self.calls() if c.startswith(("hc ", "herdr-app", "herdr-task"))]


class StateAtSessionStart(RefreshCase):
    def test_rr1_session_start_records_the_sha_it_handed_out(self):
        done = self.start()
        (role,) = self.roles(done.stdout)
        state = self.state()
        self.assertEqual((state["sha"], state["project"]), (role[2], "apricot"))
        self.assertEqual(len(state["key"]), 16)

    def test_rr1_a_terminal_that_gets_no_block_has_no_state_after_session_start(self):
        self.with_worker()
        self.start("t5w")
        self.assertIsNone(self.state("t5w"))

    def test_rr1_a_new_session_in_a_terminal_forgets_the_old_one(self):
        self.start()
        self.put_projects(json.dumps({"version": 1, "machine": MACHINE, "projects": {}}), raw=True)
        done = self.start()
        self.assertEqual(done.stdout, "")
        self.assertIsNone(self.state())

    def test_rr1_hp_note_is_read_only_it_writes_no_state(self):
        self.hp("note", "t1v", terminal="t1v")
        self.assertFalse(os.path.exists(self.states))

    def test_rr1_a_nested_session_start_writes_no_state(self):
        self.hook(HP_HOOK_RUN="1")
        self.assertFalse(os.path.exists(self.states))


class Unchanged(RefreshCase):
    def test_rr2_an_ordinary_prompt_adds_nothing_and_asks_nobody(self):
        self.start("t18h")                                           # a member: the lead's start also launches the news loop
        before = self.calls()
        self.assertEqual(self.prompt(terminal="t18h"), "")
        self.assertEqual(self.calls(), before)                       # one state lookup: no hc, no herdr-app, no herdr-task

    def test_rr2_an_edit_that_does_not_change_this_terminals_block_adds_nothing(self):
        self.start()
        old = self.state()
        self.edit_projects(lambda d: d["names"].update({"sp0000000000000000000000000000dead": "unrelated"}))      # a name nobody uses
        self.assertEqual(self.prompt(), "")
        new = self.state()
        self.assertEqual(new["sha"], old["sha"])
        self.assertNotEqual(new["key"], old["key"])           # remembered, so the next prompt is cheap again
        before = self.calls()
        self.assertEqual(self.prompt(), "")
        self.assertEqual(self.calls(), before)

    def test_rr2_the_same_input_twice_gives_the_same_nothing(self):
        self.start()
        self.assertEqual((self.prompt(), self.prompt()), ("", ""))


class Changed(RefreshCase):
    def test_rr3_a_changed_block_arrives_with_the_next_prompt_once(self):
        old = self.roles(self.start().stdout)[0]
        self.retitle()
        text = self.added(self.prompt())
        blocks = re.findall(r'<hp-role v="1" project="([^"]*)" role="([^"]*)" sha="([0-9a-f]{8})">', text)
        self.assertEqual([(p, r) for p, r, _ in blocks], [("apricot", "lead")])
        self.assertNotEqual(blocks[0][2], old[2])
        self.assertEqual(text.count("<hp-role"), 1)
        self.assertIn("This block replaces any earlier hp-role block in this conversation.", text)
        self.assertIn("Apricot Two", text)
        self.assertEqual(self.state()["sha"], blocks[0][2])
        self.assertEqual(self.prompt(), "")                              # not again

    def test_rr3_the_refreshed_block_is_the_same_bytes_session_start_would_give(self):
        self.start()
        self.retitle()
        refreshed = self.added(self.prompt())
        self.assertEqual(refreshed, contexts(self.hook().stdout))

    def test_rr3_a_new_lead_changes_the_old_leads_block_to_a_member_block(self):
        self.start()
        self.edit_projects(lambda d: d["projects"]["apricot"].update(lead=SITE, members=[AMBER, INFRA]))
        text = self.added(self.prompt())
        self.assertEqual(re.findall(r'<hp-role v="1" project="([^"]*)" role="([^"]*)"', text), [("apricot", "member")])

    def test_rr3_the_new_lead_itself_gets_the_lead_block(self):
        self.start("t18h")
        self.edit_projects(lambda d: d["projects"]["apricot"].update(lead=SITE, members=[AMBER, INFRA]))
        text = self.added(self.prompt(terminal="t18h"))
        self.assertEqual(re.findall(r'<hp-role v="1" project="([^"]*)" role="([^"]*)"', text), [("apricot", "lead")])

    def test_rr4_a_session_that_started_before_this_feature_gets_its_block_once(self):
        self.assertIsNone(self.state())
        text = self.added(self.prompt())                                 # no state at all: the block is judged new
        self.assertEqual(text.count("<hp-role"), 1)
        self.assertEqual(self.prompt(), "")

    def test_rr3_the_python_entry_point_without_the_wrapper_does_the_same(self):
        self.start()
        self.retitle()
        self.assertIn("Apricot Two", self.added(self.prompt(wrapper=False)))

    def test_rr3_a_tab_that_a_link_names_gets_its_fragment_refreshed(self):
        self.put_projects("links-tabs")
        self.start("t1bn")
        data = fixtures.project_data("links-tabs")
        data["projects"]["apricot"]["links"][1]["note"] = "a brand new note about deploys"
        self.put_projects(json.dumps(data), raw=True)
        text = self.added(self.prompt(terminal="t1bn"))
        self.assertEqual(re.findall(r'<hp-role v="1" project="([^"]*)" role="([^"]*)"', text), [("apricot", "tab")])


class NewLead(RefreshCase):
    def loops_started(self):
        return [c for c in self.calls() if c.startswith("hc run ")]

    @real_process("the hook starts a detached `hp news --ensure`")
    def test_rr9_a_member_that_became_the_lead_makes_sure_the_news_loop_runs(self):
        self.start("t18h")
        self.assertEqual(self.loops_started(), [])
        self.edit_projects(lambda d: d["projects"]["apricot"].update(lead=SITE, members=[AMBER, INFRA]))
        self.assertIn('role="lead"', self.added(self.prompt(terminal="t18h")))
        for _ in range(100):                                                # the start is detached from the hook
            if self.loops_started():
                break
            time.sleep(0.2)
        self.assertEqual(len(self.loops_started()), 1)

    @real_process("that no detached process is started")
    def test_rr9_a_refreshed_member_block_starts_nothing(self):
        self.start("t18h")
        self.retitle()
        self.assertIn('role="member"', self.added(self.prompt(terminal="t18h")))
        time.sleep(1.0)
        self.assertEqual(self.loops_started(), [])


class ChangedPrompts(RefreshCase):
    def test_rr2_an_install_update_that_changes_a_prompt_reaches_running_sessions_too(self):
        import shutil
        prompts = os.path.join(self._tmp.name, "prompts")
        shutil.copytree(os.path.join(fixtures.MOD, "prompts"), prompts)
        env = {"HP_PROMPTS": prompts}
        done = self.hook(terminal="t18h", **env)
        old = self.roles(done.stdout)[0]
        with open(os.path.join(prompts, "member.md"), "a", encoding="utf-8") as f:
            f.write("\nA sentence the update added.\n")
        text = self.added(self.prompt(terminal="t18h", **env))
        self.assertIn("A sentence the update added.", text)
        self.assertNotEqual(re.search(r'sha="([0-9a-f]{8})"', text).group(1), old[2])
        self.assertEqual(self.prompt(terminal="t18h", **env), "")


class Withdrawn(RefreshCase):
    def assertWithdrawn(self, text, project="apricot"):
        m = NONE_RE.fullmatch(text)
        self.assertIsNotNone(m, text)
        self.assertEqual((m.group(1), m.group(2)), (project, project))
        self.assertEqual(text.count("<hp-role"), 1)

    def test_rr5_a_space_that_left_its_project_gets_one_explicit_block_and_loses_its_state(self):
        self.start("t18h")
        self.edit_projects(lambda d: d["projects"]["apricot"].update(members=[INFRA]))
        self.assertWithdrawn(self.added(self.prompt(terminal="t18h")))
        self.assertEqual(self.state("t18h")["sha"], None)
        self.assertEqual(self.prompt(terminal="t18h"), "")               # said once

    def test_rr5_a_deleted_project_withdraws_every_role(self):
        for terminal in ("t1v", "t18h"):
            self.start(terminal)
        self.put_projects(json.dumps({"version": 1, "machine": MACHINE, "projects": {}}), raw=True)
        for terminal in ("t1v", "t18h"):
            self.assertWithdrawn(self.added(self.prompt(terminal=terminal)))

    def test_rr5_a_project_that_became_lead_less_withdraws_the_role(self):
        self.start()
        self.edit_projects(lambda d: d["projects"]["apricot"].update(members=[AMBER], lead=None) or d["projects"]["apricot"].pop("lead"))
        self.assertWithdrawn(self.added(self.prompt()))

    def test_rr5_a_lead_tab_that_is_no_longer_the_lead_is_withdrawn_too(self):
        self.put_projects("tab-lead")
        self.scenario(terminals=fixtures.lead_tab_scenario_terminals())
        self.start(COORD)
        self.put_projects(json.dumps({"version": 1, "machine": MACHINE, "projects": {}}), raw=True)
        self.assertWithdrawn(self.added(self.prompt(terminal=COORD)))

    def test_rr5_the_moved_space_gets_the_new_projects_block_not_a_withdrawal(self):
        self.put_projects("two-projects")
        self.start("t18h")
        data = fixtures.project_data("two-projects")
        first, second = sorted(data["projects"])
        for slug in (first, second):
            members = data["projects"][slug].get("members", [])
            data["projects"][slug]["members"] = [m for m in members if m != SITE]
        data["projects"][second]["members"].append(SITE)
        self.put_projects(json.dumps(data), raw=True)
        text = self.added(self.prompt(terminal="t18h"))
        self.assertNotIn('role="none"', text)
        self.assertEqual(text.count("<hp-role"), 1)

    def test_rr5_a_terminal_that_never_had_a_block_is_never_told_it_lost_one(self):
        self.put_projects("star")
        self.scenario(terminals={"t5x": {"labels": {"herdr.space": "sp0000000000000000000000000000beef", "herdr.tab": "tb1"}}})
        self.assertEqual(self.prompt(terminal="t5x"), "")
        self.edit_projects(lambda d: d["projects"].clear())
        self.assertEqual(self.prompt(terminal="t5x"), "")


class WhoGetsOne(RefreshCase):
    def test_rr6_a_worker_never_gets_a_block_whatever_the_file_says(self):
        self.with_worker()
        self.assertEqual(self.prompt(terminal="t5w"), "")
        self.retitle()
        self.assertEqual(self.prompt(terminal="t5w"), "")
        self.edit_projects(lambda d: d["projects"].clear())
        self.assertEqual(self.prompt(terminal="t5w"), "")

    def test_rr6_a_plain_tab_without_a_link_gets_nothing(self):
        self.put_projects("links-tabs")
        self.assertEqual(self.prompt(terminal="t223"), "")

    def test_rr6_an_outsider_gets_nothing(self):
        self.assertEqual(self.prompt(terminal="t1y6"), "")                # the home Assistant: role home, no block

    def test_rr6_the_lead_tab_of_a_tab_led_project_gets_the_refresh(self):
        self.put_projects("tab-lead")
        self.scenario(terminals=fixtures.lead_tab_scenario_terminals())
        self.start(COORD)
        data = fixtures.project_data("tab-lead")
        data["projects"]["apricot"]["title"] = "Changed Title"
        self.put_projects(json.dumps(data), raw=True)
        text = self.added(self.prompt(terminal=COORD))
        self.assertEqual(re.findall(r'<hp-role v="1" project="([^"]*)" role="([^"]*)"', text), [("apricot", "lead")])
        self.assertIn("Changed Title", text)


class Silent(RefreshCase):
    def test_rr7_outside_herdr_nothing_runs_and_nothing_is_written(self):
        self.retitle()
        self.assertEqual(self.prompt(terminal=None), "")
        self.assertFalse(os.path.exists(self.states))
        self.assertEqual(self.calls(), [])

    def test_rr7_a_nested_run_adds_nothing_and_writes_nothing(self):
        self.start()
        self.retitle()
        before = self.state()
        self.assertEqual(self.prompt(HP_HOOK_RUN="1"), "")
        self.assertEqual(self.state(), before)
        self.assertIn("Apricot Two", self.added(self.prompt()))           # an ordinary run still does it

    def test_rr7_a_broken_file_adds_nothing_keeps_the_state_and_logs(self):
        self.start()
        before = self.state()
        self.put_projects("{ not json", raw=True)
        self.assertEqual(self.prompt(), "")
        after = self.state()
        self.assertEqual((after["sha"], after["project"]), (before["sha"], before["project"]))      # the role is kept, the retry is noted
        self.assertIn("projects.json is broken", self.log_text())
        self.put_projects("star", enforcement=None)                       # healed: the old block is still the right one
        self.assertEqual(self.prompt(), "")
        self.assertNotIn("retry_after", self.state())

    def test_rr7_a_missing_file_adds_nothing_and_keeps_the_state(self):
        self.start()
        before = self.state()
        os.remove(self.projects_path)
        self.assertEqual(self.prompt(), "")
        self.assertEqual(self.state(), before)

    def test_rr7_a_terminal_that_cannot_be_identified_keeps_its_state_and_hears_nothing(self):
        self.start()
        before = self.state()
        self.retitle()
        self.scenario(commands={"hc get t1v": {"mode": "garbage"}, "hc ls": {"mode": "garbage"}, "herdr-app ls": {"exit": 1, "stderr": "closed"}})
        self.assertEqual(self.prompt(), "")
        state = self.state()
        self.assertEqual((state["sha"], state["project"]), (before["sha"], before["project"]))      # the old role is kept
        self.assertGreater(state["retry_after"], time.time())
        self.scenario()
        self.assertEqual(self.prompt(), "")                                # not due yet: HK-RR-13
        self.due()
        self.assertIn("Apricot Two", self.added(self.prompt()))           # asked again once due, and answered

    def test_rr7_the_add_on_switched_off_adds_nothing(self):
        self.start()
        self.retitle()
        settings = os.path.join(self.home, ".config", "skepr", "settings.json")
        os.makedirs(os.path.dirname(settings))
        with open(settings, "w") as f:
            json.dump({"everywhere": {"off": ["projects"]}}, f)
        self.assertEqual(self.prompt(), "")

    def test_rr7_a_state_that_cannot_be_written_still_gives_the_block_and_the_prompt_goes_through(self):
        self.start()
        self.retitle()
        os.chmod(self.states, 0o500)
        self.addCleanup(os.chmod, self.states, 0o700)
        text = self.added(self.prompt())
        self.assertIn("Apricot Two", text)

    def test_rr11_the_switch_turns_the_refresh_off_and_says_nothing(self):
        self.start()
        self.retitle()
        before = self.state()
        self.assertEqual(self.prompt(HP_ROLE_REFRESH="0"), "")
        self.assertEqual(self.state(), before)

    def test_rr7_garbage_hook_input_is_not_a_crash(self):
        self.start()
        self.retitle()
        done = self.run_wrapper("user-prompt-submit", self.env("t1v", HP_ROLE_REFRESH="1"), "not json")
        self.assertEqual(done.returncode, 0)
        self.assertIn("Apricot Two", self.added(done.stdout))             # the role does not depend on the prompt text


class WithOtherAdditions(RefreshCase):
    def test_rr8_a_refresh_and_the_lead_tabs_news_share_one_output_and_the_news_is_still_marked(self):
        self.put_projects("tab-lead")
        self.scenario(terminals=fixtures.lead_tab_scenario_terminals())
        self.start(COORD)
        data = fixtures.project_data("tab-lead")
        data["projects"]["apricot"]["title"] = "Changed Title"
        self.put_projects(json.dumps(data), raw=True)
        box = LeadInbox(os.path.join(self.news_dir, "lead-inbox"))
        digest = '<hp-news project="apricot" from="x" to="y" count="1">\nline\n</hp-news>'
        from datetime import datetime, timezone
        box.append("apricot", digest, datetime(2026, 11, 19, 12, 0, 0, tzinfo=timezone.utc))
        text = self.added(self.prompt(terminal=COORD))
        self.assertEqual(text.count("<hp-role"), 1)
        self.assertIn(digest, text)
        self.assertLess(text.index("<hp-role"), text.index("<hp-news"))
        self.assertEqual(box.pending_slugs(), [])
        self.assertEqual(self.prompt(terminal=COORD), "")

    def test_rr8_news_alone_is_unchanged_when_the_role_is_current(self):
        self.put_projects("tab-lead")
        self.scenario(terminals=fixtures.lead_tab_scenario_terminals())
        self.start(COORD)
        box = LeadInbox(os.path.join(self.news_dir, "lead-inbox"))
        digest = '<hp-news project="apricot" from="x" to="y" count="1">\nline\n</hp-news>'
        from datetime import datetime, timezone
        box.append("apricot", digest, datetime(2026, 11, 19, 12, 0, 0, tzinfo=timezone.utc))
        self.assertEqual(self.added(self.prompt(terminal=COORD)), digest)

    def test_rr8_a_dropped_message_is_only_the_drop_and_the_refresh_waits(self):
        self.put_projects("star", enforcement="block")
        self.scenario(data={"assistants": fixtures.ref("assistants.json") + [STRAY_ROW]})
        self.start()
        self.retitle()
        before = self.state()
        out = self.prompt(tag("t229", "herdr-projects"))
        self.assertEqual(json.loads(out)["decision"], "block")
        self.assertEqual(self.state(), before)
        self.assertIn("Apricot Two", self.added(self.prompt()))

    def test_rr8_a_delivered_tag_message_also_carries_the_refresh(self):
        self.start()
        self.retitle()
        text = self.added(self.prompt(tag("t18h", "apricot-site")))
        self.assertIn("Apricot Two", text)


class Undecided(RefreshCase):
    """HK-RR-13: a judging that cannot decide is not repeated by every prompt."""

    def test_rr13_an_unidentified_terminal_costs_one_judging_a_minute_not_one_per_prompt(self):
        self.scenario(terminals={"t5x": {"labels": {}}})                   # no place labels: cannot be identified
        self.assertEqual(self.prompt(terminal="t5x"), "")
        first = len(self.calls())
        self.assertGreater(first, 0)
        self.assertEqual(self.prompt(terminal="t5x"), "")
        self.assertEqual(self.prompt(terminal="t5x"), "")
        self.assertEqual(len(self.calls()), first)                          # the next prompts asked nobody
        self.due("t5x")
        self.assertEqual(self.prompt(terminal="t5x"), "")
        self.assertGreater(len(self.calls()), first)                        # due again: one more judging

    def test_rr13_a_retry_time_far_in_the_future_is_a_clock_set_back_and_counts_as_due(self):
        self.scenario(terminals={"t5x": {"labels": {}}})
        self.assertEqual(self.prompt(terminal="t5x"), "")
        state = self.state("t5x")
        state["retry_after"] = time.time() + 3600
        with open(os.path.join(self.states, "t5x.json"), "w", encoding="utf-8") as f:
            json.dump(state, f)
        before = len(self.calls())
        self.assertEqual(self.prompt(terminal="t5x"), "")
        self.assertGreater(len(self.calls()), before)

    def test_rr13_a_broken_file_is_noticed_once_a_minute_in_the_log_not_by_every_prompt(self):
        self.start("t18h")
        before_sha = self.state("t18h")["sha"]
        self.put_projects("{ not json", raw=True)
        for _ in range(3):
            self.assertEqual(self.prompt(terminal="t18h"), "")
        self.assertEqual(self.log_text().count("projects.json is broken"), 1)
        self.assertEqual(self.state("t18h")["sha"], before_sha)

    def test_rr13_the_old_role_survives_an_undecided_judging_and_is_judged_when_due(self):
        self.start("t18h")
        old = self.state("t18h")
        self.retitle()
        self.scenario(commands={"hc get t18h": {"mode": "garbage"}, "hc ls": {"mode": "garbage"}, "herdr-app ls": {"exit": 1, "stderr": "closed"}})
        self.assertEqual(self.prompt(terminal="t18h"), "")
        self.assertEqual(self.state("t18h")["sha"], old["sha"])
        self.scenario()
        self.due("t18h")
        self.assertIn("Apricot Two", self.added(self.prompt(terminal="t18h")))


class Budget(RefreshCase):
    def test_rr10_a_hook_that_has_used_its_budget_judges_nothing_and_asks_again_next_time(self):
        self.start("t18h")
        self.retitle()
        before = self.state("t18h")
        before_calls = len(self.calls())
        self.assertEqual(self.prompt(terminal="t18h", HP_REFRESH_BUDGET="0"), "")
        self.assertEqual(self.state("t18h"), before)
        self.assertEqual(len(self.calls()), before_calls)                  # no external call was made
        self.assertIn("out of time", self.log_text())
        self.assertIn("Apricot Two", self.added(self.prompt(terminal="t18h")))

    def test_rr10_how_many_external_calls_one_judging_costs(self):
        self.start("t18h")
        self.retitle()
        before = len(self.calls())
        self.added(self.prompt(terminal="t18h"))
        made = [c.split()[0] + " " + c.split()[1] for c in self.calls()[before:]]
        self.assertLessEqual(len(made), 4, made)

    @real_process("wall time of the hook against a slow hc")
    def test_rr10_a_slow_hc_cannot_hold_the_prompt_past_the_deadline(self):
        self.start("t18h")
        self.retitle()
        before = self.state("t18h")
        # no call has a limit of its own, and each would outlast the test's: only the run's deadline (HK-TO-2), 1.5 s after the start, ends it
        self.scenario(delays={"hc get t18h": 300, "herdr-app ls": 300, "hc server status": 300})
        out = self.prompt(terminal="t18h", HP_HOOK_DEADLINE="1.5", HP_TIMEOUT="600")
        self.assertEqual(out, "")                                           # a call timed out: nothing is added
        after = self.state("t18h")
        self.assertEqual((after["sha"], after["project"]), (before["sha"], before["project"]))     # the role is kept (HK-RR-13)
        self.assertGreater(after["retry_after"], time.time())
        self.scenario()
        self.assertEqual(self.prompt(terminal="t18h"), "")                  # not due yet
        self.due("t18h")
        self.assertIn("Apricot Two", self.added(self.prompt(terminal="t18h")))


class NoBackgroundJudging(RefreshCase):
    """M5.4: the judging reads the cached directory and finishes inline, so the background judging of HP-38 was removed in M5.4: no
    `hp role-judge` (removed in M5.4), no `pending` in the state, no HP_ROLE_BG (removed in M5.4). What an undecided judging does is HK-RR-13."""

    def test_rj20_hp_role_judge_is_an_unknown_command(self):                                                   # T-RJ-20
        from hp import cli
        self.assertNotIn("role-judge", cli.COMMANDS)      # removed in M5.4
        self.start("t18h")
        self.retitle()
        before = self.state("t18h")
        done = self.run_hp(["role-judge", "--terminal", "t18h"], self.env("t18h", HP_HOOK_RUN="1"))      # removed in M5.4: argparse refuses it
        self.assertEqual(done.returncode, 2, done.stderr)
        self.assertIn("role-judge", done.stderr)      # removed in M5.4: the refusal names it
        self.assertEqual(self.state("t18h"), before)

    @real_process("waits to see that nothing is started behind the prompt")
    def test_rj20_hp_role_bg_is_ignored_an_undecided_judging_starts_nothing(self):                             # T-RJ-20
        self.start("t18h")
        self.retitle()
        self.scenario(commands={"hc get t18h": {"mode": "garbage"}, "hc ls": {"mode": "garbage"}, "herdr-app ls": {"exit": 1, "stderr": "closed"}})
        self.assertEqual(self.prompt(terminal="t18h", HP_ROLE_BG="1"), "")      # the switch was removed in M5.4: ignored
        before = len(self.calls())
        time.sleep(1.0)
        self.assertEqual(len(self.calls()), before)                       # nothing asks the tools again behind the prompt
        self.assertNotIn("pending", self.state("t18h"))
        self.assertGreater(self.state("t18h")["retry_after"], time.time())    # HK-RR-13 as always

    def test_rj09_a_missing_directory_is_undecided_nothing_is_guessed_and_the_role_comes_when_it_can_be_read(self):      # T-RJ-09
        self.start("t18h")
        self.retitle()
        before = self.state("t18h")
        shutil.rmtree(os.path.join(self.data, "state", "cache"), ignore_errors=True)
        self.scenario(commands={"herdr-task assistants": {"exit": 1, "stderr": "boom"}})      # the sandbox then writes no reach map
        self.assertEqual(self.prompt(terminal="t18h"), "")
        after = self.state("t18h")
        self.assertEqual((after["sha"], after["project"]), (before["sha"], before["project"]))
        self.assertGreater(after["retry_after"], time.time())
        self.assertNotIn("pending", after)
        self.assertEqual([c for c in self.calls() if c.startswith("herdr-task")], [])       # a hook never runs the tool
        self.scenario()
        self.due("t18h")
        self.assertIn("Apricot Two", self.added(self.prompt(terminal="t18h")))

    def test_rj09_a_withdrawal_is_undecided_too_when_the_directory_cannot_be_read(self):                          # T-RJ-09
        self.start("t18h")
        self.edit_projects(lambda d: d["projects"].pop("apricot"))
        before = self.state("t18h")
        shutil.rmtree(os.path.join(self.data, "state", "cache"), ignore_errors=True)
        self.scenario(commands={"herdr-task assistants": {"exit": 1, "stderr": "boom"}})      # no reach map: the Assistant would read as a tab with no role
        self.assertEqual(self.prompt(terminal="t18h"), "")                                    # no withdrawal on a guess
        after = self.state("t18h")
        self.assertEqual((after["sha"], after["project"]), (before["sha"], before["project"]))
        self.assertGreater(after["retry_after"], time.time())
        self.scenario()
        self.due("t18h")
        self.assertTrue(NONE_RE.search(self.added(self.prompt(terminal="t18h"))))

    @staticmethod
    def reopened(data):
        """The member apricot-site as a space that was closed and opened again since: only the window can say it is the same one."""
        dead, project = "sp" + "9" * 32, data["projects"]["apricot"]
        project.update(title="Apricot Two", members=[dead if m == SITE else m for m in project["members"]])
        data["names"][dead] = data["names"].pop(SITE)
        data["folders"] = {dead: "/Users/robin/Code/Acme Vendors/apricot-site"}

    @real_process("a fake herdr-app that outlives its limit")
    def test_rj22_a_call_that_timed_out_makes_the_judging_undecided_nothing_is_guessed(self):                    # T-RJ-22
        self.start("t18h")
        self.edit_projects(lambda d: self.reopened(d))
        before = self.state("t18h")
        shutil.rmtree(os.path.join(self.data, "state", "cache"), ignore_errors=True)
        self.scenario(delays={"herdr-app ls": 3.0})                  # only this tool is slow: without it a reopened space is not recognised, the member would read as an outsider
        self.assertEqual(self.prompt(terminal="t18h", HP_TIMEOUT="1"), "")
        after = self.state("t18h")
        self.assertEqual((after["sha"], after["project"]), (before["sha"], before["project"]))
        self.assertGreater(after["retry_after"], time.time())
        self.scenario()
        self.due("t18h")
        self.assertIn("Apricot Two", self.added(self.prompt(terminal="t18h")))

    def test_rj19_an_answer_of_the_wrong_shape_from_the_assistants_tool_is_an_external_error(self):                 # T-RJ-19
        from hp.adapter import Adapter, ExternalError
        script = os.path.join(self.home, "assistants-tool")
        with open(script, "w", encoding="utf-8") as f:
            f.write("#!/bin/sh\necho '{}'\n")
        os.chmod(script, 0o755)
        adapter = Adapter({"herdr-task": script}, use_cache=False)
        with self.assertRaises(ExternalError):
            adapter.assistants()


if __name__ == "__main__":
    unittest.main()
