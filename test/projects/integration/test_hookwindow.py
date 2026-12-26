"""The hooks and Herdr's window (WHO-24, HK-TO-5, HK-RR-15): which runs ask `herdr-app ls` at all, how often, and what a run says when the
window hangs, answers late, fails or is not there. The limits are tested by the calls that are made, not by the clock."""
import json
import os
import time
from unittest import mock

from hp import hooklimits, leads
from hp.adapter import Adapter, ExternalError
from hp.leadinbox import LeadInbox
from projects.integration.test_leadtab_news import NOON
from projects.integration.test_pretool import OTHER_PROJECT_ROW, hook_input as send_input, reason_of
from projects.integration.test_rolerefresh import RefreshCase
from projects.integration.test_userprompt import reason_of as dropped_reason, tag
from projects.support import fixtures
from projects.support.fixtures import AMBER, INFRA, MACHINE, SITE

LEAD, CHAT_LEAD = "t30a", "t30b"
DEAD = "sp" + "9" * 32                       # the id apricot-site had before it was closed and opened again
FOLDER = "/Users/robin/Code/Acme Vendors/"
SESSIONS = {                                 # sessions that are no lead's, as Herdr labels them
    "t31a": {"herdr.task": "k/A-1", "herdr.task.space": INFRA},                                             # a worker
    "t31b": {"herdr.task": "k/A-1", "herdr.role": "reviewer"},                                              # its reviewer
    "t31c": {"herdr.space": INFRA, "herdr.tab": "tb0a", "where": "apricot-infra / Notes"},                  # a tab of a member
    "t31d": {"herdr.space": "sp" + "7" * 32, "herdr.tab": "tb0b", "where": "elsewhere / Notes"},            # a tab outside every project
    "t31e": {"herdr.chat": "pa1", "where": "apricot-infra / Notes"},                                        # a session behind its chat
    "t31f": {"herdr.chat": "pa2", "herdr.role": "coordinator", "herdr.coordinator.space": INFRA,
             "herdr.coordinator.tab": "tb0c", "where": "apricot-infra / Infra Assistant"},                  # an Assistant behind its chat
    "t31g": {},                                                                                             # a program nobody labelled
}
LEADS = {
    LEAD: {"herdr.space": SITE, "herdr.tab": "tb0d", "where": "apricot-site / Coordinator"},
    CHAT_LEAD: {"herdr.chat": "pa3", "where": "apricot-site / Coordinator"},
}
DIGEST = '<hp-news project="apricot" from="2026-11-19T10:00:00Z" to="2026-11-19T10:02:00Z" count="1">\nx\n</hp-news>'
LIMIT = "0.2"                                # HP_TIMEOUT: a stand-in that hangs is cut soon
WINDOWS = {                                  # the window's ways not to answer, as scenario keys
    "hangs": {"delays": {"herdr-app ls": 60}},
    "answers too late": {"delays": {"herdr-app ls": 0.4}},
    "fails": {"commands": {"herdr-app ls": {"exit": 1, "stderr": "the window did not answer"}}},
    "is not there": {},                      # with HP_HERDR_APP at a path that does not exist
}


class WindowCase(RefreshCase):
    def setUp(self):
        super().setUp()
        self.put_projects("tab-lead")
        self.world()

    def world(self, window=None, **extra):
        terminals = {a: {"labels": l} for a, l in dict(SESSIONS, **LEADS).items()}
        terminals.update(extra.pop("terminals", {}))
        self.scenario(terminals=terminals, **dict(WINDOWS.get(window, {}), **extra))
        self.gone = {"HP_HERDR_APP": os.path.join(self.home, "no-such-herdr-app")} if window == "is not there" else {}

    def asked(self):
        return len([c for c in self.calls() if c.startswith("herdr-app ls")])

    def forget_calls(self):
        if os.path.exists(self.calls_path):
            os.remove(self.calls_path)

    def news(self):
        box = LeadInbox(os.path.join(self.news_dir, "lead-inbox"))
        box.append("apricot", DIGEST, NOON)
        return box

    def begin(self, terminal, **env):
        done = self.hook(terminal=terminal, HP_TIMEOUT=LIMIT, **dict(self.gone, **env))
        self.assertEqual(done.returncode, 0, done.stderr)
        return done.stdout

    def say(self, terminal, text="what is going on?", **env):
        return self.prompt(text, terminal=terminal, HP_TIMEOUT=LIMIT, **dict(self.gone, **env))

    def send(self, command, terminal, **env):
        done = self.run_wrapper("pre-tool-use", self.env(terminal, HP_TIMEOUT=LIMIT, **dict(self.gone, **env)), send_input(command))
        self.assertEqual(done.returncode, 0, done.stderr)
        return done.stdout


