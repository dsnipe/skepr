"""A moved or renamed repository keeps its tasks and artifacts in view on every later use (SF-163), and a copy, a disk
that is away or a second list made before the fix are never taken or merged."""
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
sys.dont_write_bytecode = True
sys.path.insert(0, os.path.join(ROOT, "mods", "tasks", "bin"))

from herdr_task import commands, proof, store  # noqa: E402


def load(name, path):
    loader = importlib.machinery.SourceFileLoader(name, path)
    spec = importlib.util.spec_from_loader(name, loader)
    module = importlib.util.module_from_spec(spec)
    loader.exec_module(module)
    return module


A = load("herdr_artifact_moved_under_test", os.path.join(ROOT, "mods", "artifacts", "bin", "herdr-artifact"))


def git(cwd, *args):
    return subprocess.run(["git", "-C", cwd, *args], check=True, stdout=subprocess.PIPE,
                          universal_newlines=True).stdout.strip()


class Moving(unittest.TestCase):
    def setUp(self):
        self.tmp = os.path.realpath(tempfile.mkdtemp(prefix="skepr-moved-"))
        self.addCleanup(shutil.rmtree, self.tmp, True)
        self.tasks, self.arts = os.path.join(self.tmp, "tasks"), os.path.join(self.tmp, "artifacts")
        os.makedirs(self.tasks)
        os.makedirs(self.arts)
        shep = A.SHEP
        for p in (mock.patch.object(store, "STORE", self.tasks), mock.patch.object(A, "STORE", self.arts),
                  mock.patch.object(proof, "ARTIFACTS", self.arts),
                  mock.patch.object(A, "SHEP", lambda rel: self.tasks if rel == ".herdr/tasks" else shep(rel))):
            p.start()
            self.addCleanup(p.stop)

    def at(self, name):
        return os.path.join(self.tmp, name)

    def repo(self, name):
        os.makedirs(self.at(name))
        git(self.at(name), "init", "-q", "-b", "main")
        return self.at(name)

    def move(self, a, b):
        os.rename(self.at(a), self.at(b))

    def add(self, name, title):
        with store.Store(store.locate(self.at(name))) as s:
            s.new(title)
        return s

    def titles(self, name, write=False):
        with store.Store(store.locate(self.at(name)), write=write) as s:
            return [t["title"] for t in s.data["tasks"]]

    def publish(self, name, aid):
        with A.Store(A.locate(self.at(name))) as s:
            s.data["artifacts"].append({"id": aid, "title": aid, "version": 1, "versions": [], "at": 1})
            s.dirty = True
        return s

    def ids(self, name):
        with A.Store(A.locate(self.at(name)), write=False) as s:
            return [a["id"] for a in s.data["artifacts"]]

    def lists(self, where):
        return sorted(n for n in os.listdir(where) if n.endswith(".json"))


