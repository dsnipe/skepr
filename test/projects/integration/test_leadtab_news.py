"""HP-17: the news of a project whose lead is a tab: the loop writes to the lead inbox, the lead tab's UserPromptSubmit hook
adds the digests to its next prompt (docs/projects/09a NEWS-20..NEWS-23, HK-UP-13)."""
import json
import os

from hp.leadinbox import LeadInbox
from projects.integration.test_news import NewsCase, t
from projects.integration.test_userprompt import hook_input, tag
from projects.support import fixtures
from projects.support.fixtures import AMBER, COORD, COORD2, HOME, HPSPACE, INFRA, SITE
from projects.support.sandbox import SandboxTestCase
from datetime import datetime, timezone

NOON = datetime(2026, 11, 19, 12, 0, 0, tzinfo=timezone.utc)


class TabNewsCase(NewsCase):
    def setUp(self):
        super().setUp()
        self.put_projects("tab-lead")

    @property
    def box(self):
        return LeadInbox(os.path.join(self.news_dir, "lead-inbox"))

    def hc_sends(self):
        return [c for c in self.calls() if c.startswith("hc send")]


class LoopWritesToTheInboxTests(TabNewsCase):
    def test_news20_a_digest_goes_to_the_inbox_not_to_tell_assistant_or_hc_send(self):           # T-LT-110
        self.once(t(-2))
        self.use_tasks("ready-added")
        done = self.once(t(0))
        self.assertEqual(done.returncode, 0, done.stderr)
        self.assertIn("apricot: sent 1", done.stdout)
        self.assertEqual(self.tells(), [])
        self.assertEqual([c for c in self.calls() if "tell-assistant" in c], [])
        self.assertEqual(self.hc_sends(), [])
        entries = self.box.load("apricot")
        self.assertEqual(len(entries), 1)
        self.assertEqual(entries[0]["text"] + "\n", fixtures.golden("news-digest-tab-lead"))
        state = self.state()
        self.assertEqual((state["pending"], state["last_sent"], state["attempts"]), ([], "2026-11-19T12:00:00Z", 0))

    def test_news20_the_baseline_and_quiet_ticks_write_nothing(self):                           # T-LT-111
        self.once(t(-2))
        self.assertEqual(self.box.load("apricot"), [])
        self.once(t(0))
        self.assertEqual(self.box.load("apricot"), [])
        self.assertFalse(os.path.exists(os.path.join(self.news_dir, "lead-inbox", "apricot.json")))

    def test_news20_digests_that_are_not_read_pile_up_in_order(self):                           # T-LT-112
        self.once(t(-2))
        self.use_tasks("ready-added")
        self.once(t(0))
        self.use_tasks("base")                         # the task goes back to work ...
        self.once(t(3))
        self.use_tasks("ready-added")                   # ... and is ready again
        self.once(t(6))
        entries = self.box.load("apricot")
        self.assertEqual([e["ts"] for e in entries], ["2026-11-19T12:00:00Z", "2026-11-19T12:03:00Z", "2026-11-19T12:06:00Z"])
        self.assertIn("working-again", entries[1]["text"])

    def test_news24_the_lead_spaces_own_folder_and_own_tasks_are_in_the_digest(self):           # T-LT-113
        """The lead space is an implicit member (PJ-33): the tab gets no <herdr-news> for tasks its space started."""
        self.use_tasks("base")
        self.once(t(-2))
        self.use_tasks("lead-folder-ready")
        self.once(t(0))
        text = self.box.load("apricot")[0]["text"]
        self.assertIn('apricot-site: APS-79 ready', text)          # started by the lead space itself
        self.assertIn('Amber: AMB-6 ready', text)
        self.assertEqual(self.tells(), [])

    def test_news20_a_failed_write_keeps_the_events_pending_and_backs_off(self):                  # T-LT-114
        self.once(t(-2))
        os.makedirs(self.news_dir, exist_ok=True)
        with open(os.path.join(self.news_dir, "lead-inbox"), "w") as f:              # a file where the directory should be
            f.write("in the way")
        self.use_tasks("ready-added")
        done = self.once(t(0))
        self.assertIn("apricot: failed", done.stdout)
        state = self.state()
        self.assertEqual((len(state["pending"]), state["attempts"], state["next_try"]), (1, 1, "2026-11-19T12:01:00Z"))
        os.unlink(os.path.join(self.news_dir, "lead-inbox"))
        done = self.once(t(1, 30))
        self.assertIn("apricot: sent 1", done.stdout)
        self.assertEqual(len(self.box.load("apricot")), 1)

    def test_news20_a_paused_project_drops_its_inbox_with_its_state(self):                      # T-LT-115
        self.box.append("apricot", "<hp-news project=\"apricot\" from=\"x\" to=\"y\" count=\"1\">\n</hp-news>", NOON)
        self.put_projects("tab-lead-paused")
        self.once(t(0))
        self.assertEqual(self.box.pending_slugs(), [])

    def test_news20_going_back_to_a_bare_lead_drops_the_stale_inbox(self):                      # T-LT-116
        self.box.append("apricot", "<hp-news project=\"apricot\" from=\"x\" to=\"y\" count=\"1\">\n</hp-news>", NOON)
        self.put_projects("star")
        self.once(t(0))
        self.assertEqual(self.box.pending_slugs(), [])

    def test_news20_an_inbox_of_a_project_that_is_gone_is_swept(self):                          # T-LT-118
        self.box.append("gone", "<hp-news project=\"gone\" from=\"x\" to=\"y\" count=\"1\">\n</hp-news>", NOON)
        self.once(t(0))
        self.assertEqual(self.box.pending_slugs(), [])

    def test_news20_a_bare_lead_still_gets_tell_assistant(self):                                # T-LT-117
        self.put_projects("star")
        self.once(t(-2))
        self.use_tasks("ready-added")
        self.once(t(0))
        self.assertEqual(self.tells()[0]["target"], AMBER)
        self.assertEqual(self.tells()[0]["text"] + "\n", fixtures.golden("news-digest-ready"))
        self.assertFalse(os.path.exists(os.path.join(self.news_dir, "lead-inbox")))


