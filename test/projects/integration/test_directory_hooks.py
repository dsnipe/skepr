"""M5.3 (WHO-22): a hook reads the Assistants directory from the reach map Shepherdr's scheduler keeps, from a file: no
`herdr-task assistants`, no probe. What it sees can be behind by the scheduler's refresh interval (a new Assistant missing, a closed one
still listed); with no map it knows nothing (unknown, confidence medium)."""
import json
import os
import shutil
import subprocess
import sys
import tempfile
import unittest
import zipfile
from unittest import mock

from hp import adapter as hp_adapter
from hp.adapter import Adapter, ExternalError
from hp.resolve import Resolver
from projects.integration.test_pretool import OTHER_PROJECT_ROW, REMOTE_ROW, hook_input, reason_of
from projects.support import fixtures, reachmap
from projects.support.inproc import real_process
from projects.support.sandbox import SandboxTestCase

TASKS_BIN = os.path.join(os.path.dirname(fixtures.MOD), "tasks", "bin")


class HookDirectoryCase(SandboxTestCase):
    def setUp(self):
        super().setUp()
        self.put_projects("two-projects")
        self.store = os.path.join(self._tmp.name, "reach-store")

    def hook(self, command="herdr-task tell-assistant herdr-projects 'ping'", terminal="t18h", **env):
        env.setdefault("HERDR_TASK_STORE", self.store)
        return self.run_wrapper("pre-tool-use", self.env(terminal, **env), hook_input(command))

    def map_of(self, *rows, at=1):
        reachmap.write(self.store, fixtures.ref("assistants.json") + list(rows), at=at)

    def refused(self, done):
        self.assertEqual(done.returncode, 0, done.stderr)
        return "another project's Assistant" in done.stdout and reason_of(done.stdout) is not None

    def herdr_task_calls(self):
        return [c for c in self.calls() if c.startswith("herdr-task")]

    def unknown_target_logged(self):
        path = os.path.join(self.data, "log", "unknown-caller.jsonl")
        if not os.path.exists(path):
            return False
        with open(path, encoding="utf-8") as f:
            return "unknown-target" in f.read()


class SendCheck(HookDirectoryCase):
    def test_who22_the_send_check_judges_with_the_directory_of_the_cached_map_and_asks_no_herdr_task(self):       # T-DIR-01
        self.map_of(OTHER_PROJECT_ROW)
        self.assertTrue(self.refused(self.hook()))
        self.assertEqual(self.herdr_task_calls(), [])                  # the fake herdr-task was never started
        self.assertEqual(self.calls(), [c for c in self.calls() if not c.startswith("herdr-task")])

    def test_who22_a_remote_assistant_of_the_map_is_found_by_route_and_name(self):                                  # T-DIR-01
        self.map_of(OTHER_PROJECT_ROW, REMOTE_ROW)
        for command in ("herdr-task tell-assistant box-east/t3 hi", "herdr-task tell-assistant box-east/demo-verify hi"):
            with self.subTest(command=command):
                self.assertTrue(self.refused(self.hook(command)))
        self.assertEqual(self.herdr_task_calls(), [])

    def test_who22_no_map_is_an_unknown_directory_the_send_goes_through_and_nothing_is_asked(self):                 # T-DIR-02
        done = self.hook()                                              # the store has no .reach.json: a fresh machine
        self.assertEqual((done.returncode, done.stdout), (0, ""), done.stderr)
        self.assertTrue(self.unknown_target_logged())
        self.assertEqual(self.herdr_task_calls(), [])

    def test_who22_an_empty_or_broken_map_is_no_map(self):                                                          # T-DIR-02
        os.makedirs(self.store)
        for text in ("", "{", "[]", '{"graph": 5}', "\x00\x01"):
            with self.subTest(text=text):
                with open(os.path.join(self.store, ".reach.json"), "w") as f:
                    f.write(text)
                done = self.hook()
                self.assertEqual((done.returncode, done.stdout), (0, ""), done.stderr)
                self.assertTrue(self.unknown_target_logged())
        self.assertEqual(self.herdr_task_calls(), [])

    def test_who22_a_map_of_any_age_is_read_and_a_closed_assistant_is_still_listed(self):                           # T-DIR-03
        self.map_of(OTHER_PROJECT_ROW, at=1)                               # made in 1970: the scheduler has not run since
        self.scenario(data={"assistants": fixtures.ref("assistants.json")})         # what `herdr-task assistants` would say now: it is closed
        self.assertTrue(self.refused(self.hook()))
        self.assertEqual(self.herdr_task_calls(), [])

    def test_who22_an_assistant_that_appeared_since_the_map_is_missing(self):                                       # T-DIR-03
        self.map_of(at=1)
        self.scenario(data={"assistants": fixtures.ref("assistants.json") + [OTHER_PROJECT_ROW]})       # live: it exists
        done = self.hook()
        self.assertEqual((done.returncode, done.stdout), (0, ""), done.stderr)      # not known yet: the send passes, as for any unknown target
        self.assertTrue(self.unknown_target_logged())

    def test_who22_an_unreadable_task_store_is_no_map(self):                                                        # T-DIR-02
        done = self.hook(HERDR_TASK_STORE=os.path.join(self._tmp.name, "no", "such", "folder"))
        self.assertEqual((done.returncode, done.stdout), (0, ""), done.stderr)
        self.assertEqual(self.herdr_task_calls(), [])


