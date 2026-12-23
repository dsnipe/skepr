"""SF-42: a task's priority (urgent, high, medium, low or none): set by add and edit, shown by show, list and --json,
and honoured by the queue. A real task list on disk, as test_herdr_task's Scheduled; only agents, hc and the clock faked."""
import home_guard  # noqa: F401  (first: every test on a throwaway home, never the real one)
import json
import os
import re
import unittest
from unittest import mock

import test_herdr_task as base


class Priority(unittest.TestCase):
    setUp = base.Scheduled.setUp
    run_cmd = base.Scheduled.run_cmd
    tick_at = base.Scheduled.tick_at

    def add(self, title, **kw):
        # in the folder itself: every test's repo is named "app", so worktrees of one home would collide
        return self.run_cmd(self.commands.cmd_add, title=title, **{"here": True, **kw})

    def edit(self, ref, **kw):
        return self.run_cmd(self.commands.cmd_edit, id=ref, **kw)

    def show(self, ref):
        return self.run_cmd(self.commands.cmd_show, id=ref)

    def text(self, fn, **kw):
        args = self.argparse.Namespace(folder=self.folder, json=False, **kw)
        out = self.io.StringIO()
        with self.redirect(out):
            fn(args)
        return out.getvalue()

    def stored(self):
        with self.store_mod.Store(self.store_mod.locate(self.folder), write=False) as s:
            return [dict(t) for t in s.data["tasks"]]

    def test_add_takes_a_priority_and_none_is_the_default(self):
        high = self.add("A", priority="high")
        plain = self.add("B")
        self.assertEqual((high["priority"], plain["priority"]), ("high", "none"))
        self.assertEqual([t.get("priority") for t in self.stored()], ["high", None])
        self.assertEqual(self.show(high["ref"])["priority"], "high")

    def test_edit_sets_and_clears_it(self):
        ref = self.add("A")["ref"]
        self.assertEqual(self.edit(ref, priority="Urgent")["priority"], "urgent")
        for clear in ("", "none"):
            self.edit(ref, priority="low")
            self.assertEqual(self.edit(ref, priority=clear)["priority"], "none")
            self.assertNotIn("priority", self.stored()[0])

    def test_an_edit_without_the_flag_keeps_it(self):
        ref = self.add("A", priority="medium")["ref"]
        self.assertEqual(self.edit(ref, prompt="more")["priority"], "medium")

    def test_another_word_is_refused_and_nothing_is_added(self):
        with self.assertRaisesRegex(self.Fail, "urgent, high, medium, low or none"):
            self.add("A", priority="asap")
        self.assertEqual(self.stored(), [])

    def test_show_and_list_say_it(self):
        ref = self.add("A", priority="urgent")["ref"]
        self.add("B")
        listed = self.text(self.commands.cmd_list, all=False, archived=False)
        self.assertRegex(listed, r"A  \[urgent\]")
        self.assertNotIn("[none]", listed)
        self.assertIn("\npriority: urgent\n", self.text(self.commands.cmd_show, id=ref, evidence=False))

    def test_a_value_this_version_does_not_know_reads_as_none(self):
        self.add("A")
        with self.store_mod.Store(self.store_mod.locate(self.folder)) as s:
            s.data["tasks"][0]["priority"] = "critical"
            s.dirty = True
        self.assertEqual(self.show("1")["priority"], "none")

    @property
    def queues(self):
        import herdr_task.queues as queues
        return queues

    def queue(self, *priorities):
        """One running task and these queued behind it (one slot), started in this order. Returns their refs."""
        slots = mock.patch.object(self.store_mod.Store, "max_running", lambda s: 1)
        slots.start()
        self.addCleanup(slots.stop)
        def running(s, skip=None):
            return sum(1 for t in s.data["tasks"] if t is not skip and t["state"] == "running")

        for where in (self.tick, self.queues):
            count = mock.patch.object(where, "running_count", running)
            count.start()
            self.addCleanup(count.stop)
        refs = [self.add(f"t{n}", priority=p)["ref"] for n, p in enumerate((None, *priorities))]
        for ref in refs:
            self.run_cmd(self.commands.cmd_start, id=ref)
        return refs

    def drain(self, n):
        """The refs started by n ticks, each after the running task is done."""
        order = []
        for i in range(n):
            with self.store_mod.Store(self.store_mod.locate(self.folder)) as s:
                for t in s.data["tasks"]:
                    if t["state"] == "running":
                        t["state"] = "done"
                s.dirty = True
            order += self.tick_at(10 ** 13 + i)
        return order

    def test_the_queue_starts_the_highest_priority_first_and_ties_in_the_order_added(self):
        _first, plain, low, urgent, high, medium, high2 = self.queue(None, "low", "urgent", "high", "medium", "high")
        self.assertEqual(self.drain(6), [urgent, high, high2, medium, low, plain])

    def test_after_still_wins(self):
        _first, low = self.queue("low")
        waits = self.add("waits", priority="urgent", after=low)["ref"]
        self.run_cmd(self.commands.cmd_start, id=waits)
        self.assertEqual(self.drain(2), [low, waits])

    def test_a_busy_machine_still_holds_all_of_them(self):
        self.queue("urgent")
        with mock.patch.object(self.tick, "machine_hold", lambda: "memory is 92% full"):
            self.assertEqual(self.drain(1), [])

    def test_a_scheduled_task_keeps_its_time(self):
        ref = self.add("A", priority="urgent", at="18:00")["ref"]
        self.assertEqual(self.tick_at(1), [])
        self.assertEqual(self.show(ref)["status"], "scheduled")

    def test_add_and_edit_take_the_flag(self):
        from herdr_task import cli
        with open(cli.__file__) as f:
            src = f.read()
        self.assertEqual(len(re.findall(r'^\s+priority_opt\(c\)', src, re.M)), 2)

    def test_the_planner_set_is_the_same_in_python_and_js(self):
        from herdr_task.store import PRIORITIES
        with open(os.path.join(base.ROOT, "core", "tasks.js")) as f:
            found = re.search(r"export const PRIORITIES = (\[[^\]]*\]);", f.read())
        self.assertEqual(json.loads(found.group(1)), list(PRIORITIES))
        with open(os.path.join(base.ROOT, "mods", "projects-sidebar", "lib", "hp", "portfolio.py")) as f:
            hp = re.search(r"^PRIORITIES = \(([^)]*)\)", f.read(), re.M)
        self.assertEqual(re.findall(r'"(\w+)"', hp.group(1)), list(PRIORITIES))


if __name__ == "__main__":
    unittest.main()
