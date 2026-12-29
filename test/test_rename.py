"""SF-156: the installer takes over an install from before the rename (Shepherdr 3.1.46) and can put it back.

The old install here has the real shape: this checkout's own files under their names from before, its record, layouts the
person resized, their keys, the data in the `shepherdr` folders. Everything is in a throwaway root. The service, launchd and
systemd are stand-ins (Machine): what runs there is a set of names, never a real program."""
import home_guard  # noqa: F401  (first: every test on a throwaway home, never the real one)
import contextlib
import io
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import unittest
from importlib.machinery import SourceFileLoader
from types import SimpleNamespace
from unittest import mock

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sh = SourceFileLoader("skepr_rename", os.path.join(ROOT, "bin", "skepr")).load_module()
APP, WAS = sh.APP, sh.WAS
MAC = sys.platform == "darwin"
INSIGHTS = next((old, new) for old, new in sh.WAS_MODS.items() if "insights" in old)
TEXT = (".py", ".js", ".ts", ".tsx", ".json", ".md", ".sh", ".html", ".css", ".service", ".plist", ".webmanifest", ".txt", "")
# what the new name's files say, back to what they said before (the installed copies only have to look the part)
BACK = [("SKEPR", "SHEPHERDR"), ("Skepr", "Shepherdr"), ("skepr", "shepherdr")]


def write(p, text):
    os.makedirs(os.path.dirname(p), exist_ok=True)
    with open(p, "w") as f:
        f.write(text)


def before(text):
    for new, old in BACK:
        text = text.replace(new, old)
    return text


def tree(top, skip=()):
    out = {}
    for d, dirs, files in os.walk(top):
        for f in files + [x for x in dirs if os.path.islink(os.path.join(d, x))]:
            p = os.path.join(d, f)
            rel = os.path.relpath(p, top)
            if not rel.startswith(tuple(skip)):
                out[rel] = b"-> " + os.readlink(p).encode() if os.path.islink(p) else open(p, "rb").read()
    return out


def two_layouts(p):
    """Up to SF-232 there was a second layout, with its own keys: skepr-projects; skepr had the plain left panel."""
    d = json.load(open(p(APP, "layouts/skepr.json")))
    write(p(APP, "layouts/skepr-projects.json"), json.dumps(d, indent=2))
    write(p(APP, "layouts/skepr.json"), sh.panel_text(json.dumps(d).encode(), False).decode())
    keys, rec = json.load(open(p(APP, "keys.json"))), json.load(open(p(sh.RECORD)))
    keys["layout:skepr-projects"] = dict(keys["layout:skepr"])
    write(p(APP, "keys.json"), json.dumps(keys, indent=2))
    rec["keys"].update({n.replace("layout:skepr ", "layout:skepr-projects "): k for n, k in rec["keys"].items() if n.startswith("layout:skepr ")})
    rec["files"][f"{APP}/layouts/skepr-projects.json"] = ""
    rec.pop("one_layout", None)
    write(p(sh.RECORD), json.dumps(rec))


