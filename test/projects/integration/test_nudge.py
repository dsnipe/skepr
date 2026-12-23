"""HP-18: the quiet nudge for an idle lead tab, through `hp news --once` against the fakes (docs/projects/09a 6.7, NEWS-26..NEWS-30).

Shepherdr's `herdr_task.news` is the stand-in of test/projects/support/fake_tasks (hp imports it, M5.5): nothing is ever typed into a real
terminal. The real `send_or_hold` on the fork's own seams is test_shepherdr_imports.py.
"""
import json
import os
from datetime import timedelta

from hp import nudge
from hp.leadinbox import LeadInbox
from projects.integration.test_leadtab_news import NOON, TabNewsCase
from projects.integration.test_news import t
from projects.integration.test_userprompt import hook_input
from projects.support import fixtures, scratch_tasks
from projects.support.fixtures import COORD, COORD2

MESSAGE = nudge.text(1)


def digest(project="apricot", count=1):
    return ('<hp-news project="%s" from="2026-11-19T11:00:00Z" to="2026-11-19T11:01:00Z" count="%d">\n'
            'apricot-site: APS-78 ready "CI: local PR check"\n</hp-news>' % (project, count))


class NudgeCase(TabNewsCase):
    mode = "sent"

    def setUp(self):
        super().setUp()
        self.status = {COORD: "done", COORD2: "done"}
        self.show()
        self.nudge_log = os.path.join(self.home, "nudge.log")

    def show(self):
        terminals = fixtures.lead_tab_scenario_terminals()
        for address, status in self.status.items():
            if address in terminals:
                terminals[address]["status"] = status
        self.sc["terminals"] = terminals
        self.write_scenario()

    def put(self, age_s=300, count=1):
        """`count` digests whose oldest is `age_s` seconds old at noon."""
        for n in range(count):
            self.box.append("apricot", digest(count=n + 1), NOON - timedelta(seconds=age_s) + timedelta(seconds=n))

    def tick(self, minutes=0, seconds=0, **env):
        env.setdefault("HP_FAKE_NUDGE", self.mode)
        return self.hp("news", "--once", HP_NOW=t(minutes, seconds), HP_FAKE_NUDGE_LOG=self.nudge_log, **env)

    def nudged(self):
        if not os.path.exists(self.nudge_log):
            return []
        with open(self.nudge_log, encoding="utf-8") as f:
            return [json.loads(line) for line in f.read().splitlines()]

    def state_of(self, minutes=0):
        return self.box.nudge_state("apricot", NOON + timedelta(minutes=minutes))