class ReadsTheMap(unittest.TestCase):
    """The adapter's method itself, and what the resolver does with it."""

    def setUp(self):
        self.tmp = tempfile.mkdtemp()
        self.addCleanup(shutil.rmtree, self.tmp, True)
        self.store = os.path.join(self.tmp, "store")

    def adapter(self, **kw):
        return Adapter({"herdr-task": "/nonexistent/herdr-task"}, directory_env={"HERDR_TASK_STORE": self.store}, **kw)

    def test_rows_come_back_as_herdr_task_assistants_prints_them(self):                                             # T-DIR-04
        rows = fixtures.ref("assistants.json") + [REMOTE_ROW]
        reachmap.write(self.store, rows)
        got = self.adapter().assistants_cached()
        key = lambda r: r["target"]
        normal = [dict(r, address=r["address"].split("/")[-1]) for r in rows]      # the map holds a machine's own address
        self.assertEqual(sorted(got, key=key), sorted(normal, key=key))

    def test_no_map_raises_external_error_and_never_runs_the_tool(self):                                              # T-DIR-04
        adapter = self.adapter()
        with mock.patch("subprocess.run", side_effect=AssertionError("ran a program")):
            with self.assertRaises(ExternalError):
                adapter.assistants_cached()

    def test_a_scratch_home_looks_under_itself_not_under_the_real_one(self):                                        # T-DIR-04
        with tempfile.TemporaryDirectory() as home:
            os.makedirs(os.path.join(home, ".herdr", "tasks"))
            reachmap.write(os.path.join(home, ".herdr", "tasks"), fixtures.ref("assistants.json"))
            adapter = Adapter({}, directory_home=home, directory_env={})
            self.assertEqual(len(adapter.assistants_cached()), 4)

    def test_the_trace_of_a_hook_run_names_the_read(self):                                                          # T-DIR-04
        reachmap.write(self.store, fixtures.ref("assistants.json"))
        adapter = self.adapter()
        calls = []
        adapter.trace = mock.Mock(call=lambda *a: calls.append(a))
        adapter.assistants_cached()
        self.assertEqual([(c[0], c[2]) for c in calls], [("reach map", "ok")])

    def resolver(self, cached):
        class Fake:
            def assistants(self):
                raise AssertionError("asked `herdr-task assistants`")

            def assistants_cached(self):
                return fixtures.ref("assistants.json")
        r = Resolver(Fake(), lambda: fixtures.MACHINE, None)
        r.cached_directory = cached
        return r

    def test_a_hook_resolver_judges_with_the_cached_directory_and_a_cli_resolver_with_the_tool(self):               # T-DIR-05
        hook = self.resolver(True)
        self.assertTrue(hook._in_assistants("sp21d8c906a47eac49bd1ce8a5d87ad1e3"))
        self.assertTrue(hook._is_assistant_terminal("t18h"))
        self.assertFalse(hook._in_assistants("nothing"))
        with self.assertRaisesRegex(AssertionError, "asked"):
            self.resolver(False).assistants()

    def test_a_missing_directory_is_the_medium_confidence_fallback(self):                                           # T-DIR-05
        adapter = self.adapter()
        resolver = Resolver(adapter, lambda: fixtures.MACHINE, None)
        resolver.cached_directory = True
        self.assertFalse(resolver._in_assistants("sp21d8c906a47eac49bd1ce8a5d87ad1e3"))      # worker: "high" only when listed, else "medium"
        with self.assertRaises(ExternalError):
            resolver.assistants()