class NotAsked(WindowCase):
    def test_who24_the_start_and_the_prompts_of_a_session_that_is_no_leads_ask_the_window_nothing(self):       # T-HW-01
        self.news()                                                    # waiting for the lead: every session's prompt looks at it
        for terminal in SESSIONS:
            with self.subTest(terminal=terminal):
                self.forget_calls()
                self.begin(terminal)
                # the block of a member of a tab-led project says where the lead's space is now: the one thing here only the window knows
                self.assertEqual(self.asked(), 1 if terminal == "t31f" else 0, self.calls())
                self.forget_calls()
                self.say(terminal)
                self.assertEqual(self.asked(), 0, self.calls())

    def test_who24_a_member_of_an_assistant_led_project_starts_without_the_window(self):                         # T-HW-06
        self.put_projects("star")
        self.assertEqual([(p, r) for p, r, _ in self.roles(self.begin("t31f"))], [("apricot", "member")])
        self.assertEqual(self.asked(), 0, self.calls())

    def test_who24_they_get_what_they_got(self):                                                                 # T-HW-02
        for terminal in SESSIONS:
            with self.subTest(terminal=terminal):
                got = [(p, r) for p, r, _ in self.roles(self.begin(terminal))]
                self.assertEqual(got, [("apricot", "member")] if terminal == "t31f" else [])

    def test_who24_the_send_check_of_a_placed_session_asks_the_window_nothing(self):                              # T-HW-03
        for terminal in ("t31a", "t31c", "t31f", "t31g", LEAD):
            with self.subTest(terminal=terminal):
                self.forget_calls()
                self.send("herdr-task tell-assistant apricot-infra hi", terminal)
                self.assertEqual(self.asked(), 0, self.calls())

    def test_who24_a_lead_tab_with_its_place_on_its_labels_gets_its_news_without_the_window(self):                # T-HW-04
        box = self.news()
        self.assertEqual(self.added(self.say(LEAD, HP_ROLE_REFRESH="0")), DIGEST)
        self.assertEqual((self.asked(), box.pending_slugs()), (0, []))

    def test_who24_a_tab_name_with_the_separator_in_it_is_not_guessed(self):                                      # T-HW-05
        self.world(terminals={"t31h": {"labels": {"herdr.space": SITE, "herdr.tab": "tb0d", "where": "a / b / Coordinator"}}})
        self.begin("t31h")
        self.assertEqual(self.asked(), 1)


class MarkedLead(WindowCase):
    """The lead known by its mark (PJ-46), in the Assistant's tab: which session leads is on its labels and in one small file, never asked."""
    PLACES = {
        "placed": {"herdr.space": SITE, "herdr.tab": "tb0e", "where": "apricot-site / AP Site Assistant"},
        "no name on its labels": {"herdr.space": SITE, "herdr.tab": "tb0e"},
        "behind its chat": {"herdr.chat": "pa4", "where": "apricot-site / AP Site Assistant"},
    }

    def put(self, place, window=None, mark=True):
        self.world(window, terminals={LEAD: {"labels": {**self.PLACES[place], **({"herdr.lead": "apricot"} if mark else {})}}})
        self.reach_store()
        with open(os.path.join(self._tmp.name, "tasks-store", leads.FILE), "w", encoding="utf-8") as f:
            json.dump({"apricot": {"lead": SITE + "#Coordinator", "at": LEAD, "session": "s-1"}}, f)

    def test_who24_beside_the_assistant_it_gets_its_news_without_the_window(self):                                 # T-HW-07
        for place in ("placed", "no name on its labels"):
            with self.subTest(place=place):
                self.put(place)
                self.forget_calls()
                box = self.news()
                self.assertEqual(self.added(self.say(LEAD, HP_ROLE_REFRESH="0")), DIGEST)
                self.assertEqual((self.asked(), box.pending_slugs()), (0, []))

    def test_who24_beside_the_assistant_it_starts_as_the_lead_whatever_the_window_does(self):                      # T-HW-08
        for place in self.PLACES:
            for window in (None, *WINDOWS):
                with self.subTest(place=place, window=window):
                    self.put(place, window)
                    self.forget_calls()
                    self.assertEqual([(p, r) for p, r, _ in self.roles(self.begin(LEAD))], [("apricot", "lead")])
                    self.assertLessEqual(self.asked(), 1, self.calls())      # the members' ids as they are now (WHO-20), as for any lead

    def test_who24_without_the_mark_the_tab_it_was_picked_in_gives_nothing(self):                                  # T-HW-09
        self.put("placed", mark=False)
        self.world(terminals={"t30a": {"labels": LEADS[LEAD]}})                                     # a stranger in the old tab
        self.news()
        self.assertEqual((self.begin(LEAD), self.say(LEAD)), ("", ""))


