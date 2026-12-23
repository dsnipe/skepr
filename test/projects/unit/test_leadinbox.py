"""HP-17: the durable inbox of digests for a tab lead (docs/projects/09a NEWS-20..NEWS-23)."""
import json
import os
import tempfile
import unittest
from datetime import datetime, timedelta, timezone

from hp import leadinbox, news

NOON = datetime(2026, 11, 19, 12, 0, 0, tzinfo=timezone.utc)


def digest(project="apricot", count=1, at=NOON, tag="hp-news", lines=1):
    stamp = at.strftime("%Y-%m-%dT%H:%M:%SZ")
    body = "\n".join('site: APS-%d ready "%s"' % (n, "T" * 40) for n in range(lines))
    return '<%s project="%s" from="%s" to="%s" count="%d">\n%s\n</%s>' % (tag, project, stamp, stamp, count, body, tag)


class LeadInboxTests(unittest.TestCase):
    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self._tmp.cleanup)
        self.dir = os.path.join(self._tmp.name, "lead-inbox")
        self.box = leadinbox.LeadInbox(self.dir)

    def test_news21_append_makes_a_file_per_project_and_keeps_order(self):                   # T-LT-100
        self.box.append("apricot", digest(count=1), NOON)
        self.box.append("apricot", digest(count=2, at=NOON + timedelta(minutes=3)), NOON + timedelta(minutes=3))
        self.assertEqual(sorted(os.listdir(self.dir)), [".lock-apricot", "apricot.json"])
        entries = self.box.load("apricot")
        self.assertEqual([e["id"] for e in entries], [1, 2])
        self.assertEqual(entries[0]["ts"], "2026-11-19T12:00:00Z")
        self.assertIn('count="2"', entries[1]["text"])
        self.assertEqual(self.box.pending_slugs(), ["apricot"])

    def test_news21_nothing_pending_in_an_empty_or_missing_directory(self):
        self.assertEqual(self.box.pending_slugs(), [])
        self.assertEqual(self.box.load("apricot"), [])

    def test_news21_a_broken_or_empty_file_is_no_data_and_does_not_stop_a_new_append(self):  # T-LT-101
        os.makedirs(self.dir)
        for text in ("", "{not json", "[]", json.dumps({"digests": "x"}), json.dumps({"digests": [{"id": "a"}]})):
            with open(os.path.join(self.dir, "apricot.json"), "w", encoding="utf-8") as f:
                f.write(text)
            self.assertEqual(self.box.load("apricot"), [], text)
            self.assertEqual(self.box.pending_slugs(), [], text)
            self.box.append("apricot", digest(), NOON)
            self.assertEqual(len(self.box.load("apricot")), 1, text)
            os.unlink(os.path.join(self.dir, "apricot.json"))

    def test_news22_take_gives_every_digest_in_order_and_mark_removes_exactly_those(self):    # T-LT-102
        self.box.append("apricot", digest(count=1), NOON)
        self.box.append("apricot", digest(count=2), NOON)
        taken = self.box.take("apricot")
        self.assertEqual(taken.ids, [1, 2])
        self.assertEqual(taken.text.count("<hp-news "), 2)
        self.assertLess(taken.text.index('count="1"'), taken.text.index('count="2"'))
        self.box.append("apricot", digest(count=3), NOON)          # arrives between the emission and the mark
        self.box.mark_delivered("apricot", taken.ids)
        self.assertEqual([e["id"] for e in self.box.load("apricot")], [3])
        self.assertEqual(self.box.pending_slugs(), ["apricot"])

    def test_news22_the_last_mark_leaves_nothing_pending(self):
        self.box.append("apricot", digest(), NOON)
        self.box.mark_delivered("apricot", self.box.take("apricot").ids)
        self.assertEqual(self.box.pending_slugs(), [])
        self.assertEqual(self.box.load("apricot"), [])

    def test_news22_a_take_without_digests_is_empty(self):
        taken = self.box.take("apricot")
        self.assertEqual((taken.text, taken.ids), ("", []))

    def test_news22_a_long_backlog_gives_the_newest_digests_and_says_how_many_were_left_out(self):   # T-LT-103
        for n in range(30):
            self.box.append("apricot", digest(count=n + 1, lines=20), NOON)
        taken = self.box.take("apricot")
        self.assertLessEqual(len(taken.text), leadinbox.MAX_INJECT_CHARS + 400)
        self.assertEqual(taken.ids, list(range(1, 31)))                         # all are consumed, shown or not
        self.assertIn('count="30"', taken.text)                                  # the newest is shown
        self.assertNotIn('count="1"', taken.text)
        left_out = int(taken.text.split(" older news digest")[0].rsplit("(", 1)[1])
        self.assertEqual(left_out + taken.text.count("<hp-news "), 30)

    def test_news21_the_file_is_trimmed_to_its_limit_oldest_first(self):
        for n in range(leadinbox.MAX_DIGESTS + 5):
            self.box.append("apricot", digest(count=n + 1), NOON)
        entries = self.box.load("apricot")
        self.assertEqual(len(entries), leadinbox.MAX_DIGESTS)
        self.assertEqual(entries[-1]["id"], leadinbox.MAX_DIGESTS + 5)

    def test_news23_health_counts_the_undelivered_and_names_the_age_of_the_oldest(self):      # T-LT-104
        self.box.append("apricot", digest(), NOON)
        self.box.append("apricot", digest(), NOON + timedelta(hours=2))
        report = self.box.health(["apricot", "other"], NOON + timedelta(hours=5))
        self.assertEqual(report["apricot"], {"count": 2, "oldest_age_s": 5 * 3600, "nudges": 0, "last_nudge_age_s": None})
        self.assertEqual(report["other"], {"count": 0, "oldest_age_s": None, "nudges": 0, "last_nudge_age_s": None})

    def test_news21_drop_removes_the_file(self):
        self.box.append("apricot", digest(), NOON)
        self.box.drop("apricot")
        self.box.drop("apricot")                                                    # twice is fine
        self.assertEqual(self.box.pending_slugs(), [])

    def test_news21_a_project_key_that_is_not_a_slug_is_refused(self):
        with self.assertRaises(ValueError):
            self.box.append("../x", digest(), NOON)

    def test_news21_digest_format_takes_the_tag(self):                                          # T-LT-105
        events = [{"key": "k", "ref": "APS-1", "member": "site", "word": "ready", "why": None, "title": "T",
                   "at": "2026-11-19T12:00:00Z"}]
        text = news.format_digest("apricot", events, NOON, tag="hp-news")
        self.assertTrue(text.startswith('<hp-news project="apricot" from="2026-11-19T12:00:00Z" to="2026-11-19T12:00:00Z" count="1">'))
        self.assertTrue(text.endswith("</hp-news>"))
        self.assertEqual(news.format_digest("apricot", events, NOON).splitlines()[0][:22], "<herdr-projects-news p")



