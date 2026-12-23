"""bin/sync-shared on a copy of the tree: a published artifact's generated mod (art-<id>, art-<id>--v<n>) carries
frozen copies of dirs.js and core/paths.js; they are not unlisted copies of lib/ (GitHub #1008, #1027)."""
import home_guard  # noqa: F401  (first: every test on a throwaway home, never the real one)
import os
import shutil
import subprocess
import sys
import tempfile
import unittest
from unittest import mock

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


class ArtifactModsAreNotCopies(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.mkdtemp()
        skip = shutil.ignore_patterns("node_modules", "__pycache__", ".last")
        for top in ("lib", "core", "bin", "mods"):
            shutil.copytree(os.path.join(ROOT, top), os.path.join(self.tmp, top), ignore=skip, symlinks=True)
        self.mods = os.path.join(self.tmp, "mods")

    def tearDown(self):
        shutil.rmtree(self.tmp, ignore_errors=True)

    def art_mod(self, name, stale=False):
        """An artifact's mod as herdr-artifact installs one: the markup helpers copied in (stale: an older release's)."""
        top = os.path.join(self.mods, name)
        for rel in ("dirs.js", os.path.join("core", "paths.js")):
            os.makedirs(os.path.dirname(os.path.join(top, rel)), exist_ok=True)
            with open(os.path.join(self.mods, "artifacts", rel), "rb") as f:
                data = f.read()
            with open(os.path.join(top, rel), "wb") as f:
                f.write(data + (b"\n// older release\n" if stale else b""))
        with open(os.path.join(top, "main.js"), "w") as f:
            f.write("export default {}\n")

    def run_sync(self, *args):
        return subprocess.run([sys.executable, os.path.join(self.tmp, "bin", "sync-shared"), *args],
                              capture_output=True, text=True, cwd=self.tmp)

    def test_check_passes_with_artifact_mods(self):
        self.art_mod("art-proof-0f09")
        self.art_mod("art-proof-0f09--v2", stale=True)
        self.art_mod("art-notes-1a2b", stale=True)
        p = self.run_sync("--check")
        self.assertEqual(p.returncode, 0, p.stderr)
        self.assertNotIn("art-", p.stdout + p.stderr)

    def test_sync_leaves_artifact_mods_alone(self):
        self.art_mod("art-notes-1a2b", stale=True)
        dirs = os.path.join(self.mods, "art-notes-1a2b", "dirs.js")
        with open(dirs, "rb") as f:
            before = f.read()
        p = self.run_sync()
        self.assertEqual(p.returncode, 0, p.stderr)
        with open(dirs, "rb") as f:
            self.assertEqual(f.read(), before)

    def test_a_real_unlisted_copy_is_still_named(self):
        # one of Shepherdr's own mods (lib/addons.json) that lib/COPIES doesn't list for dirs.js
        top = os.path.join(self.mods, "task-pr")
        shutil.copyfile(os.path.join(self.mods, "artifacts", "dirs.js"), os.path.join(top, "dirs.js"))
        p = self.run_sync("--check")
        self.assertEqual(p.returncode, 1)
        self.assertIn("mods/task-pr/dirs.js looks like a copy of lib/dirs.js", p.stderr)

    def test_another_layouts_mod_is_only_a_note(self):
        """GitHub #1179: a mod Shepherdr didn't install (another layout's) with its own copy never holds the sync."""
        for name in ("over9k-menu", "overherd-pane"):
            top = os.path.join(self.mods, name)
            os.makedirs(os.path.join(top, "core"))
            shutil.copyfile(os.path.join(self.mods, "artifacts", "dirs.js"), os.path.join(top, "dirs.js"))
            with open(os.path.join(self.mods, "artifacts", "core", "paths.js"), "rb") as f:
                data = f.read()
            with open(os.path.join(top, "core", "paths.js"), "wb") as f:
                f.write(data + b"\n// their own change\n")
        p = self.run_sync("--check")
        self.assertEqual(p.returncode, 0, p.stderr)
        self.assertIn("note: mods/over9k-menu/dirs.js looks like a copy of lib/dirs.js; over9k-menu isn't one of Shepherdr's mods", p.stdout)
        p = self.run_sync()
        self.assertEqual(p.returncode, 0, p.stderr)
        with open(os.path.join(self.mods, "overherd-pane", "core", "paths.js"), "rb") as f:
            self.assertTrue(f.read().endswith(b"// their own change\n"))  # never written to


class GitReads(unittest.TestCase):
    """Only a sync with no lib/.last asks git what was committed (SF-97): --check never does, a sync asks once."""
    setUp = ArtifactModsAreNotCopies.setUp
    tearDown = ArtifactModsAreNotCopies.tearDown

    def run_counted(self, *args):
        """run_sync with a git on PATH that logs each call, then runs the real one; returns (process, calls)."""
        bin_dir, log = os.path.join(self.tmp, "fake"), os.path.join(self.tmp, "git.log")
        os.makedirs(bin_dir, exist_ok=True)
        with open(os.path.join(bin_dir, "git"), "w") as f:
            f.write(f'#!/bin/sh\necho "$*" >>"{log}"\nexec "{shutil.which("git")}" "$@"\n')
        os.chmod(os.path.join(bin_dir, "git"), 0o755)
        open(log, "w").close()
        with mock.patch.dict(os.environ, {"PATH": bin_dir + os.pathsep + os.environ["PATH"]}):
            p = self.run_sync(*args)
        with open(log) as f:
            return p, f.read().splitlines()

    run_sync = ArtifactModsAreNotCopies.run_sync

    def commit(self):
        """The copied tree as a checkout with everything committed, and no lib/.last (a fresh worktree)."""
        for args in (["init", "-q"], ["add", "lib", "core", "mods"],
                     ["-c", "user.name=t", "-c", "user.email=t@t", "-c", "commit.gpgsign=false", "commit", "-qm", "t"]):
            subprocess.run(["git", "-C", self.tmp, *args], check=True, capture_output=True)

    def change(self, *rel, line=b"\n// changed\n"):
        with open(os.path.join(self.tmp, *rel), "ab") as f:
            f.write(line)

    def test_check_asks_git_nothing(self):
        self.commit()
        p, calls = self.run_counted("--check")
        self.assertEqual((p.returncode, calls), (0, []), p.stderr)
        self.change("mods", "chat", "core", "voice.js")
        p, calls = self.run_counted("--check")
        self.assertEqual((p.returncode, calls), (1, []), p.stderr)
        self.assertIn("mods/chat/core/voice.js differs from lib/core/voice.js", p.stderr)

    def test_a_sync_asks_git_once_and_still_keeps_a_hand_edit(self):
        self.commit()
        # both sources moved on: chat's copy is still the committed one, toasts' was edited by hand
        self.change("core", "voice.js")
        self.change("core", "toasts.js")
        self.change("mods", "toasts", "core", "toasts.js", line=b"\n// by hand\n")
        # a source git doesn't have yet, first in the list: the ones after it are still read right
        with open(os.path.join(self.tmp, "lib", "new.js"), "wb") as f:
            f.write(b"// new\n")
        copies = os.path.join(self.tmp, "lib", "COPIES")
        with open(copies) as f:
            listed = f.read()
        with open(copies, "w") as f:
            f.write("new.js: chat\n" + listed)
        p, calls = self.run_counted()
        self.assertEqual(p.returncode, 1, p.stdout + p.stderr)
        self.assertEqual(len(calls), 1, calls)
        self.assertIn("synced mods/chat/core/voice.js", p.stdout)
        self.assertIn("synced mods/chat/new.js", p.stdout)
        self.assertIn("mods/toasts/core/toasts.js was edited by hand", p.stderr)
        self.assertEqual(p.stderr.count("edited by hand"), 1, p.stderr)


if __name__ == "__main__":
    unittest.main()
