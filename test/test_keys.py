"""Skepr's keys into keys.json (SF-281): Herdr's default counts as free, what the person set is theirs, a no is
remembered. Scratch roots and a made-up Herdr app that holds the defaults as the real one does."""
import home_guard  # noqa: F401  (first: every test on a throwaway home, never the real one)
import importlib.machinery
import importlib.util
import json
import os
import shutil
import subprocess
import sys
import tempfile
import unittest
from unittest import mock

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SKEPR = os.path.join(ROOT, "bin", "skepr")
APP = ".config/herdr-app"

loader = importlib.machinery.SourceFileLoader("skepr_keys", SKEPR)
skepr = importlib.util.module_from_spec(importlib.util.spec_from_loader("skepr_keys", loader))
loader.exec_module(skepr)

# The part of Herdr's Linux defaults that matters here, plus keys that only make it a whole file.
HERDR = {"global": {**{f"alt-{n}": f"space.select:{n}" for n in range(1, 10)},
                    **{f"ctrl-{n}": f"tab.select:{n}" for n in range(1, 10)},
                    "alt-left": "pane.go:left", "alt-right": "pane.go:right", "alt-up": "agent.prev", "alt-down": "agent.next",
                    "ctrl-shift-n": "space.new", "ctrl-shift-w": "tab.close", "ctrl-shift-p": "app.palette",
                    "ctrl-,": "app.settings", "f2": "tab.rename"},
         "terminal": {"ctrl-v": "terminal.paste_image", "ctrl-shift-c": "terminal.copy"}}
EARLIER = {**HERDR, "global": {**HERDR["global"], "alt-left": "tab.back"}}
EXAMPLE = {"global": {"ctrl-shift-t": "tab.new", "ctrl-k": "made.up"}}
TAKEN = 17   # HERDR's keys that Skepr binds otherwise


def fake_app(path):
    with open(path, "wb") as f:
        for keys in (HERDR, EARLIER, EXAMPLE):
            f.write(b"\x00\x01junk\xff" + json.dumps(keys, indent=2).encode() + b"\n")


class Base(unittest.TestCase):
    def setUp(self):
        self.root = tempfile.mkdtemp(prefix="skepr-keys-")
        os.makedirs(os.path.join(self.root, APP))
        self.app = os.path.join(self.root, "herdr-app-program")
        fake_app(self.app)
        self.keys = os.path.join(self.root, APP, "keys.json")
        self.rec = os.path.join(self.root, APP, "data/skepr/installed.json")
        self.env = dict(os.environ, SKEPR_HERDR_APP=self.app)

    def tearDown(self):
        shutil.rmtree(self.root, ignore_errors=True)

    def write(self, keys, path=None):
        with open(path or self.keys, "w") as f:
            json.dump(keys, f, indent=2)

    def read(self, path=None):
        with open(path or self.keys) as f:
            return json.load(f)

    def new_herdr(self, **more):
        keys = json.loads(json.dumps(HERDR))
        keys["global"].update(more)
        self.write(keys)
        return keys

    def skepr(self, cmd, *args, answers=None):
        args = [sys.executable, SKEPR, cmd, "--root", self.root, *args]
        if cmd != "uninstall":
            args += ["--no-build", "--no-hooks"]
        if cmd == "update":
            args += ["--source", ROOT]
        if answers is None:
            p = subprocess.run(args, capture_output=True, text=True, stdin=subprocess.DEVNULL, env=self.env)
        else:   # a terminal to ask in
            master, slave = os.openpty()
            try:
                os.write(master, answers.encode())
                p = subprocess.run(args, capture_output=True, text=True, stdin=slave, env=self.env, timeout=120)
            finally:
                os.close(master)
                os.close(slave)
        self.assertEqual(p.returncode, 0, p.stdout + p.stderr)
        return p.stdout

    def as_before_refusals_were_recorded(self, **put_back):
        """An install of an earlier Skepr that left Herdr's default on these keys: no record of them."""
        keys, rec = self.read(), self.read(self.rec)
        del rec["kept_keys"]
        for key, value in put_back.items():
            keys["global"][key] = value
            del rec["keys"][f"global {key}"]
        self.write(keys)
        self.write(rec, self.rec)


