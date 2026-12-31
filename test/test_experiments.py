"""Experiments (SF-259, docs/experiments.md): an add-on that is off, and named nowhere, until `skepr experiments on <id>`. The lists of
them agree, the command keeps them, herdr-task and the prompts are silent of one that is off, and an update from a version where
they were on turns them off, says so once and loses nothing of the layout. Every try is on a throwaway root."""
import home_guard  # noqa: F401  (first: every test on a throwaway home, never the real one)
import argparse
import importlib.util
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import unittest
from importlib.machinery import SourceFileLoader
from unittest import mock

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
BIN = os.path.join(ROOT, "mods", "tasks", "bin")
SKEPR = os.path.join(ROOT, "bin", "skepr")
APP = ".config/herdr-app"
sys.path.insert(0, BIN)
from herdr_task import assistant_settings, autopilot, base, help as topics, scheduler  # noqa: E402

loader = SourceFileLoader("skepr_installer_experiments", SKEPR)
sh = importlib.util.module_from_spec(importlib.util.spec_from_loader(loader.name, loader))
loader.exec_module(sh)
BLOCK = "skepr-insights"
# (the usage log's add-on, "Usage log", is an ordinary one: SF-261)
NAMES = re.compile(r"autopilot|(?<!usage )insight|experiment|heartbeat", re.I)


def words(*path):
    with open(os.path.join(ROOT, *path), encoding="utf-8") as f:
        return f.read()


def find(node, i):
    if node.get("id") == i:
        return node
    return next((x for x in (find(c, i) for c in node.get("children") or []) if x), None)


class Lists(unittest.TestCase):
    def test_every_list_of_them_is_the_manifests(self):
        marked = [a["id"] for a in json.loads(words("lib", "addons.json"))["addons"] if a.get("experiment")]
        self.assertEqual(marked, ["autopilot", "calls", "insights"])
        self.assertEqual((list(base.EXPERIMENTS), list(sh.EXPERIMENTS)), (marked, marked))
        for path in (("lib", "addons.js"), ("service", "window.ts")):
            got = re.search(r"EXPERIMENTS = (\[.*?\])", words(*path)).group(1)
            self.assertEqual(json.loads(got), marked, path)

    def test_the_blocks_place_is_the_same_in_the_window_and_the_installer(self):
        js = words("mods", "tabs-tasks", "experiment-blocks.js")
        places = re.search(r"PLACES = (\{.*?\}\});", js, re.S).group(1)
        self.assertEqual(json.loads(places), sh.TRIED)
        self.assertIn(f'"{sh.BLOCKS_KEPT[len(APP) + 1:]}"', js)

    def test_one_that_needs_another_addon_never_needs_an_experiment_unmarked(self):
        addons = json.loads(words("lib", "addons.json"))["addons"]
        for a in addons:
            if not a.get("experiment"):
                self.assertFalse(set(a.get("needs") or []) & set(base.EXPERIMENTS), a["id"])
            else:
                self.assertTrue(a["switch"], a["id"])


