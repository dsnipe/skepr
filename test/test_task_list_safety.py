"""SF-136: a damaged or lost task list is seen at once and can be brought back.

The research's failure trials (SF-130) as tests: a damaged, an empty and a lost list, a full disk (a file size
limit), a herdr-task killed in the middle of a write, and restoring a copy. The real command on a throwaway store
(HERDR_TASK_STORE), plain folders as projects, and an hc that only answers "nothing"."""
import home_guard  # noqa: F401  (first: every test on a throwaway home, never the real one)
import gzip
import json
import os
import re
import resource
import shutil
import stat
import subprocess
import sys
import tempfile
import time
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
BIN = os.path.join(ROOT, "mods", "tasks", "bin")
ENTRY = os.path.join(BIN, "herdr-task")


# A brief that makes a list big. It goes to herdr-task as one argument, which Linux caps at 128 KiB (macOS doesn't).
BIG = "x" * 100_000


class Lists(unittest.TestCase):
    def setUp(self):
        self.tmp = os.path.realpath(tempfile.mkdtemp())
        self.addCleanup(shutil.rmtree, self.tmp, True)
        self.store = os.path.join(self.tmp, "tasks")
        fake = os.path.join(self.tmp, "fake")
        os.makedirs(fake)
        with open(os.path.join(fake, "hc"), "w") as f:
            f.write("#!/bin/sh\nexit 1\n")
        os.chmod(os.path.join(fake, "hc"), 0o755)
        self.env = {**os.environ, "HERDR_TASK_STORE": self.store, "PATH": fake + ":/usr/bin:/bin",
                    "HERDR_TASK_SETTINGS": os.path.join(self.tmp, "settings.json"), "SKEPR_NO_MIGRATE": "1"}
        self.app, self.web = self.project("app"), self.project("web")

    def project(self, name):
        folder = os.path.join(self.tmp, name)
        os.makedirs(folder)
        return folder

    def run_task(self, *args, **kw):
        return subprocess.run([sys.executable, ENTRY, *args], env=self.env, capture_output=True, text=True, timeout=120, **kw)

    def add(self, folder, title="a task", prompt=""):
        r = self.run_task("add", title, "--folder", folder, "--here", "--prompt", prompt, "--json")
        self.assertEqual(r.returncode, 0, r.stdout + r.stderr)

    def path(self, folder):
        r = self.run_task("where", "--folder", folder, "--json")
        return json.loads(r.stdout)["store"]

    def lists(self):
        """Both projects with a task each; returns their list files."""
        self.add(self.app, "in app")
        self.add(self.web, "in web")
        return self.path(self.app), self.path(self.web)

    def read(self, path):
        with open(path, "rb") as f:
            return f.read()

    def put(self, path, text):
        with open(path, "w") as f:
            f.write(text)

    def copies(self, path):
        d = os.path.join(self.store, ".copies", os.path.basename(path))
        return sorted(os.path.join(d, n) for n in os.listdir(d) if n.endswith(".json.gz")) if os.path.isdir(d) else []

    def age_copies(self, path, hours=2):
        """The copies as if taken `hours` ago (their name says when)."""
        for p in sorted(self.copies(path)):
            at = time.mktime(time.strptime(os.path.basename(p)[:-8], "%Y-%m-%dT%H-%M-%SZ")) - time.timezone - hours * 3600
            os.rename(p, os.path.join(os.path.dirname(p), time.strftime("%Y-%m-%dT%H-%M-%SZ", time.gmtime(at)) + ".json.gz"))

    def leftovers(self):
        return [n for n in os.listdir(self.store) if n.endswith(".tmp")]

    def titles(self, out):
        return sorted(t["title"] for g in json.loads(out) for t in g["tasks"])


