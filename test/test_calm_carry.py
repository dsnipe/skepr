"""SF-181: the Calm look switch in a layout the person changed by hand. An update puts in only the pieces the switch needs,
found by node id, a copy first; what the person changed stays, and the switch can be taken out again. When it can't go in
safely nothing changes, and doctor, "skepr calm-look" and Skepr settings say what is missing. Invented layouts, made from
the shipped ones as they were before the switch (SF-180). No Herdr runs here: what it refuses in an option (a block that
isn't there once, a field it can't set) is held in words, as in test_calm_look.py."""
import home_guard  # noqa: F401  (first: every test on a throwaway home, never the real one)
import json
import os
import shutil
import stat
import subprocess
import sys
import tempfile
import unittest
from importlib.machinery import SourceFileLoader
from importlib.util import module_from_spec, spec_from_loader

from test_calm_look import NAMES, by_id, load, nodes, shown
from test_install import APP, ROOT, SKEPR, run

spec = spec_from_loader("skepr_cli_calm", SourceFileLoader("skepr_cli_calm", SKEPR))
sh = module_from_spec(spec)
spec.loader.exec_module(sh)
OURS = {"work-sheet", "work-edge", "work-bottom"}


def copy(d):
    return json.loads(json.dumps(d))


def before(name):
    """The shipped layout as it was before Calm look."""
    d = load(name)
    del d["options"]
    work = by_id(d)["work"]
    work["children"] = [c["children"][0] if c["id"] == "work-sheet" else c for c in work["children"] if c["id"] != "work-bottom"]
    return d


def around(d, name):
    return next(n for n in nodes(d) if any(c["id"] == name for c in n.get("children", [])))


def drop(d, name):
    p = around(d, name)
    p["children"] = [c for c in p["children"] if c["id"] != name]


def plan(d, name="skepr", new=None, **k):
    state, why, text = sh.calm_plan(json.dumps(d), json.dumps(new or load(name)), **k)
    return state, why, json.loads(text) if text else None


def parts(d):
    """Every block of a layout but the switch's own: its fields, and the ids in it in order, seen through the row around the sheet."""
    def kids(n):
        return [x["id"] for c in n.get("children", []) for x in ([c] if c["id"] not in OURS else c["children"]) if x["id"] not in OURS]
    return {n["id"]: ({k: v for k, v in n.items() if k not in ("children", "options")}, kids(n)) for n in nodes(d) if n["id"] not in OURS}


