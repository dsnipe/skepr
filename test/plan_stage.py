"""Add to plan through the real herdr-task (SF-324), for the bun tests of the window and the web app: a throwaway home, a
repo linked to itsaplan (test/fake_itsaplan.py) and one linked to a board anyone can read (test/fake_poor_planner.py),
each with a To do whose brief must stay here. Prints where they are as one JSON line; then, for each line read, all that
reached either planner. Ends with its stdin."""
import home_guard  # noqa: F401  (first: every test on a throwaway home, never the real one)
import json
import os
import sys

import test_planner
import test_planner_card


class Stage(test_planner_card.Board):
    def runTest(self):
        private = os.path.join(self.tmp, "shop")
        wrapper = self.env["TEST_ENTRY"]  # the window's writes run detached: herdr-task runs its own entry as a program
        with open(wrapper) as f:
            code = f.read()
        test_planner.script(wrapper, f"#!{sys.executable}\n{code}")
        tool = os.path.join(self.tmp, "herdr-task-real")
        test_planner.script(tool, f"#!{sys.executable}\nimport os, sys\nos.environ.update({self.env!r})\n"
                            f"os.execv(sys.executable, [sys.executable, '-c', {test_planner.ENTER!r}, {test_planner.BIN!r}, "
                            f"{os.path.join(test_planner.BIN, 'herdr-task')!r}, *sys.argv[1:]])\n")
        refs = {name: self.add(test_planner_card.TITLE, folder, "--prompt", test_planner_card.BRIEF)
                for name, folder in (("private", private), ("public", self.repo))}
        say({"tool": tool, "title": test_planner_card.TITLE, "brief": test_planner_card.BRIEF,
             **{name: {"ref": refs[name], "folder": folder} for name, folder in (("private", private), ("public", self.repo))}})
        for _ in sys.stdin:
            say({"private": [[i["title"], i["description"]] for i in self.server.issues.values()], "public": self.made(),
                 "all": json.dumps([[b for _, _, b in self.server.calls if b is not None], self.board()])})


def say(d):
    print(json.dumps(d), flush=True)


if __name__ == "__main__":
    stage = Stage()
    stage.debug()