class WhenToNudge(NudgeCase):
    def test_news26_an_idle_tab_with_old_news_gets_exactly_one_plain_prompt(self):            # T-NUDGE-40
        self.put(age_s=300, count=2)
        done = self.tick()
        self.assertEqual(done.returncode, 0, done.stderr)
        self.assertIn("apricot: nudge sent", done.stdout)
        sent = self.nudged()
        self.assertEqual(len(sent), 1)
        self.assertEqual((sent[0]["address"], sent[0]["text"], sent[0]["how"]), (COORD, nudge.text(2), "news"))
        self.assertNotIn("<", sent[0]["text"])
        self.assertEqual(self.state_of()["nudges"], 1)
        self.assertEqual(len(self.box.load("apricot")), 2)          # the nudge delivers nothing itself: the hook does

    def test_news26_the_loop_types_nothing_itself(self):                                      # T-NUDGE-41
        self.put()
        self.tick()
        self.assertEqual([c for c in self.calls() if c.startswith(("hc send", "hc keys", "hc attach", "herdr-task tell-assistant"))], [])

    def test_news27_the_json_output_names_the_nudge(self):                                    # T-NUDGE-42
        self.put()
        done = self.hp("news", "--once", "--json", HP_NOW=t(0), HP_FAKE_NUDGE_LOG=self.nudge_log)
        self.assertEqual(json.loads(done.stdout)["projects"]["apricot"]["nudge"], "sent")

    def test_news27_inside_the_grace_period_nothing_happens_and_later_it_does(self):          # T-NUDGE-43
        self.put(age_s=60)
        done = self.tick()
        self.assertNotIn("nudge", done.stdout)
        self.assertEqual(self.nudged(), [])
        self.assertEqual(self.state_of()["nudges"], 0)
        self.assertEqual(self.tick(seconds=31).returncode, 0)
        self.assertEqual(len(self.nudged()), 1)

    def test_news27_a_burst_of_digests_is_one_nudge(self):                                    # T-NUDGE-44
        self.put(age_s=100, count=4)
        self.tick()
        self.tick(seconds=60)
        self.assertEqual(len(self.nudged()), 1)
        self.assertEqual(self.nudged()[0]["text"], nudge.text(4))

    def test_news27_a_working_or_blocked_tab_is_left_alone_until_it_is_idle(self):            # T-NUDGE-45
        self.put()
        for status in ("working", "blocked"):
            self.status[COORD] = self.status[COORD2] = status
            self.show()
            self.tick()
            self.assertEqual(self.nudged(), [], status)
            self.assertEqual(self.state_of()["nudges"], 0, status)
        self.status[COORD] = "idle"
        self.show()
        self.tick()
        self.assertEqual(len(self.nudged()), 1)

    def test_news27_with_two_terminals_the_idle_one_gets_it(self):                            # T-NUDGE-46
        self.scenario(data={"herdr_app_ls": fixtures.app_ls_fixture("lead-tab-two-terminals")}, terminals={
            COORD: dict(fixtures.lead_tab_scenario_terminals()[COORD], status="working"),
            COORD2: dict(fixtures.lead_tab_scenario_terminals()[COORD2], status="done")})
        self.put()
        self.tick()
        self.assertEqual([n["address"] for n in self.nudged()], [COORD2])

    def test_news27_nothing_waiting_costs_no_call_to_hc(self):                                # T-NUDGE-47
        self.tick()
        self.assertEqual([c for c in self.calls() if c.startswith("hc get")], [])
        self.assertEqual(self.nudged(), [])

    def test_news27_the_cooldown_and_the_limit_of_three_per_batch(self):                      # T-NUDGE-48
        self.put(age_s=300)
        outcomes = []
        for minutes in (0, 5, 9, 10, 11, 20, 21, 31, 60, 600):
            self.tick(minutes)
            outcomes.append(len(self.nudged()))
        # now: 0 -> 1st; +10 -> 2nd; +20 -> 3rd; never a 4th
        self.assertEqual(outcomes, [1, 1, 1, 2, 2, 3, 3, 3, 3, 3])
        self.assertEqual(self.state_of(600)["nudges"], 3)

    def test_news27_a_delivery_resets_the_counters_and_new_news_can_be_nudged_again(self):    # T-NUDGE-49
        self.put(age_s=300)
        for minutes in (0, 10, 20):
            self.tick(minutes)
        self.assertEqual(len(self.nudged()), 3)
        done = self.run_wrapper("user-prompt-submit", self.env(COORD), hook_input("hi"))
        self.assertEqual(done.returncode, 0, done.stderr)
        self.assertEqual(self.box.pending_slugs(), [])
        self.box.append("apricot", digest(), NOON + timedelta(minutes=29))        # a new batch, 2 min old at the next tick
        self.tick(31)
        self.assertEqual(len(self.nudged()), 4)
        self.assertEqual(self.state_of(31)["nudges"], 1)

    def test_news27_a_nudge_is_never_sent_for_a_digest_the_hook_already_took(self):           # T-NUDGE-50
        self.put()
        self.run_wrapper("user-prompt-submit", self.env(COORD), hook_input("hi"))
        self.tick()
        self.assertEqual(self.nudged(), [])


class WhoGetsNone(NudgeCase):
    def test_news29_policy_off_never_nudges(self):                                            # T-NUDGE-51
        data = fixtures.project_data("tab-lead")
        data["projects"]["apricot"]["policy"] = {"news_nudge": False}
        self.put_projects(json.dumps(data), raw=True)
        self.put()
        self.tick()
        self.assertEqual(self.nudged(), [])
        self.assertEqual(self.state_of()["nudges"], 0)

    def test_news29_policy_on_explicitly_nudges(self):
        data = fixtures.project_data("tab-lead")
        data["projects"]["apricot"]["policy"] = {"news_nudge": True}
        self.put_projects(json.dumps(data), raw=True)
        self.put()
        self.tick()
        self.assertEqual(len(self.nudged()), 1)

    def test_news29_a_bare_space_lead_keeps_tell_assistant_and_gets_no_nudge(self):           # T-NUDGE-52
        self.put_projects("star")
        self.put()
        self.tick()
        self.assertEqual(self.nudged(), [])
        self.assertEqual([c for c in self.calls() if c.startswith("hc get")], [])

    def test_news29_a_paused_project_gets_none_and_loses_its_inbox(self):                     # T-NUDGE-53
        self.put_projects("tab-lead-paused")
        self.put()
        self.tick()
        self.assertEqual(self.nudged(), [])

    def test_news29_the_add_on_switched_off_does_nothing(self):                               # T-NUDGE-54
        self.put()
        os.makedirs(os.path.join(self.home, ".config", "shepherdr"))
        with open(os.path.join(self.home, ".config", "shepherdr", "settings.json"), "w") as f:
            json.dump({"everywhere": {"off": ["projects"]}}, f)
        self.tick()
        self.assertEqual(self.nudged(), [])
        self.assertEqual(self.calls(), [])

    def test_news27_a_lead_tab_that_does_not_exist_gets_none(self):                           # T-NUDGE-55
        self.scenario(data={"herdr_app_ls": fixtures.app_ls_fixture("lead-tab-missing")}, terminals=self.sc["terminals"])
        self.put()
        self.tick()
        self.assertEqual(self.nudged(), [])
        self.assertEqual(self.state_of()["nudges"], 0)


