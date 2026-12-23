"""The start order of a folder's queue, written on its tasks (SF-40: the Tasks project view reads it)."""

import home_guard  # noqa: F401  (a throwaway HOME for the run)

import os
import sys
import unittest

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "mods", "tasks", "bin"))

from herdr_task.store import number_queue, queue_order  # noqa: E402


def task(n, state="queued", at=None, **more):
    return {"id": n, "state": state, **({"queued_at": at} if at else {}), **more}


class QueuePosition(unittest.TestCase):
    def test_queued_tasks_are_numbered_in_the_order_the_tick_starts_them(self):
        data = {"tasks": [task(1, at=300), task(2, at=100), task(3, "running"), task(4, at=200)]}
        self.assertTrue(number_queue(data))
        self.assertEqual([t.get("position") for t in data["tasks"]], [3, 1, None, 2])
        self.assertEqual([t["id"] for t in queue_order(data["tasks"])], [2, 4, 1])

    def test_the_same_time_goes_by_id_and_nothing_new_is_no_change(self):
        data = {"tasks": [task(2, at=100), task(1, at=100)]}
        number_queue(data)
        self.assertEqual([t["position"] for t in data["tasks"]], [2, 1])
        self.assertFalse(number_queue(data))

    def test_a_task_that_left_the_queue_loses_its_place(self):
        data = {"tasks": [task(1, "running", at=100, position=1), task(2, at=200, position=2)]}
        self.assertTrue(number_queue(data))
        self.assertEqual([t.get("position") for t in data["tasks"]], [None, 1])


class Priority(unittest.TestCase):
    def test_a_higher_priority_takes_the_earlier_place(self):
        data = {"tasks": [task(1, at=100), task(2, at=200, priority="high")]}
        number_queue(data)
        self.assertEqual([t["position"] for t in data["tasks"]], [2, 1])


if __name__ == "__main__":
    unittest.main()
