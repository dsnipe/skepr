"""The news loop's logic without processes (docs/projects/09a section 6): T-NEWS-01..13, 19 at unit level.

Everything runs on a fake clock and a fake sender; the on-disk state is real (a temporary directory).
"""
import copy
import json
import os
import tempfile
import unittest
from datetime import datetime, timedelta, timezone

from hp import news
from projects.support import fixtures
from projects.support.fixtures import AMBER, SITE

SITE_F = "/Users/robin/Code/Acme Vendors/apricot-site"
INFRA_F = "/Users/robin/Code/Acme Vendors/apricot-infra"
LEAD_F = "/Users/robin/Code/Acme Vendors/Amber"
FOLDERS = {SITE_F: "apricot-site", INFRA_F: "apricot-infra"}
T0 = datetime(2026, 11, 19, 12, 0, 0, tzinfo=timezone.utc)


def at(seconds):
    return T0 + timedelta(seconds=seconds)


def stamp(seconds):
    return at(seconds).strftime("%Y-%m-%dT%H:%M:%SZ")


def listing(name="base", **changes):
    """A fixture listing with `{ref: status}` changes applied (status None removes the task)."""
    data = copy.deepcopy(fixtures.task_listing(name))
    for folder in data:
        folder["tasks"] = [t for t in folder["tasks"] if changes.get(t["ref"], t["status"]) is not None]
        for t in folder["tasks"]:
            t["status"] = changes.get(t["ref"], t["status"])
    return data


def add_task(data, folder, ref, status, title="A task", space=SITE, why=None):
    for f in data:
        if f["folder"] == folder:
            f["tasks"].append({"id": len(f["tasks"]) + 100, "ref": ref, "title": title, "status": status,
                               "space": space, "why": why})
    return data


class Sender:
    def __init__(self):
        self.texts, self.failures, self.held = [], [], 0

    def __call__(self, text):
        self.texts.append(text)
        if self.failures:
            raise news.SendFailed(self.failures.pop(0))
        if self.held:
            self.held -= 1
            return True         # Shepherdr accepted the digest and holds it (O-11)


class NewsCase(unittest.TestCase):
    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self._tmp.cleanup)
        self.dir = os.path.join(self._tmp.name, "news")
        self.logs = []
        self.store = news.Store(self.dir, self.logs.append)
        self.send = Sender()

    def tick(self, data, seconds=0, send=None, folders=None, gap=120):
        return news.tick_project("apricot", self.store, data, FOLDERS if folders is None else folders, AMBER,
                                 send or self.send, at(seconds), gap, self.logs.append)

    def state(self):
        return self.store.load("apricot")

    def baseline(self, name="base"):
        self.assertEqual(self.tick(listing(name), -600).kind, "baseline")


class EventTable(unittest.TestCase):
    def test_transitions(self):
        """T-NEWS-04: which (old, new) pairs are events and what they are called (NEWS-3)."""
        for new, word in (("ready", "ready"), ("needs", "needs-you"), ("done", "done"), ("failed", "failed"),
                          ("stalled", "stalled")):
            self.assertEqual(news.event_word("working", new), word, new)
        for new in ("working", "queued", "merging", "todo"):
            self.assertIsNone(news.event_word("queued", new), new)
        self.assertEqual(news.event_word("ready", "working"), "working-again")
        self.assertIsNone(news.event_word("needs", "working"))
        self.assertIsNone(news.event_word("ready", "ready"))
        self.assertIsNone(news.event_word("ready", "merging"))

    def test_new_task(self):
        """A new task is an event in every status but todo (NEWS-3); its word is the status."""
        self.assertIsNone(news.event_word(None, "todo"))
        self.assertEqual(news.event_word(None, "working"), "working")
        self.assertEqual(news.event_word(None, "needs"), "needs-you")
        self.assertEqual(news.event_word(None, "done"), "done")


