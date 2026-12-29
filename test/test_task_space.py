"""SF-284: a task keeps the space it was added for in every state (To do, Queued, Scheduled), and an older one has it
from its queue. The store is Scheduled's (test_herdr_task): a real list in a throwaway folder, agents and hc faked."""
import home_guard  # noqa: F401  (first: every test on a throwaway home, never the real one)
import json
import os
import sys
import unittest
from unittest import mock

import test_herdr_task as base  # the module, not its classes: their tests aren't run again here


class TaskSpace(unittest.TestCase):
    setUp = base.Scheduled.setUp
    run_cmd, add, task = base.Scheduled.run_cmd, base.Scheduled.add, base.Scheduled.task

    def test_add_keeps_the_given_space_to_do_scheduled_and_unscheduled(self):
        todo = self.add("To do", space="vm-demo/sp7")
        self.assertEqual((todo["state"], todo["space"]), ("todo", "sp7"))
        later = self.add("Later", space="sp7", in_="6h")
        self.assertEqual((later["state"], later["space"]), ("scheduled", "sp7"))
        with self.store_mod.Store(self.store_mod.locate(self.folder)) as s:
            self.commands.unschedule(s.find(later["id"]))
            s.dirty = True
        self.assertEqual(self.task(later["id"])["space"], "sp7")

    def test_add_without_a_space_keeps_the_callers(self):
        with mock.patch.object(self.commands, "caller_space", lambda: "sp2"):
            self.assertEqual(self.add("Mine")["space"], "sp2")
        self.assertNotIn("space", self.add("Nobody's"))

    def test_a_queued_task_has_its_space(self):
        n = self.add("Wait", space="sp7")["id"]
        with mock.patch.object(self.commands, "queue_reason", lambda s, t, running=None, argv=None: "full"):
            self.run_cmd(self.commands.cmd_start, id=n, space="sp8")
        self.assertEqual((self.task(n)["state"], self.task(n)["space"]), ("queued", "sp8"))

    def test_start_goes_to_the_tasks_space_while_it_is_open(self):
        for open_ids, want in ((["sp1", "sp7"], "sp7"), (["sp1"], "sp1")):  # closed: as a task with none
            n = self.add("Go", space="sp7")["id"]
            ls = mock.Mock(returncode=0, stdout=json.dumps({"spaces": [{"id": i, "folder": "/elsewhere"} for i in open_ids]}))
            launch = sys.modules["herdr_task.launch"]
            with mock.patch.object(launch.shutil, "which", lambda name: "/bin/" + name), mock.patch.object(launch, "run", lambda *a, **k: ls):
                self.run_cmd(self.commands.cmd_start, id=n, now=True)
            self.assertEqual(self.started[-1][2], want)

    def test_an_older_task_has_its_queues_space(self):
        n = self.add("Old")["id"]
        loc = self.store_mod.locate(self.folder)
        with self.store_mod.Store(loc) as s:
            t = s.find(n)
            t["state"], t["queue"] = "queued", {"argv": ["claude"], "space": "sp5", "parent": "t1"}
            t.pop("space", None)
            s.dirty, path = True, s.path
        with open(path) as f:
            self.assertNotIn("space", json.load(f)["tasks"][0])
        self.assertEqual(self.task(n)["space"], "sp5")
        self.assertEqual(self.store_mod.read_list(path)["tasks"][0]["space"], "sp5")
        self.assertEqual(self.store_mod.read_whole(path)["tasks"][0]["space"], "sp5")

    def test_an_automations_run_keeps_its_space(self):
        from herdr_task import automations
        with mock.patch.object(automations, "worker_argv", lambda s, t, space, key=None: ["claude"]):
            with self.store_mod.Store(self.store_mod.locate(self.folder)) as s:
                automations.add_run(s, {"id": 1, "title": "Nightly", "space": "sp3"}, "timer")
        self.assertEqual(self.task(1)["space"], "sp3")


if __name__ == "__main__":
    unittest.main()