class Command(unittest.TestCase):
    def setUp(self):
        self.home = tempfile.mkdtemp(prefix="skepr-exp-")
        self.addCleanup(shutil.rmtree, self.home, True)
        self.settings = os.path.join(self.home, "settings.json")

    def ran(self, *argv, entry=os.path.join(BIN, "herdr-task")):
        env = {"HOME": self.home, "PATH": "/usr/bin:/bin", "HERDR_TASK_SETTINGS": self.settings,
               "HERDR_TASK_STORE": os.path.join(self.home, "tasks")}
        return subprocess.run([sys.executable, entry, *argv], env=env, capture_output=True, text=True, timeout=60)

    def kept(self):
        with open(self.settings) as f:
            return json.load(f)["everywhere"]

    def test_on_and_off_through_skepr(self):
        r = self.ran("experiments", entry=SKEPR)
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertEqual([x.split()[:2] for x in r.stdout.splitlines()], [["autopilot", "off"], ["calls", "off"], ["insights", "off"]])
        with open(self.settings, "w") as f:
            json.dump({"everywhere": {"off": ["voice"], "theme": "x"}}, f)
        r = self.ran("experiments", "on", "insights", "autopilot", entry=SKEPR)
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertIn("Insights is on now.", r.stdout)
        self.assertEqual(self.kept(), {"off": ["voice"], "theme": "x", "experiments": ["insights", "autopilot"]})
        self.assertIn("on already", self.ran("experiments", "on", "insights", entry=SKEPR).stdout)
        r = self.ran("experiments", "off", "insights", "autopilot", entry=SKEPR)
        self.assertIn("What it kept stays", r.stdout)
        self.assertEqual(self.kept(), {"off": ["voice"], "theme": "x"})
        r = self.ran("experiments", "on", "nope", entry=SKEPR)
        self.assertEqual(r.returncode, 1)
        self.assertIn("autopilot, calls, insights.", r.stderr)
        self.assertEqual(self.ran("experiments", "on", entry=SKEPR).returncode, 2)

    def test_a_copy_of_another_machines_settings_isnt_switched_here(self):
        with open(self.settings, "w") as f:
            json.dump({"pushed_from": "vm-demo", "everywhere": {}}, f)
        r = self.ran("experiments", "on", "insights")
        self.assertNotEqual(r.returncode, 0)
        self.assertIn("switch it there", r.stderr)

    def test_herdr_tasks_help_names_none_that_is_off(self):
        asks = (("--help",), ("stats", "--help"), ("feedback", "--help"), ("addons", "--help"), ("addons",), ("help",), ("help", "--help"), ("merge", "--help"))
        for argv in asks:
            r = self.ran(*argv)
            self.assertEqual(r.returncode, 0, (argv, r.stderr))
            self.assertIsNone(NAMES.search(r.stdout), (argv, NAMES.search(r.stdout)))
        self.ran("experiments", "on", "autopilot", "insights")
        self.assertIn("autopilot", self.ran("--help").stdout)
        self.assertIn("--insights", self.ran("stats", "--help").stdout)
        for name in ("insights", "autopilot"):
            self.assertIn(f"herdr-task help {name}", self.ran("help").stdout)

    def test_the_usage_log_is_an_ordinary_addon_now(self):
        """On with nothing set, off by its switch, and `skepr experiments on usage` says so and changes nothing, whatever the settings hold."""
        self.assertIn("Usage log (usage): on", self.ran("addons").stdout)
        for e, on in (({}, True), ({"experiments": ["usage", "insights"]}, True), ({"off": ["usage"]}, False), ({"off": ["insights", "voice"]}, False),
                      ({"off": ["insights"], "experiments": ["usage"]}, True), ({"off": ["usage"], "experiments": ["usage"]}, False)):
            with self.subTest(e):
                with open(self.settings, "w") as f:
                    json.dump({"everywhere": e}, f)
                self.assertIn(f"Usage log (usage): {'on' if on else 'off'}", self.ran("addons").stdout)
                for do in ("on", "off"):
                    r = self.ran("experiments", do, "usage", entry=SKEPR)
                    self.assertEqual(r.returncode, 0, r.stderr)
                    self.assertIn("Usage log is an ordinary add-on now, not an experiment: on for everybody unless switched off.", r.stdout)
                    self.assertIn(f"It is {'on' if on else 'off'} here", r.stdout)
                self.assertEqual(self.kept(), e)
        r = self.ran("experiments", "on", "usage", "insights", entry=SKEPR)   # the other one is turned on all the same
        self.assertIn("Insights is on now.", r.stdout)
        with open(self.settings, "w") as f:
            json.dump({"everywhere": {"off": ["insights", "voice"]}}, f)
        self.assertIn("Usage log is on now", self.ran("addons", "on", "usage").stdout)
        self.assertEqual(self.kept(), {"off": ["voice"]})
        self.assertIn("Usage log is off now", self.ran("addons", "off", "usage").stdout)
        self.assertEqual(self.kept(), {"off": ["voice", "insights", "usage"]})   # both ids: an older linked machine knows the first
        r = self.ran("help", "usage")
        self.assertNotEqual(r.returncode, 0)
        self.assertIn("The Usage log add-on is off on this machine", r.stderr)
        self.assertIn("Don't bring it up", r.stderr)

    def test_its_command_still_works_and_says_it_is_off(self):
        r = self.ran("autopilot", "list")
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertIn("`skepr experiments on autopilot` turns it on", r.stdout)

    def test_a_topic_asked_by_name_says_it_is_off(self):
        for name in ("insights", "autopilot"):   # an Assistant told of it before an update asks for it still
            r = self.ran("help", name)
            self.assertNotEqual(r.returncode, 0)
            self.assertIn(f"skepr experiments on {name}", r.stderr)
            self.assertIn("Don't bring it up", r.stderr)
            self.assertEqual("`herdr-task help usage`" in r.stderr, name == "insights")