class Tasks(Moving):
    def test_every_use_after_a_move_finds_the_list(self):
        self.repo("shop")
        first = self.add("shop", "First")
        self.move("shop", "store")
        second = self.add("store", "Second")
        for write in (False, True, False, "try", False):
            self.assertEqual(self.titles("store", write), ["First", "Second"])
        third = self.add("store", "Third")
        self.assertEqual(self.titles("store"), ["First", "Second", "Third"])
        for s in (second, third):
            self.assertEqual((s.path, s.slug, s.prefix), (first.path, first.slug, first.prefix))
        self.assertEqual(len(self.lists(self.tasks)), 1)

    def test_moving_back_and_moving_again(self):
        self.repo("shop")
        first = self.add("shop", "First")
        for a, b in (("shop", "store"), ("store", "shop"), ("shop", "store"), ("store", "market")):
            self.move(a, b)
            self.add(b, b)
            self.assertEqual(self.titles(b)[-1], b)
        self.assertEqual(self.titles("market"), ["First", "store", "shop", "store", "market"])
        self.assertEqual(self.lists(self.tasks), [os.path.basename(first.path)])

    def test_a_case_only_rename(self):
        self.repo("shop")
        first = self.add("shop", "First")
        self.move("shop", "Shop")
        self.add("Shop", "Second")
        self.assertEqual(self.titles("Shop"), ["First", "Second"])
        self.assertEqual(self.lists(self.tasks), [os.path.basename(first.path)])

    def test_a_copy_is_not_a_move(self):
        self.repo("shop")
        self.add("shop", "First")
        shutil.copytree(self.at("shop"), self.at("copy"))
        self.assertEqual(self.titles("copy"), [])
        self.add("copy", "Theirs")
        self.assertEqual(self.titles("shop"), ["First"])
        self.assertEqual(self.titles("copy"), ["Theirs"])

    def test_something_else_left_at_the_old_place(self):
        self.repo("shop")
        self.add("shop", "First")
        self.move("shop", "store")
        os.makedirs(self.at("shop"))        # an empty folder a tool made again
        self.add("store", "Second")
        self.assertEqual(self.titles("store"), ["First", "Second"])
        self.assertEqual(self.titles("shop"), [])

    def test_a_folder_on_a_disk_that_is_away_is_not_moved(self):
        disks = self.at("disks")
        os.makedirs(os.path.join(disks, "usb"))
        with mock.patch.object(store, "MOUNTS", (disks,)):
            self.repo("disks/usb/shop")
            self.add("disks/usb/shop", "First")
            shutil.copytree(self.at("disks/usb/shop"), self.at("copy"))
            os.rename(self.at("disks/usb"), self.at("unplugged"))
            self.assertEqual(self.titles("copy"), [])
            self.add("copy", "Theirs")
            os.rename(self.at("unplugged"), self.at("disks/usb"))
            self.assertEqual(self.titles("disks/usb/shop"), ["First"])

    def test_two_folders_with_one_slug(self):
        os.makedirs(self.at("a-b"))
        os.makedirs(self.at("a"))
        self.repo("a-b/c")
        self.repo("a/b-c")
        one, two = self.add("a-b/c", "One"), self.add("a/b-c", "Two")
        self.assertNotEqual(one.path, two.path)
        self.move("a/b-c", "moved")
        self.add("moved", "Two again")
        self.repo("a/b-c")                  # a new repository where the moved one was: the slug is taken twice over
        self.add("a/b-c", "New")
        self.assertEqual(self.titles("a-b/c"), ["One"])
        self.assertEqual(self.titles("moved"), ["Two", "Two again"])
        self.assertEqual(self.titles("a/b-c"), ["New"])

    def test_a_plain_folder_starts_anew(self):
        os.makedirs(self.at("notes"))
        self.add("notes", "First")
        self.move("notes", "papers")
        self.assertEqual(self.titles("papers"), [])
        self.move("papers", "notes")
        self.assertEqual(self.titles("notes"), ["First"])

    def test_a_damaged_moved_list_is_not_replaced_by_an_empty_one(self):
        self.repo("shop")
        first = self.add("shop", "First")
        self.move("shop", "store")
        self.add("store", "Second")
        with open(first.path, "w") as f:
            f.write("{")
        with self.assertRaises(store.Damaged):
            self.add("store", "Third")

    def hit(self):
        """What the bug left: the old list under the new folder's name inside, and a second one with what came after."""
        self.repo("shop")
        old = self.add("shop", "First")
        self.move("shop", "store")
        self.add("store", "Second")
        with open(old.path) as f:
            data = json.load(f)
        new = os.path.join(self.tasks, store.slug_of(self.at("store")) + ".json")
        with open(new, "w") as f:
            json.dump(dict(data, slug=os.path.basename(new)[:-5], prefix="STO", next=2,
                           tasks=[{"id": 1, "title": "Later", "state": "todo"}]), f)
        return old, new

    def test_two_lists_from_before_the_fix_are_both_said_and_neither_merged(self):
        old, new = self.hit()
        with open(old.path) as f:
            before = f.read()
        problems = []
        groups = commands.list_groups(None, problems=problems)
        self.assertEqual([[t["title"] for t in g["tasks"]] for g in groups], [["Later"]])
        said = [p for p in problems if "second task list" in p]
        self.assertEqual(len(said), 1, problems)
        self.assertIn(old.prefix, said[0])
        self.assertIn("2 tasks", said[0])
        with open(old.path) as f:
            self.assertEqual(f.read(), before)
        ns = mock.Mock(folder=None, id=f"{old.prefix}-1")
        for write in (True, False, "try"):      # only show reads it: a merge or a reply would ask again by number
            with store.open_store(ns, write=write) as s:
                self.assertEqual(s.path, new)
        with store.open_store(ns, write="try", either=True) as s:
            self.assertEqual((s.path, s.find(ns.id)["title"]), (old.path, "First"))
        ns = mock.Mock(folder=self.at("store"), id="STO-1")
        with store.open_store(ns) as s:
            self.assertEqual((s.path, s.find(ns.id)["title"]), (new, "Later"))

    def test_two_lists_after_one_more_move(self):
        old, new = self.hit()
        self.move("store", "market")
        here = os.getcwd()
        self.addCleanup(os.chdir, here)
        os.chdir(self.at("market"))
        with store.open_store(mock.Mock(folder=None, id=f"{old.prefix}-1"), write=False, either=True) as s:
            self.assertEqual(s.path, old.path)
        os.utime(new, (1, 1))       # which one is in use goes by nothing a write changes
        self.assertEqual(self.titles("market"), ["Later"])

    def test_two_lists_and_a_move_back(self):
        self.hit()
        self.move("store", "shop")
        self.assertEqual(self.titles("shop"), ["Later"])

    def test_a_repository_renamed_onto_a_used_path(self):
        self.repo("shop")
        self.repo("next")
        self.add("shop", "A")
        self.add("next", "B")
        self.move("shop", "shop-old")
        self.move("next", "shop")
        self.add("shop", "B again")
        self.assertEqual(self.titles("shop"), ["B", "B again"])
        self.add("shop-old", "A again")
        self.assertEqual(self.titles("shop-old"), ["A", "A again"])
        self.assertEqual(self.titles("shop"), ["B", "B again"])

    def test_a_linux_media_disk_that_is_away(self):
        media = self.at("media")
        os.makedirs(os.path.join(media, "me", "other"))
        with mock.patch.object(store, "MOUNTS", (media,)):
            self.assertTrue(store.away(os.path.join(media, "me", "usb", "shop")))
            self.assertFalse(store.away(os.path.join(media, "me", "other", "shop")))
            with mock.patch.object(store.os.path, "ismount", lambda p: p == os.path.join(media, "me")):
                self.assertFalse(store.away(os.path.join(media, "me", "shop")))     # a disk mounted right there

    def test_listing_every_folder_looks_into_doubled_ones_only(self):
        self.repo("shop")
        self.repo("market")
        self.add("shop", "A")
        self.add("market", "B")
        with mock.patch.object(commands, "second_lists", side_effect=AssertionError("looked into")):
            commands.list_groups(None, problems=[])
            commands.list_groups([self.at("shop")], problems=[])


