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


class DictationWorkflow(unittest.TestCase):
    """.github/workflows/asr.yml: only a person's run on main with "publish" can write, and never a v* tag."""

    def setUp(self):
        with open(os.path.join(ROOT, ".github", "workflows", "asr.yml")) as f:
            self.text = f.read()

    def test_pinned_read_only_and_publishing_by_hand(self):
        uses = re.findall(r"uses:\s*(\S+)", self.text)
        self.assertTrue(uses)
        for u in uses:
            self.assertRegex(u, r"@[0-9a-f]{40}$")
        self.assertEqual(self.text.count("contents: write"), 1)
        publish = self.text[self.text.index("\n  publish:"):]
        self.assertIn("contents: write", publish)
        self.assertIn("if: github.event_name == 'workflow_dispatch' && inputs.publish && github.ref == 'refs/heads/main'", publish)
        # Skepr's versions are tags without a release page: a full release here would be shown as GitHub's "Latest"
        self.assertIn("--prerelease --latest=false", publish)
        self.assertNotIn("secrets.", self.text)
        self.assertNotIn("pull_request_target", self.text)

    def test_its_tag_is_not_a_skepr_release(self):
        tag = subprocess.run([sys.executable, "-B", os.path.join(ROOT, "asr", "manifest.py"), "--tag"],
                             capture_output=True, text=True, check=True).stdout.strip()
        self.assertRegex(tag, r"^asr-\d+\.\d+\.\d+$")

    def test_the_manifest_entries_replace_only_the_helper(self):
        sys.path.insert(0, os.path.join(ROOT, "asr"))
        sys.dont_write_bytecode = True
        import manifest
        with open(manifest.MANIFEST, encoding="utf-8") as f:
            text = f.read()
        entry = {"version": "9.9.9", "files": {}}
        put = manifest.put(text, entry)
        self.assertEqual(json.loads(put), {**json.loads(text), "helper": entry})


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

    def test_it_runs_for_main_and_the_release_branches(self):
        # GitHub reads the workflow from the branch itself: a release's branch has only what main had at its tag
        branches = "    branches: [main, 'release/**']\n"
        self.assertIn("\non:\n  pull_request:\n" + branches + "  push:\n" + branches + "  workflow_dispatch:\n", self.code)

    def test_macos_runs_on_a_push_and_by_hand_never_on_a_pull_request(self):
        jobs = self.jobs()
        self.assertIn("\n    if: github.event_name != 'pull_request'\n", jobs.pop("macos"))
        jobs.pop("check")
        for name, body in jobs.items():  # nothing else may be skipped: the gate would fail the run
            self.assertFalse(re.search(r"^    if:", body, re.M), name)

    def test_no_run_of_a_push_or_by_hand_is_cancelled_or_replaced(self):
        # a group of its own per run: one group per branch keeps a single run waiting and drops the one before it
        self.assertIn("\nconcurrency:\n"
                      "  group: check-${{ github.event_name == 'pull_request' && github.ref || github.run_id }}\n"
                      "  cancel-in-progress: ${{ github.event_name == 'pull_request' }}\n", self.code)

    def test_no_job_or_step_may_fail_and_still_count_as_success(self):
        self.assertNotIn("continue-on-error", self.code)

    def test_the_files_it_names_are_here(self):
        named = re.findall(r"\b((?:test|bin|web|lib)/[\w./-]+\.(?:py|sh|ts|txt|json))\b", self.code)
        self.assertTrue(named)
        for path in named:
            self.assertTrue(os.path.isfile(os.path.join(ROOT, path)), path)