class Plan(unittest.TestCase):
    """bin/skepr's calm_plan and calm_out on a layout's text."""

    def whole(self, d, name="skepr"):
        """The switch goes in; nothing else changed; Herdr would take it; twice is once; and it comes out again."""
        state, why, out = plan(d, name)
        self.assertEqual((state, why), ("new", []))
        self.assertEqual(parts(out), parts(d), "every block of the person's, as it was")
        self.assertEqual({k: v for k, v in (out.get("options") or {}).items() if k != "calm_look"}, d.get("options") or {})
        self.assertEqual(sh.calm_out(out), d, "the way back gives the layout they had")
        ids = [n["id"] for n in nodes(out)] + [f["id"] for n in nodes(out) for f in n.get("floating", [])]
        for node, patch in out["options"]["calm_look"]["set"]["on"].items():
            self.assertEqual(ids.count(node), 1, f"Herdr refuses a layout whose switch names {node}, there {ids.count(node)} times")
            self.assertTrue(patch)
            for k, v in patch.items():
                self.assertFalse(v is None and k not in by_id(out)[node], f"{node}.{k}: nothing there to clear")
        self.assertEqual(plan(out, name), ("in", [], None), "a second run changes nothing")
        return out

    def test_a_layout_with_only_its_sizes_changed_gets_the_shipped_switch(self):
        for name in NAMES:
            d = before(name)
            n = by_id(d)
            n["sidebar"]["size"], n["panel"]["size"], n["work-body"]["padding"] = {"px": 250.0}, {"px": 409.0}, 4
            out = self.whole(d, name)
            self.assertEqual(out["options"], load(name)["options"])
            self.assertEqual([c["id"] for c in by_id(out)["work"]["children"]], ["tabs", "work-sheet", "status", "work-bottom"])
            on = by_id(shown(out))
            self.assertEqual((on["work-body"]["padding"], on["status"]["hidden"], on["sidebar"]["size"]), (0, True, {"px": 250.0}))

    def test_the_shipped_layout_untouched_is_exactly_what_a_carried_one_becomes(self):
        for name in NAMES:
            self.assertEqual(self.whole(before(name), name), load(name))
            self.assertEqual(plan(load(name), name), ("in", [], None))

    def test_a_block_added(self):
        d = before("skepr")
        by_id(d)["work-body"]["children"].append({"id": "my-notes", "type": "block", "content": {"mod": "my-notes"}, "size": {"px": 200}, "radius": 6})
        by_id(d)["work"]["children"].append({"id": "my-clock", "type": "block", "content": {"mod": "my-clock"}, "size": {"px": 20}})
        by_id(d)["work-body"]["floating"].append({"id": "my-toast", "content": {"mod": "my-toast"}, "edge": "top", "align": "end"})
        out = self.whole(d)
        self.assertEqual([c["id"] for c in by_id(out)["work"]["children"]], ["tabs", "work-sheet", "status", "work-bottom", "my-clock"])

    def test_the_bottom_row_removed(self):
        d = before("skepr")
        drop(d, "status")
        out = self.whole(d)
        self.assertNotIn("status", out["options"]["calm_look"]["set"]["on"])
        self.assertEqual([c["id"] for c in by_id(out)["work"]["children"]], ["tabs", "work-sheet", "work-bottom"])

    def test_the_bottom_row_replaced_stays_in_sight(self):
        d = before("skepr")
        by_id(d)["status"]["content"] = {"mod": "my-status"}
        out = self.whole(d)
        self.assertNotIn("status", out["options"]["calm_look"]["set"]["on"])
        self.assertFalse(by_id(shown(out))["status"].get("hidden"))
        self.assertEqual([c["id"] for c in by_id(out)["work"]["children"]], ["tabs", "work-sheet", "work-bottom", "status"])

    def test_a_block_with_a_frame_removed_or_its_frame(self):
        d = before("skepr")
        drop(d, "artifacts-view")
        del by_id(d)["tasks-thread"]["radius"]
        on = self.whole(d)["options"]["calm_look"]["set"]["on"]
        self.assertNotIn("artifacts-view", on)
        self.assertEqual(on["tasks-thread"], {"border": None})

    def test_the_sheets_share_of_the_column_goes_to_the_row_around_it(self):
        d = before("skepr")
        by_id(d)["work-body"].update(size={"weight": 3}, min=200)
        by_id(d)["work"]["children"].append({"id": "my-log", "type": "block", "content": {"mod": "my-log"}, "size": {"weight": 1}})
        state, _, out = plan(d)
        self.assertEqual(state, "new")
        n = by_id(out)
        self.assertEqual((n["work-sheet"]["size"], n["work-sheet"]["min"]), ({"weight": 3}, 200))
        self.assertFalse({"size", "min"} & set(n["work-body"]), "in the row it would be a width")
        self.assertEqual(sh.calm_out(out), d)

    def test_other_options_of_theirs_stay(self):
        d = before("skepr")
        d["options"] = {"compact": {"kind": "switch", "label": "Compact", "default": True}}
        self.assertEqual(list(self.whole(d)["options"]), ["compact", "calm_look"])

    def cant(self, d, *words, **k):
        was = copy(d)
        state, why, out = plan(d, **k)
        self.assertEqual((state, out, d), ("cant", None, was), why)
        for w in words:
            self.assertIn(w, "; ".join(why))

    def test_a_block_it_cannot_do_without_is_gone_or_another(self):
        d = before("skepr")
        drop(d, "main")
        self.cant(d, "it has no block called main")
        d = before("skepr")
        by_id(d)["main"]["content"] = {"mod": "my-board"}
        self.cant(d, "main doesn't show the tab's panes")
        d = before("skepr")
        by_id(d)["work"]["id"] = "middle"
        self.cant(d, "it has no block called work")
        d = before("skepr")
        by_id(d)["work-body"]["type"] = "stack"
        self.cant(d, "work-body isn't a row or a column")
        d = before("skepr")
        d["id"] = "window"
        self.cant(d, "called root")

    def test_two_blocks_of_one_name_or_one_of_theirs_by_our_name(self):
        d = before("skepr")
        by_id(d)["sidebar"]["children"].append({"id": "work-body", "type": "row", "children": []})
        self.cant(d, "it has 2 blocks called work-body")
        for name in sorted(OURS):
            d = before("skepr")
            by_id(d)["sidebar"]["children"].append({"id": name, "type": "block", "content": {"mod": "my-notes"}})
            self.cant(d, f"a block of your own is called {name}")

    def test_the_sheet_moved_elsewhere_or_dragged_to_a_height(self):
        d = before("skepr")
        body = by_id(d)["work-body"]
        drop(d, "work-body")
        by_id(d)["work"]["children"].insert(1, {"id": "my-column", "type": "column", "children": [body]})
        self.cant(d, "work-body isn't right inside work")
        self.cant(before("skepr"), "a height you dragged", clicks={"work-body": {"size": {"px": 500.0}}})
        self.assertEqual(plan(before("skepr"), clicks={"panel": {"size": {"px": 409.0}}})[0], "new")

    def test_every_reason_is_said_at_once(self):
        d = before("skepr")
        drop(d, "main")
        d["options"] = []
        self.cant(d, "no block called main", "its options aren't a list of switches")

    def test_a_file_that_is_no_layout(self):
        new = json.dumps(load("skepr"))
        for raw, word in ((b"", "can't be read"), (b"{\n  \"id\": \"root\",\n}", "isn't valid JSON (line 3)"), (b"\xff\xfe\x00{", "isn't valid JSON"),
                          (b"[]", "isn't a layout"), (b"{}", "no block called work"), (b'{"id": "root", "type": "row", "children": [1, null, {"id": 4}]}', "no block called main")):
            state, why, out = sh.calm_plan(raw, new)
            self.assertEqual((state, out), ("cant", None), raw)
            self.assertIn(word, "; ".join(why))

    def test_an_odd_shape_is_a_reason_never_a_crash(self):
        def main(d): by_id(d)["main"]["content"] = 5
        def option(d): d["options"] = {"calm_look": {"kind": "switch", "set": ["on"]}}
        def patches(d): d["options"] = {"calm_look": {"kind": "switch", "set": {"on": {"main": 1, "status": None}}}}
        def named(d): d["children"].append({"id": "work-sheet", "type": "row", "children": None})
        def typed(d): by_id(d)["work"]["type"] = ["column"]
        def ids(d): d["children"].append({"id": ["main"], "children": {"a": 1}, "floating": 3})
        for change in (main, option, patches, named, typed, ids):
            d = before("skepr")
            change(d)
            state, _, out = plan(d)
            self.assertIn(state, ("new",) if change is ids else ("own",) if change in (option, patches) else ("cant",), change.__name__)
            if out:
                self.assertEqual(sh.calm_out(out), d)

    def test_nulls_herdr_may_drop_leave_the_switch_skeprs(self):
        d = plan(before("skepr"))[2]
        last = sh.calm_sha(d["options"]["calm_look"])
        for p in d["options"]["calm_look"]["set"]["on"].values():
            for k in [k for k, v in p.items() if v is None]:
                del p[k]
        self.assertEqual(plan(d, last=last)[2]["options"], load("skepr")["options"])

    def test_taken_out_by_hand_it_stays_out_until_asked_for(self):
        last = sh.calm_sha(load("skepr")["options"]["calm_look"])
        self.assertEqual(plan(before("skepr"), last=last), ("out", [], None))
        self.assertEqual(plan(before("skepr"), last=last, again=True)[0], "new")

    def test_a_newer_switch_replaces_skeprs_own_but_never_theirs(self):
        d = plan(before("skepr"))[2]
        last = sh.calm_sha(d["options"]["calm_look"])
        newer = load("skepr")
        newer["options"]["calm_look"]["set"]["on"]["tabs"] = {"background": "chrome"}
        saved = json.loads(json.dumps(d).replace("0.18", "0.18000000715255737").replace('"width": 1', '"width": 1.0'))   # as Herdr writes it back
        self.assertNotEqual(saved, d)
        self.assertEqual(plan(saved)[0], "in")
        state, why, out = plan(saved, new=newer, last=last)
        self.assertEqual((state, why, out["options"]), ("older", [], newer["options"]))
        mine = copy(d)
        mine["options"]["calm_look"]["set"]["on"]["main"]["content"]["pane"]["veil"] = 0.4
        self.assertEqual(plan(mine, new=newer, last=last), ("own", [], None))
        drop(mine, "status")
        self.assertEqual(plan(mine, new=newer, last=last), ("broken", ["status"], None))

    def test_a_block_removed_later_leaves_the_switch(self):
        """Herdr refuses a layout whose switch names a block that is gone: the next update puts that right."""
        d = plan(before("skepr"))[2]
        drop(d, "status")
        state, why, out = plan(d)
        self.assertEqual((state, why), ("broken", ["status"]))
        self.assertNotIn("status", out["options"]["calm_look"]["set"]["on"])

    def test_the_way_back_leaves_what_they_put_in_our_blocks(self):
        d = plan(before("skepr"))[2]
        by_id(d)["work-edge"]["children"].append({"id": "my-dots", "type": "block", "content": {"mod": "my-dots"}})
        out = sh.calm_out(d)
        self.assertNotIn("options", out)
        self.assertEqual({"work-sheet", "work-edge", "my-dots"} - set(by_id(out)), set())