class NewHerdr(Base):
    def test_herdr_s_defaults_are_taken_without_a_question_and_uninstall_gives_them_back(self):
        before = self.new_herdr()
        out = self.skepr("install", answers="")
        self.assertNotIn("Replace it", out)
        self.assertNotIn("kept your key", out)
        self.assertEqual(out.count(f"Skepr's keys replace {TAKEN} of Herdr's default ones"), 1, out)
        self.assertIn("--keys keep", out)
        keys = self.read()
        self.assertEqual(keys["global"]["ctrl-shift-n"], "tabs-tasks.newspace")
        self.assertEqual(keys["global"]["alt-1"], "tab.select:1")
        self.assertEqual(keys["terminal"]["ctrl-v"], "terminal.paste")
        self.assertEqual(keys["global"]["ctrl-,"], "app.settings")
        self.assertEqual(keys["layout:skepr"]["alt-down"], "tabs-tasks.space-next")
        self.skepr("uninstall")
        self.assertEqual(self.read(), before)

    def test_without_a_terminal_and_at_the_update(self):
        self.new_herdr()
        self.skepr("install", "--yes")
        self.assertEqual(self.read()["global"]["ctrl-shift-n"], "tabs-tasks.newspace")
        first = self.read()
        out = self.skepr("update", answers="")
        self.assertNotIn("keys.json:", out)
        self.assertEqual(self.read(), first)

    def test_a_default_of_an_earlier_herdr_is_free_too(self):
        self.new_herdr(**{"alt-left": "tab.back"})
        self.skepr("install")
        self.assertEqual(self.read()["global"]["alt-left"], "tab.prev")

    def test_without_the_app_every_key_in_use_is_the_person_s(self):
        self.new_herdr()
        self.env["SKEPR_HERDR_APP"] = os.path.join(self.root, "nothing")
        out = self.skepr("install")
        self.assertEqual(self.read()["global"]["ctrl-shift-n"], "space.new")
        self.assertIn("Herdr's app wasn't found", out)


class ThePersonsKeys(Base):
    def test_a_changed_or_added_key_is_not_changed_without_a_yes_and_the_no_is_remembered(self):
        self.new_herdr(**{"ctrl-shift-n": "mine.new", "ctrl-shift-/": "mine.open"})
        out = self.skepr("install", answers="n\nn\n")
        self.assertEqual(out.count("Replace it"), 2, out)
        keys = self.read()
        self.assertEqual((keys["global"]["ctrl-shift-n"], keys["global"]["ctrl-shift-/"]), ("mine.new", "mine.open"))
        out = self.skepr("update", answers="")
        self.assertNotIn("Replace it", out)
        self.assertNotIn("mine.new", out)
        self.assertEqual(self.read(), keys)

    def test_a_yes_takes_it_and_uninstall_puts_it_back(self):
        before = self.new_herdr(**{"ctrl-shift-n": "mine.new"})
        self.skepr("install", answers="y\n")
        self.assertEqual(self.read()["global"]["ctrl-shift-n"], "tabs-tasks.newspace")
        self.skepr("uninstall")
        self.assertEqual(self.read(), before)

    def test_without_a_terminal_it_is_kept_and_asked_about_when_somebody_can_answer(self):
        self.new_herdr(**{"ctrl-shift-n": "mine.new"})
        out = self.skepr("install")
        self.assertIn("kept your key global ctrl-shift-n", out)
        self.assertEqual(self.skepr("update", answers="n\n").count("Replace it"), 1)
        self.assertNotIn("Replace it", self.skepr("update", answers=""))
        self.assertEqual(self.read()["global"]["ctrl-shift-n"], "mine.new")

    def test_one_set_back_to_herdr_s_default_after_skepr_had_it_is_theirs(self):
        self.new_herdr()
        self.skepr("install")
        keys = self.read()
        keys["global"]["ctrl-shift-n"] = "space.new"
        self.write(keys)
        self.assertEqual(self.skepr("update", answers="n\n").count("Replace it"), 1)
        self.assertEqual(self.read()["global"]["ctrl-shift-n"], "space.new")

    def test_a_freed_key_is_taken(self):
        self.new_herdr(**{"ctrl-shift-n": "mine.new"})
        self.skepr("install", answers="n\n")
        keys = self.read()
        del keys["global"]["ctrl-shift-n"]
        self.write(keys)
        self.skepr("update")
        self.assertEqual(self.read()["global"]["ctrl-shift-n"], "tabs-tasks.newspace")
        self.assertEqual(self.read(self.rec)["kept_keys"], {})


