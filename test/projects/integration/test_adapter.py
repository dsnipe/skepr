import json
import os
import unittest
from unittest import mock

from hp import adapter as adapter_mod
from hp.adapter import Adapter, ExternalError, NotFound
from hp.fsutil import atomic_write
from projects.support.inproc import real_process
from projects.support import fixtures
from projects.support.sandbox import SandboxTestCase, FAKES


@real_process("the adapter's own subprocess timeouts")
class AdapterTests(SandboxTestCase):
    def setUp(self):
        super().setUp()
        self.standin_tasks()          # herdr_task is imported by the adapter (M5.5): the stand-in package answers from the scenario

    def make(self, timeout=5, use_cache=True):
        tools = {"hc": os.path.join(FAKES, "hc"), "herdr-app": os.path.join(FAKES, "herdr-app")}
        return Adapter(tools, timeout=timeout, cache_dir=os.path.join(self.data, "state", "cache"),
                       now=lambda: 1000.0, use_cache=use_cache, env=self.env())

    def test_hc_get_returns_the_labels_of_a_captured_terminal(self):
        got = self.make().hc_get("t1bn")
        self.assertEqual(got["labels"]["herdr.space"], fixtures.INFRA)

    def test_unknown_terminal_is_not_found(self):
        with self.assertRaises(NotFound):
            self.make().hc_get("t404")

    def test_core_name_hc_ls_herdr_app_ls_and_assistants(self):
        a = self.make()
        self.assertEqual(a.core_name(), fixtures.MACHINE)
        self.assertEqual(len(a.hc_ls()["terminals"]), len(fixtures.ref("hc-ls.json")["terminals"]))
        self.assertEqual(a.herdr_app_ls()["spaces"][0]["name"], "Home")
        self.assertEqual([x["address"] for x in a.assistants()], ["t1v", "t18h", "t1cf", "t1y6"])

    def test_tell_assistant_shapes_of_shepherdr_3146(self):
        """HP-11: machines.tell() returns {held} or refuses with a why -> ExternalError that carries the why (the stand-in raises what Shepherdr 3.1.46's
        `tell-assistant` printed after "Not delivered to T: "; its sandbox check is the CLI's, not tell()'s, so the loop does not make it)."""
        a = self.make()
        self.assertFalse(a.tell_assistant("t1v", "hello"))
        for mode, word in (("unavailable", "couldn't deliver"), ("not found", "no live Assistant"),
                           ("typing", "the person is writing"), ("no answer", "may not have arrived")):
            with self.subTest(mode):
                self.scenario(tell=mode)
                with self.assertRaises(ExternalError) as raised:
                    self.make().tell_assistant("t1v", "hello")
                self.assertIn(word, str(raised.exception))
        self.scenario(tell="held")
        self.assertTrue(self.make().tell_assistant("t1v", "hello"))

    def test_up15_machines_reach_returns_the_links_of_this_machine(self):
        rows = self.make().machines_reach()["machines"]
        self.assertEqual([(r["route"], r["core"]["name"]) for r in rows],
                         [(None, fixtures.MACHINE), ("box-east", "east-agent")])

    def test_up15_machines_reach_of_an_unexpected_shape_is_an_external_error(self):
        a = self.make()          # (making an adapter writes the map: change it after)
        for text in ("[1]", "", "{half", '{"at": 1, "graph": []}', '{"at": 1}'):
            with self.subTest(text):
                with open(os.path.join(os.environ["HERDR_TASK_STORE"], ".reach.json"), "w") as f:
                    f.write(text)
                with self.assertRaises(ExternalError):
                    a.machines_reach()

    def test_up15_machines_reach_with_no_map_is_an_external_error_and_probes_nothing(self):
        a = self.make()
        os.remove(os.path.join(os.environ["HERDR_TASK_STORE"], ".reach.json"))
        with self.assertRaises(ExternalError):
            a.machines_reach()
        self.assertEqual(self.calls(), [])

    def test_who16_garbage_output_is_an_external_error(self):
        self.scenario(commands={"hc get t1v": {"mode": "garbage"}})
        with self.assertRaises(ExternalError):
            self.make().hc_get("t1v")

    def test_who16_failing_command_is_an_external_error(self):
        self.scenario(commands={"herdr-app ls": {"exit": 1, "stderr": "window closed"}})
        with self.assertRaises(ExternalError):
            self.make().herdr_app_ls()

    def test_who16_hanging_command_times_out(self):
        self.scenario(commands={"hc get t1v": {"mode": "hang"}})
        with self.assertRaises(ExternalError) as cm:
            self.make(timeout=0.5).hc_get("t1v")
        self.assertIn("timed out", str(cm.exception))

    def test_assistants_is_slow_live_so_it_gets_its_own_longer_timeout(self):
        # Measured live: `herdr-task assistants --json` takes 3.4-4.3 s, the other calls under 0.2 s.
        self.scenario(delays={"herdr-task assistants": 1.2, "hc ls": 1.2})
        a = Adapter({"hc": os.path.join(FAKES, "hc"), "herdr-app": os.path.join(FAKES, "herdr-app")}, timeout=0.6, assistants_timeout=5,
                    cache_dir=None, now=lambda: 0, env=self.env())
        self.assertEqual(len(a.assistants()), 4)
        with self.assertRaises(ExternalError):
            a.hc_ls()

    def test_task_list_all_has_its_own_30_second_timeout_t_news_28(self):
        # NEWS-1, HP-13: `herdr-task list --all --json` is 0.4-1 s live but sometimes passes 15 s, so it has its own named limit.
        self.assertEqual(adapter_mod.TASK_LIST_TIMEOUT_S, 30)
        self.scenario(delays={"herdr-task list --all": 1.2}, data={"task_list_all": []})
        tools = {"hc": os.path.join(FAKES, "hc"), "herdr-app": os.path.join(FAKES, "herdr-app")}
        slow = Adapter(tools, timeout=0.6, assistants_timeout=0.6, task_list_timeout=5, cache_dir=None, now=lambda: 0, env=self.env())
        self.assertEqual(slow.task_list_all(), [])
        short = Adapter(tools, timeout=0.6, assistants_timeout=5, task_list_timeout=0.6, cache_dir=None, now=lambda: 0, env=self.env())
        with self.assertRaises(ExternalError) as cm:
            short.task_list_all()
        self.assertIn("timed out", str(cm.exception))

    def test_missing_executable_is_an_external_error(self):
        a = Adapter({"hc": "/nonexistent/hc", "herdr-app": "x"}, timeout=1,
                    cache_dir=self.data, now=lambda: 0, use_cache=False)
        with self.assertRaises(ExternalError):
            a.hc_ls()

    def test_cli5_results_are_cached_for_ten_seconds_and_no_cache_disables_it(self):
        a = self.make()
        a.assistants(), a.assistants(), a.hc_ls(), a.hc_ls()
        self.assertEqual(self.calls(), ["herdr-task assistants", "hc ls"])
        open(self.calls_path, "w").close()
        b = self.make(use_cache=False)
        b.assistants(), b.assistants()
        self.assertEqual(self.calls(), ["herdr-task assistants"] * 2)

    def test_cli5_stale_cache_is_refreshed(self):
        self.make().assistants()
        later = Adapter({"hc": os.path.join(FAKES, "hc"), "herdr-app": os.path.join(FAKES, "herdr-app")}, timeout=5,
                        cache_dir=os.path.join(self.data, "state", "cache"), now=lambda: 1011.0,
                        use_cache=True, env=self.env())
        later.assistants()
        self.assertEqual(self.calls(), ["herdr-task assistants"] * 2)

    def test_broken_cache_file_is_ignored(self):
        a = self.make()
        a.assistants()
        cache = os.path.join(self.data, "state", "cache")
        for name in os.listdir(cache):
            with open(os.path.join(cache, name), "w") as f:
                f.write("{half")
        self.assertEqual(len(self.make().assistants()), 4)


class AtomicWriteTests(SandboxTestCase):
    def test_gen02_a_failure_mid_write_leaves_the_original_file(self):
        path = os.path.join(self.home, "f.json")
        atomic_write(path, "old")
        with mock.patch("hp.fsutil.os.replace", side_effect=OSError("killed")):
            with self.assertRaises(OSError):
                atomic_write(path, "new")
        with open(path) as f:
            self.assertEqual(f.read(), "old")
        self.assertEqual(os.listdir(self.home), ["f.json"])   # no temp file left behind

    def test_gen09_creates_parent_directories_and_replaces(self):
        path = os.path.join(self.home, "a", "b", "f.txt")
        atomic_write(path, "one")
        atomic_write(path, "two")
        with open(path) as f:
            self.assertEqual(f.read(), "two")


if __name__ == "__main__":
    unittest.main()