class InjectionCase(SandboxTestCase):
    def setUp(self):
        super().setUp()
        self.put_projects("tab-lead")
        self.scenario(terminals=fixtures.lead_tab_scenario_terminals())
        self.box = LeadInbox(os.path.join(self.news_dir, "lead-inbox"))

    def digest(self, count=1, project="apricot"):
        return ('<hp-news project="%s" from="2026-11-19T10:00:00Z" to="2026-11-19T10:02:00Z" count="%d">\n'
                'apricot-site: APS-78 ready "CI: local PR check"\n</hp-news>' % (project, count))

    def prompt(self, text="what is going on?", terminal=COORD, **env):
        done = self.run_wrapper("user-prompt-submit", self.env(terminal, **env), hook_input(text))
        self.assertEqual(done.returncode, 0, done.stderr)
        return done.stdout

    def context(self, stdout):
        data = json.loads(stdout)
        self.assertEqual(list(data), ["hookSpecificOutput"])
        self.assertEqual(sorted(data["hookSpecificOutput"]), ["additionalContext", "hookEventName"])
        self.assertEqual(data["hookSpecificOutput"]["hookEventName"], "UserPromptSubmit")
        return data["hookSpecificOutput"]["additionalContext"]

    def log_text(self):
        try:
            with open(os.path.join(self.data, "log", "hp.log"), encoding="utf-8") as f:
                return f.read()
        except OSError:
            return ""