class NoAnswer(WindowCase):
    """The same outcome for each way the window can fail; one question a run, whatever the run needs it for."""

    def each(self, check):
        for window in WINDOWS:
            with self.subTest(window=window):
                self.forget_calls()
                self.world(window)
                check()
                self.assertLessEqual(self.asked(), 1, self.calls())

    def role_of(self, stdout):
        return [(p, r) for p, r, _ in self.roles(stdout)]

    def test_hkto5_a_lead_tab_starts_with_its_block(self):                                                         # T-HW-10
        want = self.begin(LEAD)
        self.assertEqual(self.role_of(want), [("apricot", "lead")])
        self.each(lambda: self.assertEqual(self.begin(LEAD), want))

    def test_hkto5_a_lead_behind_its_chat_starts_with_its_block_and_gets_its_news(self):                           # T-HW-11
        self.each(lambda: self.assertEqual(self.role_of(self.begin(CHAT_LEAD)), [("apricot", "lead")]))

        def prompt():
            box = self.news()
            self.assertIn("hp-news", self.added(self.say(CHAT_LEAD)))
            self.assertEqual(box.pending_slugs(), [])
        self.each(prompt)

    def test_who24_nor_does_it_need_an_assistant_in_its_space(self):                                               # T-HW-16
        rows = [r for r in fixtures.ref("assistants.json") if r["space"] != SITE]
        for window in WINDOWS:
            with self.subTest(window=window):
                self.world(window, data={"assistants": rows})
                self.assertEqual(self.role_of(self.begin(CHAT_LEAD)), [("apricot", "lead")])
                box = self.news()
                self.assertIn("hp-news", self.added(self.say(CHAT_LEAD, HP_ROLE_REFRESH="0")))
                self.assertEqual(box.pending_slugs(), [])

    def test_who24_a_name_two_recorded_spaces_share_is_not_guessed(self):                                         # T-HW-17
        data = json.loads(fixtures.project_text("tab-lead"))
        data["names"][INFRA] = data["names"][SITE]
        self.put_projects(json.dumps(data), raw=True)
        self.world("fails", data={"assistants": []})
        self.assertEqual(self.begin(CHAT_LEAD), "")

    def test_hkto5_one_prompt_asks_once_for_the_message_the_news_and_the_role(self):                               # T-HW-12
        self.news()
        self.world("hangs")
        self.say(CHAT_LEAD, tag("t1cf", "apricot-infra"))
        self.assertEqual(self.asked(), 1, self.calls())

    def test_hkto5_a_send_is_judged_and_refused_as_with_the_window(self):                                          # T-HW-13
        rows = {"data": {"assistants": fixtures.ref("assistants.json") + [OTHER_PROJECT_ROW]}}
        said = lambda terminal: reason_of(self.send("herdr-task tell-assistant herdr-projects hi", terminal)).split("\n")[0]      # the list of whom it may write to is shorter without the window
        for terminal in ("t31a", "t31c", "t31f"):
            self.world(**rows)
            want = said(terminal)
            for window in WINDOWS:
                with self.subTest(terminal=terminal, window=window):
                    self.forget_calls()
                    self.world(window, **rows)
                    self.assertEqual(said(terminal), want)
                    self.assertLessEqual(self.asked(), 1)
        self.assertFalse(os.path.exists(os.path.join(self.data, "log", "unknown-caller.jsonl")))

    def test_hkto5_the_window_gets_its_own_short_limit_and_a_failure_is_not_asked_for_again(self):                 # T-HW-14
        self.assertLessEqual(hooklimits.WINDOW_S, 1.0)
        for given, limit in ((3, hooklimits.WINDOW_S), (0.5, 0.5)):
            adapter = Adapter({"herdr-app": "x"}, timeout=given, use_cache=False)
            adapter.window_timeout = hooklimits.WINDOW_S
            with mock.patch.object(adapter, "_json_call", side_effect=ExternalError("late", "timeout")) as call:
                for _ in range(3):
                    with self.assertRaises(ExternalError):
                        adapter.herdr_app_ls()
            self.assertEqual([c.args for c in call.call_args_list], [("herdr-app", ["ls"], limit)])

    def test_hkto5_a_command_that_is_no_hook_asks_every_time_with_its_own_limit(self):                             # T-HW-15
        adapter = Adapter({"herdr-app": "x"}, timeout=5, use_cache=False)
        with mock.patch.object(adapter, "_json_call", return_value={"spaces": []}) as call:
            adapter.herdr_app_ls()
            adapter.herdr_app_ls()
        self.assertEqual([c.args for c in call.call_args_list], [("herdr-app", ["ls"], None)] * 2)