class WhenShepherdrSaysNo(NudgeCase):

    def test_news28_held_while_the_person_types_counts_as_sent_and_is_not_repeated(self):     # T-NUDGE-60
        self.mode = "held"
        self.put()
        done = self.tick()
        self.assertIn("apricot: nudge held", done.stdout)
        self.assertEqual(len(self.nudged()), 1)                  # Shepherdr was asked once and keeps it itself
        self.assertEqual(self.state_of()["nudges"], 1)
        self.tick(minutes=2)
        self.assertEqual(len(self.nudged()), 1)
        self.assertIn("held by Shepherdr", self.log_text())

    def test_news28_a_refusal_is_a_failure_with_the_cooldown_and_no_retry_storm(self):        # T-NUDGE-61
        self.mode = "refused"
        self.put()
        done = self.tick()
        self.assertIn("apricot: nudge failed", done.stdout)
        self.assertEqual(done.returncode, 0)
        for minutes in (1, 2, 5):
            self.tick(minutes)
        self.assertEqual(len(self.nudged()), 1)
        self.assertEqual(self.state_of()["nudges"], 1)
        self.assertEqual(len(self.box.load("apricot")), 1)       # the news still waits for the next prompt
        self.assertIn("not sent", self.log_text())

    def test_news28_an_exception_inside_shepherdr_is_only_a_failed_nudge(self):               # T-NUDGE-62
        self.mode = "raise"
        self.put()
        done = self.tick()
        self.assertEqual(done.returncode, 0, done.stderr)
        self.assertIn("apricot: nudge failed", done.stdout)
        self.assertIn("boom", self.log_text())

    def test_news28_a_failed_nudge_does_not_hide_the_news_itself(self):                       # T-NUDGE-63
        self.mode = "raise"
        self.tick(-3)                                             # the baseline
        self.use_tasks("ready-added")
        done = self.tick()
        self.assertIn("apricot: sent 1", done.stdout)
        self.assertEqual(len(self.box.load("apricot")), 1)
        done = self.tick(3)                                       # three minutes later the nudge is due and fails
        self.assertIn("apricot: nudge failed", done.stdout)
        self.assertEqual(len(self.box.load("apricot")), 1)

    def scratch(self, **kw):
        return os.path.join(scratch_tasks.write(os.path.join(self.home, "scratch-tasks"), **kw))

    def test_news28_no_shepherdr_module_means_no_nudge_and_one_log_line(self):                # T-NUDGE-64
        self.put()
        done = self.tick(PYTHONPATH=self.scratch(news="raise ImportError('this Shepherdr has no news module')\n"))
        self.assertEqual(done.returncode, 0, done.stderr)
        self.assertIn("apricot: nudge failed", done.stdout)
        self.assertIn("cannot be imported", self.log_text())
        self.assertEqual(len(self.box.load("apricot")), 1)
        self.assertEqual(self.state_of()["nudges"], 1)

    def test_news28_a_module_that_cannot_be_loaded_is_the_same_failure(self):                 # T-NUDGE-65
        self.put()
        done = self.tick(PYTHONPATH=self.scratch(news="def typing(:\n"))
        self.assertIn("apricot: nudge failed", done.stdout)
        self.assertIn("cannot be imported", self.log_text())

    def test_news28_a_module_without_send_or_hold_is_the_same_failure(self):                  # T-NUDGE-66
        self.put()
        done = self.tick(PYTHONPATH=self.scratch(news="def typing(a, k=None, there=None):\n    return None\n"))
        self.assertIn("apricot: nudge failed", done.stdout)
        self.assertIn("send_or_hold", self.log_text())

    def test_news28_the_nudge_text_never_carries_an_assistant_tag(self):                      # T-NUDGE-67
        self.put()
        self.tick()
        text = self.nudged()[0]["text"]
        self.assertNotIn("herdr-assistant", text)
        self.assertFalse(text.startswith("<"))