class Commands(HookDirectoryCase):
    """Which commands read the map: the hooks, not the CLI and the loop."""

    def test_who22_resolve_caller_still_asks_herdr_task(self):                                                      # T-DIR-06
        self.hp("resolve-caller", "--terminal", "t18h")
        self.assertIn("herdr-task assistants", self.calls())

    def test_who22_a_hook_asks_it_never(self):                                                                      # T-DIR-06
        self.map_of(OTHER_PROJECT_ROW)
        for event in ("session-start", "user-prompt-submit", "pre-tool-use"):
            with self.subTest(event=event):
                e = self.env("t18h", HERDR_TASK_STORE=self.store, HP_ROLE_REFRESH="1", HP_REFRESH_BUDGET="60")
                done = self.run_wrapper(event, e, hook_input("x") if event == "pre-tool-use" else "{}")
                self.assertEqual(done.returncode, 0, done.stderr)
        self.assertEqual(self.herdr_task_calls(), [])


@real_process("a fresh interpreter's modules")
class WhatAHookLoads(HookDirectoryCase):
    PROBE = """
import io, json, os, sys
sys.path.insert(0, %r)
import hp.cli as cli
sys.stdin = io.StringIO(%r)
real, sys.stdout = sys.stdout, io.StringIO()
code = cli.main(["hook", "pre-tool-use"], environ=os.environ)
sys.stdout = real
print(json.dumps({"code": code, "loaded": sorted(m for m in sys.modules if m.split(".")[0] == "herdr_task")}))
"""

    def loaded(self):
        done = subprocess.run([sys.executable, "-c", self.PROBE % (os.path.join(fixtures.MOD, "lib"), hook_input("herdr-task tell-assistant herdr-projects 'ping'"))],
                              env=self.env("t18h", HERDR_TASK_STORE=self.store), capture_output=True, text=True, timeout=60)
        self.assertEqual(done.returncode, 0, done.stderr)
        return json.loads(done.stdout.strip().splitlines()[-1])["loaded"]

    def test_perf1_a_send_check_adds_herdr_task_directory_and_layout_and_no_other_module_of_it(self):                 # T-DIR-07
        self.map_of(OTHER_PROJECT_ROW)
        self.assertEqual(self.loaded(), ["herdr_task", "herdr_task.directory", "herdr_task.layout"])      # never machines, news or base

    def test_perf1_a_hook_that_needs_no_directory_imports_none_of_it(self):                                           # T-DIR-07
        done = subprocess.run([sys.executable, "-c", self.PROBE % (os.path.join(fixtures.MOD, "lib"), hook_input("ls -la"))],      # sends nothing: no judging, no directory (T-PT-14)
                              env=self.env("t18h", HERDR_TASK_STORE=self.store), capture_output=True, text=True, timeout=60)
        self.assertEqual(done.returncode, 0, done.stderr)
        out = json.loads(done.stdout.strip().splitlines()[-1])
        self.assertEqual((out["code"], out["loaded"]), (0, []))                 # nothing of herdr_task is imported