def old_install(root, web=False):
    """A home with Shepherdr 3.1.46 in it, as its own installer left it, and in use since."""
    p = lambda *rel: os.path.join(root, *rel)
    os.makedirs(p(".claude"))
    if not web:
        os.makedirs(p(APP))
    r = subprocess.run([sys.executable, os.path.join(ROOT, "bin", "skepr"), "install", *(["--web"] if web else []), "--root", root,
                        "--no-build", "--yes", "--force"], capture_output=True, text=True, stdin=subprocess.DEVNULL)
    if r.returncode:
        raise AssertionError(r.stdout + r.stderr)
    if not web:
        two_layouts(p)
    for d in (sh.where_for(root).next["config"], sh.where_for(root).next["state"], p(".cache/skepr"), p("Library/Caches/skepr"), p(".herdr")):
        shutil.rmtree(d, ignore_errors=True)
    for name in ("tasks", "artifacts", "secrets", "worktrees", "LAYOUT"):
        q = p(sh.SHARE, name)
        shutil.rmtree(q, ignore_errors=True) if os.path.isdir(q) else os.path.exists(q) and os.remove(q)
    # each file under its name from before
    for d, dirs, files in os.walk(root, topdown=False):
        for n in files + dirs:
            q = os.path.join(d, n)
            if os.path.islink(q):
                to = before(os.readlink(q))
                os.remove(q)
                os.symlink(to, os.path.join(d, before(n)))
                continue
            if os.path.isfile(q) and os.path.splitext(n)[1] in TEXT:
                with contextlib.suppress(UnicodeDecodeError):
                    text = open(q).read()
                    if before(text) != text:
                        with open(q, "w") as f:
                            f.write(before(text))
            if before(n) != n:
                os.rename(q, os.path.join(d, before(n)))
    unit, old_unit = p(sh.PLIST if MAC else sh.UNIT), p(sh.WAS_PLIST if MAC else sh.WAS_UNIT)
    if not os.path.isfile(old_unit):   # no Bun on this PATH: the installer wrote none
        write(old_unit, before(sh.unit_text(root, "/usr/bin/bun")[1]))
    assert not os.path.exists(unit)
    rec_at = p(sh.WAS_WEB_RECORD if web else sh.WAS_RECORD)
    rec = json.load(open(rec_at))
    rec["files"] = {rel: sh.fsha(rel, open(p(rel), "rb").read()) for rel in [*rec["files"], os.path.relpath(old_unit, root)]}
    rec["root"], rec["source"] = root, p("clone")
    write(rec_at, json.dumps(rec))
    # in use: data on layout 2 with the links ~/.herdr has, a worktree of a running task, a browser
    w = sh.where_for(root)
    write(w.mid("tasks") + "/shop-site.json", '{"tasks": [{"id": 1, "state": "running"}]}')
    write(w.mid("artifacts") + "/files/plan-1/v1/index.html", "<h1>plan</h1>")
    write(w.mid("vault"), '{"secrets": []}')
    write(w.mid("settings"), '{"everywhere": {"tasks": {"merge": "ask"}}}')
    write(w.mid("service") + "/token", "local-token\n")
    write(w.mid("service") + "/service.json", '{"port": 7788, "id": "svc-1"}')
    write(os.path.join(w.before["data"], "worktrees/shop-site/task-1/cart.txt"), "not committed\n")
    write(os.path.join(w.before["data"], "LAYOUT"), "2\n")
    os.makedirs(p(".herdr"))
    for k in sh.layout_mod().KINDS:
        os.symlink(w.mid(k), w.oldest(k))
    if web:
        return
    # the person's own: a resized panel (Herdr keeps it beside the layout), a changed layout, two keys of theirs
    lay = p(APP, "layouts/shepherdr-projects.json")
    d = json.load(open(lay))
    d["children"][0]["size"] = {"px": 311}
    write(lay, json.dumps(d, indent=2))
    write(p(APP, "layouts/.state/shepherdr-projects.json"), json.dumps({"nodes": {"panel": {"size": {"px": 409}}}, "file": d}))
    write(p(APP, "shared.json"), '{"layout": "shepherdr-projects"}')
    write(p(APP, f"data/{INSIGHTS[0]}/seen.json"), '{"seen": 1}')
    keys = json.load(open(p(APP, "keys.json")))
    keys["layout:shepherdr-projects"]["f2"] = "mine.rename"   # in the layout in use, which wins (SF-232)
    keys["global"]["ctrl-k"] = "mine.open"
    write(p(APP, "keys.json"), json.dumps(keys, indent=2))


class Machine:
    """What runs on the pretended Mac or Linux: launchctl and systemctl change it, service_answers asks it."""

    def __init__(self, root, works=True):
        self.root, self.works, self.running, self.said = root, works, {WAS}, []

    def name(self, unit):
        return WAS if WAS in unit else "skepr"

    def run(self, argv, **k):
        ok = lambda good=True, out="": subprocess.CompletedProcess(argv, 0 if good else 1, out if k.get("text") else out.encode(),
                                                                  "" if k.get("text") else b"")
        tool = os.path.basename(str(argv[0]))
        if tool == "launchctl":
            verb, name = argv[1], self.name(argv[-1])
            if verb == "bootout":
                self.running.discard(name)
            elif verb == "bootstrap":
                if name in self.running or not os.path.isfile(argv[-1]):
                    return ok(False)
                self.start(name)
            elif verb == "print":
                return ok(name in self.running)
            return ok()
        if tool == "systemctl":
            verb, name = argv[2], self.name(argv[-1])
            if verb == "disable":
                self.running.discard(name)
            elif verb == "restart" or (verb == "enable" and "--now" in argv):
                if not os.path.isfile(os.path.join(self.root, sh.WAS_UNIT if name == WAS else sh.UNIT)):
                    return ok(False)
                self.start(name)
            return ok()
        if tool in ("tailscale", "hc", "herdr-app", "codex", "pgrep", "ps", "lsof"):
            return ok(False)
        return REAL_RUN(argv, **k)

    def start(self, name):
        other = {"skepr": WAS, WAS: "skepr"}[name]
        if other in self.running:
            raise AssertionError("both services at once: they would fight for the port")
        self.running.add(name)
        self.said.append(name)

    def answers(self, root):
        if "skepr" in self.running and self.works:
            return True, 7788
        return False, "it doesn't answer"