class AStoppedInstall(Base):
    def test_the_next_one_and_uninstall_still_give_herdr_s_keys_back(self):
        before = self.new_herdr()
        args = [sys.executable, SKEPR, "install", "--root", self.root, "--no-build", "--no-hooks", "--port", "80"]
        p = subprocess.run(args, capture_output=True, text=True, stdin=subprocess.DEVNULL, env=self.env)
        self.assertNotEqual(p.returncode, 0)
        self.skepr("install")
        self.assertFalse(os.path.exists(os.path.join(self.root, APP, "data/skepr/keys-pending.json")))
        self.skepr("uninstall")
        self.assertEqual(self.read(), before)


class AnEarlierInstall(Base):
    def test_what_it_left_stays_is_said_once_and_keys_ours_takes_it(self):
        self.new_herdr()
        self.skepr("install")
        self.as_before_refusals_were_recorded(**{"ctrl-shift-n": "space.new", "alt-1": "space.select:1"})
        out = self.skepr("update", answers="")
        self.assertNotIn("Replace it", out)
        self.assertEqual(out.count("2 of your keys stay as an earlier install left them"), 1, out)
        keys = self.read()
        self.assertEqual((keys["global"]["ctrl-shift-n"], keys["global"]["alt-1"]), ("space.new", "space.select:1"))
        self.assertNotIn("keys.json:", self.skepr("update", answers=""))
        self.assertEqual(self.read(), keys)
        self.skepr("update", "--keys", "ours")
        self.assertEqual(self.read()["global"]["ctrl-shift-n"], "tabs-tasks.newspace")
        self.skepr("uninstall")
        self.assertEqual(self.read()["global"]["ctrl-shift-n"], "space.new")


class KeysFlag(Base):
    def test_keep_leaves_herdr_s_keys_and_a_later_update_asks_nothing(self):
        before = self.new_herdr()
        self.skepr("install", "--keys", "keep")
        keys = self.read()
        for ctx, binds in before.items():
            self.assertEqual({k: keys[ctx][k] for k in binds}, binds)
        self.assertNotIn("alt-down", keys["layout:skepr"], "it would hide Herdr's")
        self.skepr("update", answers="")
        self.assertEqual(self.read(), keys)

    def test_keep_gives_back_what_skepr_took_and_it_stays(self):
        before = self.new_herdr()
        self.skepr("install")
        out = self.skepr("update", "--keys", "keep")
        self.assertIn(f"gave Herdr's default back on {TAKEN} keys", out)
        keys = self.read()
        for ctx, binds in before.items():
            self.assertEqual({k: keys[ctx][k] for k in binds}, binds)
        self.assertNotIn("alt-down", keys["layout:skepr"])
        self.assertEqual(keys["global"]["ctrl-shift-/"], "mod.open:keybinds", "a free one stays Skepr's")
        self.skepr("update", answers="")
        self.assertEqual(self.read(), keys)

    def test_ours_takes_a_changed_key_and_herdr_s(self):
        before = self.new_herdr(**{"ctrl-shift-n": "mine.new"})
        out = self.skepr("install", "--keys", "ours", answers="")
        self.assertNotIn("Replace it", out)
        self.assertEqual(self.read()["global"]["ctrl-shift-n"], "tabs-tasks.newspace")
        self.skepr("uninstall")
        self.assertEqual(self.read(), before)


class HerdrsOwnKeys(Base):
    def test_the_mac_s_settings_and_help_are_never_taken(self):
        src = os.path.join(self.root, "src")
        os.makedirs(src)
        self.write({"global": {"cmd-,": "mine.settings", "cmd-/": "mine.help", "cmd-n": "mine.new"}},
                   os.path.join(src, "keys.json"))
        theirs = {"global": {"cmd-,": "app.settings", "cmd-/": "app.help"}}
        for mode in ("ask", "ours"):
            self.write(theirs)
            with mock.patch.dict(os.environ, SKEPR_HERDR_APP=self.app):
                skepr.merge_keys(skepr.Run(self.root, False), src, {}, mode, True)
            self.assertEqual(self.read()["global"], {**theirs["global"], "cmd-n": "mine.new"}, mode)


