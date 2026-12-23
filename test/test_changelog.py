"""test/tools/changelog.py: the pending changes are checked, shown and folded into CHANGELOG.md."""
import home_guard  # noqa: F401  (first: every test on a throwaway home, never the real one)
import contextlib
import importlib.util
import io
import os
import tempfile
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
spec = importlib.util.spec_from_file_location("changelog", os.path.join(ROOT, "test", "tools", "changelog.py"))
changelog = importlib.util.module_from_spec(spec)
spec.loader.exec_module(changelog)

OLD = "# Changelog\n\n# Shepherdr up to 3.1.46, where this product began\n\n## 3.1.46\n\n- Old.\n"
SUMMARY = "summary\nWhat is new.\n\n### Tasks\n- A.\n\n### Fixes\n- B.\n"


class Changelog(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = tmp.name
        os.mkdir(os.path.join(self.root, "changes"))
        self.put("CHANGELOG.md", OLD)

    def put(self, name, text):
        with open(os.path.join(self.root, name), "w", encoding="utf-8") as f:
            f.write(text)

    def log(self):
        with open(os.path.join(self.root, "CHANGELOG.md"), encoding="utf-8") as f:
            return f.read()

    def run_tool(self, *argv):
        out = io.StringIO()
        with contextlib.redirect_stdout(out), contextlib.redirect_stderr(out):
            code = changelog.main(list(argv) + ["--root", self.root])
        return code, out.getvalue()

    def test_show_groups_by_kind_in_task_order_and_changes_nothing(self):
        self.put("changes/SF-10.md", "fix\nTen.\n")
        self.put("changes/SF-9.md", "fix\nNine,\nover two lines.\n")
        self.put("changes/SF-11.md", "feature\nEleven.\n")
        self.put("changes/SF-12.md", "faster\nTwelve.\n")
        code, out = self.run_tool()
        self.assertEqual(code, 0, out)
        self.assertEqual(out.strip(), "### New\n\n- Eleven.\n\n### Speed\n\n- Twelve.\n\n"
                                      "### Fixes\n\n- Nine, over two lines.\n- Ten.")
        self.assertEqual(self.log(), OLD)
        self.assertEqual(len(os.listdir(os.path.join(self.root, "changes"))), 4)

    def test_release_puts_the_summary_first_and_removes_the_files(self):
        self.put("changes/first-release.md", SUMMARY)
        self.put("changes/SF-1.md", "fix\nOne.\n")
        self.put("changes/SF-2.md", "feature\nTwo.\n")
        code, out = self.run_tool("release", "1.0.0", "--date", "2027-01-02")
        self.assertEqual(code, 0, out)
        self.assertEqual(self.log(), "# Changelog\n\n## 1.0.0 (2027-01-02)\n\nWhat is new.\n\n### Tasks\n\n- A.\n\n"
                                     "### New\n\n- Two.\n\n### Fixes\n\n- B.\n- One.\n\n" + OLD.split("\n\n", 1)[1])
        self.assertEqual(os.listdir(os.path.join(self.root, "changes")), [])

    def test_a_later_release_goes_on_top(self):
        for version in ("1.0.0", "1.0.1"):
            self.put("changes/SF-1.md", "fix\nOne.\n")
            self.assertEqual(self.run_tool("release", version)[0], 0)
        self.assertLess(self.log().index("## 1.0.1"), self.log().index("## 1.0.0"))
        self.assertLess(self.log().index("## 1.0.0"), self.log().index(changelog.UPSTREAM))

    def test_release_refuses_and_keeps_everything(self):
        self.assertEqual(self.run_tool("release", "1.0.0")[0], 1, "nothing to release")
        self.put("changes/SF-1.md", "fix\nOne.\n")
        self.assertEqual(self.run_tool("release", "next")[0], 1)
        self.put("CHANGELOG.md", OLD.replace("# Changelog\n\n", "# Changelog\n\n## 1.0.0 (2027-01-01)\n\n"))
        before = self.log()
        self.assertEqual(self.run_tool("release", "1.0.0")[0], 1, "already there")
        self.put("changes/SF-2.md", "chore\nTwo.\n")
        code, out = self.run_tool("release", "1.0.1")
        self.assertEqual(code, 1)
        self.assertIn("changes/SF-2.md", out)
        self.assertEqual(self.log(), before)
        self.assertEqual(sorted(os.listdir(os.path.join(self.root, "changes"))), ["SF-1.md", "SF-2.md"])

    def test_what_is_not_well_formed(self):
        bad = {"no kind": "Words.", "no words": "fix\n", "no stop": "fix\nWords", "a list": "fix\n- Words.",
               "four sentences": "fix\nA. B. C. D.", "a task id": "fix\nSF-12 is done.",
               "a file name": "fix\nstore.py saves.", "a path": "fix\nSee lib/ui/x."}
        for why, text in bad.items():
            with self.assertRaises(ValueError, msg=why):
                changelog.entry("x.md", text)
        for text in ("", "Words.", "summary\nIntro.", "summary\n### A\n", "summary\n### A\nnot an item"):
            with self.assertRaises(ValueError, msg=text):
                changelog.summary(text)
        self.put("changes/note.txt", "fix\nWords.\n")
        self.assertEqual(self.run_tool("check")[0], 1)


if __name__ == "__main__":
    unittest.main()
