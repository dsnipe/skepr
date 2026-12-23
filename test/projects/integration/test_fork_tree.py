"""The setup the doctor tests use (test/projects/support/fork_tree.py) against the fork's real installer, once.

The doctor tests write the tree `shepherdr install` leaves of the Projects add-on themselves, because an install takes seconds. These tests run the
real installer (bin/shepherdr, on a throwaway --root, with --no-build) and compare: the same mod files, the same hook entries in the configs, the
same keys in the record, the same answer from `hp doctor`. And they run what the doctor tests only imitate: a stale timeout, then
`shepherdr update` (T-TO-23, DOC-18). Throwaway roots only: the real home is never named.
"""
import json
import os
import re
import subprocess
import sys

from projects.integration.test_doctor import DoctorCase
from projects.support import fixtures
from projects.support.fork_tree import RECORD
from projects.support.install_env import config_fixture, our_hooks, tree_hash

SHEPHERDR = os.path.join(fixtures.CHECKOUT, "bin", "shepherdr")


class RealInstall(DoctorCase):
    def setUp(self):
        super().setUp()
        self.real = os.path.join(self.base, "real")
        for name, fixture in ((".claude/settings.json", "claude-shepherdr-only.json"), (".codex/hooks.json", "codex-shepherdr-only.json")):
            self.write(os.path.join(self.real, name), config_fixture(fixture, self.real))
        self.write(os.path.join(self.real, ".config", "herdr-projects", "projects.json"), fixtures.project_text("star"))
        self.shepherdr("install")

    def shepherdr(self, command, *args):
        done = subprocess.run([sys.executable, SHEPHERDR, command, "--root", self.real, "--yes", "--no-build", *args], env=self.env(HOME=self.real),
                              stdin=subprocess.DEVNULL, capture_output=True, text=True, timeout=300)
        self.assertEqual(done.returncode, 0, done.stdout + done.stderr)
        return done.stdout

    def rel(self, text, root):
        return text.replace(root, "<root>")

    def test_the_mod_folder_is_the_same_files(self):
        ours = tree_hash(self.mod)
        theirs = tree_hash(os.path.join(self.real, ".config", "herdr-app", "mods", "projects-sidebar"))
        self.assertEqual(sorted(set(ours) ^ set(theirs)), [])
        self.assertEqual({k: v for k, v in ours.items() if ours[k] != theirs[k]}, {})

    def test_our_hook_entries_are_the_same_and_stand_behind_shepherdrs(self):
        for rel in (".claude/settings.json", ".codex/hooks.json"):
            mine = json.loads(self.rel(self.read_text(self.p(rel)), self.root))
            real = json.loads(self.rel(self.read_text(os.path.join(self.real, rel)), self.real))
            self.assertEqual([r for r in our_hooks(mine)], [r for r in our_hooks(real)], rel)
            for event, groups in mine["hooks"].items():
                ours_only = [g for g in groups if "hp-hook.sh" in json.dumps(g)]
                if not ours_only:
                    continue                                                     # an event that holds Shepherdr's entries only
                self.assertEqual(ours_only, [g for g in real["hooks"][event] if "hp-hook.sh" in json.dumps(g)], (rel, event))
                self.assertEqual(groups.index(ours_only[0]), real["hooks"][event].index(ours_only[0]), (rel, event, "the same place"))

    def test_the_record_has_the_keys_the_doctor_reads(self):
        mine = self.read_json(os.path.join(self.root, RECORD))
        real = self.read_json(os.path.join(self.real, RECORD))
        self.assertLessEqual(set(mine), set(real))
        self.assertRegex(real["at"], r"^\d{8}-\d{6}$")
        self.assertEqual(re.sub(r"\d", "0", mine["at"]), re.sub(r"\d", "0", real["at"]))
        self.assertIn("projects-sidebar", real["mods"])
        self.assertEqual(sorted(h[:2] for h in mine["hooks"] if "hp-hook.sh" in h[2]), sorted(h[:2] for h in real["hooks"] if "hp-hook.sh" in h[2]))

    def test_hp_doctor_says_the_same_of_both_and_a_healthy_real_install_has_no_warn_or_fail(self):
        for home in (self.root, self.real):
            self.write(os.path.join(home, ".local", "share", "herdr-projects", "state", "news", "heartbeat"),
                       json.dumps({"ts": "2026-11-20T11:59:30Z", "pid": 4242}) + "\n")
            for slug in fixtures.project_data("star")["projects"]:
                self.write(os.path.join(home, ".local", "share", "herdr-projects", "state", "news", slug + ".json"),
                           json.dumps({"snapshot": {}, "folders": [], "pending": [], "sent": {}, "attempts": 0}))
        levels = {}
        for name, home in (("mine", self.root), ("real", self.real)):
            done = self.hp_doctor("--json", home=home)
            levels[name] = {c["code"]: c["level"] for c in json.loads(done.stdout)}
        self.assertEqual(levels["mine"], levels["real"])
        self.assertEqual({k: v for k, v in levels["real"].items() if v in ("WARN", "FAIL")}, {})

    def test_doc18_the_timeout_row_warns_for_a_stale_timeout_and_clears_after_shepherdr_update(self):       # T-TO-23
        configs = [os.path.join(self.real, ".claude", "settings.json"), os.path.join(self.real, ".codex", "hooks.json")]
        for path in configs:
            data = self.read_json(path)
            for groups in data["hooks"].values():
                for group in groups:
                    for hook in group["hooks"]:
                        if "hp-hook.sh" in hook["command"]:
                            hook["timeout"] = 5
            self.write(path, json.dumps(data, indent=2) + "\n")
        rows = {c["code"]: c for c in json.loads(self.hp_doctor("--json", home=self.real).stdout)}
        self.assertEqual(rows["DOC-HOOK-TIMEOUT"]["level"], "WARN")
        self.assertIn("shepherdr update", rows["DOC-HOOK-TIMEOUT"]["message"])
        self.shepherdr("update")
        rows = {c["code"]: c for c in json.loads(self.hp_doctor("--json", home=self.real).stdout)}
        self.assertEqual(rows["DOC-HOOK-TIMEOUT"]["level"], "OK")
        for path in configs:
            self.assertEqual({h["timeout"] for g in self.read_json(path)["hooks"].values() for x in g for h in x["hooks"] if "hp-hook.sh" in h["command"]},
                             {10, 15})

    def test_doc11_the_fork_moves_the_unknown_caller_baseline_on_every_run_even_when_nothing_changes(self):
        """The record's `at` is rewritten by every install or update: unknown-caller lines before it are not counted."""
        before = self.read_json(os.path.join(self.real, RECORD))["at"]
        import time
        time.sleep(1.1)
        self.assertRegex(self.shepherdr("update"), r"files: \d+ same\n")
        self.assertNotEqual(self.read_json(os.path.join(self.real, RECORD))["at"], before)           # not > : the stamps are local time (a clock set back)


if __name__ == "__main__":
    import unittest
    unittest.main()