class FindingHerdrTask(unittest.TestCase):
    """How hp finds herdr_task: the sibling mod beside it, as a package or as a zipapp; never a home folder."""

    def test_the_checkout_has_the_package_beside_hp(self):                                                          # T-DIR-08
        self.assertEqual(os.path.realpath(hp_adapter.tasks_bin()), os.path.realpath(TASKS_BIN))

    def fake_mods(self, entry):
        mods = tempfile.mkdtemp()
        self.addCleanup(shutil.rmtree, mods, True)
        os.makedirs(os.path.join(mods, "projects-sidebar", "lib", "hp"))
        bin_dir = os.path.join(mods, "tasks", "bin")
        os.makedirs(bin_dir)
        entry(bin_dir)
        return os.path.join(mods, "projects-sidebar", "lib", "hp", "adapter.py")

    def place(self, here):
        with mock.patch.object(hp_adapter, "__file__", here):
            return hp_adapter.tasks_bin()

    def test_a_zipapp_is_found_as_the_file_itself(self):                                                            # T-DIR-08
        def zipapp(bin_dir):
            with zipfile.ZipFile(os.path.join(bin_dir, "herdr-task"), "w") as z:
                z.writestr("__main__.py", "")
                for name in ("__init__", "layout", "directory"):
                    z.write(os.path.join(TASKS_BIN, "herdr_task", name + ".py"), "herdr_task/%s.py" % name)
        here = self.fake_mods(zipapp)
        entry = self.place(here)
        self.assertEqual(os.path.realpath(entry), os.path.realpath(os.path.join(os.path.dirname(os.path.dirname(os.path.dirname(os.path.dirname(here)))), "tasks", "bin", "herdr-task")))
        done = subprocess.run([sys.executable, "-c", (
            "import json, sys\nsys.path.append(%r)\nfrom herdr_task import directory\n"
            "print(json.dumps({'file': directory.__file__, 'read': directory.read(%r)}))\n") % (entry, os.path.join(self.tmp_store(), ".reach.json"))],
            capture_output=True, text=True, timeout=60)
        self.assertEqual(done.returncode, 0, done.stderr)
        out = json.loads(done.stdout)
        self.assertTrue(out["file"].startswith(entry), out)
        self.assertEqual(out["read"][0][0]["target"], "t1v")

    def tmp_store(self):
        store = tempfile.mkdtemp()
        self.addCleanup(shutil.rmtree, store, True)
        reachmap.write(store, fixtures.ref("assistants.json"))
        return store

    def test_a_plain_script_with_no_package_is_not_it(self):                                                        # T-DIR-08
        def script(bin_dir):
            with open(os.path.join(bin_dir, "herdr-task"), "w") as f:
                f.write("#!/usr/bin/env python3\n")
        self.assertIsNone(self.place(self.fake_mods(script)))

    def test_no_sibling_is_none_and_the_import_fails_cleanly_for_the_caller(self):                                  # T-DIR-08
        here = self.fake_mods(lambda bin_dir: None)
        self.assertIsNone(self.place(here))
        code = ("import sys\nfrom unittest import mock\nsys.path.insert(0, %r)\nfrom hp import adapter\n"
                "adapter.__file__ = %r\nsys.modules.pop('herdr_task', None)\n"
                "try:\n    adapter.import_directory()\nexcept ImportError as e:\n    print('ImportError')\n") % (os.path.join(fixtures.MOD, "lib"), here)
        done = subprocess.run([sys.executable, "-c", code], capture_output=True, text=True, timeout=60, env={"PATH": os.environ["PATH"], "HOME": os.environ["HOME"]})
        self.assertEqual(done.stdout.strip(), "ImportError", done.stderr)


if __name__ == "__main__":
    unittest.main()
