"""HP-40 (NEWS-33): the news loop's memory of "this recorded space was reopened as that one, for N ticks" (DATA/state/identity.json): pure
decision, tolerant reading, atomic and bounded writing."""
import json
import os
import tempfile
import unittest
from datetime import datetime, timedelta, timezone

from hp import identstate

NOON = datetime(2026, 11, 19, 12, 0, 0, tzinfo=timezone.utc)


def at(seconds):
    return NOON + timedelta(seconds=seconds)


class Settle(unittest.TestCase):
    def test_news33_the_first_sighting_is_not_enough(self):                                                  # T-IS-01
        entry, go = identstate.settle(None, "m/sp2", at(0), 60)
        self.assertEqual((entry["live"], entry["ticks"], go), ("m/sp2", 1, False))

    def test_news33_the_same_match_on_the_next_tick_an_interval_later_goes(self):                            # T-IS-02
        entry, _ = identstate.settle(None, "m/sp2", at(0), 60)
        entry, go = identstate.settle(entry, "m/sp2", at(60), 60)
        self.assertEqual((entry["ticks"], go), (2, True))

    def test_news33_two_runs_at_once_are_one_tick_in_time(self):                                              # T-IS-03
        entry, _ = identstate.settle(None, "m/sp2", at(0), 60)
        _entry, go = identstate.settle(entry, "m/sp2", at(1), 60)
        self.assertFalse(go)

    def test_news33_a_tick_a_little_early_still_counts(self):                                                  # T-IS-04
        entry, _ = identstate.settle(None, "m/sp2", at(0), 60)
        _entry, go = identstate.settle(entry, "m/sp2", at(55), 60)
        self.assertTrue(go)

    def test_news33_another_live_space_starts_again(self):                                                    # T-IS-05
        entry, _ = identstate.settle(None, "m/sp2", at(0), 60)
        entry, go = identstate.settle(entry, "m/sp3", at(60), 60)
        self.assertEqual((entry["live"], entry["ticks"], go), ("m/sp3", 1, False))

    def test_news33_the_count_is_bounded(self):                                                              # T-IS-06
        entry = {"live": "m/sp2", "first": identstate.stamp(at(0)), "ticks": 10 ** 9}
        entry, go = identstate.settle(entry, "m/sp2", at(3600), 60)
        self.assertLessEqual(entry["ticks"], identstate.MAX_TICKS)
        self.assertTrue(go)

    def test_news33_a_clock_set_back_starts_again(self):                                                      # T-IS-07
        entry, _ = identstate.settle(None, "m/sp2", at(100), 60)
        entry, go = identstate.settle(entry, "m/sp2", at(0), 60)
        self.assertEqual((entry["ticks"], go), (1, False))


class Store(unittest.TestCase):
    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self._tmp.cleanup)
        self.path = os.path.join(self._tmp.name, "state", "identity.json")
        self.logged = []
        self.store = identstate.Store(self.path, self.logged.append)

    def test_news33_a_missing_file_is_empty(self):                                                            # T-IS-10
        self.assertEqual(self.store.read(), {"settle": {}, "said": {}})

    def test_news33_a_broken_or_wrongly_shaped_file_is_empty_and_logged_once(self):                          # T-IS-11
        os.makedirs(os.path.dirname(self.path))
        for text in ("{{{", "[]", json.dumps({"settle": [], "said": {}}), json.dumps({"settle": {"a": {"live": 1}}, "said": {}})):
            with open(self.path, "w", encoding="utf-8") as f:
                f.write(text)
            self.assertEqual(self.store.read(), {"settle": {}, "said": {}}, text)
        self.assertTrue(self.logged)

    def test_news33_a_written_file_reads_back_and_is_atomic(self):                                            # T-IS-12
        data = {"settle": {"m/sp1": {"live": "m/sp2", "first": identstate.stamp(at(0)), "ticks": 2}}, "said": {"shop": "closed"}}
        self.store.write(data)
        self.assertEqual(self.store.read(), data)
        self.assertEqual(os.listdir(os.path.dirname(self.path)), ["identity.json"])

    def test_news33_the_file_is_bounded(self):                                                                # T-IS-13
        many = {"m/sp%d" % i: {"live": "m/sp", "first": identstate.stamp(at(0)), "ticks": 1} for i in range(identstate.MAX_ENTRIES + 50)}
        self.store.write({"settle": many, "said": {"s%d" % i: "closed" for i in range(identstate.MAX_ENTRIES + 50)}})
        data = self.store.read()
        self.assertLessEqual(len(data["settle"]), identstate.MAX_ENTRIES)
        self.assertLessEqual(len(data["said"]), identstate.MAX_ENTRIES)

    def test_news33_a_write_that_fails_is_logged_and_never_raised(self):                                      # T-IS-14
        os.makedirs(os.path.dirname(self.path))
        os.chmod(os.path.dirname(self.path), 0o500)
        self.addCleanup(os.chmod, os.path.dirname(self.path), 0o700)
        if os.access(os.path.dirname(self.path), os.W_OK):
            self.skipTest("the directory stays writable (running as root)")
        self.assertFalse(self.store.write({"settle": {}, "said": {}}))
        self.assertTrue(self.logged)
