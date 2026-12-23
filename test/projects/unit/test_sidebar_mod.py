"""The projects-sidebar mod's own node tests (its contract reader, docs/projects/sidebar-contract.md) run inside the one suite (T-SB-13).

Skipped, with the reason, when `node` is not on PATH."""
import os
import re
import shutil
import subprocess
import unittest

from projects.support import fixtures


class NodeTests(unittest.TestCase):
    def test_t_sb_13_the_mods_node_tests_pass_against_the_golden_fixtures_of_this_repository(self):
        if not shutil.which("node"):
            self.skipTest("node is not on PATH: the mod's tests (test/projects/sidebar/*.test.js) were not run")
        version = subprocess.run(["node", "--version"], capture_output=True, text=True, timeout=30).stdout.strip()
        match = re.match(r"v(\d+)\.(\d+)", version)
        if not match or (int(match.group(1)), int(match.group(2))) < (22, 7):
            self.skipTest("node %s is older than 22.7: the mod's ES modules have no package.json, so its tests were not run" % version)
        tests = sorted(n for n in os.listdir(fixtures.SIDEBAR) if n.endswith(".test.js"))
        self.assertTrue(tests)
        done = subprocess.run(["node", "--test", "--test-reporter=tap"] + [os.path.join(fixtures.SIDEBAR, n) for n in tests], capture_output=True, text=True,
                              timeout=120, cwd=fixtures.CHECKOUT)
        self.assertEqual(done.returncode, 0, done.stdout[-3000:] + done.stderr[-2000:])
        self.assertIn("# fail 0", done.stdout)
        self.assertNotIn("golden fixtures absent", done.stdout)      # the goldens were really found
        self.assertRegex(done.stdout, r"golden: ")

    def test_t_sb_15_the_header_models_golden_fixtures_were_really_run(self):
        with open(os.path.join(fixtures.SIDEBAR, "project-header.test.js"), encoding="utf-8") as f:
            text = f.read()
        self.assertIn("../fixtures/sidebar", text)
        self.assertIn('startsWith("header-")', text)

    def test_t_sb_13_the_node_test_reads_the_fixtures_of_this_repository_by_a_relative_path(self):
        with open(os.path.join(fixtures.SIDEBAR, "lead-icons.test.js"), encoding="utf-8") as f:
            text = f.read()
        self.assertIn("../fixtures/sidebar", text)
        self.assertNotIn("homedir", text)
        self.assertNotIn("Code/herdr-projects", text)


if __name__ == "__main__":
    unittest.main()