class Installed(unittest.TestCase):
    """The same through the installer, on a scratch root."""

    @classmethod
    def setUpClass(cls):
        cls.top = tempfile.mkdtemp(prefix="skepr-calm-")
        cls.old = os.path.join(cls.top, "old")   # Skepr from before Calm look
        shutil.copytree(ROOT, cls.old, ignore=shutil.ignore_patterns(".git", "node_modules"))
        for name in NAMES:
            with open(os.path.join(cls.old, "layouts", name + ".json"), "w") as f:
                f.write(json.dumps(before(name), indent=2) + "\n")
        cls.base = os.path.join(cls.top, "base")
        os.makedirs(os.path.join(cls.base, APP))
        run("install", "--root", cls.base, "--yes", "--source", cls.old)

    @classmethod
    def tearDownClass(cls):
        shutil.rmtree(cls.top, ignore_errors=True)

    def setUp(self):
        self.root = os.path.join(self.top, "root")
        shutil.copytree(self.base, self.root, symlinks=True)

    def tearDown(self):
        shutil.rmtree(self.root, ignore_errors=True)

    def at(self, name="skepr"):
        return os.path.join(self.root, APP, "layouts", name + ".json")

    def text(self, name="skepr"):
        with open(self.at(name), "rb") as f:
            return f.read()

    def put(self, d, name="skepr"):
        with open(self.at(name), "wb") as f:
            f.write(d if isinstance(d, bytes) else (json.dumps(d, indent=1) + "\n").encode())
        return self.text(name)

    def update(self, *more):
        return run("update", "--root", self.root, "--source", ROOT, *more).stdout

    def calm(self, *args, ok=True):
        return run("calm-look", *args, "--root", self.root, ok=ok)

    def copies(self):
        """The layouts in the backup folders."""
        top = os.path.join(self.root, APP, ".skepr-backup")
        out = []
        for d, _, files in os.walk(top):
            for f in files if d.endswith("/layouts") else []:
                with open(os.path.join(d, f), "rb") as fh:
                    out.append(fh.read())
        return out

    def mine(self):
        d = before("skepr")
        by_id(d)["sidebar"]["size"] = {"px": 321}
        return d

    def test_an_update_puts_the_switch_in_a_changed_layout_a_copy_first_and_once(self):
        was = self.put(self.mine())
        os.chmod(self.at(), 0o600)
        self.assertIn("the switch for Calm look", self.update("--dry-run"))
        self.assertEqual((self.text(), self.copies()), (was, []), "a dry run only says it")
        said = self.update()
        self.assertIn("the switch for Calm look, in Settings › Look and off until you turn it on", said)
        got = self.text()
        self.assertEqual(sh.calm_out(json.loads(got)), json.loads(was))
        self.assertEqual(json.loads(got)["options"], load("skepr")["options"])
        self.assertIs(json.loads(got)["options"]["calm_look"]["default"], False)
        self.assertEqual(stat.S_IMODE(os.stat(self.at()).st_mode), 0o600)
        self.assertEqual(self.copies(), [was])
        self.assertEqual(json.loads(self.text("skepr-projects")), load("skepr-projects"), "one nobody changed is Skepr's new one")
        self.assertNotIn("the switch for Calm look", self.update())
        self.assertEqual((self.text(), self.copies()), (got, [was]), "a second update changes nothing more")
        self.assertNotIn("Calm look", run("doctor", "--root", self.root, ok=False).stdout)

    def test_the_way_back_and_in_again(self):
        self.put(self.mine())
        self.update()
        d = json.loads(self.text())
        by_id(d)["sidebar"]["size"] = {"px": 300}   # changed since: the way back keeps it
        self.put(d)
        self.assertIn("is out of it", self.calm("remove", "--layout", "skepr").stdout)
        want = self.mine()
        by_id(want)["sidebar"]["size"] = {"px": 300}
        self.assertEqual(json.loads(self.text()), want)
        self.update()
        self.assertEqual(json.loads(self.text()), want, "an update leaves it out")
        doctor = run("doctor", "--root", self.root, ok=False).stdout
        self.assertIn("was taken out of your layout skepr", doctor)
        self.assertIn("`skepr calm-look add`", doctor)
        self.assertEqual(json.loads(self.calm("status", "--json").stdout)["skepr"]["state"], "out")
        self.calm("add")
        self.assertEqual(json.loads(self.text())["options"], load("skepr")["options"])
        self.assertEqual(sh.calm_out(json.loads(self.text())), want)
        got = self.text()
        self.assertIn("it has the switch", self.calm("add").stdout)
        self.assertEqual(self.text(), got)

    def test_the_copy_put_back_by_hand_stays(self):
        was = self.put(self.mine())
        self.update()
        self.put(was)
        self.update()
        self.assertEqual(self.text(), was)

    def test_skeprs_own_layout_is_never_changed_by_the_command(self):
        self.update()
        was = self.text()
        self.assertIn("it is Skepr's own layout", self.calm("remove").stdout)
        self.calm("add")
        self.assertEqual(self.text(), was)

    def test_what_cannot_be_done_changes_nothing_and_is_said(self):
        d = self.mine()
        by_id(d)["main"]["content"] = {"mod": "my-board"}
        broken = b'{\n  "id": "root",\n  oops\n'
        for given, word in ((d, "its block main doesn't show the tab's panes"), (broken, "it isn't valid JSON (line 3)")):
            was = self.put(given)
            said = self.update()
            self.assertEqual((self.text(), self.copies()), (was, []))
            doctor = run("doctor", "--root", self.root, ok=False).stdout
            for out in (said, doctor):
                self.assertIn(word, out)
                self.assertIn("skepr.json.new", out)
                self.assertIn("`skepr calm-look add`", out)
            row = json.loads(self.calm("status", "--json").stdout)["skepr"]
            self.assertEqual((row["state"], row["command"]), ("cant", "skepr calm-look add"))
            self.assertIn(word, row["say"])
            self.assertEqual(self.calm("add", ok=False).returncode, 1)
            self.assertEqual(self.text(), was)

    @unittest.skipIf(os.geteuid() == 0, "root reads every file")
    def test_a_file_that_may_not_be_read(self):
        was = self.put(self.mine())
        os.chmod(self.at(), 0)
        said = self.update()
        self.assertIn("it is empty or can't be read", said)
        self.assertIn("it is empty or can't be read", run("doctor", "--root", self.root, ok=False).stdout)
        os.chmod(self.at(), 0o644)
        self.assertEqual(self.text(), was)

    def test_a_layout_that_is_a_link_stays_one(self):
        was = self.put(self.mine())
        real = os.path.join(self.root, "dotfiles-skepr.json")
        os.rename(self.at(), real)
        os.symlink(real, self.at())
        self.update()
        self.assertTrue(os.path.islink(self.at()))
        self.assertIn("calm_look", json.loads(self.text())["options"])
        self.assertEqual(self.copies(), [was])


    def installed(self, *args):
        """The installed copy, as people run it: its own folder holds the person's layouts, never Skepr's."""
        p = subprocess.run([sys.executable, os.path.join(self.root, APP, "bin", "skepr"), *args, "--root", self.root], capture_output=True, text=True, stdin=subprocess.DEVNULL)
        self.assertNotIn("Traceback", p.stderr)
        return p.stdout

    def test_the_installed_copy_never_takes_their_layout_for_skeprs(self):
        self.put(self.mine())
        self.update()
        whole = json.loads(self.text())
        os.remove(self.at() + ".new")   # as doctor asks for once it is merged
        gone = copy(whole)
        drop(gone, "status")
        self.put(gone)
        doctor = self.installed("doctor")
        self.assertIn("names a block that isn't there once (status), and Herdr refuses such a layout", doctor)
        self.assertIn("`skepr calm-look add`", doctor)
        self.installed("calm-look", "add")
        self.assertNotIn("status", json.loads(self.text())["options"]["calm_look"]["set"]["on"])
        self.assertNotIn("Calm look", self.installed("doctor"))
        theirs = copy(whole)
        theirs["options"]["calm_look"]["set"]["on"]["main"]["content"]["pane"]["veil"] = 0.4
        was = self.put(theirs)
        self.assertIn("one you wrote", self.installed("calm-look", "remove"))
        self.installed("calm-look", "add")
        self.assertEqual(self.text(), was)

    def test_the_installed_copy_without_skeprs_layout_at_hand(self):
        self.put(self.mine())
        self.update()
        os.remove(self.at() + ".new")
        rec = os.path.join(self.root, APP, "data", "skepr", "installed.json")
        with open(rec) as f:
            d = json.load(f)
        d["source"] = os.path.join(self.top, "gone")
        with open(rec, "w") as f:
            json.dump(d, f)
        self.assertNotIn("Calm look", self.installed("doctor"), "the switch is in: nothing to say")
        self.installed("calm-look", "remove")
        self.assertNotIn("options", json.loads(self.text()))
        self.assertIn("Skepr's own layout isn't at hand", self.installed("calm-look", "add"))

    def test_main_gone_with_the_switch_in_the_way_out_is_to_take_it_out(self):
        self.put(self.mine())
        self.update()
        d = json.loads(self.text())
        drop(d, "main")
        was = self.put(d)
        self.assertIn("names a block that isn't there once (main)", self.update())
        self.assertEqual(self.text(), was)
        self.assertIn("`skepr calm-look remove`", self.installed("doctor"))
        self.assertIn("is out of it", self.installed("calm-look", "remove"))
        self.assertEqual(json.loads(self.text()), sh.calm_out(d))

    def test_remove_on_a_file_that_is_no_json(self):
        was = self.put(b'{"id": oops')
        self.assertIn("it isn't valid JSON (line 1)", self.installed("calm-look", "remove"))
        self.assertEqual(self.text(), was)


if __name__ == "__main__":
    unittest.main()