class Seen(Lists):
    def check_seen(self, app_list):
        r = self.run_task("list", "--all", "--json")
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertEqual(self.titles(r.stdout), ["in web"])      # the others keep working
        self.assertTrue(all(set(g) >= {"folder", "name", "kind", "tasks"} for g in json.loads(r.stdout)))
        self.assertIn(os.path.basename(app_list), r.stderr)      # named, outside the JSON
        plain = self.run_task("list", "--all")
        self.assertIn(os.path.basename(app_list), plain.stdout)
        tick = self.run_task("tick")
        self.assertIn(os.path.basename(app_list), tick.stdout + tick.stderr)
        self.assertNotIn("Nothing to do", tick.stdout)

    def test_damaged(self):
        app, _ = self.lists()
        self.put(app, '{"folder": "x", "tasks": [{"id": 1')
        self.check_seen(app)

    def test_empty(self):
        app, _ = self.lists()
        self.put(app, "")
        self.check_seen(app)

    def test_lost(self):
        app, _ = self.lists()
        os.remove(app)
        self.check_seen(app)

    @unittest.skipIf(os.getuid() == 0, "root reads anything")
    def test_unreadable(self):
        app, _ = self.lists()
        os.chmod(app, 0)
        self.addCleanup(os.chmod, app, 0o600)
        self.check_seen(app)

    def test_herdr_tasks_own_files_are_not_lists(self):
        self.lists()
        self.put(os.path.join(self.store, ".news.json"), "")
        r = self.run_task("list", "--all", "--json")
        self.assertEqual(r.stderr, "")

    def test_its_prefix_is_not_handed_out_again(self):
        app = self.project("x/shop")
        self.add(app)
        taken = json.loads(self.read(self.path(app)))["prefix"]
        self.put(self.path(app), "")
        other = self.project("y/shop")
        self.add(other)
        self.assertNotEqual(json.loads(self.read(self.path(other)))["prefix"], taken)


class NeverOverwritten(Lists):
    def test_a_damaged_list_is_set_aside_and_nothing_starts_over(self):
        for n, damage in enumerate(("", '{"folder": "x", "tas', "[]", "{}")):
            with self.subTest(damage=damage):
                folder = self.project(f"p{n}")
                self.add(folder, "keep me")
                path = self.path(folder)
                self.put(path, damage)
                for _ in range(2):   # the second try must not quietly make a new list either
                    r = self.run_task("add", "new", "--folder", folder, "--here")
                    self.assertEqual(r.returncode, 1, r.stdout)
                    self.assertIn("restore-list", r.stderr)
                    self.assertFalse(os.path.exists(path))
                aside = [n for n in os.listdir(self.store) if n.startswith(os.path.basename(path) + ".damaged-")]
                self.assertEqual(len(aside), 1)
                self.assertEqual(self.read(os.path.join(self.store, aside[0])).decode(), damage)
                self.assertEqual(stat.S_IMODE(os.stat(os.path.join(self.store, aside[0])).st_mode), 0o600)

    def test_a_damaged_list_that_was_never_copied(self):
        self.add(self.web)
        path = os.path.join(self.store, os.path.basename(self.path(self.app)))
        self.put(path, "")
        self.assertEqual(self.run_task("add", "new", "--folder", self.app, "--here").returncode, 1)
        self.assertEqual(self.run_task("add", "new", "--folder", self.app, "--here").returncode, 1)
        self.assertFalse(os.path.exists(path))


    def test_damaged_while_the_lock_was_let_go(self):
        """Store.released() (a slow push): what came up damaged meanwhile is set aside, never saved over."""
        self.add(self.app, "keep")
        path = self.path(self.app)
        code = ("import sys; sys.path.insert(0, sys.argv[1])\n"
                "from herdr_task import store\n"
                "with store.Store(store.locate(sys.argv[2])) as s:\n"
                "    with s.released():\n"
                "        open(s.path, 'w').write('half')\n")
        r = subprocess.run([sys.executable, "-c", code, BIN, self.app], env=self.env, capture_output=True, text=True)
        self.assertIn("restore-list", r.stderr)
        self.assertFalse(os.path.exists(path))
        aside = [n for n in os.listdir(self.store) if ".damaged-" in n]
        self.assertEqual(self.read(os.path.join(self.store, aside[0])), b"half")

    def test_a_folder_with_no_list_is_no_copy_error(self):
        r = self.run_task("tick", "--folder", self.app, "--json")
        self.assertNotIn("copy_errors", r.stdout)