class Artifacts(Moving):
    def test_every_use_after_a_move_finds_them(self):
        self.repo("shop")
        first = self.publish("shop", "one")
        self.move("shop", "store")
        self.assertEqual(self.ids("store"), ["one"])
        self.publish("store", "two")
        for _ in range(3):
            self.assertEqual(self.ids("store"), ["one", "two"])
        self.move("store", "shop")
        self.publish("shop", "three")
        self.move("shop", "market")
        self.publish("market", "four")
        self.assertEqual(self.ids("market"), ["one", "two", "three", "four"])
        self.assertEqual(self.lists(self.arts), [os.path.basename(first.path)])
        self.assertEqual([a["id"] for a in proof.artifacts_of(self.at("market"))], ["one", "two", "three", "four"])

    def test_listing_keeps_them_under_the_new_folder(self):
        self.repo("shop")
        first = self.publish("shop", "one")
        self.move("shop", "store")
        with mock.patch("sys.stdout"):
            A.cmd_list(mock.Mock(all=False, folder=self.at("store"), json=True))
        with open(first.path) as f:
            self.assertEqual(json.load(f)["folder"], self.at("store"))

    def test_a_list_from_before_ids_is_found_through_the_task_list(self):
        self.repo("shop")
        self.add("shop", "First")
        first = self.publish("shop", "one")
        with open(first.path) as f:
            data = json.load(f)
        del data["project_id"]
        with open(first.path, "w") as f:
            json.dump(data, f)
        self.move("shop", "store")
        self.assertEqual(self.ids("store"), ["one"])
        self.add("store", "Second")         # the task list moves first: still found
        self.assertEqual(self.ids("store"), ["one"])
        self.assertEqual([a["id"] for a in proof.artifacts_of(self.at("store"))], ["one"])
        self.publish("store", "two")
        self.assertEqual(self.ids("store"), ["one", "two"])

    def test_a_copy_and_another_repository_get_their_own(self):
        self.repo("shop")
        self.publish("shop", "one")
        shutil.copytree(self.at("shop"), self.at("copy"))
        self.assertEqual(self.ids("copy"), [])
        self.publish("copy", "theirs")
        self.assertEqual(self.ids("shop"), ["one"])
        self.move("shop", "gone")
        self.repo("fresh")
        self.assertEqual(self.ids("fresh"), [])

    def forget_id(self, path):
        with open(path) as f:
            data = json.load(f)
        del data["project_id"]
        with open(path, "w") as f:
            json.dump(data, f)

    def test_an_old_list_is_never_taken_from_another_repository(self):
        self.repo("shop")
        self.add("shop", "First")
        self.move("shop", "store")
        self.add("store", "Second")         # the task list keeps the name "shop"
        self.repo("shop")                   # a new clone at the old place, its artifacts listed with no id
        self.forget_id(self.publish("shop", "clones").path)
        self.assertEqual(self.ids("store"), [])
        self.assertEqual(proof.artifacts_of(self.at("store")), [])
        self.assertEqual(self.ids("shop"), ["clones"])

    def test_listing_an_old_list_gives_it_the_id_without_waiting(self):
        self.repo("shop")
        self.forget_id(self.publish("shop", "one").path)
        ns = mock.Mock(all=False, folder=self.at("shop"), json=True)
        with A.Store(A.locate(self.at("shop"))), mock.patch("sys.stdout"):
            A.cmd_list(ns)      # a publish holds the lock: the read goes on
        with mock.patch("sys.stdout"):
            A.cmd_list(ns)
        self.move("shop", "store")
        self.assertEqual(self.ids("store"), ["one"])

    def test_a_disk_that_is_away_is_not_a_move(self):
        disks = self.at("disks")
        os.makedirs(os.path.join(disks, "usb"))
        with mock.patch.object(A, "MOUNTS", (disks,)):
            self.repo("disks/usb/shop")
            self.publish("disks/usb/shop", "one")
            shutil.copytree(self.at("disks/usb/shop"), self.at("copy"))
            os.rename(self.at("disks/usb"), self.at("unplugged"))
            self.assertEqual(self.ids("copy"), [])

    def test_two_lists_after_one_more_move(self):
        self.repo("shop")
        old = self.publish("shop", "one")
        self.move("shop", "store")
        new = os.path.join(self.arts, A.slug_of(self.at("store")) + ".json")
        with open(new, "w") as f:       # as the old code listed what came after the move
            json.dump({"folder": self.at("store"), "artifacts": [{"id": "two", "title": "two", "version": 1, "at": 2}]}, f)
        with mock.patch("sys.stdout"), mock.patch("sys.stderr"):
            A.cmd_list(mock.Mock(all=False, folder=self.at("store"), json=True))
        self.move("store", "market")
        self.assertEqual(self.ids("market"), ["two"])
        self.assertEqual([a["id"] for a in proof.artifacts_of(self.at("market"))], ["two"])
        with open(old.path) as f:
            self.assertEqual([a["id"] for a in json.load(f)["artifacts"]], ["one"])

    def test_two_lists_from_before_the_fix_are_both_said(self):
        self.repo("shop")
        old = self.publish("shop", "one")
        self.move("shop", "store")
        new = os.path.join(self.arts, A.slug_of(self.at("store")) + ".json")
        with open(new, "w") as f:
            json.dump({"folder": self.at("store"), "artifacts": [{"id": "two", "title": "two", "version": 1, "at": 2}]}, f)
        with mock.patch("sys.stdout"), mock.patch("sys.stderr") as err:
            A.cmd_list(mock.Mock(all=False, folder=self.at("store"), json=True))
        said = "".join(c.args[0] for c in err.write.call_args_list)
        self.assertIn("second artifact list", said)
        self.assertIn(os.path.basename(old.path), said)
        self.assertEqual(self.ids("store"), ["two"])


if __name__ == "__main__":
    unittest.main()