REAL_RUN = subprocess.run


class PowerCut(BaseException):
    pass


STEPS = ("rename_keep", "rename_begin", "apply_mod", "rename_layouts", "retire_mod", "rename_keys", "merge_keys", "link_helpers",
         "one_layout_begin", "one_layout_keys", "one_layout_end", "move_data", "install_service", "was_service", "launchd_start", "rename_finish", "add_hooks", "save_record")


class Old(unittest.TestCase):
    WEB = False

    @classmethod
    def setUpClass(cls):
        cls.made = os.path.realpath(tempfile.mkdtemp(prefix="was-home-"))   # no "skepr" in it: before() turns names back
        # links in the record and on disk hold full paths: every test's home is at this same path
        cls.root = os.path.join(cls.made, "home")
        os.makedirs(cls.root)
        cls.addClassCleanup(shutil.rmtree, cls.made, True)
        old_install(cls.root, cls.WEB)
        os.rename(cls.root, cls.root + "-master")

    def setUp(self):
        self.again()

    def again(self):
        shutil.rmtree(self.root, ignore_errors=True)
        shutil.copytree(self.root + "-master", self.root, symlinks=True)
        self.was = tree(self.root)
        self.machine = Machine(self.root)

    def p(self, *rel):
        return os.path.join(self.root, *rel)

    def skepr(self, *args, stop=None, home=True):
        """The installer in this process, on this root as if it were the real home. stop: (function, nth call of it):
        the process "dies" right before that. -> (what it said, whether it got through)."""
        out, seen = io.StringIO(), {}

        def dying(name, real):
            def f(*a, **k):
                seen[name] = seen.get(name, 0) + 1
                if stop == (name, seen[name]):
                    raise PowerCut()
                return real(*a, **k)
            return f
        quick = SimpleNamespace(sleep=lambda s: None, time=sh.time.time, strftime=sh.time.strftime, localtime=sh.time.localtime)
        put = {"calls_on": lambda root: 0, "service_answers": self.machine.answers, "bun_path": lambda: "/usr/bin/bun",
               "check_tools": lambda home: ([], []), "ensure_agent_browser": lambda *a: None, "say_web": lambda *a: None, "time": quick}
        if home:
            put["real_home"] = lambda: self.root
        with contextlib.ExitStack() as st:
            for k, v in put.items():
                st.enter_context(mock.patch.object(sh, k, v))
            for k in STEPS:
                st.enter_context(mock.patch.object(sh, k, dying(k, getattr(sh, k))))
            st.enter_context(mock.patch.object(subprocess, "run", self.machine.run))
            st.enter_context(mock.patch.dict(os.environ, {"HOME": self.root}))
            for v in ("SKEPR_HOME", "SHEPHERDR_HOME", "XDG_CONFIG_HOME", "XDG_DATA_HOME", "XDG_STATE_HOME", "XDG_CACHE_HOME"):
                os.environ.pop(v, None)
            st.enter_context(contextlib.redirect_stdout(out))
            try:
                code = sh.main([args[0], *(() if home else ("--root", self.root)), *args[1:]])
                self.assertIn(code, (0, None), out.getvalue())
                return out.getvalue(), True
            except PowerCut:
                return out.getvalue(), False

    def install(self, **k):
        return self.skepr("install", "--yes", "--no-build", *(["--web", "--force"] if self.WEB else []), **k)

    def data_reads(self):
        """The data as an old program (the paths from before) and as this version finds it: the same, and all there."""
        w = sh.where_for(self.root)
        for look in (w.mid, w.oldest, w.path):
            self.assertIn("running", open(look("tasks") + "/shop-site.json").read())
            self.assertIn("merge", open(look("settings")).read())
            self.assertEqual(open(look("artifacts") + "/files/plan-1/v1/index.html").read(), "<h1>plan</h1>")
        self.assertEqual(open(self.p(".local/share/shepherdr/worktrees/shop-site/task-1/cart.txt")).read(), "not committed\n")

    def is_skepr(self):
        self.data_reads()
        self.assertTrue(sh.where_for(self.root).migrated)
        rec = json.load(open(self.p(sh.WEB_RECORD if self.WEB else sh.RECORD)))
        self.assertNotIn("renaming", rec)
        self.assertNotIn("skepr-projects", json.dumps([rec.get("keys"), sh.json_file(self.p(APP, "keys.json"))]), "one layout (SF-232)")
        self.assertEqual(self.machine.running, {"skepr"})
        self.assertIsNone(sh.json_file(self.p(sh.WAS_RECORD)).get("files"), "the old record's place holds only the marker")
        for rel in (sh.WAS_WEB_RECORD, sh.WAS_UNIT, sh.WAS_PLIST, f"{sh.WAS_SHARE}/service", f"{sh.WAS_SHARE}/web", ".local/bin/shepherdr",
                    *(f"{APP}/mods/{m}" for m in sh.WAS_MODS)):
            self.assertFalse(os.path.lexists(self.p(rel)), rel)
        self.assertTrue(os.path.isfile(os.path.realpath(self.p(".local/bin/skepr"))))
        self.assertTrue(os.path.isfile(os.path.realpath(self.p(".local/bin/herdr-task"))))
        return rec

    def older_machine_stays_out(self):
        """What Serve from on a 3.1.46 machine asks here before it installs its own, and what this version asks."""
        there = lambda test: subprocess.run(["sh", "-c", test], env={"HOME": self.root, "PATH": os.defpath}).returncode == 0
        self.assertTrue(there('[ -f "$HOME/.config/herdr-app/data/shepherdr/installed.json" ]'))
        ours = re.search(r"^if (.*skepr/installed\.json.*); then$", sh.INSTALL_THERE, re.M).group(1)
        self.assertEqual(there(ours), not self.WEB, "a web-only machine still takes an update from a Skepr one")

    def is_shepherdr(self, note=""):
        """Every file of the old install is back to the byte, and only leftovers named here are more than it was."""
        now = tree(self.root)
        self.assertEqual([k for k, v in self.was.items() if now.get(k) != v], [], note)
        more = [k for k in now if k not in self.was and not k.startswith((f"{APP}/.skepr-backup/", ".local/state/skepr/", ".cache/", "Library/Caches/"))]
        self.assertEqual([k for k in more if k not in (".local/share/shepherdr/.layout-rollback",)], [], note)
        self.assertEqual(self.machine.running, {WAS}, note)