class NudgeBookkeepingTests(unittest.TestCase):
    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self._tmp.cleanup)
        self.box = leadinbox.LeadInbox(os.path.join(self._tmp.name, "lead-inbox"))

    def test_news26_a_batch_with_no_nudge_reports_zero_and_the_age_of_the_oldest(self):      # T-NUDGE-20
        self.box.append("apricot", digest(), NOON)
        self.box.append("apricot", digest(), NOON + timedelta(minutes=2))
        state = self.box.nudge_state("apricot", NOON + timedelta(minutes=5))
        self.assertEqual(state, {"count": 2, "oldest_age_s": 300, "nudges": 0, "last_nudge_age_s": None})

    def test_news26_record_counts_and_keeps_the_time_of_the_last_one(self):                   # T-NUDGE-21
        self.box.append("apricot", digest(), NOON)
        self.box.record_nudge("apricot", NOON + timedelta(minutes=2))
        self.box.record_nudge("apricot", NOON + timedelta(minutes=13))
        state = self.box.nudge_state("apricot", NOON + timedelta(minutes=14))
        self.assertEqual((state["nudges"], state["last_nudge_age_s"]), (2, 60))

    def test_news26_a_new_digest_joins_the_batch_and_keeps_the_count(self):                   # T-NUDGE-22
        self.box.append("apricot", digest(), NOON)
        self.box.record_nudge("apricot", NOON)
        self.box.append("apricot", digest(), NOON + timedelta(minutes=1))
        self.assertEqual(self.box.nudge_state("apricot", NOON)["nudges"], 1)

    def test_news26_a_delivery_resets_the_count_even_when_a_newer_digest_stays(self):         # T-NUDGE-23
        self.box.append("apricot", digest(), NOON)
        self.box.record_nudge("apricot", NOON)
        self.box.append("apricot", digest(), NOON)
        self.box.mark_delivered("apricot", [1])
        state = self.box.nudge_state("apricot", NOON)
        self.assertEqual((state["count"], state["nudges"], state["last_nudge_age_s"]), (1, 0, None))
        self.box.mark_delivered("apricot", [2])
        self.assertEqual(self.box.pending_slugs(), [])
        self.assertEqual(self.box.nudge_state("apricot", NOON)["nudges"], 0)

    def test_news26_recording_with_nothing_pending_writes_no_file(self):                      # T-NUDGE-24
        self.box.record_nudge("apricot", NOON)
        self.assertEqual(self.box.pending_slugs(), [])
        self.assertFalse(os.path.exists(os.path.join(self.box.directory, "apricot.json")))

    def test_news26_an_old_file_without_the_key_and_a_damaged_key_read_as_no_nudge(self):    # T-NUDGE-25
        self.box.append("apricot", digest(), NOON)
        path = os.path.join(self.box.directory, "apricot.json")
        with open(path, encoding="utf-8") as f:
            data = json.load(f)
        for bad in ("x", {"count": "a", "last": "2026-11-19T12:00:00Z"}, {"count": 1, "last": 5}, {"count": 1, "last": "nope"},
                    {"count": -1, "last": "2026-11-19T12:00:00Z"}, {"count": True, "last": "2026-11-19T12:00:00Z"}):
            data["nudge"] = bad
            with open(path, "w", encoding="utf-8") as f:
                json.dump(data, f)
            self.assertEqual(self.box.nudge_state("apricot", NOON)["nudges"], 0, bad)
            self.assertEqual(len(self.box.load("apricot")), 1, bad)

    def test_news30_health_carries_the_nudge_numbers(self):                                    # T-NUDGE-26
        self.box.append("apricot", digest(), NOON)
        self.box.record_nudge("apricot", NOON)
        report = self.box.health(["apricot", "other"], NOON + timedelta(minutes=4))
        self.assertEqual(report["apricot"], {"count": 1, "oldest_age_s": 240, "nudges": 1, "last_nudge_age_s": 240})
        self.assertEqual(report["other"], {"count": 0, "oldest_age_s": None, "nudges": 0, "last_nudge_age_s": None})


