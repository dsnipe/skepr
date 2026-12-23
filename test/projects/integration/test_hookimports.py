"""HP-25: a hook run loads only the modules the hooks use (HK-PERF-1).

`hp` is one program with many commands. The hooks run on every Bash call and every prompt, so what only the other commands need
(doctor, status, the news loop, the sidebar) is imported where it is used, not when `hp.cli` is imported. These tests
run each hook event in a fresh interpreter and look at what it loaded; they check nothing about time (the numbers are in the doc)."""
import json
import os
import subprocess
import sys

from projects.integration.test_userprompt import hook_input
from projects.support.inproc import real_process
from projects.support import fixtures
from projects.support.sandbox import SandboxTestCase

LIB = os.path.join(fixtures.MOD, "lib")
OTHER_COMMANDS = ["hp.doctor", "hp.status", "hp.members", "hp.news", "hp.newsloop", "hp.nudge", "hp.sidebar", "hp.herdrapp",
                  "hp.shepherdr", "hp.hookevents", "hp.projectcmd"]
PROBE = """
import io, json, os, sys
sys.path.insert(0, %r)
import hp.cli as cli
before = sorted(m for m in sys.modules if m.startswith("hp."))
sys.stdin = io.StringIO(%r)
real, sys.stdout = sys.stdout, io.StringIO()
code = cli.main(["hook", %r], environ=os.environ)
sys.stdout = real
print(json.dumps({"code": code, "after_import": before, "after_run": sorted(m for m in sys.modules if m.startswith("hp."))}))
"""


@real_process("which modules a new interpreter imports")
class HotPathImportTests(SandboxTestCase):
    def setUp(self):
        super().setUp()
        self.put_projects("star")

    def probe(self, event, stdin, terminal="t18h", **env):
        done = subprocess.run([sys.executable, "-c", PROBE % (LIB, stdin, event)], env=self.env(terminal, **env),
                              capture_output=True, text=True, timeout=60)
        self.assertEqual(done.returncode, 0, done.stderr)
        return json.loads(done.stdout.strip().splitlines()[-1])

    def assert_lean(self, result):
        self.assertEqual(result["code"], 0)
        for stage in ("after_import", "after_run"):
            loaded = [m for m in OTHER_COMMANDS if m in result[stage]]
            self.assertEqual(loaded, [], "%s loaded what only other commands use: %s" % (stage, loaded))

    def test_perf1_importing_the_command_line_loads_none_of_the_other_commands(self):             # T-PERF-01
        self.assert_lean(self.probe("pre-tool-use", "{}"))

    def test_perf1_pre_tool_use_with_a_send_loads_none_of_them(self):                             # T-PERF-02
        data = json.loads(hook_input("x"))
        data.update(tool_name="Bash", tool_input={"command": 'hc send t1v "status please"'})
        result = self.probe("pre-tool-use", json.dumps(data))
        self.assert_lean(result)
        self.assertIn("hp.resolve", result["after_run"])              # it did the work: the send was judged

    def test_perf1_user_prompt_submit_and_its_role_refresh_load_none_of_them(self):               # T-PERF-03
        self.assert_lean(self.probe("user-prompt-submit", hook_input("what is going on?"), HP_ROLE_REFRESH="1", HP_REFRESH_BUDGET="60"))

    def test_perf1_session_start_loads_none_of_them(self):                                        # T-PERF-04
        self.assert_lean(self.probe("session-start", "{}"))