class Prompts(unittest.TestCase):
    def on(self, *ids, off=()):
        p = os.path.join(tempfile.mkdtemp(prefix="skepr-exp-"), "settings.json")
        self.addCleanup(shutil.rmtree, os.path.dirname(p), True)
        with open(p, "w") as f:
            json.dump({"everywhere": {"experiments": list(ids), "off": list(off)}}, f)
        return mock.patch.dict(os.environ, {"HERDR_TASK_SETTINGS": p})

    def test_the_role_templates_name_none(self):
        for name in sorted(os.listdir(os.path.join(ROOT, "templates"))):
            self.assertIsNone(NAMES.search(words("templates", name)), (name, NAMES.search(words("templates", name))))

    def test_an_assistants_settings_have_a_line_only_for_one_that_is_on(self):
        keys = lambda: {r["key"]: r["text"] for r in assistant_settings.rows("sp1", {})}
        with self.on():
            self.assertIsNone(NAMES.search(assistant_settings.block(assistant_settings.rows("sp1", {}))))
        with self.on("autopilot"):
            self.assertIn("herdr-task help autopilot", keys()["autopilot"])
            self.assertNotIn("insights", keys())
        with self.on("insights"):
            self.assertIn("how are my projects doing?", keys()["insights"])
            self.assertIn("herdr-task help insights", keys()["insights"])
        with self.on("usage"):   # left from when it was one: no line of its own
            self.assertNotIn("insights", keys())

    def test_the_topics_have_the_parts_that_are_on(self):
        text = lambda name: topics.topics()[name][1]
        with self.on():
            self.assertEqual(sorted(topics.topics()), ["home", "mods", "usage"])
            self.assertIn("usage.jsonl", text("usage"))
            self.assertIsNone(NAMES.search(text("usage")))
        with self.on(off=["usage"]):
            self.assertEqual(sorted(topics.topics()), ["home", "mods"])
        with self.on("insights"):
            self.assertIn("herdr-task stats", text("insights"))
            self.assertNotIn("usage.jsonl", text("insights"))
        with self.on("autopilot"):
            self.assertIn("Autopilot wakes", text("usage"))
            self.assertIn("never ask the person anything", text("autopilot"))

    def test_a_running_assistant_is_told_once_that_one_went_off(self):
        told = []
        k = {"state": "live", "turn": 3, "labels": {"herdr.space": "sp1", assistant_settings.LABEL: "autopilot:abc123"}}
        with self.on(), mock.patch.object(assistant_settings, "STATE", os.path.join(tempfile.mkdtemp(), "s.json")), \
                mock.patch.object(assistant_settings, "coordinators", lambda: ["t1"]), mock.patch.object(assistant_settings, "is_coordinator", lambda k: True), \
                mock.patch.object(assistant_settings, "hc_json", lambda *a: k), \
                mock.patch("herdr_task.news.news_send", lambda addr, text, how, labels: told.append((text, labels)) or True):
            assistant_settings.settings_pass({}, {})
            self.assertIn('name="autopilot" value="gone"', told[0][0])
            self.assertIn("don't bring it up", told[0][0])
            k["labels"].update(told[0][1])
            os.remove(assistant_settings.STATE)
            assistant_settings.settings_pass({}, {})
        self.assertEqual(len(told), 1)


