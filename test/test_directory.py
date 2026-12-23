"""SF-10: herdr_task.directory reads the Assistants directory from the cached reach map. It never probes, never
runs a program and never imports machines (or news, or base): a hook of Projects calls it, and a whole hook run is 65-100 ms.
machines imports its reader and row builders back, so `herdr-task assistants` and a hook cannot disagree."""
import home_guard  # noqa: F401  (first: every test on a throwaway home, never the real one)
import json
import os
import shutil
import subprocess
import sys
import tempfile
import unittest
from unittest import mock

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.dont_write_bytecode = True
sys.path.insert(0, os.path.join(ROOT, "mods", "tasks", "bin"))
from herdr_task import base, directory, machines  # noqa: E402

GRAPH = {
    "host": "mac", "core": {"id": "c-mac", "name": "mac"}, "assistants": [
        {"address": "t1", "space": "sp1", "space_name": "shop", "folder": "/shop", "template": None, "name": None}],
    "links": [
        {"how": "herdr-core", "to": "vm-a", "ok": True, "next": {"host": "vm-a", "core": {"id": "c-a", "name": "vm-a"}, "links": [
            {"how": "herdr-core", "to": "vm-b", "ok": True, "next": {"host": "vm-b", "core": {"id": "c-b", "name": "vm-b"}, "links": [], "assistants": [
                {"address": "t9", "space": "sp9", "space_name": "deep", "folder": "/deep"}]}}],
            "assistants": [{"address": "t3", "space": "sp3", "space_name": "api", "folder": "/api"}]}},
        {"how": "ssh", "to": "vm-a", "ok": True, "next": {"host": "vm-a", "core": {"id": "c-a", "name": "vm-a"}, "links": [], "assistants": [{"address": "t3", "space": "sp3"}]}},
        {"how": "herdr-core", "to": "down", "ok": False}]}


