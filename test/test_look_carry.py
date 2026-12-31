"""SF-196: an installed layout gets Skepr's look by an update. One nobody changed, whatever Herdr wrote into it by itself, is
replaced; one the person changed gets the look's values and blocks in place, a copy first, and keeps their sizes, blocks,
order and own values; the switch from before (option calm_look) goes, and no .new stays beside a layout with nothing left
to merge. Where the look can't go in, the file keeps what it has and doctor says why. test/fixtures/layouts has the layouts
as Skepr shipped them before the switch and with it. No Herdr runs here."""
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

from test_install import APP, ROOT, SKEPR, run
from test_look import NAMES, by_id, load, nodes

WERE = ("skepr", "skepr-projects")   # up to SF-232; both became today's skepr (test_one_layout.py)

spec = spec_from_loader("skepr_cli_look", SourceFileLoader("skepr_cli_look", SKEPR))
sh = module_from_spec(spec)
spec.loader.exec_module(sh)
KINDS = ("before-switch", "with-switch")
OURS = set(sh.LOOK_BLOCKS)


def copy(d):
    return json.loads(json.dumps(d))


def was(name, kind="with-switch"):
    """A layout as Skepr shipped it before SF-196."""
    with open(os.path.join(ROOT, "test", "fixtures", "layouts", f"{name}.{kind}.json"), encoding="utf-8") as f:
        return json.load(f)


def around(d, name):
    return next(n for n in nodes(d) if any(c["id"] == name for c in n.get("children", [])))


def drop(d, name):
    p = around(d, name)
    p["children"] = [c for c in p["children"] if c["id"] != name]


def rewritten(d):
    """A layout as Herdr writes it back while it is used: its numbers as 32-bit floats, a panel's tab at another place, the
    shown tab, an opened artifact, a task's terminal gone, an even share dropped."""
    d = json.loads(json.dumps(d).replace("0.18", "0.18000000715255737").replace('"px": 8}', '"px": 8.0}'))
    n = by_id(d)
    n["panel-body"]["children"].sort(key=lambda c: c["id"], reverse=True)
    n["panel-body"]["active"] = "artifacts"
    n["artifacts-view-body"]["content"] = {"mod": "my-report", "props": {"id": "a-12"}}
    drop(d, "tasks-thread-term")
    n["tasks-thread-browser-host"].pop("size", None)
    return d


def plan(d, name="skepr", new=None, **k):
    text, why, own = sh.look_plan(json.dumps(d), json.dumps(new or load(name)), **k)
    return json.loads(text) if text else None, why, own


def same(a, b):
    return sh.layout_bytes(json.dumps(a).encode()) == sh.layout_bytes(json.dumps(b).encode())


class Compared(unittest.TestCase):
    """bin/skepr's layout_bytes and same_as: whose a layout is."""

    def ours(self, d, name="skepr", *shas):
        return sh.same_as(f"{APP}/layouts/{name}.json", json.dumps(d).encode(), *shas)

    def test_what_herdr_writes_by_itself_is_no_change(self):
        for name in WERE:
            for d in (was(name, KINDS[0]), was(name), load("skepr")):
                self.assertNotEqual(rewritten(d), d)
                self.assertTrue(same(rewritten(d), d))

    def test_every_layout_shipped_before_is_known_without_its_record(self):
        for name in WERE:
            for kind in KINDS:
                self.assertTrue(self.ours(rewritten(was(name, kind)), name), (name, kind))
        self.assertFalse(self.ours(load("skepr")), "today's is known by its record")

    def test_a_record_from_before_still_counts(self):
        d = was("skepr")
        d["cloned_from"]["version"] = "0.0.1"   # some build's own
        self.assertFalse(self.ours(d))
        self.assertTrue(self.ours(d, "skepr", sh.sha_bytes(sh.layout_bytes_was(json.dumps(d).encode()))))

    def test_what_the_person_changed_is_a_change(self):
        def size(n): n["sidebar"]["size"] = {"px": 300}
        def share(n): n["panel-body"]["size"] = {"weight": 2}
        def hide(n): n["tabs"]["hidden"] = True
        def block(n): n["work-body"]["children"].append({"id": "my-notes", "type": "block", "content": {"mod": "my-notes"}})
        def tab(n): n["panel-body"]["children"].append({"id": "my-notes", "type": "block", "content": {"mod": "my-notes"}})
        def order(n): n["work-body"]["children"].reverse()
        def mod(n): n["spaces"]["content"]["mod"] = "my-spaces"
        def veil(n): n["main"]["content"]["pane"]["veil"] = 0.2
        for change in (size, share, hide, block, tab, order, mod, veil):
            d = load("skepr")
            change(by_id(d))
            self.assertFalse(same(d, load("skepr")), change.__name__)