class NothingRuns(unittest.TestCase):
    """Off: the scheduler isn't kept for Autopilot, and its pass doesn't even look, whatever the switches of the spaces say."""

    def test_off_no_pass_and_no_scheduler_for_it(self):
        for on in (False, True):
            looked = []
            with mock.patch.object(autopilot, "addon_off", lambda x: not on), mock.patch.object(autopilot, "state", side_effect=lambda *a, **k: looked.append(1) or (_ for _ in ()).throw(RuntimeError("looked"))):
                try:
                    autopilot.autopilot_pass({})
                except RuntimeError:
                    pass
            self.assertEqual(bool(looked), on)

    def test_off_the_scheduler_isnt_started_for_it(self):
        store = tempfile.mkdtemp(prefix="skepr-exp-")
        self.addCleanup(shutil.rmtree, store, True)
        with open(os.path.join(store, ".autopilot.json"), "w") as f:
            json.dump({"spaces": {"sp1": {"on": True}}}, f)
        for on in (False, True):
            ran = []
            with mock.patch.multiple(scheduler, STORE=store, APP_HOME=store, addon_off=lambda x: not on, store_files=lambda: [], hc_json=lambda *a: None,
                                     run=lambda args: ran.append(args) or subprocess.CompletedProcess(args, 0, "", "")), \
                    mock.patch.object(scheduler.planner_config, "load", lambda: {"projects": {}}):
                got = scheduler.ensure_scheduler()
            self.assertEqual((got["started"], bool(ran)), (on, on))

    def test_off_no_command_wakes_an_assistant(self):
        """"on" and "run-now" wake at once, past the scheduler: off, they refuse, say how to turn it on, and change nothing."""
        home = tempfile.mkdtemp(prefix="skepr-exp-")
        self.addCleanup(shutil.rmtree, home, True)
        state = os.path.join(home, ".autopilot.json")
        with open(state, "w") as f:
            json.dump({"spaces": {"sp1": {"on": True, "folder": home}}}, f)
        was, woke = open(state).read(), []
        for sub in ("on", "run-now"):
            args = argparse.Namespace(autopilot=sub, json=True, space="sp1", everywhere=False, every=None, on=None, heartbeat=None, name=None, space_folder=None, here=False)
            with mock.patch.multiple(autopilot, STORE=home, STATE=state, HEARTBEATS=os.path.join(home, "beats"), window_spaces=lambda: None,
                                     off_note=lambda x: "off: `skepr experiments on autopilot`", deliver=lambda *a: woke.append(a)):
                with self.assertRaises(base.Fail) as e:
                    autopilot.cmd_autopilot(args)
            self.assertIn("skepr experiments on autopilot", str(e.exception))
        self.assertEqual((woke, open(state).read()), ([], was))


