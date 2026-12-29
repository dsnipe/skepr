"""SF-232: Skepr has one window layout. Its left panel follows the Projects add-on, and an update puts the two layouts from before
(skepr, skepr-projects) into it: the one in use wins with its sizes, blocks, options and keys. Everything on throwaway roots; Herdr's
window is a stand-in (a socket and a herdr-app that writes shared.json), never a real one."""
import home_guard  # noqa: F401  (first: every test on a throwaway home, never the real one)
import contextlib
import io
import json
import os
import re
import shutil
import socket
import stat
import subprocess
import sys
import tempfile
import time
import unittest
from importlib.machinery import SourceFileLoader
from unittest import mock

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sh = SourceFileLoader("skepr_one_layout", os.path.join(ROOT, "bin", "skepr")).load_module()
APP, ONE, OTHER = sh.APP, sh.ONE, sh.OTHER
PLAIN, PROJECTS = sh.PANELS[False], sh.PANELS[True]
SCOPE = {"alt-0": "tabs-tasks.lead", **{f"ctrl-alt-{n}": f"projects-sidebar.scope-{n}" for n in range(10)}}
F_KEYS = {"f2": "tabs-tasks.rename-tab", "shift-f2": "tabs-tasks.rename-space"}
NAV = {"alt-down": "tabs-tasks.space-next", "alt-up": "tabs-tasks.space-prev"}  # SF-241: added by the update itself


def load(path):
    with open(path, encoding="utf-8") as f:
        return json.load(f)


def by_id(d):
    out = {}

    def walk(n):
        out[n.get("id")] = n
        for c in n.get("children", []):
            walk(c)
    walk(d)
    return out


def shipped():
    return load(os.path.join(ROOT, "layouts", "skepr.json"))


def shipped_before(name):
    """The two layouts as Skepr shipped them just before: they differed in the left panel and the footer."""
    d = shipped()
    n = by_id(d)
    if name == ONE:
        n["spaces"]["content"] = dict(PLAIN)
        n["sidebar-footer"]["content"]["props"].pop("row")
        n["sidebar-footer"]["size"] = {"px": 97}
    return d


class PowerCut(BaseException):
    pass


