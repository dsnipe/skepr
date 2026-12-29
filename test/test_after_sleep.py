"""SF-285: a turn the computer's sleep cut off is carried on after waking, and an empty prompt's placeholder is not
typed words (it held every retry and reply). Made-up logs, screens and clocks."""
import home_guard  # noqa: F401  (first: every test on a throwaway home, never the real one)
import datetime
import json
import os
import sys
import tempfile
import unittest
from unittest import mock

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "mods", "tasks", "bin"))

from herdr_task import activity, agents, ask, automations, news, provider, tick  # noqa: E402

SLEPT = "API Error: Your computer went to sleep mid-response. The response above may be incomplete."
MIN = 60_000
T0 = 1_800_000_000_000  # ms

# Claude Code 2.1.358's input box after a failed turn, as a terminal repaints it: the cursor (inverse) on the hint's
# first letter, the rest dim.
RULE = "\x1b[38;5;244m" + "─" * 40
HINT = f"{RULE}\r\n\x1b[39m❯\xa0\x1b[7mS\x1b[0;2mend a message to try again\x1b[0m\r\n{RULE}\r\n"


def said(text, at, uuid="u1", error=True):
    return {"type": "assistant", "uuid": uuid, "isApiErrorMessage": error, "error": "server_error",
            "timestamp": datetime.datetime.fromtimestamp(at / 1000, datetime.timezone.utc).isoformat(),
            "message": {"content": [{"type": "text", "text": text}]}}


def wrote(words):
    return {"type": "user", "message": {"content": words}}


class Case(unittest.TestCase):
    def setUp(self):
        d = tempfile.TemporaryDirectory()
        self.addCleanup(d.cleanup)
        self.dir, self.clock, self.sent = d.name, T0, []
        self.patch(activity, "NAPS", os.path.join(self.dir, ".naps.state"))
        for m in (tick, agents, automations):
            self.patch(m, "now", lambda: self.clock)
        self.patch(tick, "send", lambda a, text, **kw: self.sent.append(text) or True)
        self.patch(tick, "typing", lambda a, k=None: None)
        self.patch(tick, "keep_nudge", lambda row: None)
        self.awake = 1000.0  # s: the monotonic clock, which stops in sleep

    def patch(self, obj, name, value):
        p = mock.patch.object(obj, name, value)
        p.start()
        self.addCleanup(p.stop)

    def log(self, *lines):
        path = os.path.join(self.dir, "log.jsonl")
        with open(path, "w") as f:
            f.write("".join(json.dumps(x) + "\n" for x in lines))
        return path

    def run_for(self, ms):
        self.clock += ms
        self.awake += ms / 1000
        activity.note_naps(self.clock / 1000, self.awake)

    def sleep(self, ms):
        self.clock += ms
        activity.note_naps(self.clock / 1000, self.awake)

    def retry(self, row, log, status="error"):
        return tick.retry_one(row, {"address": "t1", "status": status, "labels": {}}, log, {"retries": []})


