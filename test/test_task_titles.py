"""SF-115: a task's title is one line everywhere, and a title of several lines loses nothing."""
import home_guard  # noqa: F401  (first: every test on a throwaway home, never the real one)
import json
import os
import shutil
import subprocess
import sys
import tempfile
import unittest

BIN = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "mods", "tasks", "bin")
sys.path.insert(0, BIN)

from herdr_task.base import retitle, title_line, title_lines, with_title_text  # noqa: E402

BRIEF = "# APP-59: retry on 429\n\nRead first: CLAUDE.md\nSecond line"
# herdr-task itself, with the calls that would ask hc about live agents and tabs answering "none": herdr-task refuses
# hc on a test's throwaway home.
RUN = ("import sys; sys.path.insert(0, sys.argv.pop(1)); from herdr_task import cli, commands; "
       "commands.live_agents = commands.task_tabs = lambda *a: []; commands.name_tabs = lambda pairs: []; "
       "commands.refresh_sessions = lambda *a: None; cli.main()")


class TitleLines(unittest.TestCase):
    def test_first_line_with_words_without_heading_marks(self):
        self.assertEqual(title_lines(BRIEF), ("APP-59: retry on 429", "Read first: CLAUDE.md\nSecond line"))
        self.assertEqual(title_line("\n  \n#\n##   x \t y"), "x y")
        self.assertEqual(title_line("#123 crash"), "#123 crash")
        self.assertEqual([title_line(x) for x in ("", " \n ", None)], ["", "", ""])
        self.assertEqual(title_line("abcdefgh", 5), "abcd…")

    def test_the_other_lines_are_kept(self):
        self.assertEqual(with_title_text(BRIEF, ""), BRIEF)
        self.assertEqual(with_title_text(BRIEF, "Do it."), "## Title text\n\nRead first: CLAUDE.md\nSecond line\n\nDo it.")
        self.assertEqual(with_title_text("one line\n\n", "Do it."), "Do it.")
        self.assertEqual(with_title_text(BRIEF, BRIEF), BRIEF)
        # a short line that is also among the brief's words is kept
        kept = with_title_text("Fix CI\ngreen", "Make the build green")
        self.assertEqual(kept, "## Title text\n\ngreen\n\nMake the build green")
        self.assertEqual(with_title_text("Fix CI\ngreen", kept), kept)

    def test_renaming_an_old_long_title_keeps_its_text(self):
        t = {"title": BRIEF, "prompt": ""}
        retitle(t, "Retry on 429")
        self.assertEqual(t, {"title": "Retry on 429", "prompt": BRIEF})
        retitle(t, "  \n ")
        self.assertEqual(t["title"], "Retry on 429")


class Commands(unittest.TestCase):
    """The real herdr-task on a throwaway list; hc is a stand-in that knows nothing."""

    def setUp(self):
        self.tmp = tempfile.mkdtemp()
        self.addCleanup(shutil.rmtree, self.tmp, True)
        fake = os.path.join(self.tmp, "fake")
        self.folder = os.path.join(self.tmp, "app")
        os.makedirs(fake)
        os.makedirs(self.folder)
        for name in ("hc", "herdr-app"):
            with open(os.path.join(fake, name), "w") as f:
                f.write("#!/bin/sh\nexit 1\n")
            os.chmod(os.path.join(fake, name), 0o755)
        self.env = {**os.environ, "PATH": fake + os.pathsep + "/usr/bin:/bin", "HERDR_TASK_STORE": os.path.join(self.tmp, "tasks"),
                    "HERDR_TASK_SETTINGS": os.path.join(self.tmp, "settings.json"), "HC_TERMINAL_ID": "",
                    "SHEPHERDR_NO_MIGRATE": "1", "PYTHONDONTWRITEBYTECODE": "1"}

    def task(self, *args):
        r = subprocess.run([sys.executable, "-c", RUN, BIN, args[0], "--folder", self.folder, *args[1:]],
                           capture_output=True, text=True, env=self.env)
        self.assertEqual(r.returncode, 0, r.stderr)
        return r

    def stored(self):
        store = self.env["HERDR_TASK_STORE"]
        name = next(n for n in os.listdir(store) if n.endswith(".json") and not n.startswith("."))
        with open(os.path.join(store, name)) as f:
            return json.load(f)["tasks"]

    def test_add_splits_a_title_of_several_lines_and_says_so(self):
        out = self.task("add", "--", BRIEF).stdout.splitlines()
        self.assertEqual(len(out), 2, out)
        self.assertIn("Title text", out[1])
        r = self.task("add", "--prompt", "Do it.", "--json", "--", BRIEF)
        self.assertIn("Title text", json.loads(r.stdout)["title_note"])
        self.assertIn("Title text", r.stderr)
        self.assertEqual([(t["title"], t["prompt"]) for t in self.stored()],
                         [("APP-59: retry on 429", BRIEF),
                          ("APP-59: retry on 429", "## Title text\n\nRead first: CLAUDE.md\nSecond line\n\nDo it.")])
        self.assertEqual(len(self.task("add", "--", "plain").stdout.splitlines()), 1)

    def test_edit_splits_too(self):
        ref = self.task("add", "--prompt", "Do it.", "--", "plain").stdout.strip()
        out = self.task("edit", ref, "--title", BRIEF).stdout
        self.assertIn("Title text", out)
        t = self.stored()[0]
        self.assertEqual(t["title"], "APP-59: retry on 429")
        self.assertEqual(t["prompt"], "## Title text\n\nRead first: CLAUDE.md\nSecond line\n\nDo it.")

    def test_an_old_long_title_reads_as_one_line_and_survives_a_rename(self):
        ref = self.task("add", "--", "old").stdout.strip()
        store = self.env["HERDR_TASK_STORE"]
        path = os.path.join(store, next(n for n in os.listdir(store) if n.endswith(".json") and not n.startswith(".")))
        with open(path) as f:
            d = json.load(f)
        d["tasks"][0]["title"] = BRIEF
        with open(path, "w") as f:
            json.dump(d, f)
        listed = self.task("list").stdout.strip().splitlines()
        self.assertEqual(len(listed), 1, listed)
        self.assertIn("APP-59: retry on 429", listed[0])
        v = json.loads(self.task("show", ref, "--json").stdout)
        self.assertEqual((v["title"], v["title_full"]), ("APP-59: retry on 429", BRIEF))
        self.assertIn("Read first: CLAUDE.md", self.task("show", ref).stdout)
        self.assertEqual(self.stored()[0]["title"], BRIEF)  # reading changes nothing
        self.task("edit", ref, "--title", "Retry on 429")
        self.assertEqual((self.stored()[0]["title"], self.stored()[0]["prompt"]), ("Retry on 429", BRIEF))


if __name__ == "__main__":
    unittest.main()