class Base(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.top = os.path.realpath(tempfile.mkdtemp(prefix="skepr-one-"))
        cls.fresh = os.path.join(cls.top, "fresh")
        os.makedirs(os.path.join(cls.fresh, APP))
        cls.call(cls.fresh, "install", "--yes")
        # an install of the version before: both layouts, each with its keys, in the record as that version wrote it
        cls.two = os.path.join(cls.top, "two")
        shutil.copytree(cls.fresh, cls.two, symlinks=True)
        p = lambda *rel: os.path.join(cls.two, APP, *rel)
        rec, keys = load(p("data/skepr/installed.json")), load(p("keys.json"))
        for name in (ONE, OTHER):
            text = json.dumps(shipped_before(name), indent=2) + "\n"
            with open(p("layouts", name + ".json"), "w") as f:
                f.write(text)
            rec["files"][sh.lay(name)] = sh.sha_bytes(sh.layout_bytes(text.encode(), panel=False))
            rec["look"][name], rec["blocks"][name] = True, rec["blocks"][ONE]
            keys[f"layout:{name}"] = {**F_KEYS, **(SCOPE if name == OTHER else {})}
        rec["keys"] = {k: v for k, v in rec["keys"].items() if not k.startswith("layout:")}
        for name in (ONE, OTHER):
            for k, v in keys[f"layout:{name}"].items():
                rec["keys"][f"layout:{name} {k}"] = {"value": v, "was": None, "added": True}
        for path, d in (("data/skepr/installed.json", rec), ("keys.json", keys)):
            with open(p(path), "w") as f:
                json.dump(d, f, indent=2)

    @classmethod
    def tearDownClass(cls):
        shutil.rmtree(cls.top, ignore_errors=True)

    @staticmethod
    def call(root, *args, ok=True):
        """bin/skepr on a root, in this process. -> what it said."""
        args = [args[0], "--root", root, *args[1:], *(["--no-build"] if args[0] in ("install", "update") else []), *(["--source", ROOT] if args[0] == "update" else [])]
        out = io.StringIO()
        with contextlib.redirect_stdout(out), contextlib.redirect_stderr(out):
            code = sh.main(args)
        if ok and code:
            raise AssertionError(f"skepr {args} failed:\n{out.getvalue()}")
        return out.getvalue()

    def start(self, base):
        self.root = os.path.join(self.top, "root")
        shutil.rmtree(self.root, ignore_errors=True)
        shutil.copytree(base, self.root, symlinks=True)
        # the links and the record name the root they were made for
        for d, dirs, names in os.walk(self.root):
            for n in dirs + names:
                q = os.path.join(d, n)
                if os.path.islink(q) and os.readlink(q).startswith(base):
                    to = self.root + os.readlink(q)[len(base):]
                    os.remove(q)
                    os.symlink(to, q)
        at = self.p("data/skepr/installed.json")
        with open(at) as f:
            text = f.read().replace(base + "/", self.root + "/")
        with open(at, "w") as f:
            f.write(text)

    def p(self, *rel):
        return os.path.join(self.root, APP, *rel)

    def put(self, rel, d):
        os.makedirs(os.path.dirname(self.p(rel)), exist_ok=True)
        with open(self.p(rel), "w") as f:
            f.write(d if isinstance(d, str) else json.dumps(d, indent=2))

    def get(self, rel):
        return load(self.p(rel))

    def layout(self, name=ONE):
        return by_id(self.get(f"layouts/{name}.json"))

    def switch(self, on):
        path = sh.where_for(self.root).path("settings")
        os.makedirs(os.path.dirname(path), exist_ok=True)
        with open(path, "w") as f:
            json.dump({"everywhere": {} if on else {"off": ["projects"]}}, f)

    def names(self):
        return sorted(n for n in os.listdir(self.p("layouts")) if n != ".state")

    def is_one(self):
        """Nothing of the other name is left, and the install is whole."""
        self.assertEqual(self.names(), ["skepr.json"])
        self.assertFalse(os.path.exists(self.p(f"layouts/.state/{OTHER}.json")))
        rec = self.get("data/skepr/installed.json")
        self.assertNotIn(OTHER, json.dumps({k: rec.get(k) for k in ("files", "keys", "look", "blocks", "lacks", "beside", "joining")}))
        self.assertNotIn(f"layout:{OTHER}", self.get("keys.json"))
        said = self.call(self.root, "doctor")
        self.assertIn("whole", said)
        self.assertNotIn("Skepr projects", said)

    def update(self, *args):
        return self.call(self.root, "update", *args)

    def mine(self, name, px=311):
        """A layout the person changed by hand: a size of theirs and a block of their own."""
        d = shipped_before(name)
        n = by_id(d)
        n["sidebar"]["size"] = {"px": px}
        n["panel-body"]["children"].append({"id": "my-notes", "type": "block", "content": {"mod": "my-notes"}})
        self.put(f"layouts/{name}.json", d)
        return d

    def in_use(self, name, sizes=True):
        self.put("shared.json", {"layout": name, "other": 1})
        if sizes:
            for n, px in ((ONE, 250), (OTHER, 409)):
                self.put(f"layouts/.state/{n}.json", {"nodes": {"panel": {"size": {"px": px}}}, "file": shipped_before(n)})


class Fresh(Base):
    def setUp(self):
        self.start(self.fresh)

    def test_one_layout_with_projects_and_one_footer_row(self):
        self.is_one()
        n = self.layout()
        self.assertEqual(n["spaces"]["content"], PROJECTS)
        self.assertEqual((n["sidebar-footer"]["size"], n["sidebar-footer"]["content"]["props"]), ({"px": 36}, {"footer": True, "row": True}))
        self.assertEqual(self.get("keys.json")["layout:skepr"], {**F_KEYS, **NAV, **SCOPE})

    def test_with_the_add_on_off_from_the_start(self):
        self.root = os.path.join(self.top, "off")
        os.makedirs(self.p())
        self.addCleanup(shutil.rmtree, self.root, True)
        self.switch(False)
        self.call(self.root, "install", "--yes")
        self.assertEqual(self.layout()["spaces"]["content"], PLAIN)
        self.is_one()
        self.assertRegex(self.call(self.root, "install", "--yes"), r"files: \d+ same\n")

    def test_the_switch_and_an_update_each_way(self):
        whole = self.get("layouts/skepr.json")
        for on in (False, True):
            self.switch(on)
            self.assertRegex(self.update(), r"files: \d+ same\n", "Skepr's own either way")
            self.assertEqual(self.layout()["spaces"]["content"], sh.PANELS[on])
            self.assertNotIn("left panel shows", self.update(), "and once only")
        self.assertEqual(self.get("layouts/skepr.json"), whole)

    def test_the_window_did_it_already(self):
        """mods/tabs-tasks/left-panel.js changed the file: it is still Skepr's, for the update, doctor and uninstall."""
        d = self.get("layouts/skepr.json")
        by_id(d)["spaces"]["content"] = dict(PLAIN)
        self.put("layouts/skepr.json", json.dumps(d))
        self.switch(False)
        self.assertRegex(self.update(), r"files: \d+ same\n")
        self.assertNotIn("layouts/", self.call(self.root, "doctor"))
        self.call(self.root, "uninstall")
        self.assertFalse(os.path.exists(self.p("layouts/skepr.json")))

    def test_a_panel_of_their_own_stays(self):
        for own in ({"mod": "my-spaces"}, {"mod": "projects-sidebar", "props": {"view": "spaces"}}, {"mod": "spaces-chat", "props": {"dense": True}}):
            d = shipped()
            by_id(d)["spaces"]["content"] = own
            self.put("layouts/skepr.json", d)
            for on in (False, True):
                self.switch(on)
                self.update()
                self.assertEqual(self.layout()["spaces"]["content"], own)

    def test_the_window_has_the_same_two_panels(self):
        with open(os.path.join(ROOT, "mods", "tabs-tasks", "left-panel.js"), encoding="utf-8") as f:
            js = f.read()
        block = re.search(r"PANELS = (\{.*?\n\});", js, re.S).group(1)
        said = json.loads(re.sub(r",(\s*\})", r"\1", re.sub(r"(\w+):", r'"\1":', block)))
        self.assertEqual(said, {"projects": PROJECTS, "plain": PLAIN})
        self.assertIn(f'LAYOUT = "{ONE}"', js)
        self.assertIn(f'PANEL = "{sh.PANEL}"', js)


class FromTwo(Base):
    def setUp(self):
        self.start(self.two)

    def test_from_projects_untouched(self):
        self.in_use(OTHER)
        self.put("settings.json", {"zoom": 1, "layouts": {"main": {"a": 1}, ONE: {"mine": 1}, OTHER: {"mine": 2}}})
        os.chmod(self.p("settings.json"), 0o600)
        said = self.update()
        self.is_one()
        self.assertEqual(self.get("layouts/skepr.json"), shipped())
        self.assertEqual(self.get("layouts/.state/skepr.json")["nodes"], {"panel": {"size": {"px": 409}}})
        self.assertEqual(self.get("shared.json"), {"layout": ONE, "other": 1}, "Herdr was closed: it opens with Skepr")
        self.assertEqual(self.get("settings.json"), {"zoom": 1, "layouts": {"main": {"a": 1}, ONE: {"mine": 2}}})
        self.assertEqual(stat.S_IMODE(os.stat(self.p("settings.json")).st_mode), 0o600)
        self.assertEqual(self.get("keys.json")["layout:skepr"], {**F_KEYS, **NAV, **SCOPE})
        self.assertIn("are one now: Skepr, with your sizes, blocks and keys from skepr-projects", said)
        self.assertNotIn("you had changed", said)
        again = self.update()
        self.assertRegex(again, r"files: \d+ same\n")
        self.assertNotIn("one now", again)

    def test_from_projects_changed(self):
        given = self.mine(OTHER)
        self.in_use(OTHER)
        keys = self.get("keys.json")
        keys[f"layout:{OTHER}"].update({"f2": "mine.rename", "alt-x": "mine.x"})
        self.put("keys.json", keys)
        self.update()
        self.is_one()
        self.assertEqual(self.get("layouts/skepr.json"), given, "theirs to the letter: it had all that Skepr's has")
        self.assertEqual(self.get("keys.json")["layout:skepr"], {**F_KEYS, **NAV, **SCOPE, "f2": "mine.rename", "alt-x": "mine.x"})
        self.update()
        self.assertEqual(self.get("layouts/skepr.json"), given)
        self.call(self.root, "uninstall")
        self.assertEqual(self.get("layouts/skepr.json"), given, "a layout of theirs stays")
        self.assertEqual(self.get("keys.json").get("layout:skepr"), {"f2": "mine.rename", "alt-x": "mine.x"})

    def test_from_skepr_untouched(self):
        self.in_use(ONE)
        said = self.update()
        self.is_one()
        self.assertEqual(self.get("layouts/skepr.json"), shipped())
        self.assertEqual(self.get("layouts/.state/skepr.json")["nodes"], {"panel": {"size": {"px": 250}}})
        self.assertEqual(self.get("shared.json")["layout"], ONE)
        self.assertIn("keys from skepr. Its left panel shows projects now, since the Projects add-on is on; turn it off", said)
        self.assertNotIn("pick the Skepr layout", said, "it is on")

    def test_from_skepr_changed_with_the_add_on_on_and_off(self):
        for on in (True, False):
            self.start(self.two)
            given = self.mine(ONE)
            self.in_use(ONE)
            self.switch(on)
            said = self.update()
            n = by_id(given)
            n["spaces"]["content"] = sh.PANELS[on]
            n["sidebar-footer"]["content"]["props"]["row"], n["sidebar-footer"]["size"] = True, {"px": 36}
            self.assertEqual(self.get("layouts/skepr.json"), given)
            self.assertEqual("left panel shows projects now" in said, on)
            self.is_one()

    def test_both_changed_the_one_in_use_wins(self):
        for used, other in ((ONE, OTHER), (OTHER, ONE)):
            self.start(self.two)
            given = {n: self.mine(n, px) for n, px in ((ONE, 301), (OTHER, 302))}
            self.in_use(used)
            keys = self.get("keys.json")
            keys[f"layout:{ONE}"]["f2"], keys[f"layout:{OTHER}"]["f2"] = "mine.one", "mine.other"
            self.put("keys.json", keys)
            said = self.update()
            self.assertEqual(self.layout()["sidebar"]["size"], {"px": 301 if used == ONE else 302})
            self.assertEqual(self.get("keys.json")["layout:skepr"]["f2"], "mine.one" if used == ONE else "mine.other")
            self.assertEqual(self.get("keys.json")["layout:skepr"]["alt-0"], "tabs-tasks.lead")
            at = re.search(rf"you had changed the layout {other} too, which wasn't in use: it is kept as (\S+)", said).group(1)
            self.assertEqual(load(at), given[other])
            self.assertIn('f2 = "mine.', said)
            self.is_one()

    def test_another_layout_is_on(self):
        """The one they made their own; both or none: the one whose panel they get."""
        for changed, on, want in (((ONE,), True, 311), ((OTHER,), False, 311), ((ONE, OTHER), True, 302), ((ONE, OTHER), False, 301)):
            self.start(self.two)
            for n in changed:
                self.mine(n, 311 if len(changed) == 1 else 301 if n == ONE else 302)
            self.in_use("main", sizes=False)
            self.switch(on)
            self.update()
            self.assertEqual(self.layout()["sidebar"]["size"], {"px": want}, (changed, on))
            self.assertEqual(self.layout()["spaces"]["content"], sh.PANELS[on])
            self.assertEqual(self.get("shared.json")["layout"], "main")
            self.is_one()

    def test_projects_in_use_with_the_add_on_off(self):
        self.in_use(OTHER)
        self.switch(False)
        self.assertIn("Its left panel shows plain spaces: the Projects add-on is off", self.update())
        self.assertEqual(self.layout()["spaces"]["content"], PLAIN)
        self.is_one()

    def test_a_layout_in_use_that_is_no_json(self):
        self.put(f"layouts/{OTHER}.json", "{ oops")
        self.in_use(OTHER)
        said = self.update()
        at = re.search(r"isn't valid JSON, so Skepr's own is in its place: yours is kept as (\S+)", said).group(1)
        with open(at) as f:
            self.assertEqual(f.read(), "{ oops")
        self.is_one()

    def test_a_dry_run_writes_nothing_and_says_it(self):
        self.mine(OTHER)
        self.in_use(OTHER)
        tree = lambda: {f: self.get(os.path.join(d, f)) for d, _, fs in os.walk(self.p("layouts")) for f in fs}
        before, keys, rec = tree(), self.get("keys.json"), self.get("data/skepr/installed.json")
        said = self.update("--dry-run")
        self.assertIn("the two layouts become one, Skepr, with what is in skepr-projects", said)
        self.assertRegex(said, r"keep +\S+layouts/skepr\.json")
        self.assertEqual((tree(), self.get("keys.json"), self.get("data/skepr/installed.json"), self.get("shared.json")["layout"]), (before, keys, rec, OTHER))
        self.assertFalse(os.path.exists(self.p(".skepr-backup")))

    def test_a_layout_of_that_name_skepr_did_not_put_there_stays(self):
        self.start(self.fresh)
        self.put(f"layouts/{OTHER}.json", {"id": "root", "type": "row", "children": []})
        self.update()
        self.assertEqual(self.names(), [f"{OTHER}.json", "skepr.json"])

    def test_uninstall_without_the_update(self):
        self.mine(ONE)
        self.call(self.root, "uninstall")
        self.assertEqual(self.names(), ["skepr.json"], "theirs stays, Skepr's own goes")

    def test_it_can_stop_anywhere_and_be_run_again(self):
        """A power cut before each write, move and copy of the three steps, from both changed layouts."""
        self.start(self.two)
        given, _ = self.mine(OTHER, 302), self.mine(ONE, 301)
        self.in_use(OTHER)
        self.put("settings.json", {"zoom": 1, "layouts": {ONE: {"mine": 1}, OTHER: {"mine": 2}}})
        keep = os.path.join(self.top, "keep")
        shutil.rmtree(keep, ignore_errors=True)
        shutil.copytree(self.root, keep, symlinks=True)
        self.addCleanup(shutil.rmtree, keep, True)
        real = {(sh, "atomic_write"): sh.atomic_write, (os, "remove"): os.remove, (os, "rename"): os.rename, (shutil, "copy2"): shutil.copy2}
        steps = 0
        for nth in range(1, 200):
            shutil.rmtree(self.root)
            shutil.copytree(keep, self.root, symlinks=True)
            seen = {"n": 0, "in": 0}

            def dying(f):
                def g(*a, **k):
                    if seen["in"]:
                        seen["n"] += 1
                        if seen["n"] == nth:
                            raise PowerCut()
                    return f(*a, **k)
                return g

            def inside(f):
                def g(*a, **k):
                    seen["in"] += 1
                    try:
                        return f(*a, **k)
                    finally:
                        seen["in"] -= 1
                return g
            patches = [mock.patch.object(o, n, dying(f)) for (o, n), f in real.items()]
            patches += [mock.patch.object(sh, n, inside(getattr(sh, n))) for n in ("one_layout_begin", "one_layout_keys", "keep_layout", "one_layout_end")]
            through = False
            with contextlib.ExitStack() as s:
                for x in patches:
                    s.enter_context(x)
                with contextlib.suppress(PowerCut):
                    self.update()
                    through = True
            if through:
                steps = nth - 1
                break
            # whatever Herdr is set to is there and can be read
            self.assertIsInstance(self.get(f"layouts/{self.get('shared.json')['layout']}.json"), dict, nth)
            rec = self.get("data/skepr/installed.json")
            if rec.get("joining"):
                self.assertIn("stopped half way", sh.one_layout_check(sh.Run(self.root, True), rec)[0][0], nth)
            self.update()
            self.assertEqual(self.get("layouts/skepr.json"), given, nth)
            self.assertEqual(self.get("layouts/.state/skepr.json")["nodes"], {"panel": {"size": {"px": 409}}}, nth)
            self.assertEqual(self.get("shared.json")["layout"], ONE, nth)
            self.assertEqual(self.get("settings.json"), {"zoom": 1, "layouts": {ONE: {"mine": 2}}}, nth)
            lost = [os.path.join(d, f) for d, _, fs in os.walk(self.p(".skepr-backup")) for f in fs if f == "skepr.json" and ".state" not in d]
            self.assertTrue(any(by_id(load(x))["sidebar"]["size"] == {"px": 301} for x in lost), nth)
            self.assertEqual(self.names(), ["skepr.json"], nth)
        self.assertGreater(steps, 10)
        self.is_one()


HERDR = """#!{python}
import json, os, sys
app = os.environ["HERDR_APP_HOME"]
with open(app + "/said", "a") as f:
    f.write(json.dumps(sys.argv[1:]) + "\\n")
if sys.argv[2] == "layout.switch" and not os.path.exists(app + "/deaf"):
    d = json.load(open(app + "/shared.json"))
    d["layout"] = json.loads(sys.argv[3])["name"]
    json.dump(d, open(app + "/shared.json", "w"))
sys.exit(1 if os.path.exists(app + "/deaf") else 0)
"""


class HerdrOpen(Base):
    """Herdr's window is open while the update runs: it is told, never written under."""

    def setUp(self):
        self.start(self.two)
        self.bin = os.path.join(self.top, "bin")
        os.makedirs(self.bin, exist_ok=True)
        with open(os.path.join(self.bin, "herdr-app"), "w") as f:
            f.write(HERDR.format(python=sys.executable))
        os.chmod(os.path.join(self.bin, "herdr-app"), 0o755)
        self.enter(mock.patch.dict(os.environ, PATH=self.bin + os.pathsep + os.environ["PATH"]))
        self.enter(mock.patch.object(sh, "herdr_window", lambda r: True))

    def enter(self, patch):
        patch.start()
        self.addCleanup(patch.stop)

    def said(self):
        with contextlib.suppress(FileNotFoundError), open(self.p("said")) as f:
            return [json.loads(x) for x in f]
        return []

    def test_it_is_told_to_show_skepr_and_the_sizes(self):
        self.in_use(OTHER)
        self.update()
        self.assertEqual([(x[1], json.loads(x[2])) for x in self.said()], [("layout.switch", {"name": ONE}), ("layout.resize", {"id": "panel", "px": 409})])
        self.is_one()

    def test_after_mods_changed_it_advises_a_restart_and_leaves_the_mark_for_the_card(self):
        """SF-282. Never a restart of its own; nothing when no mod changed, or no window is open."""
        mark, rel = self.p("data/skepr/restart.json"), f"{APP}/mods/toasts/main.js"

        def older():
            data = b"// an older Skepr's\n"
            with open(os.path.join(self.root, rel), "wb") as f:
                f.write(data)
            rec = self.get("data/skepr/installed.json")
            rec["files"][rel] = sh.fsha(rel, data)
            self.put("data/skepr/installed.json", rec)
        self.update()
        first = os.path.join(self.top, "first")
        os.makedirs(os.path.join(first, APP))
        self.assertNotIn("app.restart", self.call(first, "install", "--yes"), "a first install replaces no mod")
        self.assertFalse(os.path.exists(os.path.join(first, APP, "data/skepr/restart.json")))
        with contextlib.suppress(FileNotFoundError):
            os.remove(mark)
        self.assertNotIn("estart", self.update())
        self.assertFalse(os.path.exists(mark))
        older()
        self.assertNotIn("app.restart", self.update("--dry-run"))
        self.assertFalse(os.path.exists(mark))
        started = int(time.time() * 1000)
        said = self.update()
        self.assertIn("Restart Herdr's window when it suits you", said)
        self.assertIn("Your agents keep running. From a terminal: `herdr-app do app.restart`.", said)
        self.assertGreaterEqual(self.get("data/skepr/restart.json")["at"], started)
        self.assertNotIn("app.restart", [x[1] for x in self.said()])
        os.remove(mark)
        for window, words in ((None, "If Herdr's window is open, restart it"), (False, None)):
            older()
            with mock.patch.object(sh, "herdr_window", lambda r: window):
                said = self.update()
            self.assertIn(words, said) if words else self.assertNotIn("app.restart", said)
            self.assertEqual(os.path.exists(mark), window is None)
            with contextlib.suppress(FileNotFoundError):
                os.remove(mark)

    def test_it_is_not_told_when_it_shows_another(self):
        self.in_use(ONE)
        self.update()
        self.assertEqual(self.said(), [])
        self.is_one()

    def test_it_can_not_be_told_so_the_old_one_stays_and_works(self):
        given = self.mine(OTHER)
        self.in_use(OTHER)
        self.put("deaf", "")
        said = self.update()
        self.assertIn("pick Skepr (Ctrl+Shift+L), your sizes are in it", said)
        self.assertEqual(self.get(f"layouts/{OTHER}.json"), given)
        self.assertIn("projects-sidebar.scope-1", json.dumps(self.get("keys.json")[f"layout:{OTHER}"]))
        self.assertEqual(self.get("shared.json")["layout"], OTHER)
        doctor = self.call(self.root, "doctor")
        self.assertIn("pick Skepr (Ctrl+Shift+L), then run", doctor)
        self.assertIn("whole", doctor)
        # what they do in the new one meanwhile stays
        self.put("shared.json", {"layout": ONE})
        d = self.get("layouts/skepr.json")
        by_id(d)["sidebar"]["size"] = {"px": 377}
        self.put("layouts/skepr.json", d)
        self.put("layouts/.state/skepr.json", {"nodes": {"panel": {"size": {"px": 500}}}})
        keys = self.get("keys.json")
        keys[f"layout:{ONE}"]["f2"] = "mine.later"
        self.put("keys.json", keys)
        self.assertNotIn("otherwise", self.update())
        self.assertEqual(self.layout()["sidebar"]["size"], {"px": 377})
        self.assertEqual(self.get("layouts/.state/skepr.json")["nodes"]["panel"]["size"], {"px": 500})
        self.assertEqual(self.get("keys.json")["layout:skepr"], {**F_KEYS, **NAV, **SCOPE, "f2": "mine.later"})
        self.is_one()

    def test_what_they_do_in_the_old_one_until_it_goes_comes_along(self):
        """Told or closed at the next update, from an untouched layout and from a changed one."""
        for changed in (False, True):
            for closed in (False, True):
                self.start(self.two)
                if changed:
                    self.mine(OTHER)
                self.in_use(OTHER)
                self.put("settings.json", {"layouts": {OTHER: {"mine": 1}}})
                self.put("deaf", "")
                self.update()
                self.assertEqual(self.get("settings.json")["layouts"][OTHER], {"mine": 1}, "Herdr still shows it, with its settings")
                given = self.mine(OTHER, 355)
                self.put(f"layouts/.state/{OTHER}.json", {"nodes": {"panel": {"size": {"px": 611}}}})
                self.put("settings.json", {"layouts": {ONE: {"mine": 1}, OTHER: {"mine": 2}}})
                keys = self.get("keys.json")
                keys[f"layout:{OTHER}"]["f2"] = "mine.later"
                self.put("keys.json", keys)
                os.remove(self.p("deaf"))
                with mock.patch.object(sh, "herdr_window", lambda r: not closed):
                    self.update()
                self.assertEqual(self.get("layouts/skepr.json"), given, (changed, closed))
                self.assertEqual(self.get("layouts/.state/skepr.json")["nodes"]["panel"]["size"], {"px": 611})
                self.assertEqual(self.get("settings.json"), {"layouts": {ONE: {"mine": 2}}})
                self.assertEqual(self.get("keys.json")["layout:skepr"]["f2"], "mine.later")
                self.assertEqual(self.get("shared.json")["layout"], ONE)
                self.is_one()

    def waiting(self):
        """An update that couldn't tell Herdr; the next one can."""
        self.start(self.two)
        self.in_use(OTHER)
        self.put("settings.json", {"layouts": {OTHER: {"mine": 1}}})
        self.put("deaf", "")
        self.update()
        os.remove(self.p("deaf"))

    def change(self, name, n):
        """All four things the person can change in a layout, with n in each."""
        d = self.get(f"layouts/{name}.json")
        by_id(d)["sidebar"]["size"] = {"px": 300 + n}
        self.put(f"layouts/{name}.json", d)
        self.put(f"layouts/.state/{name}.json", {"nodes": {"panel": {"size": {"px": 600 + n}}}})
        settings, keys = self.get("settings.json"), self.get("keys.json")
        settings["layouts"][name] = {"mine": n}
        keys[f"layout:{name}"]["f2"] = f"mine.{n}"
        self.put("settings.json", settings)
        self.put("keys.json", keys)

    def has(self, n):
        self.assertEqual(self.layout()["sidebar"]["size"], {"px": 300 + n})
        self.assertEqual(self.get("layouts/.state/skepr.json")["nodes"]["panel"]["size"], {"px": 600 + n})
        self.assertEqual(self.get("settings.json"), {"layouts": {ONE: {"mine": n}}})
        self.assertEqual(self.get("keys.json")["layout:skepr"], {**F_KEYS, **NAV, **SCOPE, "f2": f"mine.{n}"})
        self.is_one()

    def since(self, said, goes, holds, n):
        """The one line about the layout that goes, and all four things in the copy it names."""
        kept = re.search(rf"(?:you changed the layout {goes} since the last update|the last update stopped half way, and the layout {goes} isn't as it was before it) \(blocks, panel sizes, settings, keys\); {holds} holds, and {goes} as it was is kept in (\S+)", said).group(1)
        self.assertEqual(len(re.findall("since the last update|isn't as it was before it", said)), 1)
        self.assertEqual(by_id(load(f"{kept}/layouts/{goes}.json"))["sidebar"]["size"], {"px": 300 + n})
        self.assertEqual(load(f"{kept}/layouts/.state/{goes}.json")["nodes"]["panel"]["size"], {"px": 600 + n})
        self.assertEqual(load(f"{kept}/settings.json")["layouts"][goes], {"mine": n})
        self.assertEqual(load(f"{kept}/keys.json")[f"layout:{goes}"]["f2"], f"mine.{n}")

    def test_changed_in_the_old_one_then_skepr_picked_as_told(self):
        """Skepr is in use and was carried to the end: it stays exactly as it is."""
        self.waiting()
        self.change(OTHER, 5)
        self.put("shared.json", {"layout": ONE})
        was = [self.get(f) for f in ("layouts/skepr.json", "layouts/.state/skepr.json")] + [self.get("keys.json")["layout:skepr"]]
        os.remove(self.p("said"))
        self.since(self.update(), OTHER, ONE, 5)
        self.assertEqual(self.said(), [])
        self.assertEqual([self.get(f) for f in ("layouts/skepr.json", "layouts/.state/skepr.json")] + [self.get("keys.json")["layout:skepr"]], was)
        self.assertEqual(self.get("settings.json"), {"layouts": {ONE: {"mine": 1}}})
        self.is_one()

    def test_changed_in_skepr_only_then_back_in_the_old_one(self):
        """Herdr shows the old one: it is carried again whole."""
        self.waiting()
        self.change(ONE, 4)
        self.since(self.update(), ONE, OTHER, 4)
        self.assertEqual((self.get("layouts/skepr.json"), self.get("settings.json")), (shipped(), {"layouts": {ONE: {"mine": 1}}}))
        self.is_one()

    def test_a_key_of_theirs_taken_out_of_skepr_stays_out(self):
        self.start(self.two)
        keys = self.get("keys.json")
        keys[f"layout:{OTHER}"]["alt-x"] = "mine.x"
        self.put("keys.json", keys)
        self.in_use(OTHER)
        self.put("deaf", "")
        self.update()
        keys = self.get("keys.json")
        self.assertEqual(keys[f"layout:{ONE}"].pop("alt-x"), "mine.x")
        self.put("keys.json", keys)
        self.put("shared.json", {"layout": ONE})
        self.update()
        self.assertEqual(self.get("keys.json")["layout:skepr"], {**F_KEYS, **NAV, **SCOPE})

    def test_the_old_one_is_no_json_any_more(self):
        self.start(self.two)
        given = self.mine(OTHER)
        self.in_use(OTHER)
        self.put("deaf", "")
        self.update()
        os.remove(self.p("deaf"))
        self.put(f"layouts/{OTHER}.json", "{ oops")
        said = self.update()
        kept = re.search(rf"you changed the layout {OTHER} since the last update \(blocks\); {ONE} holds, .* is kept in (\S+)", said).group(1)
        with open(f"{kept}/layouts/{OTHER}.json") as f:
            self.assertEqual(f.read(), "{ oops")
        self.assertEqual(self.get("layouts/skepr.json"), given, "what came along before stays")
        self.is_one()

    def test_changed_in_both_while_it_waits_the_one_in_use_holds_whole(self):
        for used, other in ((ONE, OTHER), (OTHER, ONE)):
            self.waiting()
            self.change(ONE, 6)
            self.change(OTHER, 7)
            self.put("shared.json", {"layout": used})
            self.since(self.update(), other, used, 6 if other == ONE else 7)
            self.has(6 if used == ONE else 7)

    def test_nothing_changed_while_it_waits(self):
        for used in (ONE, OTHER):
            self.waiting()
            self.put("shared.json", {"layout": used})
            said = self.update()
            self.assertNotRegex(said, "since the last update|otherwise")
            self.assertEqual((self.get("layouts/skepr.json"), self.get("settings.json")), (shipped(), {"layouts": {ONE: {"mine": 1}}}))
            self.is_one()

    def test_stopped_half_way_then_skepr_picked_and_a_key_set(self):
        self.in_use(OTHER)
        with mock.patch.object(sh, "one_layout_end", side_effect=PowerCut()), contextlib.suppress(PowerCut):
            self.update()
        self.put("shared.json", {"layout": ONE})
        keys = self.get("keys.json")
        keys[f"layout:{ONE}"]["f2"] = "mine.later"
        self.put("keys.json", keys)
        self.update()
        self.assertEqual(self.get("keys.json")["layout:skepr"], {**F_KEYS, **NAV, **SCOPE, "f2": "mine.later"})
        self.is_one()

    def test_stopped_half_way_then_both_changed(self):
        """After the carry was finished the one in use holds; before that the old one, whichever Herdr shows."""
        for step in ("merge_keys", "one_layout_keys"):
            for used in (ONE, OTHER):
                self.start(self.two)
                self.in_use(OTHER)
                self.put("settings.json", {"layouts": {OTHER: {"mine": 1}}})
                with mock.patch.object(sh, step, side_effect=PowerCut()), contextlib.suppress(PowerCut):
                    self.update()
                keys = self.get("keys.json")
                keys.setdefault(f"layout:{ONE}", {})
                self.put("keys.json", keys)
                self.change(ONE, 6)
                self.change(OTHER, 7)
                self.put("shared.json", {"layout": used})
                holds = ONE if used == ONE and step == "merge_keys" else OTHER
                self.since(self.update(), OTHER if holds == ONE else ONE, holds, 7 if holds == ONE else 6)
                self.has(6 if holds == ONE else 7)

    def test_the_second_carry_stops_half_way_then_skepr_picked(self):
        self.waiting()
        self.change(OTHER, 7)
        with mock.patch.object(sh, "one_layout_keys", side_effect=PowerCut()), contextlib.suppress(PowerCut):
            self.update()
        self.put("shared.json", {"layout": ONE})
        self.update()
        self.has(7)

    def test_the_line_of_a_run_that_stopped_is_said_by_the_next(self):
        self.waiting()
        self.change(ONE, 4)
        with mock.patch.object(sh, "one_layout_keys", side_effect=PowerCut()), contextlib.suppress(PowerCut):
            self.update()
        with self.assertRaisesRegex(AssertionError, "stopped half way: run"):   # doctor ends with an error
            self.call(self.root, "doctor")
        self.since(self.update(), ONE, OTHER, 4)
        self.is_one()

    def test_skepr_picked_as_told_and_that_update_stops(self):
        self.waiting()
        self.put("shared.json", {"layout": ONE})
        with mock.patch.object(sh, "one_layout_keys", side_effect=PowerCut()), contextlib.suppress(PowerCut):
            self.update()
        with self.assertRaisesRegex(AssertionError, "stopped half way: run"):
            self.call(self.root, "doctor")
        self.update()
        self.is_one()

    def test_stopped_after_the_old_one_went_the_lines_are_still_said(self):
        self.in_use(OTHER)
        keys = self.get("keys.json")
        keys[f"layout:{ONE}"]["f2"], keys[f"layout:{OTHER}"]["f2"] = "mine.one", "mine.other"
        self.put("keys.json", keys)
        real = sh.one_layout_end

        def stops(*a):
            real(*a)
            raise PowerCut()
        with mock.patch.object(sh, "one_layout_end", stops), contextlib.suppress(PowerCut):
            self.update()
        self.assertFalse(os.path.exists(self.p(f"layouts/{OTHER}.json")))
        said = self.update()
        kept = re.search(r'keys you had set in the layout skepr and otherwise in the one in use, which stays: f2 = "mine.one" \(your keys as they were: (\S+)\)', said).group(1)
        self.assertEqual(load(kept)["layout:skepr"]["f2"], "mine.one")
        self.assertEqual(self.get("keys.json")["layout:skepr"]["f2"], "mine.other")
        self.is_one()

    def test_the_old_one_is_deleted_by_hand_before_it_goes(self):
        """While it waits, and after a stop: what was carried stays."""
        for step in (None, "one_layout_keys"):
            self.start(self.two)
            given = self.mine(OTHER)
            self.in_use(OTHER)
            if step:
                with mock.patch.object(sh, step, side_effect=PowerCut()), contextlib.suppress(PowerCut):
                    self.update()
            else:
                self.put("deaf", "")
                self.update()
                os.remove(self.p("deaf"))
            os.remove(self.p(f"layouts/{OTHER}.json"))
            self.update()
            self.assertEqual(self.get("layouts/skepr.json"), given, step)
            self.assertEqual(self.get("layouts/.state/skepr.json")["nodes"]["panel"]["size"], {"px": 409}, step)
            self.is_one()

    def test_the_old_one_is_put_right_while_it_waits(self):
        self.start(self.two)
        self.in_use(OTHER)
        self.put(f"layouts/{OTHER}.json", "{ oops")
        self.put("deaf", "")
        self.update()
        given = self.mine(OTHER, 355)
        os.remove(self.p("deaf"))
        self.assertNotIn("isn't valid JSON", self.update())
        self.assertEqual(self.get("layouts/skepr.json"), given)
        self.is_one()

    def test_the_old_one_is_still_no_json_and_skepr_was_changed(self):
        self.start(self.two)
        self.in_use(OTHER)
        self.put(f"layouts/{OTHER}.json", "{ oops")
        self.put("deaf", "")
        self.update()
        given = self.mine(ONE, 366)
        os.remove(self.p("deaf"))
        self.assertIn("isn't valid JSON, so the Skepr you have stays", self.update())
        self.assertEqual(self.layout()["sidebar"]["size"], {"px": 366})
        self.assertEqual(by_id(given)["my-notes"], self.layout()["my-notes"])
        self.is_one()

    def test_the_old_ones_keys_hold_whole(self):
        """One they took out of it stays out, one they set only in Skepr goes, and Skepr's from before the first carry are there."""
        self.start(self.two)
        keys = self.get("keys.json")
        keys[f"layout:{OTHER}"]["alt-x"] = "mine.x"
        keys[f"layout:{ONE}"]["alt-z"] = "mine.z"
        self.put("keys.json", keys)
        self.in_use(OTHER)
        self.put("deaf", "")
        self.update()
        os.remove(self.p("deaf"))
        keys = self.get("keys.json")
        del keys[f"layout:{OTHER}"]["alt-x"]
        keys[f"layout:{ONE}"]["alt-y"] = "mine.y"
        self.put("keys.json", keys)
        self.assertIn(f"you changed the layout {ONE} since the last update (keys); {OTHER} holds", self.update())
        self.assertEqual(self.get("keys.json")["layout:skepr"], {**F_KEYS, **NAV, **SCOPE, "alt-z": "mine.z"})
        self.is_one()

    def test_nothing_is_called_changed_by_the_person_after_a_stop(self):
        for step in ("one_layout_keys", "merge_keys", "one_layout_end"):
            self.start(self.two)
            self.mine(OTHER)
            self.in_use(OTHER)
            with mock.patch.object(sh, step, side_effect=PowerCut()), contextlib.suppress(PowerCut):
                self.update()
            self.assertNotIn("you changed the layout", self.update(), step)
            self.is_one()

    def test_a_block_of_their_own_in_the_left_panel(self):
        d = shipped_before(OTHER)
        by_id(d)["spaces"]["content"] = {"mod": "my-list"}
        self.put(f"layouts/{OTHER}.json", d)
        self.in_use(OTHER)
        said = self.update()
        self.assertIn("are one now: Skepr", said)
        self.assertNotIn("Its left panel", said)
        self.assertEqual(self.layout()["spaces"]["content"], {"mod": "my-list"})

    def test_a_panel_dragged_while_the_update_runs(self):
        self.in_use(OTHER)
        real = sh.one_layout_keys

        def dragged(*a):
            self.put(f"layouts/.state/{OTHER}.json", {"nodes": {"panel": {"size": {"px": 444}}}})
            return real(*a)
        with mock.patch.object(sh, "one_layout_keys", dragged):
            self.update()
        self.assertIn(["layout.resize", {"id": "panel", "px": 444}], [[x[1], json.loads(x[2])] for x in self.said()])

    def test_stopped_from_skepr_then_the_other_picked(self):
        self.in_use(ONE)
        self.put("settings.json", {"layouts": {}})
        with mock.patch.object(sh, "one_layout_keys", side_effect=PowerCut()), contextlib.suppress(PowerCut):
            self.update()
        self.change(OTHER, 8)
        self.put("shared.json", {"layout": OTHER})
        self.update()
        self.has(8)

    def test_the_next_update_tells_it_again(self):
        self.in_use(OTHER)
        self.put("deaf", "")
        self.update()
        os.remove(self.p("deaf"))
        self.update()
        self.assertEqual(self.get("shared.json")["layout"], ONE)
        self.is_one()


class Window(unittest.TestCase):
    def test_open_closed_or_not_known(self):
        top = tempfile.mkdtemp(prefix="sk-")
        self.addCleanup(shutil.rmtree, top, True)
        os.makedirs(os.path.join(top, APP))
        r = sh.Run(top, False)
        at = os.path.join(top, APP, "herdr-app.sock")
        self.assertIs(sh.herdr_window(r), False)
        s = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
        try:
            s.bind(at)
        except OSError as e:   # a sandbox, or a temporary folder with a long name
            s.close()
            self.skipTest(f"no socket can be made here: {e}")
        self.assertIs(sh.herdr_window(r), False, "one left behind by a window that is gone")
        s.listen(1)
        self.assertIs(sh.herdr_window(r), True)
        s.close()
        with mock.patch.object(sh.socket, "socket", side_effect=lambda *a: mock.Mock(connect=mock.Mock(side_effect=PermissionError()))):
            self.assertIsNone(sh.herdr_window(r))


if __name__ == "__main__":
    unittest.main()