class Plan(unittest.TestCase):
    """bin/skepr's look_plan on a layout's text."""

    def test_every_layout_shipped_before_becomes_exactly_todays(self):
        for name in WERE:   # each under the one name, as an update carries it there
            for kind in KINDS:
                moved, _ = sh.move_layout_blocks(json.dumps(was(name, kind)), "skepr")
                d = json.loads(moved) if moved else was(name, kind)
                for on in (None, False, True):
                    out, why, own = plan(d, on=on)
                    self.assertEqual((why, own), ([], []))
                    self.assertTrue(same(out, load("skepr")), (name, kind, on))
        self.assertEqual(plan(load("skepr")), (None, [], []))
        self.assertEqual(sh.move_layout_blocks(json.dumps(load("skepr")), "skepr"), (None, []), "nothing brings an old value back")

    def test_sizes_blocks_and_order_stay(self):
        for kind in KINDS:
            d = rewritten(was("skepr", kind))
            n = by_id(d)
            n["sidebar"]["size"], n["panel"]["size"] = {"px": 250.0}, {"px": 409.0}
            notes = {"id": "my-notes", "type": "block", "content": {"mod": "my-notes"}, "size": {"px": 200}, "radius": 6}
            n["work-body"]["children"].append(notes)
            n["work-body"]["children"].reverse()
            n["work-body"]["floating"].append({"id": "my-toast", "content": {"mod": "my-toast"}, "edge": "top", "align": "end"})
            n["work"]["children"].append({"id": "my-clock", "type": "block", "content": {"mod": "my-clock"}, "size": {"px": 20}})
            d["options"] = {**d.get("options", {}), "compact": {"kind": "switch", "label": "Compact", "default": True}}
            out, why, own = plan(d)
            self.assertEqual((why, own), ([], []))
            m = by_id(out)
            self.assertEqual((m["sidebar"]["size"], m["panel"]["size"], m["my-notes"]), ({"px": 250.0}, {"px": 409.0}, notes))
            self.assertEqual([c["id"] for c in m["work-body"]["children"]], ["my-notes", "panel", "main"])
            self.assertEqual(m["work-body"]["floating"], n["work-body"]["floating"])
            self.assertEqual([c["id"] for c in m["work"]["children"]], ["tabs", "work-sheet", "status", "work-bottom", "my-clock"])
            self.assertEqual(list(out["options"]), ["compact"], "the switch is gone, their own option isn't")
            self.assertEqual([c["id"] for c in m["panel-body"]["children"]], [c["id"] for c in n["panel-body"]["children"]])
            self.assertEqual((m["work-body"]["padding"], m["status"]["hidden"], m["main"]["content"]["pane"]["focus"]), (0, True, {"width": 1, "color": "background"}))
            self.assertEqual(plan(out), (None, [], []), "a second run changes nothing")

    def test_a_value_of_their_own_stays_and_is_said(self):
        d = was("skepr")
        n = by_id(d)
        n["work-body"]["padding"], n["main"]["content"]["pane"]["focus"] = 4, {"width": 3, "color": "#ff8800"}
        n["main"]["content"]["pane"]["veil"] = 0.4
        out, why, own = plan(d)
        m = by_id(out)
        self.assertEqual((m["work-body"]["padding"], m["main"]["content"]["pane"]["focus"], m["main"]["content"]["pane"]["veil"]), (4, {"width": 3, "color": "#ff8800"}, 0.4))
        self.assertEqual((why, own), ([], ["the space around the sheet", "the border of the pane you are in", "how much the other panes are dimmed"]))
        self.assertEqual((m["work-body"]["gap"], m["main"]["content"]["pane"]["gap"]), (0, 1), "the rest is the look's")

    def test_the_switch_on_what_it_showed_is_what_they_get(self):
        """Saved as on by Herdr, or on by the layout's own default: its values are written in, theirs under it were not seen."""
        d = was("skepr")
        by_id(d)["work-body"]["padding"] = 4
        d["options"]["calm_look"]["set"]["on"]["main"]["content"]["pane"]["veil"] = 0.3   # their own hand in the switch
        out, why, own = plan(d, on=True)
        self.assertEqual((by_id(out)["work-body"]["padding"], by_id(out)["main"]["content"]["pane"]["veil"]), (0, 0.3))
        self.assertEqual((why, own), ([], ["how much the other panes are dimmed"]))
        self.assertNotIn("options", out)
        d["options"]["calm_look"]["default"] = True
        self.assertEqual(by_id(plan(d)[0])["work-body"]["padding"], 0)
        self.assertEqual(by_id(plan(d, on=False)[0])["work-body"]["padding"], 4)

    def test_a_block_removed_stays_removed(self):
        for kind in KINDS:
            d = was("skepr", kind)
            for name in ("status", "artifacts-view"):
                drop(d, name)
            out, why, own = plan(d, on=True)
            self.assertEqual((why, own), ([], []))
            self.assertFalse({"status", "artifacts-view"} & set(by_id(out)))
            self.assertEqual([c["id"] for c in by_id(out)["work"]["children"]], ["tabs", "work-sheet", "work-bottom"])

    def test_a_bottom_row_of_their_own_stays_in_sight(self):
        for kind in KINDS:
            d = was("skepr", kind)
            by_id(d)["status"]["content"] = {"mod": "my-status"}
            if kind == "with-switch":
                del d["options"]["calm_look"]["set"]["on"]["status"]   # as the installer put the switch into such a layout
            for on in (None, True):
                out, why, _ = plan(d, on=on)
                self.assertEqual((why, by_id(out)["status"].get("hidden")), ([], None))

    def test_the_sheets_share_of_the_column_goes_to_the_row_around_it(self):
        d = was("skepr", "before-switch")
        by_id(d)["work-body"].update(size={"weight": 3}, min=200)
        n = by_id(plan(d)[0])
        self.assertEqual((n["work-sheet"]["size"], n["work-sheet"]["min"]), ({"weight": 3}, 200))
        self.assertFalse({"size", "min"} & set(n["work-body"]), "in the row it would be a width")

    def cant(self, d, *words, **k):
        """The look can't go in: nothing changes but the switch, which goes."""
        given = copy(d)
        out, why, own = plan(d, **k)
        for w in words:
            self.assertIn(w, "; ".join(why))
        self.assertTrue(why)
        if sh.switch_of(given) is None:
            self.assertIsNone(out)
        else:
            del given["options"]
            self.assertEqual(out, given)

    def test_a_block_it_cannot_do_without_is_gone_or_another(self):
        for kind in KINDS:
            d = was("skepr", kind)
            drop(d, "main")
            self.cant(d, "it has no block called main")
            d = was("skepr", kind)
            by_id(d)["main"]["content"] = {"mod": "my-board"}
            self.cant(d, "main doesn't show the tab's panes")
            d = was("skepr", kind)
            by_id(d)["work"]["id"] = "middle"
            self.cant(d, "it has no block called work")
            d = was("skepr", kind)
            by_id(d)["work-body"]["type"] = "stack"
            self.cant(d, "work-body isn't a row or a column")
            d = was("skepr", kind)
            d["id"] = "window"
            self.cant(d, "called root")

    def test_two_blocks_of_one_name_or_one_of_theirs_by_our_name(self):
        d = was("skepr", "before-switch")
        by_id(d)["sidebar"]["children"].append({"id": "work-body", "type": "row", "children": []})
        self.cant(d, "it has 2 blocks called work-body")
        for name in sorted(OURS):
            d = was("skepr", "before-switch")
            by_id(d)["sidebar"]["children"].append({"id": name, "type": "block", "content": {"mod": "my-notes"}})
            self.cant(d, f"a block of your own is called {name}")

    def test_the_sheet_moved_elsewhere_or_dragged_to_a_height(self):
        d = was("skepr", "before-switch")
        body = by_id(d)["work-body"]
        drop(d, "work-body")
        by_id(d)["work"]["children"].insert(1, {"id": "my-column", "type": "column", "children": [body]})
        self.cant(d, "work-body isn't right inside work")
        self.cant(was("skepr", "before-switch"), "a height you dragged", clicks={"work-body": {"size": {"px": 500.0}}})
        self.assertEqual(plan(was("skepr", "before-switch"), clicks={"panel": {"size": {"px": 409.0}}})[1], [])

    def test_the_look_that_can_not_go_in_was_on_what_it_showed_stays(self):
        d = was("skepr")
        by_id(d)["sidebar"]["children"].append({"id": "work-body", "type": "row", "children": []})
        out, why, _ = plan(d, on=True)
        self.assertIn("it has 2 blocks called work-body", why)
        self.assertNotIn("options", out)
        self.assertEqual((out["background"], by_id(out)["main"]["content"]["pane"]["gap"], by_id(out)["status"]["hidden"]), ("chrome", 1, True))

    def test_a_file_that_is_no_layout(self):
        new = json.dumps(load("skepr"))
        for raw, word in ((b"", "can't be read"), (b"{\n  \"id\": \"root\",\n}", "isn't valid JSON (line 3)"), (b"\xff\xfe\x00{", "isn't valid JSON"),
                          (b"[]", "isn't a layout"), (b"{}", "no block called work"), (b'{"id": "root", "type": "row", "children": [1, null, {"id": 4}]}', "no block called main")):
            text, why, own = sh.look_plan(raw, new)
            self.assertEqual((text, own), (None, []), raw)
            self.assertIn(word, "; ".join(why))

    def test_an_odd_shape_is_a_reason_never_a_crash(self):
        def main(d): by_id(d)["main"]["content"] = 5
        def option(d): d["options"] = {"calm_look": {"kind": "switch", "set": ["on"]}}
        def patches(d): d["options"] = {"calm_look": {"kind": "switch", "set": {"on": {"main": 1, "status": None, "tabs": {"content": 3}}}}}
        def named(d): d["children"].append({"id": "work-sheet", "type": "row", "children": None})
        def typed(d): by_id(d)["work"]["type"] = ["column"]
        def ids(d): d["children"].append({"id": ["main"], "children": {"a": 1}, "floating": 3})
        def flat(d): d["options"] = [1]
        for change in (main, option, patches, named, typed, ids, flat):
            for on in (None, True):
                d = was("skepr", "before-switch")
                change(d)
                out, why, _ = plan(d, on=on)
                self.assertEqual(bool(why), change in (main, named, typed), change.__name__)
                self.assertIsNone(sh.switch_of(out) if out else None)