class Reads(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.mkdtemp()
        self.addCleanup(shutil.rmtree, self.tmp, True)
        self.path = os.path.join(self.tmp, ".reach.json")

    def put(self, text):
        with open(self.path, "w") as f:
            f.write(text if isinstance(text, str) else json.dumps(text))

    def test_it_returns_the_rows_of_a_cached_map_with_when_it_was_made(self):
        self.put({"at": 1234, "graph": GRAPH})
        found, at = directory.read(self.path)
        self.assertEqual(at, 1234)
        self.assertEqual([(r["target"], r["machine"], r["route"], r["how"], r["space"]) for r in found], [
            ("t1", "mac", None, [], "sp1"), ("vm-a/t3", "vm-a", "vm-a", ["herdr-core"], "sp3"), ("vm-a>vm-b/t9", "vm-b", "vm-a>vm-b", ["herdr-core", "herdr-core"], "sp9")])

    def test_a_map_of_any_age_is_read_never_refreshed(self):
        self.put({"at": 1, "graph": GRAPH})          # 1970
        with mock.patch("subprocess.run", side_effect=AssertionError("ran a program")), mock.patch("subprocess.Popen", side_effect=AssertionError("ran a program")):
            found, at = directory.read(self.path)
        self.assertEqual((len(found), at), (3, 1))
        with open(self.path) as f:
            self.assertEqual(json.load(f)["at"], 1)  # untouched

    def test_no_map_is_none_for_a_missing_empty_or_broken_file(self):
        self.assertIsNone(directory.read(os.path.join(self.tmp, "nothing-here")))
        for text in ("", "   \n", "{", "not json", "[]", "null", "7", '"x"', "{}", '{"at": 5}', '{"graph": null}', '{"graph": []}', '{"graph": 3}',
                     '{"graph": {"assistants": 5}}', '{"graph": {"assistants": [5]}}', '{"graph": {"assistants": [{"space": "x"}]}}',
                     '{"graph": {"links": [5]}}'):
            with self.subTest(text=text):
                self.put(text)
                self.assertIsNone(directory.read(self.path))

    def test_a_directory_is_not_a_file_either(self):
        os.mkdir(self.path)
        self.assertIsNone(directory.read(self.path))

    def test_an_unreadable_file_is_no_map(self):
        self.put({"at": 1, "graph": GRAPH})
        os.chmod(self.path, 0)
        self.addCleanup(os.chmod, self.path, 0o600)
        if os.access(self.path, os.R_OK):
            self.skipTest("this account reads a mode 0 file")
        self.assertIsNone(directory.read(self.path))

    def test_a_map_without_a_time_says_zero(self):
        self.put({"graph": GRAPH})
        self.assertEqual(directory.read(self.path)[1], 0)
        self.put({"at": "yesterday", "graph": GRAPH})
        self.assertEqual(directory.read(self.path)[1], 0)
        self.put({"at": True, "graph": GRAPH})
        self.assertEqual(directory.read(self.path)[1], 0)

    def test_a_map_with_no_assistants_is_an_empty_directory_not_no_map(self):
        self.put({"at": 5, "graph": {"core": {"id": "c", "name": "here"}, "links": []}})
        self.assertEqual(directory.read(self.path), ([], 5))


class Place(unittest.TestCase):
    def test_the_store_is_base_store_for_this_account(self):
        self.assertEqual(directory.store(), base.STORE)
        self.assertEqual(directory.reach_path(), machines.REACH)

    def test_herdr_task_store_wins(self):
        self.assertEqual(directory.reach_path(env={"HERDR_TASK_STORE": "/x/tasks"}), "/x/tasks/.reach.json")

    def test_a_scratch_home_with_no_variables_reaches_only_itself(self):
        with tempfile.TemporaryDirectory() as home:
            old = directory.reach_path(home=home, env={})
            self.assertEqual(old, os.path.join(home, ".herdr", "tasks", ".reach.json"))         # not migrated: the old place
            os.makedirs(os.path.join(home, ".local", "share", "shepherdr"))
            with open(os.path.join(home, ".local", "share", "shepherdr", "LAYOUT"), "w") as f:
                f.write("2\n")
            self.assertEqual(directory.reach_path(home=home, env={}), os.path.join(home, ".local", "share", "shepherdr", "tasks", ".reach.json"))


class SameRowsAsMachines(unittest.TestCase):
    """machines' own directory() (herdr-task assistants) and the hook's reader build their rows with one code."""

    def test_machines_imports_the_builders_back(self):
        self.assertIs(machines.nodes, directory.nodes)
        self.assertIs(machines.route_text, directory.route_text)

    def test_the_same_cache_gives_the_same_rows(self):
        with tempfile.TemporaryDirectory() as store:
            reach = os.path.join(store, ".reach.json")
            with open(reach, "w") as f:
                json.dump({"at": machines.now(), "graph": GRAPH}, f)
            with mock.patch.object(machines, "REACH", reach), mock.patch.object(machines, "STORE", store):
                d, rows = machines.directory()               # a fresh map: read, not probed
            self.assertEqual(d["graph"], GRAPH)
            self.assertEqual(rows, directory.read(reach)[0])
            self.assertEqual(len(rows), 3)

    def test_a_machine_in_the_map_twice_is_listed_once(self):
        self.assertEqual(sorted(n["name"] for n in directory.nodes(GRAPH)), ["here", "vm-a", "vm-b"])


class MachineRows(unittest.TestCase):
    """M5.5: what `machines reach --json` lists per machine is built by directory.machine_rows, so hp's receive filter (a hook) reads the
    same rows from the cached map that the command printed."""

    def test_the_rows_are_the_commands_machines_one_per_machine_with_the_route_and_the_core(self):
        rows = directory.machine_rows(GRAPH)
        self.assertEqual([(r["route"], r["core"]["name"]) for r in rows], [(None, "mac"), ("vm-a", "vm-a"), ("vm-a>vm-b", "vm-b")])
        self.assertEqual(rows[0]["links"][0], {"how": "herdr-core", "to": "vm-a", "ok": True})       # a link without its "next"
        self.assertNotIn("next", json.dumps(rows))

    def test_machines_reach_prints_exactly_these_rows(self):
        import argparse
        import contextlib
        import io
        with mock.patch.object(machines, "reach", return_value={"at": 5, "graph": GRAPH}):
            out = io.StringIO()
            with contextlib.redirect_stdout(out):
                machines.cmd_reach(argparse.Namespace(refresh=False, quiet=False, json=True))
        printed = json.loads(out.getvalue())
        self.assertEqual(printed["machines"], directory.machine_rows(GRAPH))
        self.assertEqual((printed["at"], printed["from"]), (5, "mac"))


class ListGroups(unittest.TestCase):
    """M5.5: `commands.list_groups` is what `list --json` prints, as data, for hp's news loop and `hp status` to import."""

    def test_it_gives_what_cmd_list_prints_one_folder_and_all(self):
        with tempfile.TemporaryDirectory() as tmp:
            folder = os.path.join(tmp, "work", "shop")
            os.makedirs(folder)
            code = (
                "import argparse, contextlib, io, json, sys\n"
                "sys.path.insert(0, %r)\n"
                "from herdr_task import commands\n"
                "from herdr_task.store import Store, locate\n"
                "with Store(locate(%r), write=True) as s:\n"
                "    s.new('one')['state'] = 'needs'\n"
                "    s.new('two')['state'] = 'working'\n"
                "    s.dirty = True\n"
                "def printed(**kw):\n"
                "    out = io.StringIO()\n"
                "    with contextlib.redirect_stdout(out):\n"
                "        commands.cmd_list(argparse.Namespace(**{'all': False, 'folder': None, 'archived': False, 'json': True, **kw}))\n"
                "    return json.loads(out.getvalue())\n"
                "one, everything = commands.list_groups([%r]), commands.list_groups(None)\n"
                "print(json.dumps({'one': one, 'all': everything, 'cmd_one': printed(folder=%r), 'cmd_all': printed(**{'all': True})}))\n"
                % (os.path.join(ROOT, "mods", "tasks", "bin"), folder, folder, folder))
            done = subprocess.run([sys.executable, "-c", code], capture_output=True, text=True, timeout=60, env={
                **os.environ, "HOME": tmp, "HERDR_TASK_STORE": os.path.join(tmp, "tasks"), "PYTHONDONTWRITEBYTECODE": "1"})
            self.assertEqual(done.returncode, 0, done.stderr)
            out = json.loads(done.stdout.strip().splitlines()[-1])
        self.assertEqual(out["one"], [out["cmd_one"]])
        self.assertEqual(out["all"], out["cmd_all"])
        self.assertEqual([t["status"] for t in out["one"][0]["tasks"]], ["needs", "working"])
        self.assertEqual(out["one"][0]["archived"], 0)


class Lean(unittest.TestCase):
    """What a hook pays for: importing it loads layout and nothing heavy, and calling it starts nothing."""

    def run_fresh(self, code, **env):
        done = subprocess.run([sys.executable, "-c", code], capture_output=True, text=True, timeout=60,
                              env={**os.environ, **env, "PYTHONDONTWRITEBYTECODE": "1"})
        self.assertEqual(done.returncode, 0, done.stderr)
        return json.loads(done.stdout.strip().splitlines()[-1])

    def test_it_imports_neither_machines_nor_news_nor_base_and_runs_no_program(self):
        with tempfile.TemporaryDirectory() as store:
            with open(os.path.join(store, ".reach.json"), "w") as f:
                json.dump({"at": 1, "graph": GRAPH}, f)
            out = self.run_fresh(
                "import json, os, subprocess, sys\n"
                "def refuse(*a, **k): raise AssertionError('ran a program')\n"
                "subprocess.run = subprocess.Popen = subprocess.call = subprocess.check_output = os.system = os.popen = refuse\n"
                "sys.path.insert(0, %r)\n"
                "from herdr_task import directory\n"
                "found = directory.read()\n"
                "print(json.dumps({'n': len(found[0]), 'loaded': sorted(m for m in sys.modules if m.startswith('herdr_task'))}))\n" % os.path.join(ROOT, "mods", "tasks", "bin"),
                HERDR_TASK_STORE=store)
        self.assertEqual(out["n"], 3)
        self.assertEqual(out["loaded"], ["herdr_task", "herdr_task.directory", "herdr_task.layout"])

    def test_no_cache_is_a_clean_none_in_a_fresh_interpreter_too(self):
        with tempfile.TemporaryDirectory() as store:
            out = self.run_fresh(
                "import json, sys\nsys.path.insert(0, %r)\nfrom herdr_task import directory\n"
                "print(json.dumps({'found': directory.read()}))\n" % os.path.join(ROOT, "mods", "tasks", "bin"), HERDR_TASK_STORE=store)
        self.assertIsNone(out["found"])


if __name__ == "__main__":
    unittest.main()
