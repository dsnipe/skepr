"""The window chat's opened tools row (SF-51): an edit shows its diff, a command's output sits in a box of its first rows
with Show all (a toolmore row under the tools row) for the rest. longOut() and toolBoxes() are run as written in
mods/chat/main.js, in node, with core/tool-view.js; the row wiring is checked in the source."""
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
TOOL_VIEW = os.path.join(ROOT, "mods", "chat", "core", "tool-view.js")


def method(name):
    m = re.search(r"\n  " + name + r"\(\w+\) \{\n.*?\n  \}\n", SRC, re.S)
    return m.group(0).strip() if m else None


HARNESS = r"""
import { outputBox } from %(tv)s;
const obj = { %(longOut)s, %(toolBoxes)s };
const x = { id: "t1", steps: %(steps)s };
const self = { results: new Map(Object.entries(%(results)s)), outAll: new Set(%(all)s) };
console.log(JSON.stringify({ more: obj.longOut.call(self, x), h: obj.toolBoxes.call(self, x) }));
"""


def run(steps, results, all_open=False):
    script = HARNESS % {"tv": json.dumps(TOOL_VIEW), "longOut": method("longOut"), "toolBoxes": method("toolBoxes"),
                        "steps": json.dumps(steps), "results": json.dumps(results), "all": json.dumps(["t1"] if all_open else [])}
    with tempfile.TemporaryDirectory() as d:
        path = os.path.join(d, "box.mjs")
        with open(path, "w") as f:
            f.write(script)
        return json.loads(subprocess.run(["node", path], capture_output=True, text=True, check=True).stdout)


LONG = "\n".join("row%d" % i for i in range(30))


class ToolBoxes(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        if method("longOut") is None or method("toolBoxes") is None or shutil.which("node") is None:
            raise unittest.SkipTest("main.js longOut()/toolBoxes() not found or no node")

    def test_a_long_output_leaves_its_rest_behind_show_all(self):
        r = run([{"id": "a"}], {"a": LONG})
        self.assertEqual(r["more"], 20)

    def test_a_short_output_has_no_show_all(self):
        self.assertEqual(run([{"id": "a"}], {"a": "one\ntwo"})["more"], 0)

    def test_an_edit_shows_its_diff_and_never_its_output(self):
        steps = [{"id": "e", "diff": {"rows": ["-a", "+b"], "more": 3}}]
        r = run(steps, {"e": LONG})
        self.assertEqual(r["more"], 0)
        self.assertEqual(r["h"], 12 + 3 * 17)

    def test_the_box_is_taller_with_show_all_open(self):
        shut = run([{"id": "a"}], {"a": LONG})["h"]
        whole = run([{"id": "a"}], {"a": LONG}, all_open=True)["h"]
        self.assertEqual(shut, 12 + 10 * 16)
        self.assertEqual(whole, 12 + 30 * 16)


class ViewerStubs(unittest.TestCase):
    def test_the_single_file_artifact_viewer_leaves_mermaid_and_highlight_js_out(self):
        cfg = open(os.path.join(ROOT, "web", "vite.viewer.config.ts"), encoding="utf-8").read()
        self.assertIn("mermaid: at('./viewer/no-diagrams.ts')", cfg)
        self.assertIn("'highlight.js/lib/common': at('./viewer/no-highlight.ts')", cfg)


class Wiring(unittest.TestCase):
    def test_the_show_all_row_is_quiet_pressable_and_part_of_the_row_key(self):
        self.assertIn('r.kind === "toolmore"', SRC)                      # spaced(): sits tight under its tools row
        self.assertRegex(SRC, r'row\.kind === "toolmore"\) \{ if \(this\.outAll\.has\(row\.of\)\)')  # clickRow()
        self.assertIn('l.length <= fits', SRC)                           # coloured lines only where they fit the column (no clipping)
        self.assertIn('case "toolmore"', SRC)                            # drawn
        self.assertIn('this.outAll.has(x.id) ? "a" : ""', SRC)           # key(): remeasured when it opens


if __name__ == "__main__":
    unittest.main()
