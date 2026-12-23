import json
import os
import tempfile
import unittest
from datetime import datetime, timezone

from hp.inbox import Inbox, parse_time

NOW = "2026-11-19T12:00:00Z"


class ParseTimeTests(unittest.TestCase):
    """The journal and HP_NOW use `...Z`; Python 3.9 and 3.10 reject it in fromisoformat (3.9+ is supported).

    On 3.11+ these tests also pass on the old code: the guard is the suite run under `/usr/bin/python3` (T-GEN-07)."""

    def test_gen_a_z_suffix_is_utc(self):
        self.assertEqual(parse_time("2026-11-19T12:00:00Z"), datetime(2026, 11, 19, 12, 0, tzinfo=timezone.utc))

    def test_gen_an_offset_and_a_naive_time_are_understood(self):
        self.assertEqual(parse_time("2026-11-19T14:00:00+02:00"), datetime(2026, 11, 19, 12, 0, tzinfo=timezone.utc))
        self.assertEqual(parse_time("2026-11-19T12:00:00"), datetime(2026, 11, 19, 12, 0, tzinfo=timezone.utc))


class JournalCase(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.dir = os.path.join(self.tmp.name, "inbox")
        os.makedirs(self.dir)

    def journal(self, terminal, *lines):
        with open(os.path.join(self.dir, terminal + ".jsonl"), "w", encoding="utf-8") as f:
            for line in lines:
                f.write((line if isinstance(line, str) else json.dumps(line)) + "\n")

    def entry(self, ts, frm="t1bn", space="sp1"):
        return {"ts": ts, "from_terminal": frm, "from_space": space, "to_terminal": "t1v"}

    def inbox(self, window=10800):
        return Inbox(self.dir, NOW, window)


class InboxTests(JournalCase):

    def test_alw23_message_inside_the_window_allows_a_reply(self):
        self.journal("t1v", self.entry("2026-11-19T09:00:01Z"))
        self.assertTrue(self.inbox().heard_from("t1v", ["t1bn"]))

    def test_alw23_message_outside_the_window_does_not(self):
        self.journal("t1v", self.entry("2026-11-19T08:59:59Z"))
        self.assertFalse(self.inbox().heard_from("t1v", ["t1bn"]))

    def test_alw23_only_the_named_sender_counts(self):
        self.journal("t1v", self.entry("2026-11-19T11:00:00Z", frm="t1fr"))
        self.assertFalse(self.inbox().heard_from("t1v", ["t1bn"]))
        self.assertTrue(self.inbox().heard_from("t1v", ["t1bn", "t1fr"]))

    def test_alw24_no_journal_or_unreadable_lines_mean_no_reply_right(self):
        self.assertFalse(self.inbox().heard_from("t1v", ["t1bn"]))
        self.journal("t1v", "not json", {"ts": "yesterday", "from_terminal": "t1bn"}, [1], self.entry("2026-11-19T11:00:00Z"))
        self.assertTrue(self.inbox().heard_from("t1v", ["t1bn"]))
        self.assertEqual(len(self.inbox().recent("t1v")), 1)

    def test_alw23_future_timestamps_are_ignored_and_window_zero_disables_replies(self):
        self.journal("t1v", self.entry("2026-11-20T00:00:00Z"))
        self.assertFalse(self.inbox().heard_from("t1v", ["t1bn"]))
        self.journal("t1v", self.entry("2026-11-19T11:59:59Z"))
        self.assertFalse(self.inbox(window=0).heard_from("t1v", ["t1bn"]))

    def test_recent_returns_entries_newest_first(self):
        self.journal("t1v", self.entry("2026-11-19T10:00:00Z", frm="t1a"), self.entry("2026-11-19T11:00:00Z", frm="t1b"))
        self.assertEqual([e["from_terminal"] for e in self.inbox().recent("t1v")], ["t1b", "t1a"])


class RecordTests(JournalCase):
    """The write side (HK-UP-9): atomic, 7 days, at most 500 lines."""

    def lines(self, terminal="t1v"):
        with open(os.path.join(self.dir, terminal + ".jsonl"), encoding="utf-8") as f:
            return f.read().splitlines()

    def test_up14_a_record_has_the_four_fields_and_is_read_back_by_rule_8(self):
        self.inbox().record("t1v", "t1bn", "m/sp1")
        self.assertEqual([json.loads(line) for line in self.lines()],
                         [{"ts": NOW, "from_terminal": "t1bn", "from_space": "m/sp1", "to_terminal": "t1v"}])
        self.assertTrue(self.inbox().heard_from("t1v", ["t1bn"]))

    def test_up14_a_sender_without_a_space_is_recorded_with_null(self):
        self.inbox().record("t1v", "t1bn", None)
        self.assertIsNone(json.loads(self.lines()[0])["from_space"])

    def test_up14_records_append_in_order(self):
        self.inbox().record("t1v", "t1a", None)
        self.inbox().record("t1v", "t1b", None)
        self.assertEqual([json.loads(x)["from_terminal"] for x in self.lines()], ["t1a", "t1b"])

    def test_up14_the_directory_is_created(self):
        inbox = Inbox(os.path.join(self.dir, "deeper", "inbox"), NOW, 10800)
        inbox.record("t1v", "t1bn", None)
        self.assertTrue(inbox.heard_from("t1v", ["t1bn"]))

    def test_up14_entries_older_than_seven_days_are_dropped_the_others_kept(self):
        self.journal("t1v", self.entry("2026-11-12T11:59:59Z", frm="old"), self.entry("2026-11-12T12:00:00Z", frm="edge"),
                     "half a line", self.entry("2026-11-19T11:00:00Z", frm="new"))
        self.inbox().record("t1v", "t1bn", None)
        self.assertEqual([json.loads(x)["from_terminal"] for x in self.lines()], ["edge", "new", "t1bn"])

    def test_up14_at_most_500_lines_the_newest_stay(self):
        self.journal("t1v", *[self.entry("2026-11-19T11:00:00Z", frm="t%d" % i) for i in range(600)])
        self.inbox().record("t1v", "last", None)
        kept = [json.loads(x)["from_terminal"] for x in self.lines()]
        self.assertEqual((len(kept), kept[0], kept[-1]), (500, "t101", "last"))

    def test_up14_no_temporary_file_is_left_behind(self):
        self.inbox().record("t1v", "t1bn", None)
        self.assertEqual(sorted(n for n in os.listdir(self.dir) if not n.startswith(".lock")), ["t1v.jsonl"])

    def test_up14_a_terminal_name_that_is_a_path_is_refused(self):
        for name in ("../x", "a/b", "", ".hidden"):
            with self.subTest(name=name), self.assertRaises(ValueError):
                self.inbox().record(name, "t1bn", None)

    def test_up14_a_write_error_raises_so_the_caller_can_log_it(self):
        with open(os.path.join(self.dir, "blocked"), "w") as f:
            f.write("a file where a directory should be")
        with self.assertRaises(OSError):
            Inbox(os.path.join(self.dir, "blocked", "inbox"), NOW, 10800).record("t1v", "t1bn", None)

    def test_up14_parallel_records_all_arrive(self):
        import threading
        threads = [threading.Thread(target=lambda i=i: self.inbox().record("t1v", "t%d" % i, None)) for i in range(12)]
        [t.start() for t in threads]
        [t.join() for t in threads]
        self.assertEqual(len(self.lines()), 12)


if __name__ == "__main__":
    unittest.main()