if __name__ == "__main__":
    unittest.main()


class OfferTests(unittest.TestCase):
    """HP-29 (Q-44): a digest stays in the inbox until the hook that offered it has finished (NEWS-31, NEWS-32)."""

    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self._tmp.cleanup)
        self.box = leadinbox.LeadInbox(os.path.join(self._tmp.name, "lead-inbox"))

    def two(self):
        self.box.append("apricot", digest(count=1), NOON)
        self.box.append("apricot", digest(count=2), NOON)
        return self.box.take("apricot")

    def test_news31_offering_keeps_the_digests_pending_and_counts_the_offer(self):                # T-DL-01
        taken = self.two()
        self.assertEqual(self.box.offer("apricot", taken.ids), [])
        entries = self.box.load("apricot")
        self.assertEqual([(e["id"], e["offers"]) for e in entries], [(1, 1), (2, 1)])
        self.assertEqual(self.box.pending_slugs(), ["apricot"])

    def test_news31_a_first_take_is_plain_and_a_take_after_an_unconfirmed_offer_says_again(self):  # T-DL-02
        taken = self.two()
        self.assertNotIn("again", taken.text)
        self.box.offer("apricot", taken.ids)
        again = self.box.take("apricot")
        self.assertEqual(again.ids, [1, 2])
        self.assertEqual(again.text.count(leadinbox.AGAIN), 2)
        self.assertEqual(leadinbox.AGAIN, "(again: the last prompt may not have shown it)")
        self.assertIn('count="1"', again.text)

    def test_news31_a_digest_that_arrived_after_the_offer_is_plain(self):                          # T-DL-03
        taken = self.two()
        self.box.offer("apricot", taken.ids)
        self.box.append("apricot", digest(count=3), NOON)
        text = self.box.take("apricot").text
        self.assertEqual(text.count(leadinbox.AGAIN), 2)
        self.assertEqual([e.get("offers", 0) for e in self.box.load("apricot")], [1, 1, 0])
        self.assertNotIn(leadinbox.AGAIN, text.split('count="3"')[1])

    def test_news32_a_confirmation_removes_exactly_what_was_offered_and_keeps_a_late_digest(self):  # T-DL-04
        taken = self.two()
        self.box.offer("apricot", taken.ids)
        self.box.append("apricot", digest(count=3), NOON)             # arrives between the offer and the confirmation
        self.box.mark_delivered("apricot", taken.ids)
        self.assertEqual([e["id"] for e in self.box.load("apricot")], [3])
        self.assertNotIn("again", self.box.take("apricot").text)

    def test_news31_two_hooks_that_race_offer_twice_and_either_confirmation_clears_it(self):       # T-DL-05
        taken = self.two()
        self.box.offer("apricot", taken.ids)                           # hook A
        second = self.box.take("apricot")                              # hook B starts while A runs
        self.box.offer("apricot", second.ids)
        self.assertEqual([e["offers"] for e in self.box.load("apricot")], [2, 2])
        self.box.mark_delivered("apricot", taken.ids)                  # A finishes
        self.assertEqual(self.box.pending_slugs(), [])
        self.box.mark_delivered("apricot", second.ids)                 # B finishes later: nothing left, no error
        self.assertEqual(self.box.pending_slugs(), [])

    def test_news31_offering_an_id_that_is_gone_is_a_no_op(self):                                  # T-DL-06
        taken = self.two()
        self.box.mark_delivered("apricot", taken.ids)
        self.assertEqual(self.box.offer("apricot", taken.ids), [])
        self.assertEqual(self.box.pending_slugs(), [])
        self.assertFalse(os.path.exists(os.path.join(self.box.directory, "apricot.json")))

    def test_news31_a_digest_offered_three_times_is_not_offered_a_fourth_time_and_is_dropped(self):  # T-DL-07
        self.box.append("apricot", digest(count=1), NOON)
        for _ in range(leadinbox.MAX_OFFERS):
            taken = self.box.take("apricot")
            self.assertEqual(taken.ids, [1])
            self.box.offer("apricot", taken.ids)                       # ... and the hook was killed every time
        self.box.append("apricot", digest(count=2), NOON)
        taken = self.box.take("apricot")
        self.assertEqual(taken.ids, [2])                               # the exhausted one is not shown
        self.assertEqual(taken.dropped, [1])
        self.assertNotIn('count="1"', taken.text)
        self.assertEqual(self.box.offer("apricot", taken.ids), [1])    # and it goes when the next offer is made
        self.assertEqual([e["id"] for e in self.box.load("apricot")], [2])
        self.assertEqual(leadinbox.MAX_OFFERS, 3)

    def test_news31_offering_keeps_the_nudge_bookkeeping(self):                                    # T-DL-08
        taken = self.two()
        self.box.record_nudge("apricot", NOON)
        self.box.offer("apricot", taken.ids)
        self.assertEqual(self.box.nudge_state("apricot", NOON)["nudges"], 1)
        self.box.mark_delivered("apricot", taken.ids)
        self.assertEqual(self.box.pending_slugs(), [])

    def test_news31_a_damaged_offer_count_reads_as_zero(self):                                     # T-DL-09
        self.box.append("apricot", digest(), NOON)
        path = os.path.join(self.box.directory, "apricot.json")
        with open(path, encoding="utf-8") as f:
            data = json.load(f)
        for bad in ("x", -1, True, None, 1.5):
            data["digests"][0]["offers"] = bad
            with open(path, "w", encoding="utf-8") as f:
                json.dump(data, f)
            taken = self.box.take("apricot")
            self.assertEqual(taken.ids, [1], bad)
            self.assertNotIn(leadinbox.AGAIN, taken.text, bad)

    def test_news31_the_again_line_counts_against_the_size_limit(self):                            # T-DL-10
        for n in range(3):
            self.box.append("apricot", digest(count=n, lines=60), NOON)
        self.box.offer("apricot", self.box.take("apricot").ids)
        taken = self.box.take("apricot")
        body = taken.text.split("\n\n", 1)[1] if taken.text.startswith("(") and "older" in taken.text.split("\n")[0] else taken.text
        self.assertLessEqual(len(body), leadinbox.MAX_INJECT_CHARS)