class CutBySleep(Case):
    def test_it_is_said_as_it_is_and_carried_on_a_minute_later(self):
        self.run_for(0)
        log = self.log(wrote("go"), said(SLEPT, T0))
        row = self.retry(None, log)
        self.assertEqual(row["reason"], "The computer went to sleep")
        self.assertEqual(agents.retry_line(row), "The computer went to sleep · retry in 1m")
        self.assertLessEqual(len(agents.retry_line(row)), agents.LINE_MAX)
        self.run_for(MIN)
        row = self.retry(row, log)
        self.assertEqual(self.sent, [provider.SLEPT_NUDGE])
        self.assertNotIn("due", row)

    def test_the_wait_counts_only_while_awake(self):
        self.run_for(0)
        log = self.log(wrote("go"), said("API Error: 529 Overloaded", T0))
        row = self.retry(None, log)
        row["due"] = self.clock + 8 * MIN
        self.run_for(MIN)
        self.sleep(120 * MIN)
        row = self.retry(row, log)
        self.assertEqual(self.sent, [])
        self.assertEqual(row["due"] - self.clock, 7 * MIN)
        row = self.retry(row, log)  # the same sleep is added once
        self.assertEqual(row["due"] - self.clock, 7 * MIN)
        self.run_for(7 * MIN)
        self.retry(row, log)
        self.assertEqual(len(self.sent), 1)

    def test_a_cut_slept_over_before_anyone_saw_it_is_not_old_news(self):
        self.run_for(0)
        log = self.log(wrote("go"), said(SLEPT, self.clock))
        self.sleep(600 * MIN)
        row = self.retry(None, log)
        self.assertNotIn("stale", row)
        self.assertEqual(row["due"] - self.clock, MIN)

    def test_one_that_old_and_awake_is_left_to_the_person(self):
        self.run_for(0)
        log = self.log(wrote("go"), said(SLEPT, self.clock))
        self.run_for(31 * MIN)
        self.assertTrue(self.retry(None, log)["stale"])

    def test_sleeping_again_and_again_spends_no_tries(self):
        nudge = wrote(provider.SLEPT_NUDGE)
        cuts = [x for i in range(8) for x in (said(SLEPT, T0, f"s{i}"), nudge)][:-1]
        log = self.log(wrote("go"), *cuts)
        self.assertEqual(provider.provider_cut(log)["tries"], 1)
        row = self.retry(None, log)
        self.assertNotIn("over", row)
        # A real provider error after them is its first try.
        log = self.log(wrote("go"), *cuts, nudge, said("API Error: 529 Overloaded", T0, "p1"))
        self.assertEqual(provider.provider_cut(log)["tries"], 1)

    def test_a_provider_error_keeps_its_count_past_a_sleep(self):
        said529 = lambda u: said("API Error: 529 Overloaded", T0, u)
        log = self.log(wrote("go"), said529("p1"), wrote(provider.nudge("Provider overloaded")), said(SLEPT, T0, "s1"),
                       wrote(provider.SLEPT_NUDGE), said529("p2"))
        self.assertEqual(provider.provider_cut(log)["tries"], 2)

    def test_neither_carry_on_message_is_the_person_writing(self):
        for words in (provider.SLEPT_NUDGE, provider.nudge("Rate limited")):
            self.assertIsNone(ask.wrote(wrote(words)))

    def test_a_time_already_past_is_never_in_1m(self):
        r = {"reason": "Provider server error", "due": self.clock - 33 * MIN}
        self.assertEqual(agents.retry_line(r), "Provider server error · retrying")


class SchedulerRound(Case):
    def test_it_records_the_sleep_before_it_counts_anything(self):
        """The scheduler may run first after a wake: it must not read a slept-over task as stalled or old news."""
        order = []
        self.patch(automations, "STORE", self.dir)
        self.patch(automations, "SEEN", os.path.join(self.dir, "seen.json"))
        self.patch(automations, "note_naps", lambda: order.append("naps"))
        self.patch(automations, "unfinished_pass", lambda report: None)
        self.patch(automations, "store_files", lambda: [])
        self.patch(automations, "feeds_for", lambda lists: {})
        for name in ("retry_pass", "archive_pass"):
            self.patch(automations, name, lambda report, n=name: order.append(n))
        automations.one_pass({})
        self.assertEqual(order[:2], ["naps", "retry_pass"])


class Placeholder(Case):
    def setUp(self):
        super().setUp()
        self.screen = HINT
        k = {"address": "t1", "state": "live", "labels": {}}
        self.patch(news, "screen_raw", lambda a: self.screen)
        self.patch(news, "hc_json", lambda *a, **kw: k)

    def test_the_hint_under_the_cursor_is_not_typed(self):
        self.assertEqual(news.typed_input(HINT), "")
        self.assertIsNone(news.typing("t1"))

    def test_typed_words_still_are(self):
        for line, typed in (("go on\x1b[7m \x1b[0m", "go on"), ("\x1b[7mg\x1b[0mo on", "go on"), ("\x1b[7mx\x1b[0m", "x"), ("S", "S")):
            self.assertEqual(news.typed_input(f"❯ {line}\r\n"), typed, line)

    def test_a_reply_to_a_stopped_agent_goes_at_once(self):
        went = []
        self.patch(news, "plain_send", lambda a, text, **kw: went.append(text) or True)
        self.assertEqual(news.send_or_hold("t1", "carry on"), "sent")
        self.assertEqual(went, ["carry on"])


class Stalled(Case):
    def test_time_asleep_is_not_the_tasks(self):
        def facts():
            return [{"id": 1, "state": "running", "status": "needs", "needs": None, "attention": None, "attention_head": None}]
        seen = {}
        stalled = lambda: "stalled" in [e for e, _ in automations.diff_events(facts(), seen)]
        self.run_for(0)
        self.assertFalse(stalled())
        self.assertFalse(stalled())
        self.sleep(120 * MIN)
        self.assertFalse(stalled())
        self.run_for(automations.STALL_MS)
        self.assertTrue(stalled())


if __name__ == "__main__":
    unittest.main()