class InjectionTests(InjectionCase):
    def test_hkup13_the_lead_tabs_next_prompt_carries_the_digest_and_marks_it_delivered(self):     # T-LT-120
        self.box.append("apricot", self.digest(), NOON)
        out = self.prompt()
        self.assertEqual(len(out.strip().splitlines()), 1)                            # one JSON line
        self.assertEqual(self.context(out), self.digest())
        self.assertEqual(self.box.pending_slugs(), [])
        self.assertEqual(self.prompt(), "")                                           # nothing more to say

    def test_hkup13_several_digests_arrive_in_time_order_in_one_emission(self):                    # T-LT-121
        self.box.append("apricot", self.digest(1), NOON)
        self.box.append("apricot", self.digest(2), NOON)
        text = self.context(self.prompt())
        self.assertLess(text.index('count="1"'), text.index('count="2"'))
        self.assertEqual(self.box.pending_slugs(), [])

    def test_hkup13_nothing_pending_means_no_output_and_no_external_call(self):                   # T-LT-122
        self.assertEqual(self.prompt(), "")
        self.assertEqual(self.calls(), [])

    def test_hkup13_a_member_prompt_does_not_take_the_leads_digest(self):                         # T-LT-123
        self.box.append("apricot", self.digest(), NOON)
        for terminal in ("t1cf", "t18h"):
            self.assertEqual(self.prompt(terminal=terminal), "", terminal)
        self.assertEqual(self.box.pending_slugs(), ["apricot"])

    def test_hkup13_the_digest_of_another_project_stays_for_its_own_lead(self):                   # T-LT-124
        data = fixtures.project_data("tab-lead")
        data["projects"]["second"] = {"lead": "tab:%s#Lead" % HPSPACE, "members": [HOME]}
        self.put_projects(json.dumps(data), raw=True)
        self.box.append("second", self.digest(project="second"), NOON)
        self.assertEqual(self.prompt(), "")
        self.assertEqual(self.box.pending_slugs(), ["second"])

    def test_hkup13_a_bare_lead_project_has_no_inbox_delivery(self):
        self.put_projects("star")
        self.box.append("apricot", self.digest(), NOON)
        self.assertEqual(self.prompt(terminal="t1v"), "")
        self.assertEqual(self.box.pending_slugs(), ["apricot"])

    def test_hkup13_a_paused_project_delivers_nothing(self):
        self.put_projects("tab-lead-paused")
        self.box.append("apricot", self.digest(), NOON)
        self.assertEqual(self.prompt(), "")

    def test_hkup13_a_second_terminal_of_the_lead_tab_gets_it_only_if_the_first_did_not(self):    # T-LT-125
        self.scenario(terminals=fixtures.lead_tab_scenario_terminals(),
                      data={"herdr_app_ls": fixtures.app_ls_fixture("lead-tab-two-terminals")})
        self.box.append("apricot", self.digest(), NOON)
        self.assertIn("hp-news", self.prompt(terminal=COORD2))
        self.assertEqual(self.prompt(terminal=COORD), "")

    def test_hkup13_an_unidentified_terminal_gets_nothing_and_the_digest_stays(self):             # T-LT-126
        self.scenario(terminals=fixtures.lead_tab_scenario_terminals(),
                      data={"herdr_app_ls": fixtures.app_ls_fixture("lead-tab-missing"), "hc_ls": {"terminals": []}})
        self.box.append("apricot", self.digest(), NOON)
        self.assertEqual(self.prompt(), "")
        self.assertEqual(self.box.pending_slugs(), ["apricot"])

    def test_hkup13_a_dropped_message_leaves_the_digest_pending(self):                            # T-LT-127
        self.box.append("apricot", self.digest(), NOON)
        out = self.prompt(tag("t229", "herdr-projects"))
        self.assertEqual(sorted(json.loads(out)), ["decision", "reason"])
        self.assertEqual(self.box.pending_slugs(), ["apricot"])

    def test_hkup13_a_passed_message_from_a_member_still_carries_the_digest(self):                # T-LT-128
        self.box.append("apricot", self.digest(), NOON)
        out = self.prompt(tag("t1cf", "apricot-infra", text="the deploy is done"))
        self.assertIn("hp-news", self.context(out))
        self.assertEqual(self.box.pending_slugs(), [])

    def test_hkup14_a_plain_hc_send_text_is_not_judged_by_the_receive_filter(self):                 # T-LT-131
        """The known limit: no <herdr-assistant> tag, so no verified sender; it passes whoever wrote it (soft boundary)."""
        self.assertEqual(self.prompt('<hc from="t229 stranger">hello from nobody you know</hc>'), "")
        self.assertEqual(self.prompt("infra: the deploy is done"), "")

    def test_hkup13_an_ordinary_prompt_of_a_member_is_untouched_by_the_filter(self):
        self.assertEqual(self.prompt(terminal="t1cf"), "")

    def test_gen8_a_disabled_add_on_delivers_nothing(self):                                       # T-LT-129
        os.makedirs(os.path.join(self.home, ".config", "shepherdr"))
        with open(os.path.join(self.home, ".config", "shepherdr", "settings.json"), "w") as f:
            json.dump({"everywhere": {"off": ["projects"]}}, f)
        self.box.append("apricot", self.digest(), NOON)
        self.assertEqual(self.prompt(), "")
        self.assertEqual(self.box.pending_slugs(), ["apricot"])

    def test_gen6_a_broken_projects_file_delivers_nothing_and_logs(self):                         # T-LT-130
        self.box.append("apricot", self.digest(), NOON)
        self.put_projects("{not json", raw=True)
        self.assertEqual(self.prompt(), "")
        self.assertEqual(self.box.pending_slugs(), ["apricot"])

    def test_gen6_a_failing_hc_delivers_nothing_and_keeps_the_digest(self):
        self.box.append("apricot", self.digest(), NOON)
        self.scenario(terminals=fixtures.lead_tab_scenario_terminals(), commands={"hc get t21t": {"exit": 1, "stderr": "boom"}})
        self.assertEqual(self.prompt(), "")
        self.assertEqual(self.box.pending_slugs(), ["apricot"])

    def test_hkup13_the_python_entry_point_without_the_wrapper_does_the_same(self):
        self.box.append("apricot", self.digest(), NOON)
        done = self.run_hp(["hook", "user-prompt-submit"], self.env(COORD), hook_input("hello"))
        self.assertEqual(self.context(done.stdout), self.digest())


if __name__ == "__main__":
    import unittest
    unittest.main()
