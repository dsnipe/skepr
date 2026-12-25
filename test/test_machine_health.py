"""SF-199: the processor's real share in use from the system's own counters, and the queue for it in times the cores: in the
numbers a machine sends, in why a task waits and in the Home Assistant's news. Nothing of the real machine is read but in
the one test that says so."""

import home_guard  # noqa: F401  (first: a throwaway HOME)

import os
import random
import shutil
import sys
import tempfile
import unittest
from unittest import mock

BIN = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "mods", "tasks", "bin")
sys.path.insert(0, BIN)

from herdr_task import home, machine  # noqa: E402

HZ = os.sysconf("SC_CLK_TCK")


class CpuUsed(unittest.TestCase):
    """Two reads of made-up counters on 8 cores, their file in a throwaway folder."""

    def setUp(self):
        self.tmp = tempfile.mkdtemp()
        self.addCleanup(shutil.rmtree, self.tmp, True)
        self.path = os.path.join(self.tmp, "sub", "cpu.json")
        self.ticks, self.at = [0, 0, 0, 0], 1_000_000.0
        for name, value in (("MAC", True), ("_cpu_ticks", lambda: (list(self.ticks), (2,) if machine.MAC else (3, 4)))):
            p = mock.patch.object(machine, name, value)
            p.start()
            self.addCleanup(p.stop)

    def read(self):
        return machine.cpu_used(8, self.path, self.at)

    def run_for(self, seconds, share):
        """The machine works for `seconds` with `share` of its 8 cores in use."""
        n = seconds * 8 * HZ
        self.ticks[0] = (self.ticks[0] + round(n * share)) % 2 ** 32
        self.ticks[2] = (self.ticks[2] + round(n * (1 - share))) % 2 ** 32
        self.at += seconds

    def test_the_first_read_knows_nothing_yet_and_the_next_does(self):
        self.assertEqual(self.read(), (None, True))
        self.run_for(45, 0.25)
        self.assertEqual(self.read(), (25, False))

    def test_never_over_100_however_long_the_queue(self):
        self.read()
        self.run_for(45, 1)
        with mock.patch.object(machine.os, "getloadavg", lambda: (917.0, 0, 0)), mock.patch.object(machine.os, "cpu_count", lambda: 8), \
                mock.patch.object(machine, "LIMITS_FILE", os.path.join(self.tmp, "sub", "x")), \
                mock.patch.object(machine, "_memory", lambda: (1, 0)), mock.patch.object(machine.time, "time", lambda: self.at):
            h = machine.sample()
        self.assertEqual(h["cpu_used"], 100)
        self.assertEqual(h["cpu"], 11462)  # what an older reader draws, as before

    def test_a_reader_seconds_after_another_uses_the_read_before(self):
        self.read()
        self.run_for(45, 0.5)
        self.assertEqual(self.read()[0], 50)
        self.run_for(2, 1)
        self.assertEqual(self.read()[0], round((45 * 0.5 + 2) * 100 / 47))

    def test_counters_that_start_over_at_32_bits(self):
        self.ticks[0] = 2 ** 32 - 100
        self.read()
        self.run_for(45, 0.4)
        self.assertEqual(self.read()[0], 40)

    def test_a_restart_or_a_long_sleep_between_is_no_guess(self):
        self.ticks = [10 ** 6, 0, 10 ** 6, 0]
        self.read()
        self.ticks, self.at = [50, 0, 50, 0], self.at + 60
        self.assertEqual(self.read(), (None, True))
        self.run_for(machine.CPU_OLD + 1, 0.5)
        self.assertEqual(self.read(), (None, True))

    def test_counters_that_cannot_be_read_or_kept(self):
        with mock.patch.object(machine, "_cpu_ticks", lambda: None):
            self.assertEqual(self.read(), (None, False))
        with mock.patch.object(machine.os, "replace", mock.Mock(side_effect=OSError)):
            self.assertEqual(self.read(), (None, False))
        os.makedirs(os.path.dirname(self.path), exist_ok=True)
        for broken in ("{", "3", '[[1], "x", [null, []]]'):
            with open(self.path, "w") as f:
                f.write(broken)
            self.assertIsNone(self.read()[0])

    def test_linux_counts_time_waiting_for_a_disk_as_idle(self):
        with mock.patch.object(machine, "MAC", False):
            self.ticks = [100, 0, 100, 1000, 500, 0, 0, 0]
            self.read()
            self.at += 10
            self.ticks = [100 + 5 * HZ, 0, 100 + 5 * HZ, 1000 + 20 * HZ, 499, 0, 0, 0]
            self.assertEqual(self.read()[0], 33)