class TakeOver(Old):
    def test_everything_comes_along(self):
        out, _ = self.install()
        rec = self.is_skepr()
        self.assertIn("it is Skepr now", out)
        self.assertIn("home screen", out, "what only the person can do is said")
        # their layout: the size they dragged, the change they made, on the new mods
        lay = open(self.p(APP, "layouts/skepr.json")).read()
        self.assertEqual(json.loads(lay)["children"][0]["size"], {"px": 311})
        self.assertNotIn("shepherdr", lay)
        self.assertEqual(json.load(open(self.p(APP, "layouts/.state/skepr.json")))["nodes"]["panel"]["size"], {"px": 409})
        self.assertFalse([f for f in tree(self.p(APP, "layouts")) if "skepr-projects" in f], "one layout (SF-232)")
        # the one Herdr shows right now stays, and works: it names mods that are there
        shown = open(self.p(APP, "layouts/shepherdr-projects.json")).read()
        self.assertEqual(json.loads(shown)["children"][0]["size"], {"px": 311})
        for m in sh.WAS_MODS:
            self.assertNotIn(f'"{m}"', shown)
        # their keys: under the new layout's name too
        keys = json.load(open(self.p(APP, "keys.json")))
        self.assertEqual(keys["layout:skepr"]["f2"], "mine.rename")
        self.assertEqual(keys["global"]["ctrl-k"], "mine.open")
        self.assertNotIn("shepherdr-", json.dumps(keys["global"]))
        # hooks: ours once, not once per name
        hooks = [h["command"] for g in json.load(open(self.p(".claude/settings.json")))["hooks"].values() for e in g for h in e["hooks"]]
        self.assertEqual(len(hooks), len(set(hooks)))
        self.assertEqual(sh.install_checks(sh.Run(self.root, False), rec)[0], [])
        self.assertEqual(self.machine.said, ["skepr"], "the old service stopped, the new one started, once")

    def test_again_changes_nothing(self):
        self.install()
        first = tree(self.root)
        out, _ = self.install()
        self.assertNotIn("before the rename", out.replace("the layout from before the rename", ""))
        now = tree(self.root)
        self.assertEqual([k for k in {*first, *now} if first.get(k) != now.get(k) and not k.endswith("installed.json") and "sync-hold" not in k], [])

    def test_the_old_layouts_go_once_another_is_picked(self):
        self.install()
        out, _ = self.install()
        self.assertIn("still shows the layout from before", out)
        self.assertTrue(os.path.isfile(self.p(APP, "layouts/shepherdr.json")))
        write(self.p(APP, "shared.json"), '{"layout": "skepr"}')
        self.install()
        self.assertEqual([n for n in os.listdir(self.p(APP, "layouts")) if "shepherdr" in n], [])
        self.assertEqual([k for k in json.load(open(self.p(APP, "keys.json"))) if "shepherdr" in k], [])

    def test_a_dry_run_writes_nothing(self):
        out, _ = self.install_dry()
        self.assertIn("becomes Skepr", out)
        self.assertEqual(tree(self.root), self.was)
        self.assertEqual(self.machine.running, {WAS})

    def install_dry(self):
        return self.skepr("install", "--yes", "--no-build", "--dry-run")

    def test_a_voice_call_waits(self):
        with mock.patch.object(sh, "calls_on", lambda root: 1):
            quick = self.machine
            with mock.patch.object(sh, "real_home", lambda: self.root), mock.patch.object(subprocess, "run", quick.run):
                with self.assertRaises(sh.Stop):
                    sh.rename_begin(sh.Run(self.root, False), sh.load_record(self.root), True, [])
        self.assertEqual(tree(self.root), self.was)

    def test_the_new_service_does_not_answer(self):
        self.machine.works = False
        out, _ = self.install()
        self.assertIn("NOT DONE", out)
        self.assertEqual(self.machine.running, {WAS}, "the old service runs again")
        if MAC:
            self.assertFalse(os.path.lexists(self.p(sh.PLIST)), "nor does the new one start beside it at the next login")
        self.data_reads()
        for rel in (sh.WAS_PLIST if MAC else sh.WAS_UNIT, f"{sh.WAS_SHARE}/service/main.ts", ".local/bin/shepherdr"):
            self.assertTrue(os.path.lexists(self.p(rel)), "what the old service needs is all there: " + rel)
        self.machine.works = True
        self.install()
        self.is_skepr()

    def test_undone_to_the_byte(self):
        self.install()
        self.assertEqual(json.load(open(self.p(APP, f"data/{INSIGHTS[1]}/seen.json"))), {"seen": 1})
        out, _ = self.skepr("migrate", "--rollback")
        self.assertIn("Back to the install from before the rename", out)
        self.is_shepherdr()
        write(self.p(APP, f"data/{INSIGHTS[0]}/seen.json"), '{"seen": 2}')
        self.install()
        self.is_skepr()
        self.assertEqual(json.load(open(self.p(APP, f"data/{INSIGHTS[1]}/seen.json"))), {"seen": 2}, "what changed in between comes along")

    def test_undone_by_the_installed_command(self):
        """SF-264: the command removes the copy it runs from, and goes on to the end."""
        self.install()
        p = subprocess.run([sys.executable, self.p(".local/bin/skepr"), "migrate", "--root", self.root, "--rollback"],
                           capture_output=True, text=True, env=dict(os.environ, HOME=self.root))
        self.assertEqual(p.returncode, 0, p.stdout + p.stderr)
        self.assertIn("Back to the install from before the rename", p.stdout)
        self.assertFalse(os.path.lexists(self.p(".local/bin/skepr")))

    def test_an_older_machine_does_not_install_over_it(self):
        self.install()
        self.older_machine_stays_out()

    def test_an_older_copy_beside_it_is_said(self):
        self.install()
        rec = json.load(open(self.p(sh.RECORD)))
        self.assertEqual(sh.rename_check(rec, self.root), [])
        write(self.p(sh.WAS_PLIST if MAC else sh.WAS_UNIT), "")
        self.assertIn("older Shepherdr", sh.rename_check(rec, self.root)[0])

    def test_a_scratch_root_starts_nothing(self):
        self.install(home=False)
        self.assertEqual(self.machine.said, [])
        self.assertIn("renamed_to", json.load(open(self.p(sh.WAS_RECORD))))
        self.assertTrue(os.path.isfile(self.p(sh.RECORD)))

    def test_cleanup_takes_the_way_back_with_it(self):
        self.install()
        snap = json.load(open(self.p(sh.RECORD)))["renamed"]["snapshot"]
        self.assertTrue(os.path.isdir(snap))
        self.skepr("migrate", "--cleanup-legacy", "--yes")
        self.assertFalse(os.path.exists(snap))
        self.assertFalse(os.path.exists(os.path.dirname(self.p(sh.WAS_RECORD))), "the marker for older machines too")
        self.assertTrue(os.path.isfile(self.p(".local/share/shepherdr/worktrees/shop-site/task-1/cart.txt")), "a task's worktree stays")