class LookedAtAgain(WindowCase):
    """HK-RR-15: a lead's block built while the window did not answer may name a member's space by the id it had before it was reopened."""

    def setUp(self):
        super().setUp()
        data = json.loads(fixtures.project_text("tab-lead"))
        data["projects"]["apricot"]["members"] = [INFRA, DEAD]           # Amber was closed and opened again: the window has it as AMBER
        data["names"][DEAD] = data["names"].pop(AMBER)
        data["folders"] = {DEAD: next(s["folder"] for s in fixtures.ref("herdr-app-ls.json")["spaces"] if s["id"] == AMBER)}
        self.put_projects(json.dumps(data), raw=True)

    def test_hkrr15_the_ids_are_put_right_by_a_later_prompt(self):                                                 # T-HW-20
        for window in WINDOWS:
            with self.subTest(window=window):
                self.world(window)
                self.assertIn(DEAD, self.begin(LEAD))
                self.assertGreater(self.state(LEAD)["retry_after"], time.time())
                self.due(LEAD)
                self.assertEqual(self.say(LEAD), "")                     # still no answer: nothing new, and once more later
                self.assertGreater(self.state(LEAD)["retry_after"], time.time())
                self.world()
                self.assertEqual(self.say(LEAD), "")                     # not before a minute has passed
                self.due(LEAD)
                again = self.added(self.say(LEAD))
                self.assertIn(AMBER, again)
                self.assertNotIn(DEAD, again)
                self.assertNotIn("retry_after", self.state(LEAD))

    def test_hkrr15_a_block_built_with_the_window_is_not_looked_at_again(self):                                    # T-HW-21
        self.assertIn(AMBER, self.begin(LEAD))
        self.assertNotIn("retry_after", self.state(LEAD))

    def test_hkrr15_the_right_block_is_not_said_twice(self):                                                       # T-HW-22
        self.put_projects("tab-lead")
        self.world("hangs")
        self.begin(LEAD)
        self.world()
        self.due(LEAD)
        self.assertEqual(self.say(LEAD), "")
        self.assertNotIn("retry_after", self.state(LEAD))


class RenamedSpace(WindowCase):
    """HK-UP-4: the Assistants directory can be minutes old, so a name is held against a sender only after the window was asked."""

    def setUp(self):
        super().setUp()
        self.put_projects("star")
        self.app = fixtures.ref("herdr-app-ls.json")
        next(s for s in self.app["spaces"] if s["id"] == INFRA)["name"] = "infra-new"
        # an Assistant with no `where` label: its space's name comes from the directory, which still has the old one
        self.sender = {"t31i": {"labels": {"herdr.role": "coordinator", "herdr.space": INFRA, "herdr.tab": "tb0c"}}}

    def test_who24_a_space_renamed_since_the_directory_was_written_is_no_forgery(self):                            # T-HW-30
        self.world(terminals=self.sender, data={"herdr_app_ls": self.app})
        self.assertEqual(self.say("t1v", tag("t31i", "infra-new"), HP_ROLE_REFRESH="0"), "")
        self.assertEqual(self.asked(), 1)

    def test_who24_a_forged_name_is_still_dropped(self):                                                           # T-HW-31
        self.world(terminals=self.sender, data={"herdr_app_ls": self.app})
        reason = dropped_reason(self.say("t1v", tag("t31i", "herdr-projects"), HP_ROLE_REFRESH="0"))
        self.assertIn('belongs to "infra-new"', reason)
