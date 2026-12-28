"""`herdr-task help <topic>` prints the parts of the agents' instructions that are rarely needed (SF-206): each text in one
place, in this herdr-task and in the one file a linked machine gets, and the prompts say when to run it."""
import home_guard  # noqa: F401  (first: every test on a throwaway home, never the real one)
import json
import os
import subprocess
import sys
import tempfile
import unittest
from types import SimpleNamespace
from unittest import mock

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
BIN = os.path.join(ROOT, "mods", "tasks", "bin")
sys.path.insert(0, BIN)
from herdr_task import assistant_settings, base, help as topics, launch  # noqa: E402


def words(path):
    with open(os.path.join(ROOT, path)) as f:
        return f.read()


class Help(unittest.TestCase):
    def setUp(self):
        d = tempfile.TemporaryDirectory()
        self.addCleanup(d.cleanup)
        self.dir = d.name
        # with every experiment on (docs/experiments.md): their topics are there only then (test_experiments.py has them off)
        settings = os.path.join(self.dir, "settings.json")
        with open(settings, "w") as f:
            json.dump({"everywhere": {"experiments": list(base.EXPERIMENTS)}}, f)
        p = mock.patch.dict(os.environ, {"HERDR_TASK_SETTINGS": settings})
        p.start()
        self.addCleanup(p.stop)

    def ran(self, entry, *argv):
        return subprocess.run([sys.executable, entry, "help", *argv], stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                              universal_newlines=True, env={**os.environ, "HERDR_TASK_STORE": os.path.join(self.dir, "store")})

    def test_a_topic_is_printed_here_and_on_a_linked_machine(self):
        app = os.path.join(self.dir, "herdr-task")  # what install_on() and the sync put there
        with open(app, "wb") as f:
            f.write(base.bundle(disk=True))
        for entry in (os.path.join(BIN, "herdr-task"), app):
            for name, (_, text) in topics.topics().items():
                r = self.ran(entry, name)
                self.assertEqual((r.returncode, r.stdout), (0, text), r.stderr)

    def test_no_topic_lists_them_and_an_unknown_one_is_refused(self):
        r = self.ran(os.path.join(BIN, "herdr-task"))
        self.assertEqual(r.returncode, 0, r.stderr)
        for name in topics.topics():
            self.assertIn(f"herdr-task help {name}", r.stdout)
        r = self.ran(os.path.join(BIN, "herdr-task"), "nope")
        self.assertNotEqual(r.returncode, 0)
        self.assertIn("insights", r.stderr)

    def test_the_rules_that_moved_are_there(self):
        for text, rules in ((topics.topics()["insights"][1], ("herdr-task stats",)), (topics.topics()["usage"][1], ("never quote their messages' words", "never send it anywhere", "usage.deleted")),
                            (topics.HOME, ("herdr-task home", "Never kill a process, delete files or remove a worktree on your own",
                                           "Each space's own Assistant acts on its news")),
                            (topics.MODS, ("sync-shared --check", "hot-reloads every copy"))):
            for rule in rules:
                self.assertIn(rule, text)

    def test_each_text_is_in_one_place(self):
        prompts = words("templates/assistant.md") + words("templates/worker.md")
        for _, text in topics.topics().values():
            for line in text.splitlines():
                if line and not line.startswith("## "):
                    self.assertNotIn(line, prompts)

    def test_the_assistant_is_told_when(self):
        text = words("templates/assistant.md")
        text += "\n" + "\n".join(r["text"] for r in assistant_settings.rows("sp1", {}))
        for name, cues in (("insights", ("how are my projects doing?",)), ("usage", ("how they use Skepr", "tips")), ("autopilot", ("<herdr-autopilot>",)),
                           ("home", ("<herdr-health …>", "<herdr-overview …>", "why is this computer slow?", "in the space at ~, \"what needs me?\""))):
            [line] = [x for x in text.splitlines() if f"herdr-task help {name}" in x]
            for cue in cues:
                self.assertIn(cue, line)

    def brief(self, folder):
        s = SimpleNamespace(ref=lambda t: "SHOP-1", loc={"folder": folder})
        with mock.patch.object(launch, "own_path", lambda: "/u/bin/herdr-task"), \
                mock.patch.object(launch, "review_limits", lambda s, t: (True, 2)), \
                mock.patch.object(launch, "APP_HOME", os.path.join(self.dir, "herdr-app")):
            return launch.closing_line(s, {"mode": "here", "space": "sp1"}, argv=["claude"])

    def test_a_worker_who_can_reach_the_running_apps_mods_is_told_of_them(self):
        app = os.path.join(self.dir, "herdr-app")
        for folder in (app, os.path.join(app, "mods", "chat"), self.dir, "/"):  # around it too: a task in ~
            self.assertIn("`/u/bin/herdr-task help mods` and do what it says", self.brief(folder))
        for folder in ("/repo", app + "-old"):
            self.assertNotIn("help mods", self.brief(folder))
        self.assertNotIn("herdr-app, every save", words("templates/worker.md"))

    def test_a_worker_may_run_it_unasked(self):
        self.assertTrue(launch.own_command("/u/bin/herdr-task", "/u/bin/herdr-task help mods"))


if __name__ == "__main__":
    unittest.main()