class Writes(Lists):
    def big(self):
        self.add(self.app, "big", BIG)
        return self.path(self.app)

    def test_disk_full(self):
        path = self.big()
        before = self.read(path)

        def small_disk():
            resource.setrlimit(resource.RLIMIT_FSIZE, (64 * 1024, 64 * 1024))

        r = self.run_task("add", "more", "--folder", self.app, "--here", preexec_fn=small_disk)
        self.assertEqual(r.returncode, 1, r.stdout + r.stderr)
        self.assertNotIn("couldn't start", r.stderr)
        self.assertIn("not saved", r.stderr)
        self.assertIn("disk", r.stderr)
        self.assertEqual(self.read(path), before)
        self.assertEqual(self.leftovers(), [])

    @unittest.skipIf(os.getuid() == 0, "root writes anything")
    def test_no_permission(self):
        path = self.big()
        os.chmod(self.store, 0o500)
        self.addCleanup(os.chmod, self.store, 0o700)
        r = self.run_task("add", "more", "--folder", self.app, "--here")
        self.assertEqual(r.returncode, 1, r.stdout)
        self.assertNotIn("couldn't start", r.stderr)
        self.assertEqual(os.path.getsize(path), len(self.read(path)))

    def test_on_disk_before_it_replaces_the_list(self):
        code = (
            "import os, sys, json; sys.path.insert(0, sys.argv[1]); seen = []\n"
            "from herdr_task import store\n"
            "f, r = os.fsync, os.replace\n"
            "os.fsync = lambda fd: (seen.append('fsync'), f(fd))[1]\n"
            "os.replace = lambda a, b: (seen.append('replace ' + os.path.basename(b)), r(a, b))[1]\n"
            "s = store.Store(store.locate(sys.argv[2]))\n"
            "with s: s.new('t')\n"
            "print(json.dumps(seen))\n")
        r = subprocess.run([sys.executable, "-c", code, BIN, self.app], env=self.env, capture_output=True, text=True)
        seen = json.loads(r.stdout)
        at = seen.index("replace " + os.path.basename(self.path(self.app)))
        self.assertIn("fsync", seen[:at], seen)

    def kill_mid_write(self, folder):
        code = (
            "import os, signal, sys; sys.path.insert(0, sys.argv[1])\n"
            "from herdr_task import store\n"
            "os.replace = lambda a, b: os.kill(os.getpid(), signal.SIGKILL)\n"
            "with store.Store(store.locate(sys.argv[2])) as s: s.new('lost in the kill')\n")
        return subprocess.run([sys.executable, "-c", code, BIN, folder], env=self.env, capture_output=True, text=True)

    def test_killed_during_a_write(self):
        app, _ = self.lists()
        before = self.read(app)
        self.assertLess(self.kill_mid_write(self.app).returncode, 0)
        self.assertEqual(self.read(app), before)
        self.assertEqual(len(self.leftovers()), 1)
        tmp = os.path.join(self.store, self.leftovers()[0])
        self.run_task("tick")
        self.assertTrue(os.path.exists(tmp))                  # young: maybe still being looked at
        old = time.time() - 2 * 3600
        os.utime(tmp, (old, old))
        # not ours, whatever its age; and ours by name, but its writer lives (this test)
        others = [os.path.join(self.store, n) for n in ("notes.tmp", "x.json.tmp", f"live.json.{os.getpid()}.tmp")]
        for p in others:
            self.put(p, "")
            os.utime(p, (old, old))
        self.run_task("tick")
        self.assertEqual(sorted(self.leftovers()), sorted(os.path.basename(p) for p in others))


class Copies(Lists):
    def test_only_when_changed_and_an_hour_apart(self):
        app, _ = self.lists()
        self.assertEqual(len(self.copies(app)), 1)
        self.add(self.app, "two")
        self.assertEqual(len(self.copies(app)), 1)            # within the hour
        self.age_copies(app)
        self.run_task("tick")
        self.assertEqual(len(self.copies(app)), 2)            # the tick takes what changed since
        self.assertEqual(gzip.decompress(self.read(self.copies(app)[-1])), self.read(app))
        self.age_copies(app)
        self.run_task("tick")
        self.assertEqual(len(self.copies(app)), 2)            # unchanged

    def test_a_clock_set_back_does_not_stop_copies(self):
        app, _ = self.lists()
        self.age_copies(app, hours=-48)                       # a copy dated two days ahead
        self.add(self.app, "two")
        self.assertEqual(len(self.copies(app)), 2)
        self.assertIn(b"two", gzip.decompress(self.read(self.copies(app)[-1])))   # the newest is the newest

    def test_a_clock_set_back_a_little_keeps_the_copies_in_order(self):
        app, _ = self.lists()
        self.age_copies(app, hours=0.5)                       # the older one: by the new clock too
        first = self.copies(app)[0]
        later = os.path.join(os.path.dirname(first), time.strftime("%Y-%m-%dT%H-%M-%SZ", time.gmtime(time.time() + 1800)) + ".json.gz")
        with open(later, "wb") as f:                          # the newer one, now dated ahead
            f.write(gzip.compress(self.read(app).replace(b"in app", b"newer")))
        self.run_task("tick")
        self.assertEqual(self.copies(app)[0], first)
        self.assertIn(b"newer", gzip.decompress(self.read(self.copies(app)[1])))

    def test_readable_by_the_person_only_and_the_last_twenty(self):
        app, _ = self.lists()
        for i in range(23):
            self.age_copies(app)
            self.add(self.app, f"t{i}")
        self.assertEqual(len(self.copies(app)), 20)
        folder = os.path.dirname(self.copies(app)[0])
        for d in (folder, os.path.dirname(folder)):
            self.assertEqual(stat.S_IMODE(os.stat(d).st_mode), 0o700, d)
        for p in self.copies(app):
            self.assertEqual(stat.S_IMODE(os.stat(p).st_mode), 0o600, p)

    def test_a_damaged_list_is_never_copied(self):
        app, _ = self.lists()
        self.age_copies(app)
        self.put(app, "")
        self.run_task("tick")
        self.assertEqual(len(self.copies(app)), 1)

    def test_a_copy_that_cannot_be_written_does_not_lose_the_change(self):
        app, _ = self.lists()
        self.age_copies(app)
        shutil.rmtree(os.path.join(self.store, ".copies"))
        self.put(os.path.join(self.store, ".copies"), "in the way")
        self.add(self.app, "two")
        self.assertIn(b"two", self.read(app))