class CurrentTasks(unittest.TestCase):
    def tasks(self, data, folders=None, lead=AMBER):
        return news.current_tasks(data, FOLDERS if folders is None else folders, lead, lambda m: None)

    def test_rows_of_member_folders_only(self):
        """NEWS-1/NEWS-4: only the members' folders; the lead's own folder is not looked at."""
        got = self.tasks(listing())
        self.assertEqual(sorted(got), [INFRA_F, SITE_F])
        self.assertEqual(got[SITE_F][SITE_F + "#APS-78"],
                         {"ref": "APS-78", "status": "working", "why": None, "title": "CI: local PR check"})

    def test_order_does_not_matter(self):
        """T-NEWS-05 (NEWS-2)."""
        self.assertEqual(self.tasks(listing()), self.tasks(listing("reordered")))

    def test_starting_space(self):
        """T-NEWS-19 (NEWS-19): a task the lead started is skipped, all others stay."""
        refs = lambda name: sorted(r["ref"] for r in self.tasks(listing(name))[SITE_F].values())
        self.assertNotIn("APS-80", refs("lead-started"))
        for name in ("foreign-started", "empty-space", "member-started"):
            self.assertIn("APS-80", refs(name), name)

    def test_garbage_is_isolated(self):
        """NEWS-11: a broken folder object or task row is skipped (logged); the rest stays."""
        data = listing()
        data.insert(0, "not an object")
        data[1]["tasks"] = "not a list"                                  # the site folder
        data[2]["tasks"].insert(0, {"title": "no ref or status"})         # a row of the infra folder
        logs = []
        got = news.current_tasks(data, FOLDERS, AMBER, logs.append)
        self.assertEqual(sorted(got), [INFRA_F])
        self.assertEqual(list(got[INFRA_F]), [INFRA_F + "#INF-12"])
        self.assertEqual(len(logs), 2)

    def test_not_a_list(self):
        with self.assertRaises(ValueError):
            self.tasks({"error": "not a list"})


class Digest(unittest.TestCase):
    def event(self, ref="APS-78", word="ready", title="CI: local PR check", why=None, member="apricot-site", **extra):
        return {"key": "k" + ref, "ref": ref, "member": member, "word": word, "why": why, "title": title,
                "at": stamp(0), **extra}

    def test_golden(self):
        """NEWS-7: the tag, its attributes and the line shape."""
        events = [self.event(), self.event("APS-79", "needs-you", "Screenshot the menu", "needs a go to screenshot the menu"),
                  self.event("INF-12", "done", "Rotate certificates", member="apricot-infra")]
        events[1]["at"], events[2]["at"] = stamp(30), stamp(60)
        self.assertEqual(news.format_digest("apricot", events, at(120)) + "\n", fixtures.golden("news-digest"))

    def test_escaping_truncation_and_newlines(self):
        text = news.format_digest("a&b", [self.event(title='Say "hi" <b> & go\nnow', why="x\ty\n" + "w" * 300)], at(0))
        lines = text.splitlines()
        self.assertTrue(lines[0].startswith('<herdr-projects-news project="a&amp;b" from='), lines[0])
        self.assertIn('"Say &quot;hi&quot; &lt;b> &amp; go now"', lines[1])
        why = lines[1].split(": ", 2)[2].rsplit(' "', 1)[0]
        self.assertEqual(len(why), 120)
        self.assertTrue(why.startswith("x y w") and why.endswith("…"), why)
        self.assertEqual(len(lines), 3)

    def test_long_title_is_cut_to_120(self):
        line = news.format_digest("p", [self.event(title="t" * 500)], at(0)).splitlines()[1]
        title = line.split(' "', 1)[1][:-1]
        self.assertEqual(len(title), 120)

    def test_more_than_twenty(self):
        """At most 20 body lines, the last one `… and N more`; `count` is the number of events."""
        events = [self.event("APS-%d" % n) for n in range(25)]
        lines = news.format_digest("p", events, at(0)).splitlines()
        self.assertEqual(len(lines) - 2, 20)
        self.assertEqual(lines[-2], "… and 6 more")
        self.assertIn('count="25"', lines[0])
        exactly = news.format_digest("p", events[:20], at(0)).splitlines()
        self.assertEqual(len(exactly) - 2, 20)
        self.assertNotIn("more", exactly[-2])

    def test_from_is_the_earliest_event_and_to_is_now(self):
        events = [self.event(at=stamp(50)), self.event("APS-79", at=stamp(10))]
        first = news.format_digest("p", events, at(90)).splitlines()[0]
        self.assertIn('from="%s" to="%s" count="2"' % (stamp(10), stamp(90)), first)


