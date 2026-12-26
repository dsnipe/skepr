"""M5.6: the modules a hook run imports are the ones it imported before cli.py was split (HK-PERF-1).

T-PERF-01..04 (test_hookimports.py) say which modules a hook run must NOT load. This says which it loads: the `hp.*` modules and the
standard library's top-level modules of each hook event, recorded before the split (2026-12-08, one run of each event on a sandbox
with a `hc send`, a role refresh and a SessionStart). The only difference allowed is a module that holds code moved out of cli.py and
that the hooks need: cmdbase, hookcmd and hookrole. A hook that imports one more module than that (or the module of a command no hook
uses: cmdread, cmdnews, cmdproject) fails here, and the list is changed only by a person who has weighed what the hook then costs."""
import json
import os
import subprocess
import sys

from projects.integration.test_userprompt import hook_input
from projects.support.inproc import real_process
from projects.support import fixtures
from projects.support.sandbox import SandboxTestCase

LIB = os.path.join(fixtures.MOD, "lib")

# The hp modules every hook event imported before the split (cli.py imported all of them at its top, so the three events agree).
RECORDED_HP = {"hp", "hp.actor", "hp.adapter", "hp.bashparse", "hp.cli", "hp.enforce", "hp.engine", "hp.fsutil", "hp.hooklimits",
               "hp.hooktrace", "hp.identity", "hp.inbox", "hp.leadinbox", "hp.note", "hp.pretool", "hp.receive", "hp.refusal",
               "hp.render", "hp.resolve", "hp.roles", "hp.rules", "hp.schema"}
# The modules that hold what moved out of cli.py and what the hooks run (the allowed difference).
MOVED_IN = {"hp.cmdbase", "hp.hookcmd", "hp.hookrole"}
# Added since with the maintainer's yes: which session leads a project (PJ-46). About 0.07 ms to load, one small file read, no outside call.
ADDED = {"hp.leads"}
# The top-level modules outside hp that a hook run added to a fresh interpreter's, before the split.
RECORDED_OTHER = ["argparse", "bisect", "bz2", "collections", "contextlib", "copy", "dataclasses", "datetime", "errno", "fcntl", "fnmatch",
                  "hashlib", "importlib", "inspect", "locale", "lzma", "math", "pwd", "random", "select", "selectors", "shutil", "signal",
                  "subprocess", "tempfile", "threading", "unicodedata", "warnings", "weakref", "zlib", "grp", "gettext", "ast", "dis",
                  "opcode", "linecache", "token", "tokenize"]
PROBE = """
import io, json, os, sys
start = set(sys.modules)
sys.path.insert(0, %r)
import hp.cli as cli
sys.stdin = io.StringIO(%r)
real, sys.stdout = sys.stdout, io.StringIO()
code = cli.main(["hook", %r], environ=os.environ)
sys.stdout = real
new = set(sys.modules) - start
print(json.dumps({"code": code, "hp": sorted(m for m in new if m == "hp" or m.startswith("hp.")),
                  "other": sorted({m.split(".")[0] for m in new if m != "hp" and not m.startswith("hp.")})}))
"""
REFERENCE = "import sys; start = set(sys.modules); import %s; print(sorted({m.split('.')[0] for m in set(sys.modules) - start}))"


@real_process("which modules a new interpreter imports")
class HookModules(SandboxTestCase):
    def setUp(self):
        super().setUp()
        self.put_projects("star")
        # what the recorded names pull in on this Python (the standard library differs between versions): the most a hook run may load
        done = subprocess.run([sys.executable, "-c", REFERENCE % ", ".join(RECORDED_OTHER)], capture_output=True, text=True, timeout=60)
        self.assertEqual(done.returncode, 0, done.stderr)
        self.allowed_other = set(json.loads(done.stdout.replace("'", '"'))) | set(RECORDED_OTHER) | {"herdr_task"}

    def probe(self, event, stdin, **env):
        done = subprocess.run([sys.executable, "-c", PROBE % (LIB, stdin, event)], env=self.env("t18h", **env),
                              capture_output=True, text=True, timeout=60)
        self.assertEqual(done.returncode, 0, done.stderr)
        return json.loads(done.stdout.strip().splitlines()[-1])

    def assert_same_modules(self, result):
        self.assertEqual(result["code"], 0)
        self.assertEqual(set(result["hp"]), RECORDED_HP | MOVED_IN | ADDED, "the hp modules this hook run imported are not the recorded ones")
        extra = sorted(set(result["other"]) - self.allowed_other)
        self.assertEqual(extra, [], "this hook run imports modules it did not import before the split: %s" % extra)

    def test_pre_tool_use_imports_the_modules_it_imported_before(self):                    # T-PERF-05
        data = json.loads(hook_input("x"))
        data.update(tool_name="Bash", tool_input={"command": 'hc send t1v "status please"'})
        self.assert_same_modules(self.probe("pre-tool-use", json.dumps(data)))

    def test_user_prompt_submit_imports_the_modules_it_imported_before(self):             # T-PERF-05
        self.assert_same_modules(self.probe("user-prompt-submit", hook_input("what is going on?"), HP_ROLE_REFRESH="1", HP_REFRESH_BUDGET="60"))

    def test_session_start_imports_the_modules_it_imported_before(self):                  # T-PERF-05
        self.assert_same_modules(self.probe("session-start", "{}"))

    def test_no_file_of_the_split_is_over_500_lines(self):                                # T-PERF-07
        lib = os.path.join(LIB, "hp")
        for name in ("cli.py", "cmdbase.py", "cmdread.py", "cmdnews.py", "cmdproject.py", "hookcmd.py", "hookrole.py"):
            with open(os.path.join(lib, name), encoding="utf-8") as f:
                self.assertLessEqual(len(f.read().splitlines()), 500, name)