class Installed(unittest.TestCase):
    """The same through the installer, on a scratch root."""

    @classmethod
    def setUpClass(cls):
        cls.top = tempfile.mkdtemp(prefix="skepr-look-")
        cls.old = os.path.join(cls.top, "old")   # Skepr with the switch
        shutil.copytree(ROOT, cls.old, ignore=shutil.ignore_patterns(".git", "node_modules"))
        for name in NAMES:
            shutil.copy(os.path.join(ROOT, "test", "fixtures", "layouts", f"{name}.with-switch.json"), os.path.join(cls.old, "layouts", name + ".json"))
        cls.base = os.path.join(cls.top, "base")
        os.makedirs(os.path.join(cls.base, APP))
        run("install", "--root", cls.base, "--yes", "--source", cls.old)
        # the record as an install from before SF-196 wrote it: the layouts' sha by the old comparison, the switch's under "calm"
        path = os.path.join(cls.base, APP, "data", "skepr", "installed.json")
        with open(path) as f:
            rec = json.load(f)
        rec.pop("look")
        rec.pop("blocks")
        rec["calm"] = {name: "0" * 64 for name in NAMES}
        rec.pop("experiments", None)
        for name in NAMES:
            # as that install left it: this one's has taken the block of Insights out (an experiment, off)
            shutil.copy(os.path.join(cls.old, "layouts", name + ".json"), os.path.join(cls.base, APP, "layouts", name + ".json"))
            rec["files"][f"{APP}/layouts/{name}.json"] = sh.sha_bytes(sh.layout_bytes_was(json.dumps(was(name)).encode()))
        with open(path, "w") as f:
            json.dump(rec, f)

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

    def saved(self, value):
        """The switch as Herdr's Settings saved it, beside a setting of the person's own."""
        with open(os.path.join(self.root, APP, "settings.json"), "w") as f:
            json.dump({"theme": "dark", "layouts": {n: {"calm_look": value, "mine": 1} for n in NAMES}}, f)

    def update(self, *more):
        return run("update", "--root", self.root, "--source", ROOT, *more).stdout

    def doctor(self):
        return run("doctor", "--root", self.root, ok=False).stdout

    def record(self):
        with open(os.path.join(self.root, APP, "data", "skepr", "installed.json")) as f:
            return json.load(f)

    def copies(self):
        """The layouts in the backup folders."""
        top = os.path.join(self.root, APP, ".skepr-backup")
        out = []
        for d, _, files in os.walk(top):
            for f in files if d.endswith("/layouts") else []:
                with open(os.path.join(d, f), "rb") as fh:
                    out.append(fh.read())
        return out

    def beside(self):
        return sorted(f for f in os.listdir(os.path.dirname(self.at())) if f.endswith(".new"))

    def mine(self):
        d = rewritten(was("skepr"))
        by_id(d)["sidebar"]["size"] = {"px": 321}
        by_id(d)["work-body"]["floating"].append({"id": "my-toast", "content": {"mod": "my-toast"}, "edge": "top", "align": "end"})
        return d

    def test_a_layout_herdr_rewrote_is_nobodys_change(self):
        """What made every install say "kept your layout" and leave a .new, one left by an earlier install included."""
        for saved in (None, True, False):
            with self.subTest(saved=saved):
                self.tearDown()
                self.setUp()
                if saved is not None:
                    self.saved(saved)
                for name in NAMES:
                    self.put(rewritten(was(name)), name)
                    shutil.copy(os.path.join(self.old, "layouts", name + ".json"), self.at(name) + ".new")
                said = self.update()
                for name in NAMES:
                    self.assertEqual(json.loads(self.text(name)), load(name))
                self.assertNotIn("kept your", said)
                self.assertEqual(self.beside(), [])
                # and it stays so once Herdr has written into the new one
                for name in NAMES:
                    self.put(rewritten(load(name)), name)
                got = self.text()
                self.assertNotRegex(self.update(), r"kept your|in your .*layouts")
                self.assertEqual((self.text(), self.beside()), (got, []))
                self.assertNotRegex(self.doctor(), r"layouts/|new look")

    def test_a_changed_layout_gets_the_look_a_copy_first_and_once(self):
        given = self.put(self.mine())
        self.saved(True)
        os.chmod(self.at(), 0o600)
        self.assertIn("Skepr's new look", self.update("--dry-run"))
        self.assertEqual((self.text(), self.copies(), self.beside()), (given, [], []), "a dry run only says it")
        said = self.update()
        self.assertIn("in your .config/herdr-app/layouts/skepr.json: the sidebar's footer is one row, a task's Brief tab is in the Tasks panel's task view, Skepr's new look. Your sizes, blocks and order stay", said)
        got = self.text()
        want = load("skepr")
        by_id(want)["sidebar"]["size"] = {"px": 321}
        by_id(want)["work-body"]["floating"].append({"id": "my-toast", "content": {"mod": "my-toast"}, "edge": "top", "align": "end"})
        self.assertTrue(same(json.loads(got), want))
        self.assertEqual(stat.S_IMODE(os.stat(self.at()).st_mode), 0o600)
        self.assertEqual((self.copies(), self.beside()), ([given], []))
        self.assertEqual((self.record()["look"], "calm" in self.record()), ({n: True for n in NAMES}, False))
        with open(os.path.join(self.root, APP, "settings.json")) as f:
            self.assertEqual(json.load(f)["layouts"]["skepr"], {"calm_look": True, "mine": 1}, "Herdr's file is never written; it ignores the value")
        self.assertNotRegex(self.update(), r"new look|kept your .*layouts")
        self.assertEqual((self.text(), self.copies(), self.beside()), (got, [given], []), "a second update changes nothing more")
        self.assertNotRegex(self.doctor(), r"layouts/|new look")

    def test_a_new_beside_a_moved_layout_goes(self):
        self.put(self.mine())
        shutil.copy(os.path.join(self.old, "layouts", "skepr.json"), self.at() + ".new")
        self.assertIn("has every block that Skepr's has, but for those you took out: the skepr.json.new beside it is", self.update())
        self.assertEqual(self.beside(), [])

    def test_a_block_theirs_lacks_is_named_until_they_answer(self):
        """A layout changed by hand long ago: Skepr's newer block isn't put in behind their back, nor called merged."""
        d = self.mine()
        drop(d, "tasks-thread-artifacts")
        kids = by_id(d)["tasks-thread-body"]["children"]
        for i, node in enumerate(("files", "changes")):
            kids.insert(i + 1, {"id": f"tasks-thread-{node}", "type": "block", "content": {"mod": f"task-{node}"}})
        by_id(d)["tasks-thread-body"]["active"] = "tasks-thread-files"
        given = self.put(d)
        dry = self.update("--dry-run")
        self.assertIn("it has no tasks-thread-artifacts, which Skepr's has", dry)
        self.assertEqual((self.text(), self.beside()), (given, []))
        said = self.update()
        self.assertIn("has no tasks-thread-artifacts, which Skepr's has: Skepr's is beside it as skepr.json.new", said)
        self.assertIn("a task's Files and Changes tabs, whose mods are gone, are out", said)
        self.assertNotIn("every block", said)
        have = by_id(json.loads(self.text()))
        self.assertFalse({"tasks-thread-files", "tasks-thread-changes", "tasks-thread-artifacts"} & set(have))
        self.assertEqual(have["tasks-thread-body"]["active"], have["tasks-thread-body"]["children"][0]["id"])
        self.assertEqual((have["work-body"]["padding"], have["sidebar"]["size"]), (0, {"px": 321}), "the look went in all the same")
        # said again, and by doctor, while the .new is there
        self.assertIn("has no tasks-thread-artifacts", self.update())
        self.assertIn("skepr.json.new: merge it in", self.doctor())
        # removed: they don't want it, and it stays out
        got = self.text()
        os.remove(self.at() + ".new")
        self.assertNotRegex(self.update(), r"tasks-thread-artifacts|kept your .*layouts")
        self.assertEqual((self.text(), self.beside()), (got, []))
        self.assertNotIn("layouts/", self.doctor())

    def test_a_block_they_merge_in_takes_the_new_away(self):
        d = self.mine()
        drop(d, "tasks-thread-artifacts")
        self.put(d)
        self.update()
        d = json.loads(self.text())
        by_id(d)["tasks-thread-body"]["children"].append({"id": "my-task-artifacts", "type": "block", "content": {"mod": "task-artifacts"}})
        got = self.put(d)
        self.assertIn("has every block that Skepr's has", self.update())
        self.assertEqual((self.text(), self.beside()), (got, []), "by another name too")

    def test_a_block_taken_out_of_skeprs_own_layout_is_not_asked_about(self):
        self.update()
        d = load("skepr")
        drop(d, "tasks-thread-artifacts")
        self.put(d)
        self.assertNotIn("tasks-thread-artifacts", self.update())
        self.assertEqual(self.beside(), [])
        # nor beside one that is new to them, now or while the .new stands
        drop(d, "files")
        drop(d, "tasks-thread-pr")
        self.put(d)
        rec = self.record()
        rec["blocks"]["skepr"].remove("tasks-thread-pr")
        with open(os.path.join(self.root, APP, "data", "skepr", "installed.json"), "w") as f:
            json.dump(rec, f)
        for _ in range(2):
            self.assertIn("has no tasks-thread-pr, which Skepr's has", self.update())
            self.assertEqual(self.beside(), ["skepr.json.new"])

    def test_a_dry_run_says_what_can_not_be_done(self):
        d = self.mine()
        by_id(d)["main"]["content"] = {"mod": "my-board"}
        self.put(d)
        self.assertIn("Skepr's new look can't go in safely: its block main doesn't show the tab's panes", self.update("--dry-run"))

    def test_what_they_change_after_the_move_stays(self):
        self.put(self.mine())
        self.update()
        d = json.loads(self.text())
        by_id(d)["work-body"]["padding"], by_id(d)["main"]["content"]["pane"]["gap"] = 8, 8
        del by_id(d)["status"]["hidden"]
        got = self.put(d)
        self.update()
        self.assertEqual(self.text(), got)
        # Skepr's own, once moved, too
        self.tearDown()
        self.setUp()
        self.update()
        d = load("skepr")
        by_id(d)["work-body"]["padding"] = 8
        got = self.put(d)
        self.update()
        self.assertEqual((self.text(), self.beside()), (got, []))

    def test_the_copy_with_the_switch_put_back_is_moved_again(self):
        given = self.put(self.mine())
        self.update()
        got = self.text()
        self.put(given)
        self.assertIn("still without Skepr's new look: `skepr update` puts it in", self.doctor())
        self.update()
        self.assertEqual(self.text(), got)

    def test_what_cannot_be_done_is_said_and_theirs_stays(self):
        d = self.mine()
        by_id(d)["main"]["content"] = {"mod": "my-board"}
        plainly = copy(d)
        del plainly["options"]
        drop(plainly, "skepr-insights")   # an experiment, off
        n = by_id(plainly)   # nor do SF-232's left panel and footer wait for the look
        n["work-body"]["floating"] = [c for c in n["work-body"]["floating"] if c["id"] != "chat-call"]   # an experiment, off
        n["spaces"]["content"] = sh.PANELS[True]
        n["sidebar-footer"]["content"]["props"]["row"], n["sidebar-footer"]["size"] = True, {"px": 36}
        if not any(c["id"] == "tasks-thread-brief" for c in n["tasks-thread-body"]["children"]):   # nor does SF-292's block
            n["tasks-thread-body"]["children"].append(next(a[2] for a in sh.LAYOUT_ADDS if a[1] == "tasks-thread-body"))
        broken = b'{\n  "id": "root",\n  oops\n'
        for given, left, word in ((d, plainly, "its block main doesn't show the tab's panes"), (broken, broken, "it isn't valid JSON (line 3)")):
            self.put(given)
            said = self.update()
            self.assertEqual(self.text() if left is broken else json.loads(self.text()), left, "only the switch is gone, and nothing of the look went in")
            self.assertEqual(self.beside(), ["skepr.json.new"])
            for out in (said, self.doctor()):
                self.assertIn(word, out)
                self.assertIn("Skepr's new look can't go in safely", out)
                self.assertIn("skepr.json.new", out)
            self.assertNotIn("skepr", self.record().get("look", {}))
        # put right: the next update moves it, and the .new goes
        self.put(self.mine())
        self.update()
        self.assertEqual((by_id(json.loads(self.text()))["work-body"]["padding"], self.beside()), (0, []))

    @unittest.skipIf(os.geteuid() == 0, "root reads every file")
    def test_a_file_that_may_not_be_read(self):
        given = self.put(self.mine())
        os.chmod(self.at(), 0)
        self.assertIn("it is empty or can't be read", self.update())
        self.assertIn("it is empty or can't be read", self.doctor())
        os.chmod(self.at(), 0o644)
        self.assertEqual(self.text(), given)

    def test_a_layout_that_is_a_link_stays_one(self):
        given = self.put(self.mine())
        real = os.path.join(self.root, "dotfiles-skepr.json")
        os.rename(self.at(), real)
        os.symlink(real, self.at())
        self.update()
        self.assertTrue(os.path.islink(self.at()))
        self.assertNotIn("options", json.loads(self.text()))
        self.assertEqual(self.copies(), [given])

    def test_the_installed_copy_without_skeprs_layout_at_hand(self):
        """Run from its own folder, which holds the person's layouts, never Skepr's."""
        d = self.mine()
        by_id(d)["main"]["content"] = {"mod": "my-board"}
        self.put(d)
        self.update()
        os.remove(self.at() + ".new")
        rec = {**self.record(), "source": os.path.join(self.top, "gone")}
        with open(os.path.join(self.root, APP, "data", "skepr", "installed.json"), "w") as f:
            json.dump(rec, f)
        p = subprocess.run([sys.executable, os.path.join(self.root, APP, "bin", "skepr"), "doctor", "--root", self.root],
                           capture_output=True, text=True, stdin=subprocess.DEVNULL)
        self.assertNotIn("Traceback", p.stderr)
        self.assertIn("Skepr's own layout isn't at hand here", p.stdout)

    def test_uninstall_takes_a_layout_herdr_rewrote_and_leaves_theirs(self):
        self.put(self.mine())
        self.update()
        run("uninstall", "--root", self.root)
        self.assertTrue(os.path.exists(self.at()))
        self.tearDown()
        self.setUp()
        self.update()
        self.put(rewritten(load("skepr")))
        run("uninstall", "--root", self.root)
        self.assertFalse(os.path.exists(self.at()))

    def test_the_command_for_the_switch_is_gone(self):
        self.assertNotEqual(run("calm-look", "--root", self.root, ok=False).returncode, 0)


if __name__ == "__main__":
    unittest.main()