class TheRealCounters(unittest.TestCase):
    def test_this_machine_has_them(self):
        got = machine._cpu_ticks()
        self.assertIsNotNone(got)
        self.assertGreater(sum(got[0]), 0)


class QueueWords(unittest.TestCase):
    H = {"load": 73.0, "cores": 8, "memory": 10, "disk": 10}

    def test_why_a_task_waits(self):
        self.assertEqual(machine.hold_reason(self.H), "queue for the processor is 9.1× its cores")
        self.assertEqual(machine.hold_reason({**self.H, "load": 291.0}), "queue for the processor is 36× its cores")

    def test_the_limit_is_in_times_the_cores_up_to_6_and_more(self):
        for load, limit, held in ((47.9, 6, False), (48.1, 6, True), (73, 10, False), (73, None, False), (8.1, 1.0, True)):
            why = machine.hold_reason({**self.H, "load": load}, {"start_load": limit})
            self.assertEqual(bool(why), held, (load, limit))


class HomeNews(unittest.TestCase):
    """The Home Assistant's news of the queue: red's level, and never more often than when that was 1.5 ×."""

    def judged(self, loads, over, calm):
        """What is told of these loads (8 cores), read once a minute."""
        clock, st, out = [0], {}, []
        with mock.patch.object(home, "now", lambda: clock[0]), mock.patch.dict(machine.ALERT, load=over), \
                mock.patch.object(machine, "CALM_LOAD", calm):
            for load in loads:
                clock[0] += 60_000
                st, events = home.judge(st, {"load": load, "cores": 8, "memory": 1, "disk": 1})
                out += events
        return out

    def test_an_ordinary_morning_says_nothing(self):
        self.assertEqual(self.judged([33, 74, 110, 60, 119, 80] * 20, machine.ALERT["load"], machine.CALM_LOAD), [])

    def test_a_day_up_and_down_past_red_is_told_once_until_it_is_calm(self):
        loads = [130, 130, 130, 60, 40] * 20
        self.assertEqual(self.judged(loads + [5], machine.ALERT["load"], machine.CALM_LOAD), [("cpu", "over"), ("cpu", "back")])

    def test_one_told_at_the_old_level_does_not_hide_the_first_real_one(self):
        with mock.patch.object(home, "now", lambda: 10 ** 9):
            st, events = home.judge({"cpu": {"since": 1, "told": True}}, {"load": 40, "cores": 8, "memory": 1, "disk": 1})
            self.assertEqual((st, events), ({}, []))
            st, events = home.judge({"cpu": {"since": 1, "told": True}}, {"load": 130, "cores": 8, "memory": 1, "disk": 1})
        self.assertEqual(events, [])  # its two minutes start now
        self.assertFalse(st["cpu"].get("told"))

    def test_never_more_often_than_before(self):
        rnd = random.Random(199)
        for _ in range(200):
            load, loads = 20.0, []
            for _ in range(300):
                load = max(0.5, min(400, load * rnd.choice((0.5, 0.8, 1, 1.2, 1.9))))
                loads.append(load)
            self.assertLessEqual(len(self.judged(loads, machine.ALERT["load"], machine.CALM_LOAD)), len(self.judged(loads, 1.5, 1.35)))

    def test_its_words(self):
        h = {"load": 131.0, "cores": 8, "cpu": 1638, "cpu_used": 97, "memory": 61, "disk": 40, "disks": []}
        st = {"meters": {"cpu": {"since": 0}}}
        (line, short), = home.health_lines("vm-demo", {"health": h}, st)
        self.assertIn("The queue for the processor is over 15× its cores. Now: CPU 97% · Queue for the processor 16× its cores "
                      "(131 programs want to run, 8 can) · Memory 61% · Disk 40%.", line)
        self.assertIn('event="cpu-over"', line)
        self.assertEqual(short, "The queue for the processor is over 15× its cores (16×)")
        (line, short), = home.health_lines("vm-demo", {"health": {**h, "load": 4.0}}, st)
        self.assertEqual(short, "The queue for the processor is back to normal (0.5×)")

    def test_an_older_machine_sends_no_share_and_no_percent_is_made_up(self):
        said = home.meters_words({"load": 92.0, "cores": 8, "cpu": 1150, "memory": 61, "disk": 40})
        self.assertTrue(said.startswith("CPU unknown · Queue for the processor 12× its cores"), said)
        self.assertNotIn("1150", said)


if __name__ == "__main__":
    unittest.main()