class StateFiles(NewsCase):
    def test_missing_is_a_baseline_without_a_log_line(self):
        self.assertIsNone(self.state())
        self.assertEqual(self.logs, [])

    def test_roundtrip_and_shape(self):
        """NEWS-8: the keys of the spec, plus the folders and the retry marks this implementation needs."""
        state = news.State.new()
        state.snapshot["k"] = {"status": "ready", "why": None, "title": "t"}
        self.store.save("apricot", state)
        with open(os.path.join(self.dir, "apricot.json"), encoding="utf-8") as f:
            raw = json.load(f)
        self.assertEqual(sorted(raw), ["attempts", "folders", "held", "last_sent", "next_try", "pending", "sent", "snapshot"])
        self.assertEqual(self.state().snapshot, state.snapshot)

    def test_broken_or_empty_is_a_baseline_with_a_log_line(self):
        """T-NEWS-10 (NEWS-8)."""
        for content in ("", "   ", "{not json", "[]", '{"snapshot": []}', '{"snapshot": {}, "pending": 3}'):
            os.makedirs(self.dir, exist_ok=True)
            with open(os.path.join(self.dir, "apricot.json"), "w", encoding="utf-8") as f:
                f.write(content)
            self.logs.clear()
            self.assertIsNone(self.state(), content)
            self.assertEqual(len(self.logs), 1, content)
            self.assertIn("apricot", self.logs[0])

    def test_broken_state_is_a_baseline_not_a_flood(self):
        os.makedirs(self.dir)
        with open(os.path.join(self.dir, "apricot.json"), "w", encoding="utf-8") as f:
            f.write("{broken")
        self.assertEqual(self.tick(listing("ready-added")).kind, "baseline")
        self.assertEqual(self.send.texts, [])

    def test_wrongly_shaped_inner_values_are_a_baseline(self):
        """Review round 1 (NEWS-8): a wrong shape anywhere in the file, not only at its top level."""
        good = news.State.new().to_dict()
        for key, value in (("pending", [1]), ("pending", [{"key": "k"}]), ("sent", {"k|ready": "garbage"}), ("sent", {"k|ready": 5}), ("last_sent", 7),
                           ("snapshot", {"/f#A-1": "x"}), ("snapshot", {"/f#A-1": {"title": "t"}}), ("folders", [3])):
            os.makedirs(self.dir, exist_ok=True)
            with open(os.path.join(self.dir, "apricot.json"), "w", encoding="utf-8") as f:
                json.dump({**good, key: value}, f)
            self.logs.clear()
            self.assertIsNone(self.state(), (key, value))
            self.assertEqual(len(self.logs), 1)

    def test_no_temporary_files_are_left(self):
        self.baseline()
        self.assertEqual(sorted(os.listdir(self.dir)), ["apricot.json"])

    def test_drop(self):
        self.baseline()
        self.store.drop("apricot")
        self.store.drop("apricot")
        self.assertIsNone(self.state())


