"""The window chat's giveBack() (mods/chat/main.js, SF-48): a line the person had half-typed in the agent's terminal and
that was lifted out of the way comes back in the chat's box, before what they typed there meanwhile. The method is run as
written in main.js, in node, with the box stubbed."""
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
MATCH = re.search(r"\n  giveBack\(draft, cx\) \{\n.*?\n  \}\n", SRC, re.S)

HARNESS = r"""
const obj = { %(method)s };
let value = %(now)s;
const self = { box: { value: () => value, set_value: (v) => { value = v; } } };
let notified = 0;
obj.giveBack.call(self, %(draft)s, { notify: () => notified++ });
console.log(JSON.stringify({ value, notified }));
"""


def run(now, draft):
    script = HARNESS % {"method": MATCH.group(0).strip(), "now": json.dumps(now), "draft": json.dumps(draft)}
    with tempfile.TemporaryDirectory() as d:
        path = os.path.join(d, "give.mjs")
        with open(path, "w") as f:
            f.write(script)
        return json.loads(subprocess.run(["node", path], capture_output=True, text=True, check=True).stdout)


class GiveBack(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        if MATCH is None or shutil.which("node") is None:
            raise unittest.SkipTest("main.js giveBack() not found or no node")

    def test_an_empty_box_gets_the_line(self):
        self.assertEqual(run("", "half a thought")["value"], "half a thought")

    def test_words_typed_meanwhile_stay_after_it(self):
        out = run("new words", "half a thought")
        self.assertEqual(out["value"], "half a thought\n\nnew words")
        self.assertEqual(out["notified"], 1)


if __name__ == "__main__":
    unittest.main()