class EachSystem(Base):
    """SF-269: one keys.json for both systems, each with its own keys; an earlier Skepr's key moves, the person's stays."""

    SEARCH = "mod.open:jump"
    MAC, LINUX = ("cmd-k", "cmd-y"), ("ctrl-shift-k", "ctrl-shift-y")

    def merge(self, system, rec=None, mode="ask"):
        rec = {} if rec is None else rec
        r = skepr.Run(self.root, False)
        with mock.patch.dict(os.environ, SKEPR_HERDR_APP=self.app), mock.patch.object(skepr.sys, "platform", system):
            rec["keys"], _ = skepr.merge_keys(r, ROOT, rec, mode, True)
        skepr.forget_pending_keys(r)
        return rec, r.notes

    def earlier(self, **more):
        """Skepr's search on Ctrl+K and Ctrl+Shift+K, as before this change, and what the person has besides."""
        self.write({"global": {"ctrl-k": self.SEARCH, "ctrl-shift-k": self.SEARCH, **more}})
        ours = {"value": self.SEARCH, "was": None, "added": True}
        return {"keys": {"global ctrl-k": dict(ours), "global ctrl-shift-k": dict(ours)}, "kept_keys": {}}

    def test_a_new_install_gets_its_own_system_s_keys_only(self):
        for system, mine, other in (("darwin", self.MAC, self.LINUX), ("linux", self.LINUX, self.MAC)):
            self.write({})
            self.merge(system)
            keys = self.read()
            self.assertEqual([keys["global"].get(k) for k in mine], [self.SEARCH, "tabs-tasks.next-wait"], system)
            self.assertFalse(set(other) & set(keys["global"]), system)
            self.assertNotIn("ctrl-k", keys["global"], system)
            self.assertFalse({"macos", "linux"} & set(keys), "Herdr knows no such section")
            self.assertEqual(keys["global"]["alt-right"], "tab.next", "what both get")

    def test_an_update_moves_search_and_frees_ctrl_k(self):
        for system, new, gone in (("darwin", "cmd-k", ("ctrl-k", "ctrl-shift-k")), ("linux", "ctrl-shift-k", ("ctrl-k",))):
            rec, notes = self.merge(system, self.earlier(**{"ctrl-x": "mine.x"}))
            keys = self.read()["global"]
            self.assertEqual(keys[new], self.SEARCH, system)
            self.assertEqual([keys.get(k) for k in gone], [None] * len(gone), system)
            self.assertEqual(keys["ctrl-x"], "mine.x")
            self.assertFalse({f"global {k}" for k in gone} & set(rec["keys"]))
            self.assertIn("ctrl-k is no longer Skepr's", " ".join(notes))
            before = self.read()
            self.assertEqual([n for n in self.merge(system, rec)[1] if "no longer" in n], [], "said once")
            self.assertEqual(self.read(), before)

    def test_a_moved_key_the_person_set_is_theirs(self):
        rec = self.earlier()
        self.write({"global": {"ctrl-k": "mine.open", "ctrl-shift-k": self.SEARCH}})
        self.merge("darwin", rec)
        self.assertEqual(self.read()["global"]["ctrl-k"], "mine.open")

    def test_one_bound_to_search_before_skepr_came_stays(self):
        self.write({"global": {"ctrl-k": self.SEARCH}})
        self.merge("darwin", {"keys": {"global ctrl-k": {"value": self.SEARCH, "was": None, "added": False}}, "kept_keys": {}})
        self.assertEqual(self.read()["global"]["ctrl-k"], self.SEARCH)

    def test_what_stood_there_before_skepr_comes_back(self):
        rec = self.earlier()
        rec["keys"]["global ctrl-k"].update(was="mine.old", added=False)
        self.merge("darwin", rec)
        self.assertEqual(self.read()["global"]["ctrl-k"], "mine.old")

    def test_search_is_never_left_without_a_key(self):
        # Cmd+K is the person's own: the earlier keys stay until it is free
        rec, _ = self.merge("darwin", self.earlier(**{"cmd-k": "mine.clear"}))
        keys = self.read()
        self.assertEqual((keys["global"]["cmd-k"], keys["global"]["ctrl-k"]), ("mine.clear", self.SEARCH))
        del keys["global"]["cmd-k"]
        self.write(keys)
        self.merge("darwin", rec)
        keys = self.read()["global"]
        self.assertEqual((keys["cmd-k"], keys.get("ctrl-k")), (self.SEARCH, None))

    def test_uninstall_after_the_move_leaves_nothing_of_it(self):
        self.write({"global": {"ctrl-x": "mine.x"}})
        self.skepr("install")
        keys, rec = self.read(), self.read(self.rec)
        keys["global"]["ctrl-k"] = self.SEARCH
        rec["keys"]["global ctrl-k"] = {"value": self.SEARCH, "was": None, "added": True}
        self.write(keys)
        self.write(rec, self.rec)
        self.skepr("update")
        self.assertNotIn("ctrl-k", self.read()["global"])
        self.skepr("uninstall")
        self.assertEqual(self.read(), {"global": {"ctrl-x": "mine.x"}})


if __name__ == "__main__":
    unittest.main()
