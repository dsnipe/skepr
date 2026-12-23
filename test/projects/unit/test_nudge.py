"""HP-18: the quiet nudge for an idle lead tab, the pure decision and the call of Shepherdr's own delivery
(docs/projects/09a 6.7, NEWS-26..NEWS-30)."""
import itertools
import os
import threading
import types
import unittest
from unittest import mock

from hp import nudge

BASE = dict(lead_is_tab=True, active=True, switched_off=False, policy_on=True, count=2, oldest_age_s=300, nudges=0,
            last_nudge_age_s=None, terminals=lambda: [("t21t", "done")])


def decide(**change):
    args = dict(BASE)
    args.update(change)
    return nudge.decide(**args)


class DecideTable(unittest.TestCase):
    def test_news27_the_plain_case_sends_to_the_idle_terminal(self):                         # T-NUDGE-01
        d = decide()
        self.assertEqual((d.send, d.reason, d.address), (True, "send", "t21t"))

    def test_news27_the_table(self):                                                          # T-NUDGE-02
        rows = [
            ("a bare-space lead never gets one", dict(lead_is_tab=False), "not-a-tab-lead"),
            ("a paused project", dict(active=False), "paused"),
            ("the add-on is off", dict(switched_off=True), "add-on-off"),
            ("policy off", dict(policy_on=False), "policy-off"),
            ("nothing waits", dict(count=0, oldest_age_s=None), "nothing-waiting"),
            ("inside the grace period", dict(oldest_age_s=89), "grace"),
            ("exactly the grace period", dict(oldest_age_s=90), "send"),
            ("three nudges already", dict(nudges=3, last_nudge_age_s=4000), "limit"),
            ("two nudges, a third is allowed", dict(nudges=2, last_nudge_age_s=601), "send"),
            ("inside the cooldown", dict(nudges=1, last_nudge_age_s=599), "cooldown"),
            ("exactly the cooldown", dict(nudges=1, last_nudge_age_s=600), "send"),
            ("no terminal", dict(terminals=lambda: []), "no-terminal"),
            ("the session is working", dict(terminals=lambda: [("t21t", "working")]), "not-idle"),
            ("blocked on a question card", dict(terminals=lambda: [("t21t", "blocked")]), "not-idle"),
            ("no status at all", dict(terminals=lambda: [("t21t", None)]), "not-idle"),
            ("idle counts like done", dict(terminals=lambda: [("t21t", "idle")]), "send"),
        ]
        for name, change, reason in rows:
            d = decide(**change)
            self.assertEqual(d.reason, reason, name)
            self.assertEqual(d.send, reason == "send", name)

    def test_news27_with_two_terminals_the_idle_one_is_chosen(self):                         # T-NUDGE-03
        d = decide(terminals=lambda: [("t21t", "working"), ("t21u", "done")])
        self.assertEqual((d.send, d.address), (True, "t21u"))

    def test_news27_the_terminals_are_asked_only_when_everything_else_allows_a_nudge(self):  # T-NUDGE-04
        asked = []

        def terminals():
            asked.append(1)
            return [("t21t", "done")]
        for change in (dict(lead_is_tab=False), dict(active=False), dict(switched_off=True), dict(policy_on=False),
                       dict(count=0, oldest_age_s=None), dict(oldest_age_s=10), dict(nudges=3), dict(nudges=1, last_nudge_age_s=5)):
            decide(terminals=terminals, **change)
        self.assertEqual(asked, [])
        decide(terminals=terminals)
        self.assertEqual(asked, [1])

    def test_news27_off_switches_win_over_everything_else(self):                              # T-NUDGE-05
        for off in itertools.product((True, False), repeat=2):
            d = decide(switched_off=off[0], policy_on=not off[1])
            self.assertEqual(d.send, not any(off))


class TextAndStatus(unittest.TestCase):
    def test_news26_the_text_is_one_short_plain_english_line_with_the_number(self):          # T-NUDGE-06
        message = nudge.text(3)
        self.assertEqual(message, "hp: project news is waiting (3). Read it, and tell me only what changes the plan.")
        self.assertNotIn("\n", message)
        self.assertNotIn("<", message)
        self.assertLess(len(message), 120)
        message.encode("ascii")

    def test_news27_status_word_reads_a_string_or_an_object(self):                           # T-NUDGE-07
        self.assertEqual(nudge.status_word({"status": "done"}), "done")
        self.assertEqual(nudge.status_word({"status": {"state": "working"}}), "working")
        for odd in ({}, None, {"status": None}, {"status": 3}, {"status": {"state": 3}}):
            self.assertIsNone(nudge.status_word(odd))


class PromptSaysSo(unittest.TestCase):
    def test_news26_the_lead_tab_prompt_names_the_nudge_so_the_lead_does_not_take_it_for_the_person(self):    # T-NUDGE-08
        from projects.support import fixtures
        with open(os.path.join(fixtures.MOD, "prompts", "lead-tab.md"), encoding="utf-8") as f:
            prompt = f.read()
        self.assertIn(nudge.TEXT.split("{count}")[0] + "N)", prompt)           # the text up to the number is the one the prompt quotes
        self.assertIn("not the person", prompt)


class Sending(unittest.TestCase):
    """`nudge.send` imports `herdr_task.news` (the sibling mod's, M5.5) and calls `send_or_hold`; `tasks_module` is the one name it reaches it by."""

    def news(self, send_or_hold):
        return mock.patch.object(nudge, "tasks_module", lambda name: types.SimpleNamespace(send_or_hold=send_or_hold) if name == "news" else None)

    def test_news28_the_call_is_send_or_hold_with_the_news_way(self):                        # T-NUDGE-10
        seen = []
        with self.news(lambda *a: seen.append(a) or "sent"):
            self.assertEqual(nudge.send("t21t", "hello"), "sent")
        self.assertEqual(seen, [("t21t", "hello", "news")])

    def test_news28_send_returns_held_when_shepherdr_holds_the_message(self):               # T-NUDGE-11
        with self.news(lambda *a: "held"):
            self.assertEqual(nudge.send("t21t", "x"), "held")

    def test_news28_a_refusal_or_an_exception_is_unavailable(self):                          # T-NUDGE-12
        def boom(*a):
            raise RuntimeError("boom")
        for answer in (lambda *a: None, boom):
            with self.news(answer), self.assertRaises(nudge.Unavailable):
                nudge.send("t21t", "x")

    def test_news28_a_hung_call_gives_up_after_its_timeout(self):                            # T-NUDGE-13
        with self.news(lambda *a: threading.Event().wait(30)), self.assertRaises(nudge.Unavailable):
            nudge.send("t21t", "x", timeout=0.2)

    def test_news28_a_module_that_cannot_be_imported_or_has_no_send_or_hold_is_unavailable(self):    # T-NUDGE-14
        def missing(name):
            raise ImportError("No module named 'herdr_task'")
        with mock.patch.object(nudge, "tasks_module", missing), self.assertRaises(nudge.Unavailable) as caught:
            nudge.send("t21t", "x")
        self.assertIn("cannot be imported", str(caught.exception))
        with mock.patch.object(nudge, "tasks_module", lambda name: types.SimpleNamespace()), self.assertRaises(nudge.Unavailable) as caught:
            nudge.send("t21t", "x")
        self.assertIn("send_or_hold", str(caught.exception))


if __name__ == "__main__":
    unittest.main()