class Stopped(Old):
    """The take-over stopped (a power cut, Ctrl+C) before each of its steps."""

    STOPS = [("rename_keep", 1), ("rename_begin", 1), ("one_layout_begin", 1), ("apply_mod", 1), ("apply_mod", 9), ("apply_mod", 30), ("rename_layouts", 1),
             ("retire_mod", 1), ("retire_mod", 3), ("rename_keys", 1), ("one_layout_keys", 1), ("merge_keys", 1), ("link_helpers", 1),
             ("one_layout_end", 1), ("move_data", 1),
             ("install_service", 1), ("was_service", 1), *([("launchd_start", 1)] if MAC else []), ("rename_finish", 1), ("add_hooks", 1), ("save_record", 1)]

    def test_each_run_dies_one_step_later_and_the_last_one_finishes(self):
        for stop in self.STOPS:
            with self.subTest(stop=stop):
                _, through = self.install(stop=stop)
                self.assertFalse(through and stop[0] not in ("apply_mod", "retire_mod", "rename_keep"), "that step was reached")
                self.data_reads()
                # whatever runs now has all it needs: the old service until the new one is up
                if WAS in self.machine.running:
                    self.assertTrue(os.path.isfile(self.p(sh.WAS_SHARE, "service/main.ts")))
        self.install()
        self.is_skepr()
        self.assertEqual(json.load(open(self.p(APP, "layouts/skepr.json")))["children"][0]["size"], {"px": 311})
        self.skepr("migrate", "--rollback")
        self.is_shepherdr("undone after all those stops")

    def test_stopped_at_every_write_of_its_first_step(self):
        real = {"write": sh.atomic_write, "tree": shutil.copytree, "rename": os.rename}
        items = sh.source_items(ROOT, self.root)[2]
        keep = sh.rename_keep   # its own copy is made beside and named last: counted from its end
        for nth in range(1, 12):
            self.again()
            seen = {"n": None}

            def kept(*a):
                dest = keep(*a)
                seen["n"] = 0
                return dest

            def dying(f):
                def g(*a, **k):
                    if seen["n"] is not None:
                        seen["n"] += 1
                        if seen["n"] == nth:
                            raise PowerCut()
                    return f(*a, **k)
                return g
            r = sh.Run(self.root, False)
            through = False
            with mock.patch.object(sh, "atomic_write", dying(real["write"])), mock.patch.object(shutil, "copytree", dying(real["tree"])), \
                    mock.patch.object(os, "rename", dying(real["rename"])), \
                    mock.patch.object(sh, "rename_keep", kept), contextlib.redirect_stdout(io.StringIO()):
                with contextlib.suppress(PowerCut):
                    sh.rename_begin(r, sh.load_record(self.root), False, [])
                    through = True
            rec = sh.load_record(self.root)
            self.assertEqual(sh.plan_files(r, rec, items, False)[1], [], f"the next run takes nothing for someone else's (stopped at {nth})")
            with contextlib.redirect_stdout(io.StringIO()):
                _, own = sh.rename_begin(sh.Run(self.root, False), rec, False, [])
            self.assertEqual(own, {f"{APP}/layouts/skepr-projects.json"}, nth)
            self.assertEqual(json.load(open(self.p(APP, "layouts/skepr-projects.json")))["children"][0]["size"], {"px": 311}, nth)
            self.assertEqual(json.load(open(self.p(APP, "layouts/.state/skepr-projects.json")))["nodes"]["panel"]["size"], {"px": 409}, nth)
            self.assertEqual(json.load(open(self.p(APP, f"data/{INSIGHTS[1]}/seen.json"))), {"seen": 1}, nth)
            if through:
                break
        self.assertTrue(through and nth == 6, f"the record, the sizes, the layout, the data and its name: {nth}")

    def test_stopped_at_each_time_the_record_is_kept_then_run_again(self):
        for nth in range(1, 7):
            with self.subTest(nth=nth):
                self.again()
                self.install(stop=("save_record", nth))
                self.install()
                self.is_skepr()
                self.assertEqual(json.load(open(self.p(APP, "layouts/skepr.json")))["children"][0]["size"], {"px": 311})

    def test_stopped_then_run_again_with_an_unchanged_layout_in_use(self):
        """It has no file under its name from now, and still it is the one in use: its keys and sizes come along."""
        for stop in (("one_layout_begin", 1), ("save_record", 1), ("save_record", 2), ("save_record", 3), ("apply_mod", 9), ("retire_mod", 1), ("one_layout_keys", 1),
                     ("merge_keys", 1), ("one_layout_end", 1), ("rename_finish", 1)):
            with self.subTest(stop=stop):
                self.again()
                lay = self.p(APP, "layouts/shepherdr-projects.json")
                d = json.load(open(lay))
                del d["children"][0]["size"]
                write(lay, json.dumps(d, indent=2))
                at = self.p(sh.WAS_RECORD)
                rec = json.load(open(at))
                rel = f"{APP}/layouts/shepherdr-projects.json"
                rec["files"][rel] = sh.fsha(rel, open(lay, "rb").read())
                write(at, json.dumps(rec))
                _, through = self.install(stop=stop)
                self.assertFalse(through)
                said, _ = self.install()
                self.is_skepr()
                self.assertNotIn("otherwise in the one in use", said)
                self.assertEqual(json.load(open(self.p(APP, "keys.json")))["layout:skepr"]["f2"], "mine.rename")
                self.assertEqual(json.load(open(self.p(APP, "layouts/.state/skepr.json")))["nodes"]["panel"]["size"], {"px": 409})

    def test_stopped_then_undone(self):
        for stop in (("save_record", 1), ("apply_mod", 9), ("rename_keys", 1), ("one_layout_end", 1), ("was_service", 1), ("rename_finish", 1), ("save_record", 3)):
            with self.subTest(stop=stop):
                self.again()
                _, through = self.install(stop=stop)
                self.assertFalse(through)
                self.skepr("migrate", "--rollback")
                self.is_shepherdr(str(stop))

    def test_undoing_stopped_is_finished_by_the_next_run(self):
        self.install()
        for nth in (3, 40, 90):
            seen = {"n": 0}

            def dies(a, b, real=os.replace):
                seen["n"] += 1
                if seen["n"] == nth:
                    raise PowerCut()
                return real(a, b)
            with mock.patch.object(os, "replace", dies):
                self.skepr("migrate", "--rollback")
        self.skepr("migrate", "--rollback")
        self.is_shepherdr()


class WebOnly(Old):
    WEB = True

    def test_taken_over_again_and_undone(self):
        self.install()
        self.is_skepr()
        self.older_machine_stays_out()
        first = tree(self.root)
        self.install()
        self.assertEqual([k for k, v in tree(self.root).items() if first.get(k) != v and not k.endswith("installed.json")], [])
        self.skepr("migrate", "--rollback")
        self.is_shepherdr()

    def test_stopped_before_the_service_and_run_again(self):
        for stop in (("rename_keep", 1), ("move_data", 1), ("install_service", 1), ("was_service", 1), ("rename_finish", 1)):
            _, through = self.install(stop=stop)
            self.assertFalse(through, stop)
            self.data_reads()
        self.install()
        self.is_skepr()


del Old   # a base, not a test of its own

if __name__ == "__main__":
    unittest.main()
