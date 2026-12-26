"""The window chat's lookTwin() and startSession() (mods/chat/main.js): the banner for a tab whose agent writes another
live tab's conversation (SF-81), and its one action. Run as written in main.js, in node, with the window's helpers
stubbed; which terminal is the copy is core/chat-twin.js's, the real module."""
import home_guard  # noqa: F401  (first: every test on a throwaway home, never the real one)
import json
import os
import re
import shutil
import subprocess
import tempfile
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC = open(os.path.join(ROOT, "mods", "chat", "main.js"), encoding="utf-8").read()


def method(sig):
    m = re.search(r"\n  " + re.escape(sig) + r" \{\n.*?\n  \}\n", SRC, re.S)
    return m.group(0).strip() if m else None


LOOK = method("async lookTwin(cx, pid)")
START = method("startSession(cx)")

HARNESS = r"""
import { TWIN, twinOf, twinWords, TWIN_ACT, TWIN_EVERY } from %(core)s;
import { freshSessionArgv } from %(agents)s;
const input = %(input)s;
const terminals = () => input.terminals;
const ran = [], restarted = [], toasts = [];
const exec = async (cmd, args) => { ran.push(args.slice(2)); return { code: 0, stdout: input.out }; };
const hc = async () => ({ stdout: JSON.stringify(input.record) });
const agent = { freshSessionArgv, restart: async (t, built, pane) => { restarted.push({ built, pane }); return "t9"; } };
const toast = (x) => toasts.push(x);
const plainError = (e) => String(e.message ?? e);
const obj = { %(methods)s };
let notified = 0;
const jobs = [];
const cx = { notify: () => { notified++; }, timer: { after() {} }, spawn: (f) => { jobs.push(f(cx)); } };
const self = { ...obj, addr: input.addr, path: "/x.jsonl", kind: "claude", machine: null, twin: null, twinAt: 0, twinKey: null,
  homePane: () => "p1", follow_to(a) { this.addr = a; } };
if (input.act === "look") {
  await self.lookTwin(cx, 42);
  await self.lookTwin(cx, 42);
  console.log(JSON.stringify({ twin: self.twin, ran }));
} else {
  self.twin = input.twin;
  self.startSession(cx);
  await Promise.all(jobs);
  console.log(JSON.stringify({ restarted, addr: self.addr, toasts, restarting: !!self.restarting }));
}
"""

TERMS = [{"address": "t1", "state": "live", "where": "fork / Assistant Fork"},
         {"address": "t2", "state": "live", "where": "fork / Research"}]


def run(**inp):
    core = lambda f: json.dumps(os.path.join(ROOT, "core", f))
    script = HARNESS % {"methods": LOOK + ",\n" + START, "input": json.dumps(inp),
                        "core": core("chat-twin.js"), "agents": core("agents.js")}
    with tempfile.TemporaryDirectory() as d:
        with open(os.path.join(d, "package.json"), "w") as f:
            f.write('{"type":"module"}')
        path = os.path.join(d, "twin.mjs")
        with open(path, "w") as f:
            f.write(script)
        out = subprocess.run(["node", path], capture_output=True, text=True, check=True).stdout
    return json.loads(out)


class Twin(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        if shutil.which("node") is None:
            raise unittest.SkipTest("no node")
        assert LOOK and START, "main.js lookTwin()/startSession() not found"

    def look(self, addr, out):
        return run(act="look", addr=addr, out=out, terminals=TERMS)

    def test_the_later_tab_is_flagged(self):
        r = self.look("t2", "self 42 2000 t2\ntwin 41 1000 t1\n")
        self.assertEqual(r["twin"], {"address": "t1", "where": "Assistant Fork"})

    def test_the_earlier_tab_is_not(self):
        self.assertIsNone(self.look("t1", "self 41 1000 t1\ntwin 42 2000 t2\n")["twin"])

    def test_different_sessions_flag_none(self):
        self.assertIsNone(self.look("t1", "self 41 1000 t1\n")["twin"])
        self.assertIsNone(self.look("t2", "self 42 2000 t2\n")["twin"])

    def test_it_looks_once_in_a_while_not_on_every_call(self):
        self.assertEqual(len(self.look("t2", "self 42 2000 t2\n")["ran"]), 1)

    def test_the_click_starts_fresh_with_the_same_flags(self):
        rec = {"address": "t2", "state": "live", "foreground": {"pid": 42, "argv": ["claude", "--continue", "--model", "sonnet"]}}
        r = run(act="start", addr="t2", twin={"address": "t1"}, record=rec, terminals=TERMS, out="self 42 2000 t2\ntwin 41 1000 t1\n")
        self.assertEqual(r["restarted"], [{"pane": "p1", "built": {"argv": ["claude", "--model", "sonnet"], "fresh": True,
                                                                  "base": ["claude", "--model", "sonnet"]}}])
        self.assertEqual(r["addr"], "t9")
        self.assertFalse(r["restarting"])

    def test_no_twin_no_restart(self):
        r = run(act="start", addr="t2", twin=None, record={}, terminals=TERMS)
        self.assertEqual(r["restarted"], [])

    def test_a_stale_banner_restarts_nothing(self):
        rec = {"address": "t2", "state": "live", "foreground": {"pid": 42, "argv": ["claude"]}}
        r = run(act="start", addr="t2", twin={"address": "t1"}, record=rec, terminals=TERMS, out="self 42 2000 t2\n")
        self.assertEqual(r["restarted"], [])
        self.assertIn("of its own", r["toasts"][0]["body"])

    def test_without_the_agents_own_argv_nothing_restarts(self):
        rec = {"address": "t2", "state": "live", "argv": ["zsh"], "foreground": {"pid": 42}}
        r = run(act="start", addr="t2", twin={"address": "t1"}, record=rec, terminals=TERMS, out="self 42 2000 t2\ntwin 41 1000 t1\n")
        self.assertEqual(r["restarted"], [])

    def test_a_task_worker_is_left_alone(self):
        rec = {"state": "live", "labels": {"herdr.task": "SF-1"}, "foreground": {"argv": ["claude"]}}
        r = run(act="start", addr="t2", twin={"address": "t1"}, record=rec, terminals=TERMS)
        self.assertEqual(r["restarted"], [])
        self.assertEqual(len(r["toasts"]), 1)


if __name__ == "__main__":
    unittest.main()