class Ticks(NewsCase):
    def test_baseline_sends_nothing(self):
        """T-NEWS-01 (NEWS-6)."""
        self.assertEqual(self.tick(listing("ready-added")).kind, "baseline")
        self.assertEqual(self.send.texts, [])
        self.assertEqual(self.state().pending, [])

    def test_event_then_no_repeat(self):
        """T-NEWS-02/03 (NEWS-9): one digest, then nothing for the same state."""
        self.baseline()
        out = self.tick(listing("ready-added"))
        self.assertEqual((out.kind, out.count), ("sent", 1))
        self.assertEqual(len(self.send.texts), 1)
        self.assertIn('apricot-site: APS-78 ready "CI: local PR check"', self.send.texts[0])
        self.assertEqual(self.tick(listing("ready-added"), 60).kind, "quiet")
        self.assertEqual(self.tick(listing("ready-added"), 600).kind, "quiet")
        self.assertEqual(len(self.send.texts), 1)

    def test_working_statuses_update_the_snapshot_without_an_event(self):
        self.baseline()
        self.assertEqual(self.tick(listing(**{"APS-78": "merging"})).kind, "quiet")
        self.assertEqual(self.state().snapshot[SITE_F + "#APS-78"]["status"], "merging")
        self.assertEqual(self.send.texts, [])

    def test_ready_working_again_ready(self):
        """NEWS-3 and NEWS-9: a Ready task that goes back to work and is ready again is told twice."""
        self.baseline()
        self.tick(listing(**{"APS-78": "ready"}), 0)
        self.tick(listing(**{"APS-78": "working"}), 200)
        self.tick(listing(**{"APS-78": "ready"}), 400)
        words = [line.split(" ")[2] for text in self.send.texts for line in text.splitlines()[1:-1]]
        self.assertEqual(words, ["ready", "working-again", "ready"])

    def test_rework_twice_is_told_twice(self):
        """Review round 1: every status change drops all marks of the task, so each ready -> working is told."""
        self.baseline()
        for n, status in enumerate(("ready", "working", "ready", "working", "ready", "working")):
            self.tick(listing(**{"APS-78": status}), n * 200)
        words = [line.split(" ")[2] for text in self.send.texts for line in text.splitlines()[1:-1]]
        self.assertEqual(words, ["ready", "working-again", "ready", "working-again", "ready", "working-again"])

    def test_needs_carries_the_reason(self):
        self.baseline()
        self.tick(listing("needs"))
        self.assertIn('apricot-site: APS-78 needs-you: needs a go to screenshot the menu "CI: local PR check"',
                      self.send.texts[0])

    def test_a_task_that_comes_back_is_not_told_again(self):
        """NEWS-9: `<key>|<status>` is in `sent` for 7 days."""
        self.baseline()
        self.tick(listing(**{"APS-78": "done"}), 0)
        self.tick(listing(**{"APS-78": None}), 200)
        self.tick(listing(**{"APS-78": "done"}), 400)
        self.assertEqual(len(self.send.texts), 1)

    def test_sent_is_kept_for_seven_days(self):
        self.baseline()
        self.tick(listing("ready-added"), 0)
        self.assertEqual(list(self.state().sent), [SITE_F + "#APS-78|ready"])
        self.tick(listing("ready-added"), 6 * 86400)
        self.assertEqual(len(self.state().sent), 1)
        self.tick(listing("ready-added"), 8 * 86400)
        self.assertEqual(self.state().sent, {})

    def test_new_task_and_new_folder(self):
        self.baseline()
        data = add_task(listing(), SITE_F, "APS-90", "working", "Fresh")
        self.assertEqual(self.tick(data).count, 1)
        self.assertIn("APS-90 working", self.send.texts[0])
        # a member folder seen for the first time is a baseline of its own, not a flood of old tasks
        both = {**FOLDERS, LEAD_F: "other"}
        out = self.tick(listing(), 300, folders=both)
        self.assertEqual(out.kind, "quiet")
        self.assertEqual(len(self.send.texts), 1)

    def test_a_folder_missing_from_the_answer_keeps_its_snapshot(self):
        self.baseline()
        data = [f for f in listing("ready-added") if f["folder"] != SITE_F]
        self.assertEqual(self.tick(data).kind, "quiet")
        self.assertIn(SITE_F + "#APS-78", self.state().snapshot)
        self.assertEqual(self.tick(listing("ready-added"), 60).count, 1)

    def test_one_broken_folder_does_not_stop_the_others(self):
        """T-NEWS-09 (NEWS-11)."""
        self.baseline()
        data = listing("ready-added", **{"INF-12": "done"})
        for f in data:
            if f["folder"] == INFRA_F:
                f["tasks"] = "garbage"
        out = self.tick(data)
        self.assertEqual(out.count, 1)
        self.assertIn("APS-78 ready", self.send.texts[0])
        self.assertNotIn("INF-12", self.send.texts[0])
        self.assertTrue(self.logs)

    def test_not_a_list_changes_nothing(self):
        self.baseline()
        with self.assertRaises(ValueError):
            self.tick({"error": "x"})
        self.assertEqual(self.send.texts, [])

    def test_lead_started_task_is_not_in_the_digest(self):
        """T-NEWS-19 (NEWS-19, NEWS-4)."""
        self.baseline()
        self.assertEqual(self.tick(listing("lead-started")).kind, "quiet")
        self.assertEqual(self.tick(listing("lead-folder-ready"), 60, folders=FOLDERS).count, 1)
        self.assertNotIn("AMB-6", self.send.texts[0])
        self.assertIn("APS-79", self.send.texts[0])

    def test_foreign_empty_and_member_started_are_in_the_digest(self):
        for name in ("foreign-started", "empty-space", "member-started"):
            with self.subTest(name):
                self.send.texts.clear()
                self.store.drop("apricot")
                self.baseline()
                self.assertEqual(self.tick(listing(name)).count, 1)
                self.assertIn("APS-80 ready", self.send.texts[0])

    def test_min_gap_batches_events(self):
        """T-NEWS-11 (NEWS-5): a digest goes no more often than the gap; events wait and go out together."""
        self.baseline()
        self.tick(listing(**{"APS-78": "ready"}), 0)
        self.assertEqual(self.tick(listing(**{"APS-78": "ready", "INF-12": "done"}), 60).kind, "waiting")
        self.assertEqual(len(self.send.texts), 1)
        self.assertEqual([e["ref"] for e in self.state().pending], ["INF-12"])
        add = add_task(listing(**{"APS-78": "ready", "INF-12": "done"}), SITE_F, "APS-90", "failed")
        self.assertEqual(self.tick(add, 110).kind, "waiting")
        out = self.tick(add, 120)
        self.assertEqual((out.kind, out.count), ("sent", 2))
        self.assertEqual(len(self.send.texts), 2)
        self.assertIn('count="2"', self.send.texts[1])

    def test_gap_zero(self):
        self.baseline()
        self.tick(listing(**{"APS-78": "ready"}), 0, gap=0)
        self.assertEqual(self.tick(listing(**{"APS-78": "ready", "INF-12": "done"}), 1, gap=0).kind, "sent")

    def test_more_than_twenty_events_are_all_marked_sent(self):
        self.baseline()
        data = listing()
        for n in range(25):
            add_task(data, SITE_F, "APS-%d" % (200 + n), "done")
        self.assertEqual(self.tick(data).count, 25)
        self.assertIn("… and 6 more", self.send.texts[0])
        self.assertEqual(self.state().pending, [])
        self.assertEqual(len(self.state().sent), 25)


