"""SF-260: what an update goes to. Releases (the default) take the newest release tag on origin and nothing after it; main
installs the checkout as it is. Every remote, clone and home here is a throwaway one."""
import home_guard  # noqa: F401  (first: every test on a throwaway home, never the real one)
import argparse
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
from importlib.util import module_from_spec, spec_from_loader
from unittest import mock

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
RECORD = ".config/herdr-app/data/skepr/installed.json"
WEB_RECORD = ".local/share/skepr/installed.json"
LEFT_OUT = shutil.ignore_patterns(".git", "node_modules", "dist", "generated", "docs", "assets", "test", "changes", "__pycache__", "*.local.md",
                                  "AGENTS.override.md")


def git(at, *args, ok=True):
    p = subprocess.run(["git", "-C", at, "-c", "protocol.file.allow=always", *args], capture_output=True, text=True, stdin=subprocess.DEVNULL)
    if ok and p.returncode:
        raise AssertionError(f"git {' '.join(args)}: {p.stderr}")
    return p.stdout.strip()


class Channels(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.base = tempfile.mkdtemp(prefix="skepr-channels-")
        seed = os.path.join(cls.base, "seed")
        shutil.copytree(ROOT, seed, ignore=LEFT_OUT)
        git(cls.base, "init", "-q", "-b", "main", seed)
        git(seed, "add", "-A")
        git(seed, "commit", "-q", "-m", "Start")

    @classmethod
    def tearDownClass(cls):
        shutil.rmtree(cls.base, ignore_errors=True)

    def setUp(self):
        self.tmp = tempfile.mkdtemp(prefix="skepr-channel-")
        self.addCleanup(shutil.rmtree, self.tmp, ignore_errors=True)
        self.origin, self.dev, self.clone, self.root = (os.path.join(self.tmp, x) for x in ("origin.git", "dev", "clone", "root"))
        git(self.tmp, "clone", "-q", "--bare", os.path.join(self.base, "seed"), self.origin)
        git(self.tmp, "clone", "-q", self.origin, self.dev)   # the maintainer's: where commits and tags come from
        os.makedirs(self.root)

    # -- the maintainer's side
    def commit(self, words, version=None, push="main"):
        """One commit whose words are in a file that gets installed; version: the installer says it."""
        with open(os.path.join(self.dev, "templates", "worker.md"), "a") as f:
            f.write(words + "\n")
        if version:
            p = os.path.join(self.dev, "bin", "skepr")
            with open(p) as f:
                text = f.read()
            with open(p, "w") as f:
                f.write(re.sub(r'^VERSION = "[^"]*"', f'VERSION = "{version}"', text, count=1, flags=re.M))
        git(self.dev, "commit", "-q", "-a", "-m", words)
        if push:
            git(self.dev, "push", "-q", "origin", f"HEAD:refs/heads/{push}")
        return git(self.dev, "rev-parse", "HEAD")

    def release(self, version, push="main"):
        commit = self.commit(f"Release {version}", version, push)
        git(self.dev, "tag", "-a", f"v{version}", "-m", version)
        git(self.dev, "push", "-q", "origin", f"v{version}")
        return commit

    # -- the user's side
    def user(self, *more):
        git(self.tmp, "clone", "-q", *more, self.origin, self.clone)

    def env(self, **more):
        env = {k: v for k, v in os.environ.items() if k not in ("SKEPR_CHANNEL", "SKEPR_HANDED_OVER")}
        return dict(env, SKEPR_CHECK_UPDATES="1", **more)

    def skepr(self, cmd, *args, ok=True, at=None):
        """The clone's installer for a first install, else the installed copy, as the person's `skepr` is."""
        here = at or next((p for p in (os.path.join(self.root, x, "bin", "skepr") for x in (".config/herdr-app", ".local/share/skepr"))
                           if os.path.isfile(p)), os.path.join(self.clone, "bin", "skepr"))
        more = ["--yes", "--no-build"] if cmd in ("install", "update") else []
        p = subprocess.run([sys.executable, here, cmd, *args, "--root", self.root, *more], capture_output=True, text=True,
                           stdin=subprocess.DEVNULL, env=self.env())
        if ok is not None:
            self.assertEqual(p.returncode == 0, ok, p.stdout + p.stderr)
        return p.stdout + p.stderr

    def install(self, *args, **k):
        return self.skepr("install", *args, at=os.path.join(self.clone, "bin", "skepr"), **k)

    def rec(self, rel=RECORD):
        with open(os.path.join(self.root, rel)) as f:
            return json.load(f)

    def head(self):
        return git(self.clone, "rev-parse", "HEAD")

    def put(self, rel, text):
        with open(os.path.join(self.clone, rel), "a") as f:
            f.write(text)

    def worker(self):
        with open(os.path.join(self.root, ".config/herdr-core/templates/worker.md")) as f:
            return f.read()

    def is_at(self, version, commit):
        rec = self.rec()
        self.assertEqual((rec["channel"], rec["release"], rec["version"], rec["commit"]), ("releases", version, version, commit))
        self.assertEqual(self.head(), commit)
        self.assertTrue(self.worker().endswith(f"Release {version}\n"), self.worker()[-80:])

    def refused(self, *words):
        """An update that is refused changes neither the install nor the checkout."""
        look = lambda: (self.rec(), self.head(), git(self.clone, "status", "--porcelain"), git(self.clone, "for-each-ref", "refs/heads"), self.worker())
        was = look()
        out = self.skepr("update", ok=False)
        for w in words:
            self.assertIn(w, out)
        self.assertEqual(look(), was)
        return out

    # -- a first install
    def test_a_fresh_install_takes_the_newest_release_not_main(self):
        self.release("0.1.0")
        new = self.release("0.2.0")
        self.commit("half done")
        self.user()
        main = self.head()
        self.assertIn("release 0.2.0", self.install())
        self.is_at("0.2.0", new)
        self.assertNotIn("half done", self.worker())
        self.assertEqual(git(self.clone, "rev-parse", "main"), main, "the clone's own main is as it was")
        out = self.skepr("doctor")
        self.assertIn("channel: releases, up to date: 0.2.0 is the newest", out)
        self.assertNotIn("git -C", out)

    def test_a_dry_run_moves_nothing(self):
        self.release("0.1.0")
        self.commit("half done")
        self.user()
        main = self.head()
        self.assertIn("would go to release 0.1.0", self.install("--dry-run"))
        self.assertEqual((self.head(), os.listdir(self.root)), (main, []))

    def test_before_the_first_release(self):
        """A clone installs as it is and waits: later work on main isn't taken, the first release is."""
        self.user()
        first = self.head()
        self.assertIn("no release of Skepr exists yet", self.install())
        self.assertEqual((self.rec()["channel"], self.rec()["release"], self.rec()["commit"]), ("releases", None, first))
        self.commit("half done")
        self.assertIn("No release of Skepr exists yet", self.skepr("doctor"))
        out = self.skepr("update")
        self.assertIn("no release of Skepr exists yet", out)
        self.assertEqual((self.head(), self.rec()["commit"]), (first, first))
        # the old habit: pulled by hand first
        git(self.clone, "pull", "-q", "--ff-only")
        was = self.rec()
        self.assertIn("nothing was installed", self.skepr("update"))
        self.assertEqual(self.rec(), was)
        self.assertNotIn("half done", self.worker())
        new = self.release("0.1.0")
        self.assertIn("channel: releases, behind", self.skepr("doctor"))
        self.skepr("update")
        self.is_at("0.1.0", new)

    def test_a_commit_from_before_the_first_release_moves_to_it_though_its_number_is_higher(self):
        """What people had before 0.1.0: a commit whose installer says 3.1.46, on channel releases."""
        self.commit("from before", version="3.1.46")
        self.user()
        self.install()
        self.assertEqual((self.rec()["channel"], self.rec()["release"], self.rec()["version"]), ("releases", None, "3.1.46"))
        new = self.release("0.1.0")
        self.assertIn("channel: releases, behind", self.skepr("doctor"))
        self.skepr("update")
        self.is_at("0.1.0", new)

    def test_a_working_checkout_is_installed_as_it_is(self):
        self.release("0.1.0")
        self.commit("half done")
        for i, make in enumerate((lambda: git(self.clone, "checkout", "-q", "-b", "mine"),
                                  lambda: git(self.clone, "branch", "mine"),
                                  lambda: self.put("templates/worker.md", "mine\n"),
                                  lambda: git(self.clone, "checkout", "-q", "--detach"),
                                  lambda: (self.put("templates/worker.md", "mine\n"), git(self.clone, "commit", "-q", "-am", "mine")))):
            with self.subTest(i):
                self.user()
                make()
                was = (self.head(), git(self.clone, "status", "--porcelain", "-b"))
                self.assertIn("is a working checkout", self.install())
                self.assertEqual((self.head(), git(self.clone, "status", "--porcelain", "-b")), was)
                self.assertEqual((self.rec()["channel"], self.rec()["commit"]), ("main", was[0]))
                shutil.rmtree(self.clone)
                shutil.rmtree(self.root)
                os.makedirs(self.root)

    def test_channel_main_asked_for_at_the_install(self):
        self.release("0.1.0")
        main = self.commit("half done")
        self.user()
        self.install("--channel", "main")
        self.assertEqual((self.rec()["channel"], self.rec()["commit"], self.head()), ("main", main, main))

    def test_an_older_release_cloned_on_purpose_goes_in_and_updates_from_there(self):
        old = self.release("0.1.0")
        new = self.release("0.2.0")
        self.user("--branch", "v0.1.0", "--depth", "1")
        self.install()
        self.is_at("0.1.0", old)
        self.skepr("update")
        self.is_at("0.2.0", new)

    # -- updates on releases
    def test_between_two_releases_and_never_past_the_newest(self):
        old = self.release("0.9.0")
        self.user()
        self.install()
        self.is_at("0.9.0", old)
        self.release("0.9.1")
        new = self.release("0.10.0")   # by number, not by letters
        self.commit("half done")
        out = self.skepr("doctor")
        self.assertIn("channel: releases, 2 releases behind: release 0.9.0 is installed, 0.10.0 is the newest", out)
        self.assertIn("to update: `skepr update`", out)
        self.skepr("update")
        self.is_at("0.10.0", new)
        self.assertIn("release 0.10.0 is the newest, and installed", self.skepr("update"))
        self.is_at("0.10.0", new)
        # main pulled by hand: the next update goes back to the release, and main keeps what was pulled
        git(self.clone, "checkout", "-q", "main")
        git(self.clone, "pull", "-q", "--ff-only")
        self.skepr("update")
        self.is_at("0.10.0", new)
        self.assertNotIn("half done", self.worker())

    def test_a_fix_released_from_the_releases_own_branch(self):
        self.release("1.0.0")
        self.user()
        self.install()
        self.commit("half done")
        git(self.dev, "checkout", "-q", "-b", "release/1.0", "v1.0.0")
        fix = self.release("1.0.1", push="release/1.0")
        self.skepr("update")
        self.is_at("1.0.1", fix)
        self.assertNotIn("half done", self.worker())
        # and on to main's next release, which hasn't the fix's own commit
        git(self.dev, "checkout", "-q", "main")
        new = self.release("1.1.0")
        self.skepr("update")
        self.is_at("1.1.0", new)

    def test_a_reinstall_from_a_clone_skepr_took_to_a_release(self):
        """That release has no tag in the clone: it is still one, and the install stays on releases."""
        self.release("0.1.0")
        self.user()
        self.install()
        new = self.release("0.2.0")
        self.commit("half done")
        self.skepr("update")
        self.assertEqual(git(self.clone, "tag"), "v0.1.0")
        self.skepr("uninstall", at=os.path.join(self.clone, "bin", "skepr"))
        self.install()
        self.is_at("0.2.0", new)
        # web only beside it, from the same clone
        self.install("--web", "--force")
        self.assertEqual((self.rec(WEB_RECORD)["channel"], self.rec(WEB_RECORD)["release"]), ("releases", "0.2.0"))
        # a first try that stopped after the clone had moved
        shutil.rmtree(self.root)
        os.makedirs(os.path.join(self.root, ".config/herdr-app/mods/jump"))
        shutil.rmtree(self.clone)
        self.user("--depth", "1", "--no-tags")
        with open(os.path.join(self.root, ".config/herdr-app/mods/jump/main.js"), "w") as f:
            f.write("// someone's own\n")
        self.assertIn("someone else's", self.install(ok=False))
        self.assertEqual(self.head(), new)
        self.install("--adopt")
        self.is_at("0.2.0", new)

    def test_a_new_clone_over_an_install_on_releases(self):
        """The old clone is gone, and doctor says to clone again: that takes the release too, never main's newest."""
        self.user()
        first = self.head()
        self.install()
        self.commit("half done")
        again = lambda: (shutil.rmtree(self.clone), self.user())
        again()
        self.assertNotEqual(self.head(), first)
        shutil.move(self.clone, self.clone + "2")
        self.assertIn("is gone: clone it again", self.skepr("doctor", ok=None))
        self.clone += "2"
        self.install()   # no release yet: the version that is installed
        self.assertEqual((self.head(), self.rec()["commit"], self.rec()["channel"]), (first, first, "releases"))
        new = self.release("0.1.0")
        self.commit("more half done")
        self.clone += "3"
        self.user()
        self.install()
        self.is_at("0.1.0", new)

    def test_a_new_clone_in_the_old_ones_folder(self):
        """Cloned again where it was, as doctor says to: the path is the same, the clone is new, whatever was asked in it first."""
        self.user()
        first = self.head()
        self.install()
        self.commit("half done")
        again = lambda: (shutil.rmtree(self.clone), self.user())
        asks = {"nothing": lambda: None, "a dry run": lambda: self.install("--dry-run"), "doctor": lambda: self.skepr("doctor", ok=None),
                "channel": lambda: self.skepr("channel", "releases"), "an update": lambda: self.skepr("update")}
        for what, ask in asks.items():
            with self.subTest(what + " first, no release yet"):
                again()
                ask()
                self.install()   # the version that is installed
                self.assertEqual((self.head(), self.rec()["commit"], self.rec()["channel"]), (first, first, "releases"))
                self.assertNotIn("half done", self.worker())
        old = self.release("0.1.0")
        self.commit("more half done")
        for what, ask in asks.items():
            with self.subTest(what + " first, a release"):
                again()
                ask()
                self.install()
                self.is_at("0.1.0", old)
        # the clone it was installed from goes in as it is checked out, also when its folder was moved
        new = self.release("0.2.0")
        self.skepr("update")
        self.is_at("0.2.0", new)
        for moved in (False, True):
            if moved:
                shutil.move(self.clone, self.clone + "2")
                self.clone += "2"
            git(self.clone, "checkout", "-q", old)
            self.install()
            self.is_at("0.1.0", old)

    def test_a_clone_skepr_took_to_the_installed_commit_is_no_working_checkout(self):
        """No release yet, a new clone: Skepr checks out a commit that is no release. The next install knows it did."""
        self.user()
        first = self.head()
        self.install()
        self.commit("half done")
        self.clone += "2"
        self.user()
        at = lambda rel=RECORD: (self.head(), self.rec(rel)["commit"], self.rec(rel)["channel"])
        self.install()
        self.assertEqual(at(), (first, first, "releases"))
        rec = self.rec()
        rec.pop("clone")   # as if that try had stopped before its record was written
        with open(os.path.join(self.root, RECORD), "w") as f:
            json.dump(rec, f)
        self.install()
        self.assertEqual(at(), (first, first, "releases"))
        self.install("--web", "--force")
        self.assertEqual(at(WEB_RECORD), (first, first, "releases"))
        self.skepr("uninstall", at=os.path.join(self.clone, "bin", "skepr"))
        self.install()
        self.assertEqual(at(), (first, first, "releases"))

    def test_an_update_from_somebodys_checkout_is_refused(self):
        self.release("0.1.0")
        self.user()
        self.install()
        self.release("0.2.0")
        was, mine = self.rec(), self.clone + "2"
        git(self.tmp, "clone", "-q", self.origin, mine)
        git(mine, "branch", "mine")
        head = git(mine, "symbolic-ref", "HEAD"), git(mine, "rev-parse", "HEAD")
        self.assertIn("is a working checkout (it has branches of its own)", self.skepr("update", "--source", mine, ok=False))
        self.assertEqual((git(mine, "symbolic-ref", "HEAD"), git(mine, "rev-parse", "HEAD"), self.rec()), (*head, was))

    def test_channel_releases_stays_without_an_answer_from_origin(self):
        self.user()
        self.install("--channel", "main")
        git(self.clone, "branch", "mine")
        os.rename(self.origin, self.origin + ".away")
        self.skepr("channel", "releases")
        main = self.head()
        self.install()
        self.assertEqual((self.head(), self.rec()["commit"], self.rec()["channel"]), (main, main, "releases"))

    def test_a_working_checkout_over_an_install_on_releases(self):
        """It goes in as it is, on main, and says so: a later update never takes it to a release."""
        self.release("0.1.0")
        for where in ("another folder", "the same folder"):
            with self.subTest(where):
                self.user()
                self.install()
                self.assertEqual(self.rec()["channel"], "releases")
                if where == "another folder":
                    self.clone += "2"
                else:
                    shutil.rmtree(self.clone)
                self.user()
                git(self.clone, "branch", "mine")
                self.skepr("doctor", ok=None)   # asking marks nothing
                look = lambda: (self.head(), git(self.clone, "status", "--porcelain", "-b"), git(self.clone, "for-each-ref", "refs/heads"))
                was = look()
                out = self.install()
                self.assertIn("is a working checkout (it has branches of its own)", out)
                self.assertIn("no longer releases", out)
                self.assertEqual((self.rec()["channel"], self.rec()["commit"]), ("main", was[0]))
                self.release("0.2.0" if where == "another folder" else "0.3.0")
                self.skepr("update")
                self.assertEqual(look(), was)
                self.assertEqual((self.rec()["channel"], self.rec()["commit"]), ("main", was[0]))
                shutil.rmtree(self.clone)
                shutil.rmtree(self.root)
                os.makedirs(self.root)

    def test_a_working_checkout_put_in_by_the_installed_command(self):
        """The checkout's own installer takes over, and is told the channel the first one settled."""
        self.release("0.1.0")
        self.user()
        self.install()
        self.clone += "2"
        self.user()
        git(self.clone, "checkout", "-q", "-b", "mine")
        self.put("bin/skepr", "# another installer\n")
        out = self.skepr("install", "--source", self.clone)
        self.assertIn("is a working checkout", out)
        self.assertIn("runs it", out)
        self.assertEqual((self.rec()["channel"], self.rec()["commit"]), ("main", self.head()))

    def test_channel_releases_asked_for_over_an_install(self):
        self.user()
        self.install("--channel", "main")
        new = self.release("0.1.0")
        self.commit("half done")
        git(self.clone, "pull", "-q", "--ff-only")
        self.install("--channel", "releases")
        self.is_at("0.1.0", new)

    def test_the_window_and_the_web_alone_from_one_clone_change_together(self):
        self.user()
        self.install("--channel", "main")
        self.install("--web", "--force", "--channel", "main")
        new = self.release("0.1.0")
        self.skepr("channel", "releases")
        self.assertEqual((self.rec()["channel"], self.rec(WEB_RECORD)["channel"]), ("releases", "releases"))
        self.skepr("update")
        self.is_at("0.1.0", new)

    def test_the_persons_git_config_changes_nothing(self):
        new = self.release("0.1.0")
        self.commit("half done")
        self.user()
        for k, v in (("color.ui", "always"), ("color.grep", "always"), ("grep.lineNumber", "true"), ("grep.column", "true"), ("grep.fullName", "true"),
                     ("log.showSignature", "true"), ("status.short", "true"), ("status.branch", "true"), ("fetch.prune", "true"), ("grep.patternType", "fixed")):
            git(self.clone, "config", k, v)
        self.install()
        self.is_at("0.1.0", new)

    def test_only_a_real_release_tag_counts(self):
        good = self.release("0.1.0")
        self.user()
        self.install()
        self.commit("half done")
        for tag in ("v3.1.46", "v9.0", "v2.0.0-rc1", "v01.2.3", "nightly"):   # its installer says 0.1.0
            git(self.dev, "tag", tag)
            git(self.dev, "push", "-q", "origin", tag)
        self.skepr("update")
        self.is_at("0.1.0", good)

    def test_a_withdrawn_release_is_no_dead_end(self):
        self.release("0.1.0")
        self.user()
        git(self.dev, "checkout", "-q", "--detach")
        bad = self.release("0.2.0", push="release/0.2")
        self.install()
        self.is_at("0.2.0", bad)
        git(self.dev, "push", "-q", "origin", ":v0.2.0", ":release/0.2")
        self.assertIn("newer than the newest release, 0.1.0", self.skepr("update"))
        self.is_at("0.2.0", bad)
        new = self.release("0.2.1", push="release/0.2")
        self.skepr("update")
        self.is_at("0.2.1", new)

    def test_local_work_is_refused_with_what_to_do(self):
        self.release("0.1.0")
        self.user()
        self.install()
        self.release("0.2.0")
        self.put("templates/worker.md", "mine\n")
        self.refused("it has changes (templates/worker.md)", "stash")
        self.assertIn("`skepr update` will refuse", self.skepr("doctor"))
        git(self.clone, "checkout", "-q", "-b", "mine")
        git(self.clone, "commit", "-q", "-am", "mine")
        self.refused("it is on branch mine", "checkout main")
        git(self.clone, "checkout", "-q", "--detach")
        git(self.clone, "branch", "-q", "-D", "mine")
        self.refused("commits that aren't on origin (1)", "branch my-work")
        git(self.clone, "checkout", "-q", "-B", "main")
        self.refused("commits that aren't on origin (1)", "reset --keep origin/main")
        # the advice works, and the work is still there after the update
        git(self.clone, "branch", "my-work")
        git(self.clone, "reset", "-q", "--keep", "origin/main")
        self.put("notes.txt", "an untracked file stays\n")
        self.skepr("update")
        self.assertEqual(self.rec()["release"], "0.2.0")
        self.assertIn("mine", git(self.clone, "show", "my-work:templates/worker.md"))
        self.assertTrue(os.path.isfile(os.path.join(self.clone, "notes.txt")))

    def test_a_file_of_the_persons_in_the_releases_way(self):
        """Untracked, or ignored by git (which a plain checkout overwrites without a word)."""
        self.release("0.1.0")
        self.user()
        self.install()
        for name in ("extra.md", "CLAUDE.local.md"):
            with open(os.path.join(self.dev, name), "w") as f:
                f.write("Skepr's\n")
            git(self.dev, "add", "-f", name)
        self.release("0.2.0")
        for name in ("extra.md", "CLAUDE.local.md"):
            with self.subTest(name):
                self.put(name, "mine\n")
                self.refused("couldn't check out release 0.2.0", name)
                with open(os.path.join(self.clone, name)) as f:
                    self.assertEqual(f.read(), "mine\n")
                os.remove(os.path.join(self.clone, name))

    def test_no_network(self):
        self.release("0.1.0")
        self.user()
        self.install()
        self.release("0.2.0")
        self.skepr("doctor")   # it saw 0.2.0
        away = self.origin + ".away"
        os.rename(self.origin, away)
        self.refused("couldn't ask which release of Skepr is the newest", "Nothing was changed: release 0.1.0 stays")
        out = self.skepr("doctor")
        self.assertIn("1 release behind (as last seen: couldn't ask now", out)
        self.assertIn("whole", out)
        # a first install doesn't guess either
        shutil.rmtree(self.root)
        os.makedirs(self.root)
        out = self.install(ok=False)
        self.assertIn("--channel main", out)
        self.assertEqual(os.listdir(self.root), [])
        self.install("--channel", "main")

    # -- main
    def test_an_install_from_before_the_channels_stays_on_main(self):
        self.release("0.1.0")
        self.user()
        self.install("--channel", "main")
        rec = self.rec()
        for k in ("channel", "commit", "release", "clone"):
            rec.pop(k)
        with open(os.path.join(self.root, RECORD), "w") as f:
            json.dump(rec, f)
        self.commit("half done")
        self.release("0.2.0")
        newest = self.commit("newer")
        git(self.clone, "checkout", "-q", "-b", "mine")
        self.put("templates/worker.md", "mine\n")
        was = (self.head(), git(self.clone, "status", "--porcelain", "-b"), git(self.clone, "rev-parse", "origin/main"), git(self.clone, "tag"))
        out = self.skepr("doctor")
        self.assertIn("channel: main, 3 commits behind", out)
        self.assertIn("pull --ff-only`, then `skepr update`", out)
        self.assertIn("follows main, as before", self.skepr("update"))
        self.assertEqual((self.head(), git(self.clone, "status", "--porcelain", "-b"), git(self.clone, "rev-parse", "origin/main"), git(self.clone, "tag")), was)
        self.assertEqual(self.rec()["channel"], "main")
        self.assertTrue(self.worker().endswith("mine\n"), "the checkout as it is")
        self.assertNotIn("as before", self.skepr("update"), "said once")
        self.assertNotEqual(self.head(), newest)

    def test_from_main_to_releases_and_back(self):
        self.release("0.1.0")
        self.commit("half done")
        self.user()
        self.install("--channel", "main")
        main = self.head()
        self.assertIn("channel: main, up to date", self.skepr("channel"))
        # what is installed is past the release: no step back, it waits for the next one
        self.assertIn("newer than the newest release, 0.1.0", self.skepr("channel", "releases"))
        self.assertEqual((self.head(), self.rec()["commit"], self.rec()["channel"]), (main, main, "releases"))
        self.skepr("update")
        self.assertEqual((self.head(), self.rec()["commit"], self.rec()["channel"]), (main, main, "releases"), "kept over an update")
        new = self.release("0.2.0")
        self.skepr("update")
        self.is_at("0.2.0", new)
        # back: the hint works as written
        newest = self.commit("newer")
        out = self.skepr("channel", "main")
        self.assertIn("1 commit behind", out)
        self.assertEqual(self.head(), new, "the switch itself moves nothing")
        for line in re.findall(r"`git -C \S+ ([^`]+)`", out):
            git(self.clone, *line.split())
        self.skepr("update")
        self.assertEqual((self.head(), self.rec()["commit"], self.rec()["channel"]), (newest, newest, "main"))

    def test_from_a_branch_of_ones_own_to_releases(self):
        """A commit that never lands on origin (a pull request is squashed) is in no release: where it left main counts."""
        self.release("0.1.0")
        self.commit("half done")
        self.user()
        git(self.clone, "checkout", "-q", "-b", "mine")
        self.put("templates/worker.md", "mine\n")
        git(self.clone, "commit", "-q", "-am", "mine")
        self.install()
        git(self.clone, "checkout", "-q", "main")
        self.assertIn("newer than the newest release, 0.1.0", self.skepr("channel", "releases"), "it left main after 0.1.0")
        new = self.release("0.2.0")
        self.assertIn("channel: releases, behind", self.skepr("doctor"))
        self.skepr("update")
        self.is_at("0.2.0", new)
        self.assertIn("mine", git(self.clone, "show", "mine:templates/worker.md"))

    def test_an_installed_commit_git_no_longer_knows(self):
        """It says so, and the commands it gives lead out."""
        new = self.release("0.1.0")
        self.user()
        self.install()
        rec = dict(self.rec(), commit="0" * 39 + "1", release=None)
        with open(os.path.join(self.root, RECORD), "w") as f:
            json.dump(rec, f)
        self.assertIn("git can't tell", self.skepr("doctor"))
        out = self.skepr("update")
        self.assertIn("nothing was installed", out)
        git(self.clone, *re.search(r"`git -C \S+ (checkout [^`]+)`", out).group(1).split())
        self.install()
        self.is_at("0.1.0", new)

    def test_a_checkout_another_install_follows_main_from_is_not_moved(self):
        self.release("0.1.0")
        self.commit("half done")
        self.user()
        main = self.head()
        self.install("--channel", "main")
        # the web app alone beside the window's install, from the same clone
        out = self.install("--web", "--force")
        self.assertIn("another install follows main from it", out)
        self.assertEqual((self.head(), self.rec(WEB_RECORD)["channel"]), (main, "main"))
        # a scratch root's, while the real home's follows main; and the other way round, an update
        sh = module_from_spec(spec_from_loader("skepr_channels", SourceFileLoader("skepr_channels", os.path.join(self.clone, "bin", "skepr"))))
        sh.__spec__.loader.exec_module(sh)
        a = argparse.Namespace(cmd="install", root=os.path.join(self.tmp, "try"), source=self.clone, web=False, channel=None, dry_run=False)
        env = self.env()
        with mock.patch.object(sh, "real_home", lambda: self.root), mock.patch.dict(os.environ, env, clear=True), \
                contextlib.redirect_stdout(io.StringIO()):
            self.assertIsNone(sh.follow(a))
            self.assertEqual((a.channel, self.head()), ("main", main))
            a.channel = "releases"
            self.assertRaisesRegex(sh.Stop, "another install follows main", sh.follow, a)
            os.makedirs(os.path.join(a.root, os.path.dirname(RECORD)))
            with open(os.path.join(a.root, RECORD), "w") as f:
                json.dump(dict(self.rec(), channel="releases"), f)
            a.cmd, a.channel, a.source = "update", None, None
            self.assertRaisesRegex(sh.Stop, "another install follows main", sh.follow, a)
        self.assertEqual(self.head(), main)

    def test_the_guard_refuses_an_install_that_could_move_this_checkout(self):
        for argv in ([sys.executable, os.path.join(ROOT, "bin", "skepr"), "install", "--dry-run"], ["sh", os.path.join(ROOT, "install.sh"), "--dry-run"]):
            env = {k: v for k, v in os.environ.items() if k != "SKEPR_CHANNEL"}
            self.assertRaises(home_guard.RealHome, subprocess.run, argv, env=env)

    def test_an_older_version_by_hand(self):
        """The documented way back: check it out and run its ./install.sh. The channel stays."""
        old = self.release("0.1.0")
        self.release("0.2.0")
        self.user()
        self.install()
        git(self.clone, "checkout", "-q", "v0.1.0")
        self.install()
        self.is_at("0.1.0", old)
        # a release got by hand, before Skepr asked for it: still named as one
        new = self.release("0.3.0")
        git(self.clone, "fetch", "-q", "--tags")
        git(self.clone, "checkout", "-q", "v0.3.0")
        self.assertNotIn("this is no release", self.install())
        self.is_at("0.3.0", new)

    # -- web only, and a source without git
    def test_web_only(self):
        self.release("0.1.0")
        self.user()
        self.install("--web", "--force")
        self.assertEqual((self.rec(WEB_RECORD)["channel"], self.rec(WEB_RECORD)["release"]), ("releases", "0.1.0"))
        new = self.release("0.2.0")
        self.commit("half done")
        self.assertIn("1 release behind", self.skepr("doctor"))
        self.skepr("update", "--force")
        rec = self.rec(WEB_RECORD)
        self.assertEqual((rec["channel"], rec["release"], rec["version"], rec["commit"]), ("releases", "0.2.0", "0.2.0", new))
        self.skepr("channel", "main")
        self.assertEqual(self.rec(WEB_RECORD)["channel"], "main")

    def test_a_copy_without_git_has_no_channel(self):
        self.user()
        shutil.rmtree(os.path.join(self.clone, ".git"))
        self.install()
        self.assertNotIn("channel", self.rec())
        self.assertIn("wasn't installed from a git clone", self.skepr("channel", "releases", ok=False))
        self.skepr("update")
        self.assertIn("to update:", self.skepr("doctor"))


if __name__ == "__main__":
    unittest.main()