class Restore(Lists):
    def test_a_damaged_list_comes_back(self):
        app, _ = self.lists()
        good = self.read(app)
        name = os.path.basename(app)[:-5]
        for damage in (lambda: self.put(app, ""), lambda: os.remove(app)):
            damage()
            r = self.run_task("restore-list", name)
            self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
            self.assertEqual(self.read(app), good)
            self.assertEqual(stat.S_IMODE(os.stat(app).st_mode), 0o600)

    def test_a_good_list_is_replaced_only_when_told(self):
        app, _ = self.lists()
        first = self.read(app)
        self.add(self.app, "two")
        now = self.read(app)
        r = self.run_task("restore-list", os.path.basename(app))
        self.assertEqual(r.returncode, 1, r.stdout)
        self.assertIn("--replace", r.stderr)
        self.assertEqual(self.read(app), now)
        r = self.run_task("restore-list", os.path.basename(app), "--replace")
        self.assertEqual(r.returncode, 0, r.stderr)
        back = json.loads(self.read(app))
        self.assertEqual(back["tasks"], json.loads(first)["tasks"])
        self.assertEqual(back["next"], 3)                     # ids handed out since stay used
        aside = [n for n in os.listdir(self.store) if n.startswith(os.path.basename(app) + ".replaced-")]
        self.assertEqual(self.read(os.path.join(self.store, aside[0])), now)

    def test_names_what_there_is(self):
        app, _ = self.lists()
        os.remove(app)
        r = self.run_task("restore-list")
        self.assertIn(os.path.basename(app)[:-5], r.stdout)
        self.assertIn("lost", r.stdout)
        prefix = json.loads(gzip.decompress(self.read(self.copies(app)[0])))["prefix"]
        self.assertEqual(self.run_task("restore-list", prefix).returncode, 0)
        self.assertTrue(os.path.exists(app))

    def test_ids_handed_out_since_the_copy_are_not_handed_out_again(self):
        app, _ = self.lists()
        for n in ("two", "three"):                            # within the hour: not in the copy
            self.add(self.app, n)
        later = self.read(app)
        self.put(app, later.decode()[:-20])                   # cut short: its "next" is still there
        self.assertEqual(self.run_task("restore-list", os.path.basename(app)).returncode, 0)
        self.assertEqual(json.loads(self.read(app))["next"], 4)
        os.remove(app)                                        # gone altogether: what else names an id
        os.makedirs(os.path.join(self.store, ".setup"))
        self.put(os.path.join(self.store, ".setup", os.path.basename(app)[:-5] + "-9.log"), "")
        self.assertEqual(self.run_task("restore-list", os.path.basename(app)).returncode, 0)
        self.assertEqual(json.loads(self.read(app))["next"], 10)

    def test_other_ids_in_a_task_are_not_task_numbers(self):
        app, _ = self.lists()
        data = json.loads(self.read(app))
        data["tasks"][0]["pr_note"] = {"number": 7, "id": 2876543210}     # a GitHub comment's
        data["tasks"][0]["agents"] = [{"id": 99999}]
        whole = json.dumps(data, separators=(",", ":"))
        for damaged in (whole[:-3], whole):                               # cut short, then --replace on a good one
            self.put(app, damaged)
            r = self.run_task("restore-list", os.path.basename(app), "--replace")
            self.assertEqual(r.returncode, 0, r.stderr)
            self.assertEqual(json.loads(self.read(app))["next"], 2)

    def test_restore_with_no_hc_to_ask(self):
        app, _ = self.lists()
        code = ("import sys; sys.path.insert(0, sys.argv[1])\n"
                "from herdr_task import restore\n"
                "def gone(*a): raise FileNotFoundError(2, 'No such file or directory', 'hc')\n"
                "restore.hc_json = gone\n"
                "print(restore.highest_id(sys.argv[2], {}))\n")
        r = subprocess.run([sys.executable, "-c", code, BIN, app], env=self.env, capture_output=True, text=True)
        self.assertEqual(r.stdout.strip(), "1", r.stderr)

    def test_a_copy_picked_by_the_time_as_listed(self):
        app, _ = self.lists()
        self.age_copies(app, hours=3)
        self.add(self.app, "two")
        name = os.path.basename(app)[:-5]
        listed = self.run_task("restore-list").stdout
        older = os.path.basename(self.copies(app)[0])[:-8]
        self.assertIn(older, listed)
        self.assertIn("UTC", listed)
        r = self.run_task("restore-list", name, "--copy", older, "--replace")
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertEqual([t["title"] for t in json.loads(self.read(app))["tasks"]], ["in app"])
        r = self.run_task("restore-list", name, "--copy", "1999", "--replace")
        self.assertIn(older, r.stderr)

    def test_a_broken_copy_is_passed_over(self):
        app, _ = self.lists()
        self.age_copies(app)
        self.add(self.app, "two")
        newest = self.copies(app)[-1]
        data = bytearray(self.read(newest))
        data[15:25] = b"\xff" * 10                           # a bad deflate stream: zlib's own error
        with open(newest, "wb") as f:
            f.write(data)
        os.remove(app)
        self.assertEqual(self.run_task("list", "--all").returncode, 0)
        self.assertEqual(self.run_task("tick").returncode, 0)
        r = self.run_task("restore-list", os.path.basename(app))
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertEqual([t["title"] for t in json.loads(self.read(app))["tasks"]], ["in app"])
        self.age_copies(app)
        with open(self.copies(app)[-1], "wb") as f:
            f.write(data)
        self.add(self.app, "three")                           # a save over a broken newest copy takes one
        self.assertIn(b"three", gzip.decompress(self.read(self.copies(app)[-1])))

    def test_a_replace_that_cannot_write_leaves_the_list(self):
        app, _ = self.lists()
        self.add(self.app, "big", BIG)
        now = self.read(app)

        def small_disk():
            resource.setrlimit(resource.RLIMIT_FSIZE, (64, 64))

        r = self.run_task("restore-list", os.path.basename(app), "--replace", preexec_fn=small_disk)
        self.assertEqual(r.returncode, 1, r.stdout)
        self.assertEqual(self.read(app), now)

    def test_a_list_deleted_on_purpose_is_forgotten(self):
        app, _ = self.lists()
        os.remove(app)
        self.assertEqual(self.run_task("restore-list", os.path.basename(app), "--forget").returncode, 0)
        r = self.run_task("list", "--all", "--json")
        self.assertEqual(r.stderr, "")
        self.add(self.app, "fresh")