class HeldIsSent(NewsCase):
    """Q-O11 (NEWS-10): a digest Shepherdr accepted as held is sent: no retry, no second digest."""

    def test_held_marks_sent_and_is_not_repeated(self):
        self.baseline()
        self.send.held = 1
        self.assertEqual(self.tick(listing("ready-added"), 0).kind, "sent")
        state = self.state()
        self.assertEqual((state.pending, state.attempts, state.next_try), ([], 0, None))
        self.assertEqual(state.last_sent, "2026-11-19T12:00:00Z")
        self.assertEqual(len(state.sent), 1)
        for seconds in (30, 130, 700):
            self.assertEqual(self.tick(listing("ready-added"), seconds).kind, "quiet")
        self.assertEqual(len(self.send.texts), 1)

    def test_held_writes_one_log_line_and_is_counted(self):
        self.baseline()
        self.send.held = 1
        self.tick(listing("ready-added"), 0)
        lines = [m for m in self.logs if "accepted as held" in m]
        self.assertEqual(len(lines), 1)
        self.assertIn("digest of 1 event(s) accepted as held by Shepherdr; it delivers them itself", lines[0])
        self.assertEqual(news.health(self.store, ["apricot"], at(60), 60)["projects"]["apricot"]["held_24h"], 1)
        self.assertEqual(news.health(self.store, ["apricot"], at(25 * 3600), 60)["projects"]["apricot"]["held_24h"], 0)

    def test_plain_send_is_not_counted_as_held(self):
        self.baseline()
        self.tick(listing("ready-added"), 0)
        self.assertEqual(news.health(self.store, ["apricot"], at(60), 60)["projects"]["apricot"]["held_24h"], 0)
        self.assertFalse([m for m in self.logs if "held" in m])