class Gate(unittest.TestCase):
    """The step of "check" itself, run as the workflow names it, with invented results."""

    EVERY = ("leaks", "js", "python", "projects", "installer", "macos")

    def results(self, **other):
        """Every job succeeded, but those named; None leaves a job out."""
        got = dict.fromkeys(self.EVERY, "success")
        got.update(other)
        return {name: {"result": result} for name, result in got.items() if result is not None}

    def run_gate(self, needs, event="push"):
        with open(os.path.join(ROOT, ".github", "workflows", "check.yml")) as f:
            check = f.read().split("\n  check:\n", 1)[1]
        self.assertIn("\n          NEEDS: ${{ toJSON(needs) }}\n", check)
        self.assertIn("\n          EVENT: ${{ github.event_name }}\n", check)
        command = re.findall(r"^        run: python3 (\S+)$", check, re.M)
        self.assertEqual(len(command), 1)
        env = {k: v for k, v in os.environ.items() if k not in ("NEEDS", "EVENT")}
        if event is not None:
            env["EVENT"] = event
        if needs is not None:
            env["NEEDS"] = needs if isinstance(needs, str) else json.dumps(needs)
        return subprocess.run([sys.executable, command[0]], cwd=ROOT, env=env, stdout=subprocess.PIPE,
                              stderr=subprocess.STDOUT, universal_newlines=True, timeout=60)

    def test_every_job_succeeded(self):
        done = self.run_gate({"leaks": {"result": "success", "outputs": {}}, "macos": {"result": "success"}})
        self.assertEqual(done.returncode, 0, done.stdout)
        self.assertIn("macos: success", done.stdout)

    def test_on_a_pull_request_macos_is_skipped_and_the_rest_succeed(self):
        done = self.run_gate(self.results(macos="skipped"), "pull_request")
        self.assertEqual(done.returncode, 0, done.stdout)
        self.assertIn("macos: skipped, as it should be on a pull request", done.stdout)

    def test_on_a_pull_request_anything_but_skipped_macos_fails(self):
        for result in ("success", "failure", "cancelled", "abandoned", "", "Skipped"):
            with self.subTest(result=result):
                done = self.run_gate(self.results(macos=result), "pull_request")
                self.assertEqual(done.returncode, 1, done.stdout)
                self.assertIn("macos: %s, not skipped" % json.dumps(result), done.stdout)
        done = self.run_gate(self.results(macos=None), "pull_request")
        self.assertEqual(done.returncode, 1, done.stdout)
        self.assertIn("macos: null, not skipped", done.stdout)

    def test_on_a_pull_request_no_other_job_may_be_skipped(self):
        for job in self.EVERY:
            if job == "macos":
                continue
            with self.subTest(job=job):
                done = self.run_gate(self.results(macos="skipped", **{job: "skipped"}), "pull_request")
                self.assertEqual(done.returncode, 1, done.stdout)
                self.assertIn('%s: "skipped", not success' % job, done.stdout)

    def test_on_a_push_and_by_hand_every_job_succeeds_macos_too(self):
        for event in ("push", "workflow_dispatch", "", "merge_group", None):  # unknown or unsaid: the strict rule
            with self.subTest(event=event):
                done = self.run_gate(self.results(), event)
                self.assertEqual(done.returncode, 0, done.stdout)
                for job in self.EVERY:
                    done = self.run_gate(self.results(**{job: "skipped"}), event)
                    self.assertEqual(done.returncode, 1, done.stdout)
                    self.assertIn('%s: "skipped", not success' % job, done.stdout)

    def test_no_machine_is_said_in_plain_words_and_stays_red(self):
        for event, needs in (("push", self.results(macos="abandoned")), ("pull_request", self.results(macos="skipped", python="abandoned"))):
            with self.subTest(event=event):
                done = self.run_gate(needs, event)
                self.assertEqual(done.returncode, 1, done.stdout)
                self.assertIn('"abandoned", not success. GitHub gave it no machine: run it again', done.stdout)

    def test_a_cancelled_job_says_how_to_tell_whether_it_got_a_machine(self):
        # GitHub's "cancelled" is also a job over its time limit or stopped by a person: never claim it had no machine
        done = self.run_gate(self.results(macos="cancelled"))
        self.assertEqual(done.returncode, 1, done.stdout)
        self.assertIn('macos: "cancelled", not success. If a job of it shows no step, GitHub gave that one no machine: run it again. '
                      "Else it ran out of time or was stopped", done.stdout)

    def test_a_test_failure_is_not_blamed_on_the_machine(self):
        done = self.run_gate(self.results(macos="failure"))
        self.assertNotIn("machine", done.stdout)
        self.assertNotIn("run it again", done.stdout)

    def test_macos_runs_in_two_halves_with_room_in_its_time_limit(self):
        with open(os.path.join(ROOT, ".github", "workflows", "check.yml")) as f:
            macos = f.read().split("\n  macos:\n", 1)[1].split("\n  check:\n", 1)[0]
        self.assertIn("\n        shard: [1, 2]\n", macos)
        self.assertIn("\n      fail-fast: false\n", macos)
        self.assertIn("--shard ${{ matrix.shard }}/2 --known test/known-failures/darwin-fork.txt\n", macos)
        self.assertIn("\n    timeout-minutes: 35\n", macos)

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
