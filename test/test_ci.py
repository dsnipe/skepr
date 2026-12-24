"""The workflow stays safe for a public repository, and its final job waits for every other (.github/workflows/check.yml,
read by line: the standard library has no YAML parser)."""
import home_guard  # noqa: F401  (first: every test on a throwaway home, never the real one)
import json
import os
import re
import subprocess
import sys
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


class Workflow(unittest.TestCase):
    def setUp(self):
        with open(os.path.join(ROOT, ".github", "workflows", "check.yml")) as f:
            self.text = f.read()
        self.code = "\n".join(l for l in self.text.splitlines() if not l.lstrip().startswith("#"))

    def test_read_only_with_no_secrets_and_no_write_rights_for_strangers(self):
        self.assertIn("\npermissions:\n  contents: read\n", self.text)
        self.assertEqual(self.code.count("permissions:"), 1, "a job asks for its own rights")
        for bad in ("pull_request_target", "workflow_run", "secrets.", ": write"):
            self.assertNotIn(bad, self.code)
        self.assertEqual(self.code.count("persist-credentials: false"), self.code.count("uses: actions/checkout@"))

    def test_no_step_prints_what_a_stranger_or_a_person_wrote(self):
        # a step's env: and its script are printed in the public log
        for field in ("pull_request.title", "pull_request.body", "head_commit.message", "head_ref"):
            self.assertNotIn(field, self.code)

    def test_actions_are_pinned_by_commit(self):
        used = re.findall(r"uses:\s*(\S+)", self.code)
        self.assertTrue(used)
        for u in used:
            self.assertRegex(u, r"@[0-9a-f]{40}$")

    def jobs(self):
        """{id: its lines} for each job, any id GitHub takes (a job this misses, "check" could forget)."""
        parts = re.split(r"^  ([A-Za-z_][\w-]*):[ \t]*(?:#.*)?$", self.code.split("\njobs:\n", 1)[1], flags=re.M)
        self.assertEqual(parts[0].strip(), "", "a job this test can't read")
        jobs = dict(zip(parts[1::2], parts[2::2]))
        for name, body in jobs.items():
            self.assertFalse(re.search(r"^  \S", body, re.M), "a job after %s this test can't read" % name)
        return jobs

    def test_check_waits_for_every_job(self):
        jobs = self.jobs()
        check = jobs.pop("check")
        needs = re.search(r"^    needs: \[([^\]]*)\]$", check, re.M).group(1)
        self.assertEqual(sorted(x.strip() for x in needs.split(",")), sorted(jobs))
        self.assertIn("\n    if: always()\n", check)  # a skipped required check would let a pull request merge

    def test_no_job_or_step_may_fail_and_still_count_as_success(self):
        self.assertNotIn("continue-on-error", self.code)

    def test_the_files_it_names_are_here(self):
        named = re.findall(r"\b((?:test|bin|web|lib)/[\w./-]+\.(?:py|sh|ts|txt|json))\b", self.code)
        self.assertTrue(named)
        for path in named:
            self.assertTrue(os.path.isfile(os.path.join(ROOT, path)), path)


class Gate(unittest.TestCase):
    """The step of "check" itself, run as the workflow names it, with invented results."""

    def run_gate(self, needs):
        with open(os.path.join(ROOT, ".github", "workflows", "check.yml")) as f:
            check = f.read().split("\n  check:\n", 1)[1]
        self.assertIn("\n          NEEDS: ${{ toJSON(needs) }}\n", check)
        command = re.findall(r"^        run: python3 (\S+)$", check, re.M)
        self.assertEqual(len(command), 1)
        env = {k: v for k, v in os.environ.items() if k != "NEEDS"}
        if needs is not None:
            env["NEEDS"] = needs if isinstance(needs, str) else json.dumps(needs)
        return subprocess.run([sys.executable, command[0]], cwd=ROOT, env=env, stdout=subprocess.PIPE,
                              stderr=subprocess.STDOUT, universal_newlines=True, timeout=60)

    def test_every_job_succeeded(self):
        done = self.run_gate({"leaks": {"result": "success", "outputs": {}}, "macos": {"result": "success"}})
        self.assertEqual(done.returncode, 0, done.stdout)
        self.assertIn("macos: success", done.stdout)

    def test_any_other_result_fails_and_is_named(self):
        for result in ("failure", "cancelled", "skipped", "", None, "abandoned", "Success", "success "):
            with self.subTest(result=result):
                done = self.run_gate({"leaks": {"result": "success"}, "macos": {"result": result}})
                self.assertEqual(done.returncode, 1, done.stdout)
                self.assertIn("macos: %s, not success" % json.dumps(result), done.stdout)

    def test_a_job_with_no_result_fails(self):
        for job in ({}, {"outputs": {}}, None, "success"):
            with self.subTest(job=job):
                done = self.run_gate({"leaks": {"result": "success"}, "macos": job})
                self.assertEqual(done.returncode, 1, done.stdout)
                self.assertIn("macos: null, not success", done.stdout)

    def test_no_results_at_all_fail(self):
        for needs in (None, "", "{}", "null", "[]", "not json", '"success"'):
            with self.subTest(needs=needs):
                done = self.run_gate(needs)
                self.assertEqual(done.returncode, 1, done.stdout)
                self.assertIn("no job results", done.stdout)


if __name__ == "__main__":
    unittest.main()