class OwnFiles(unittest.TestCase):
    def test_herdr_tasks_own_json_files_are_all_named(self):
        package = os.path.join(BIN, "herdr_task")
        code = ("import sys, json; sys.dont_write_bytecode = True; sys.path.insert(0, sys.argv[1])\n"
                "from herdr_task import copies, machines, stats\n"
                "print(json.dumps([sorted(copies.OWN), machines.reach_map.REACH_FILE, stats.MARK]))\n")
        r = subprocess.run([sys.executable, "-c", code, BIN], capture_output=True, text=True)
        own, reach, mark = json.loads(r.stdout)
        written = {reach, mark}
        for folder, _, names in os.walk(package):
            for name in names:
                if name.endswith(".py"):
                    with open(os.path.join(folder, name), encoding="utf-8") as f:
                        written |= set(re.findall(r'join\(STORE, "(\.[\w.-]+\.json)"\)', f.read()))
        self.assertEqual(written - set(own), set())
        with open(os.path.join(ROOT, "core", "tasklists.js"), encoding="utf-8") as f:
            listed = re.search(r"OWN_FILES = \[([^\]]*)\]", f.read()).group(1)
        self.assertEqual(sorted(json.loads(f"[{listed}]")), own)


if __name__ == "__main__":
    unittest.main()