class Retries(NewsCase):
    def failing_tick(self, seconds):
        self.send.failures.append("held")
        return self.tick(listing("ready-added"), seconds)

    def test_failure_keeps_the_events_and_backs_off(self):
        """T-NEWS-07 (NEWS-10): 60 s, then 120, 240, 480, 600 (the cap)."""
        self.baseline()
        expected = [60, 120, 240, 480, 600, 600]
        now = 0
        for attempts, wait in enumerate(expected, 1):
            self.assertEqual(self.failing_tick(now).kind, "failed")
            state = self.state()
            self.assertEqual(state.attempts, attempts)
            self.assertEqual(state.next_try, stamp(now + wait))
            self.assertEqual(len(state.pending), 1)
            self.assertEqual(self.tick(listing("ready-added"), now + wait - 1).kind, "waiting")
            now += wait
        self.assertEqual(len(self.send.texts), len(expected))      # nothing went out while waiting

    def test_success_after_failures_is_one_digest_and_resets(self):
        self.baseline()
        self.failing_tick(0)
        self.failing_tick(60)
        out = self.tick(listing("ready-added", **{"INF-12": "done"}), 180)
        self.assertEqual((out.kind, out.count), ("sent", 2))
        state = self.state()
        self.assertEqual((state.attempts, state.next_try, state.pending, state.last_sent), (0, None, [], stamp(180)))

    def test_events_found_while_waiting_join_the_pending_ones(self):
        self.baseline()
        self.failing_tick(0)
        self.assertEqual(self.tick(listing("ready-added", **{"INF-12": "done"}), 30).kind, "waiting")
        self.assertEqual(sorted(e["ref"] for e in self.state().pending), ["APS-78", "INF-12"])

    def test_two_ticks_with_the_same_events_do_not_duplicate_pending(self):
        self.baseline()
        self.failing_tick(0)
        self.tick(listing("ready-added"), 10)
        self.assertEqual(len(self.state().pending), 1)

    def test_crash_between_send_and_write_repeats_at_most_once(self):
        """T-NEWS-08 (NEWS-10): a lost write after a successful send gives one repeat, then it is quiet."""
        self.baseline()
        real_save, calls = self.store.save, []

        def failing_save(slug, state):
            calls.append(slug)
            if len(calls) == 2:                     # the first save keeps the detection, the second records the send
                raise OSError("disk full")
            real_save(slug, state)

        self.store.save = failing_save
        with self.assertRaises(OSError):
            self.tick(listing("ready-added"), 0)
        self.assertEqual(len(self.send.texts), 1)
        self.store.save = real_save
        self.assertEqual(self.tick(listing("ready-added"), 60).kind, "sent")
        self.assertEqual(len(self.send.texts), 2)
        self.assertEqual(self.tick(listing("ready-added"), 600).kind, "quiet")
        self.assertEqual(len(self.send.texts), 2)

    def test_restart_does_not_duplicate_or_lose(self):
        """T-NEWS-06 (ACC-6c): a new Store over the same directory (a restarted loop) carries on."""
        self.baseline()
        self.failing_tick(0)
        fresh = news.Store(self.dir, self.logs.append)
        out = news.tick_project("apricot", fresh, listing("ready-added"), FOLDERS, AMBER, self.send, at(60), 120, self.logs.append)
        self.assertEqual((out.kind, out.count), ("sent", 1))
        again = news.Store(self.dir, self.logs.append)
        out = news.tick_project("apricot", again, listing("ready-added"), FOLDERS, AMBER, self.send, at(700), 120, self.logs.append)
        self.assertEqual(out.kind, "quiet")


class Health(NewsCase):
    def test_heartbeat(self):
        """T-NEWS-12 (NEWS-12): alive up to 3 x interval, then dead; missing is its own state."""
        self.assertEqual(news.health(self.store, [], at(0), 60)["loop"], "missing")
        self.store.beat(at(0), 4242)
        for seconds, loop in ((0, "alive"), (180, "alive"), (181, "dead")):
            got = news.health(self.store, [], at(seconds), 60)
            self.assertEqual((got["loop"], got["pid"], got["age_s"]), (loop, 4242, seconds), seconds)

    def test_broken_heartbeat_counts_as_missing(self):
        os.makedirs(self.dir)
        with open(os.path.join(self.dir, "heartbeat"), "w") as f:
            f.write("garbage")
        self.assertEqual(news.health(self.store, [], at(0), 60)["loop"], "missing")

    def test_projects_and_retry_warning(self):
        """NEWS-10: after 3 failed attempts doctor warns; a project without a state is listed."""
        self.baseline()
        for n in range(3):
            self.send.failures.append("held")
            self.tick(listing("ready-added"), n * 1000)
            self.assertEqual(news.health(self.store, ["apricot"], at(0), 60)["projects"]["apricot"]["warn"], n >= 2)
        got = news.health(self.store, ["apricot", "other"], at(0), 60)["projects"]
        self.assertEqual(got["apricot"], {"state": "ok", "attempts": 3, "warn": True, "held_24h": 0})
        self.assertEqual(got["other"], {"state": "missing", "attempts": 0, "warn": False, "held_24h": 0})


if __name__ == "__main__":
    unittest.main()