class Installed(unittest.TestCase):
    def setUp(self):
        self.root = tempfile.mkdtemp(prefix="skepr-exp-")
        self.addCleanup(shutil.rmtree, self.root, True)
        self.put(f"{APP}/keys.json", {"global": {}})

    def p(self, rel):
        return os.path.join(self.root, rel)

    def put(self, rel, d):
        os.makedirs(os.path.dirname(self.p(rel)), exist_ok=True)
        with open(self.p(rel), "w") as f:
            f.write(d if isinstance(d, str) else json.dumps(d))

    def get(self, rel):
        with open(self.p(rel)) as f:
            return json.load(f)

    def layout(self):
        return self.get(f"{APP}/layouts/skepr.json")

    def tabs(self):
        return [c["id"] for c in find(self.layout(), "panel-body")["children"]]

    def skepr(self, *args):
        p = subprocess.run([sys.executable, SKEPR, *args, "--root", self.root, *(["--no-build"] if args[0] != "doctor" else [])],
                           capture_output=True, text=True, stdin=subprocess.DEVNULL)
        if args[0] != "doctor":
            self.assertEqual(p.returncode, 0, p.stdout + p.stderr)
        return p.stdout

    def turn(self, *ids):
        self.put(".config/skepr/settings.json", {"version": 1, "everywhere": {"experiments": list(ids)} if ids else {}})

    def from_before(self, change=None):
        """An install by the version before experiments: the block in its layout, no mark in its record."""
        self.skepr("install", "--yes")
        d = self.layout()
        kids = find(d, "panel-body")["children"]
        kids.insert(3, json.loads(json.dumps(sh.TRIED["insights"]["node"])))
        shipped = json.dumps(d).encode()
        rec = self.get(f"{APP}/data/skepr/installed.json")
        rec["files"][f"{APP}/layouts/skepr.json"] = sh.sha_bytes(sh.layout_bytes(shipped, tried=False))
        rec.pop("experiments")
        self.put(f"{APP}/data/skepr/installed.json", rec)
        if change:
            change(d)
        self.put(f"{APP}/layouts/skepr.json", json.dumps(d, indent=2) + "\n")
        if os.path.exists(self.p(f"{APP}/data/skepr/blocks.json")):
            os.remove(self.p(f"{APP}/data/skepr/blocks.json"))
        return d

    def used(self):
        self.put(".local/share/skepr/tasks/.autopilot.json", {"spaces": {"sp1": {"on": True}, "sp2": {"on": False}}})
        self.put(".local/state/skepr/service/usage.jsonl", '{"kind":"view","view":"tab","space":"sp1","tab":"s1","ms":9000,"at":1,"from":"window"}\n')

    def test_a_fresh_install_has_none_and_says_nothing_of_them(self):
        out = self.skepr("install", "--yes")
        self.assertIsNone(find(self.layout(), BLOCK))
        self.assertIsNone(NAMES.search(re.sub(re.escape(ROOT) + r"|experiments-hide\S*", "", out)), out)
        self.assertIsNone(NAMES.search(re.sub(re.escape(ROOT), "", self.skepr("doctor"))))
        self.assertIsNone(NAMES.search(words("keys.json")))
        self.assertIsNone(self.bar())
        self.assertNotIn("chat.call", words("keys.json"))
        self.assertNotRegex(out, "(?i)voice call")
        for mod in os.listdir(os.path.join(ROOT, "mods")):
            p = os.path.join(ROOT, "mods", mod, "mod.json")
            if os.path.isfile(p):
                self.assertIsNone(NAMES.search(json.dumps(json.load(open(p)).get("palette"))), mod)

    def test_an_update_with_them_in_use_turns_them_off_says_so_once_and_keeps_everything(self):
        self.from_before()
        self.used()
        kept = {rel: open(self.p(rel)).read() for rel in (".local/share/skepr/tasks/.autopilot.json", ".local/state/skepr/service/usage.jsonl")}
        out = self.skepr("update", "--yes")
        [line] = [x for x in out.splitlines() if "skepr experiments on" in x]
        self.assertIn("off now, as experiments: Autopilot (on in 1 space), Insights (the tab beside Tasks). Nothing they kept is deleted; "
                      "`skepr experiments on autopilot insights` brings them back", line)
        self.assertEqual(self.tabs(), ["files", "changes", "tasks", "artifacts"])
        for rel, text in kept.items():
            self.assertEqual(open(self.p(rel)).read(), text, rel)
        self.assertNotIn("skepr experiments on", self.skepr("update", "--yes"))

    def test_an_update_where_none_was_used_says_nothing(self):
        def no_tab(d):
            body = find(d, "panel-body")
            body["children"] = [c for c in body["children"] if c["id"] != BLOCK]
        self.from_before(no_tab)
        self.put(".config/skepr/settings.json", {"everywhere": {"off": ["autopilot", "usage"]}})
        self.used()
        self.put(".local/state/skepr/service/usage.jsonl", "")
        self.put(f"{APP}/layouts/skepr.json", json.dumps({**self.layout()}))
        out = self.skepr("update", "--yes")
        self.assertNotIn("Autopilot", out)
        self.assertNotIn("nsights", re.sub(re.escape(ROOT) + r"|experiments-hide\S*", "", out))
        self.assertNotIn("skepr experiments on", out)

    ON = "The usage log is on: the screens and buttons you use, kept only on your own machines, never your words. Turn it off in Skepr settings > General"

    def usage(self, everywhere, *how):
        """An install or update over these settings. -> (what it said of the log, Everywhere's settings after, whether herdr-task has it on)"""
        rel = ".config/skepr/settings.json"
        if everywhere is not None:
            self.put(rel, {"version": 1, "everywhere": everywhere, "spaces": {"sp1": {"name": "Shop"}}})
            os.chmod(self.p(rel), 0o600)
        out = self.skepr(*how)
        after = self.get(rel) if os.path.exists(self.p(rel)) else {"everywhere": {}}
        if everywhere is not None:
            self.assertEqual((after["version"], after["spaces"], os.stat(self.p(rel)).st_mode & 0o777), (1, {"sp1": {"name": "Shop"}}, 0o600))
        with mock.patch.dict(os.environ, {"HERDR_TASK_SETTINGS": self.p(rel)}):
            return self.ON in out, after["everywhere"], not base.addon_off("usage")

    def test_the_usage_log_is_on_after_a_fresh_install_which_says_so_once(self):
        self.assertEqual(self.usage(None, "install", "--yes"), (True, {}, True))
        self.assertEqual(self.usage(None, "update", "--yes"), (False, {}, True))

    def test_the_usage_log_after_an_update(self):
        """On where nobody switched it off, said once; off stays off, its id of before experiments kept for older linked machines; "usage" leaves the list of them."""
        for was, says, after, on in (({"theme": "x"}, True, {"theme": "x"}, True),
                                     ({"experiments": ["usage"]}, True, {}, True),
                                     ({"experiments": ["autopilot", "usage"], "off": ["voice"]}, True, {"experiments": ["autopilot"], "off": ["voice"]}, True),
                                     ({"off": ["insights"], "experiments": ["usage"]}, True, {}, True),
                                     ({"off": ["voice", "insights"]}, False, {"off": ["voice", "insights", "usage"]}, False),
                                     ({"off": ["insights", "usage"]}, False, {"off": ["insights", "usage"]}, False),
                                     ({"off": ["usage"]}, False, {"off": ["usage"]}, False),
                                     ({"off": ["usage"], "experiments": ["usage"]}, False, {"off": ["usage"]}, False)):
            with self.subTest(was):
                self.setUp()
                self.from_before()
                rec = self.get(f"{APP}/data/skepr/installed.json")
                rec.pop("usage_log")
                self.put(f"{APP}/data/skepr/installed.json", rec)
                if "voice" in was.get("off", []):
                    self.assertEqual(self.usage(was, "update", "--yes", "--dry-run")[1:], (was, on))   # a dry run writes nothing
                self.assertEqual(self.usage(was, "update", "--yes"), (says, after, on))

    CALLS = "off now, as an experiment: Voice calls (the button beside Search and Ctrl+Shift+Space; dictation stays). Nothing it kept is deleted; `skepr experiments on calls` brings it back"

    def bar(self):
        return next((x for x in find(self.layout(), "work-body").get("floating", []) if x["id"] == "chat-call"), None)

    def from_010(self, change=None):
        """An install by 0.1.0: the call's bar in its layout, its ctrl-shift-space in keys.json, experiments already told."""
        self.skepr("install", "--yes")
        d = self.layout()
        find(d, "work-body").setdefault("floating", []).insert(0, json.loads(json.dumps(sh.TRIED["calls"]["node"])))
        rec = self.get(f"{APP}/data/skepr/installed.json")
        rec["files"][f"{APP}/layouts/skepr.json"] = sh.sha_bytes(sh.layout_bytes(json.dumps(d).encode(), tried=False))
        rec.pop("calls_told")
        rec["keys"]["mod:chat ctrl-shift-space"] = {"value": "chat.call", "was": None, "added": True}
        self.put(f"{APP}/data/skepr/installed.json", rec)
        keys = self.get(f"{APP}/keys.json")
        keys["mod:chat"]["ctrl-shift-space"] = "chat.call"
        self.put(f"{APP}/keys.json", keys)
        if change:
            change(d)
        self.put(f"{APP}/layouts/skepr.json", json.dumps(d, indent=2) + "\n")
        return d

    def test_an_update_from_0_1_0_hides_the_call_keeps_dictation_and_says_so_once(self):
        def mine(d):
            find(d, "sidebar")["size"] = {"px": 311}
            find(d, "panel-body")["children"].append({"id": "mine", "type": "block", "content": {"mod": "notes"}})
        for change in (None, mine):
            with self.subTest(change=bool(change)):
                self.setUp()
                before = self.from_010(change)
                out = self.skepr("update", "--yes")
                [line] = [x for x in out.splitlines() if "skepr experiments on" in x]
                self.assertIn(self.CALLS, line)
                self.assertIsNone(self.bar())
                self.assertNotIn(".new", out)
                keys = self.get(f"{APP}/keys.json")["mod:chat"]
                self.assertNotIn("ctrl-shift-space", keys)
                self.assertEqual(keys["ctrl-shift-d"], "chat.dictate")
                if change:
                    self.assertEqual(find(self.layout(), "sidebar")["size"], {"px": 311})
                    self.assertIn("mine", self.tabs())
                self.assertNotIn("skepr experiments on", self.skepr("update", "--yes"))
                self.turn("calls")
                self.skepr("update", "--yes")
                self.assertEqual(sh.layout_bytes(json.dumps(self.layout()).encode(), tried=False), sh.layout_bytes(json.dumps(before).encode(), tried=False))
                self.turn()
                self.skepr("update", "--yes")
                self.assertIsNone(self.bar())

    def test_a_key_you_bound_to_the_call_yourself_stays(self):
        self.from_010()
        keys = self.get(f"{APP}/keys.json")
        keys["mod:chat"]["ctrl-shift-space"] = "chat.find"
        self.put(f"{APP}/keys.json", keys)
        self.skepr("update", "--yes")
        self.assertEqual(self.get(f"{APP}/keys.json")["mod:chat"]["ctrl-shift-space"], "chat.find")

    def test_voice_off_before_says_nothing_of_the_call_and_both_stay_off(self):
        self.from_010()
        self.put(".config/skepr/settings.json", {"version": 1, "everywhere": {"off": ["voice"]}})
        out = self.skepr("update", "--yes")
        self.assertNotIn("skepr experiments on", out)
        self.assertIsNone(self.bar())
        self.assertEqual(self.get(".config/skepr/settings.json")["everywhere"], {"off": ["voice"]})
        with mock.patch.dict(os.environ, {"HERDR_TASK_SETTINGS": self.p(".config/skepr/settings.json")}):
            self.assertEqual([base.addon_off("voice"), base.addon_off("calls")], [True, True])

    def test_the_call_on_already_stays_on_through_an_update(self):
        self.from_010()
        self.turn("calls")
        out = self.skepr("update", "--yes")
        self.assertNotIn("skepr experiments on", out)
        self.assertIsNotNone(self.bar())

    def test_the_layout_is_the_same_before_and_after(self):
        """Skepr's own and one the person changed: off by the update, on again, off, on: every size, block and order is as it was."""
        def mine(d):
            find(d, "sidebar")["size"] = {"px": 311}
            body = find(d, "panel-body")
            body["children"].insert(0, body["children"].pop(3))
            body["children"].append({"id": "mine", "type": "block", "content": {"mod": "notes"}})
        for change in (None, mine):
            with self.subTest(change=bool(change)):
                self.setUp()
                before = self.from_before(change)
                self.skepr("update", "--yes")
                off = self.layout()
                self.assertIsNone(find(off, BLOCK))
                self.turn("insights")
                out = self.skepr("update", "--yes")
                self.assertNotIn(".new", out)
                self.assertEqual(sh.layout_bytes(json.dumps(self.layout()).encode(), tried=False), sh.layout_bytes(json.dumps(before).encode(), tried=False))
                self.assertEqual([c["id"] for c in find(self.layout(), "panel-body")["children"]], [c["id"] for c in find(before, "panel-body")["children"]])
                self.skepr("update", "--yes")   # an update while it is on doesn't take it
                self.assertIsNotNone(find(self.layout(), BLOCK))
                self.turn()
                self.skepr("update", "--yes")
                self.assertEqual(self.layout(), off)
                self.assertFalse(os.path.exists(self.p(f"{APP}/layouts/skepr.json.new")))

    def test_one_taken_out_while_on_stays_out(self):
        self.skepr("install", "--yes")
        self.turn("insights")
        self.skepr("update", "--yes")
        self.assertIn(BLOCK, self.tabs())
        d = self.layout()
        body = find(d, "panel-body")
        body["children"] = [c for c in body["children"] if c["id"] != BLOCK]
        self.put(f"{APP}/layouts/skepr.json", json.dumps(d, indent=2))
        self.skepr("update", "--yes")
        self.assertNotIn(BLOCK, self.tabs())
        self.assertFalse(os.path.exists(self.p(f"{APP}/layouts/skepr.json.new")))

    def test_uninstall_takes_its_note_too(self):
        self.skepr("install", "--yes")
        self.turn("insights")
        self.skepr("update", "--yes")
        self.assertTrue(os.path.exists(self.p(sh.BLOCKS_KEPT)))
        subprocess.run([sys.executable, SKEPR, "uninstall", "--root", self.root], capture_output=True, check=True)
        self.assertFalse(os.path.exists(self.p(sh.BLOCKS_KEPT)))
        self.assertFalse(os.path.exists(self.p(f"{APP}/layouts/skepr.json")))


if __name__ == "__main__":
    unittest.main()
