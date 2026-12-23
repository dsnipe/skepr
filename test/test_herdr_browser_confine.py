"""An agent's herdr-browser is confined on macOS (SF-68): agent-browser runs under sandbox-exec and reads and writes
files only in the task's folder, its Claude scratch folder and the browser's own profile. A compiled stand-in for
agent-browser tries the files, so the kernel is what answers. The person's own use is not confined."""
import home_guard  # noqa: F401  (first: every test on a throwaway home, never the real one)
import json
import os
import platform
import shutil
import subprocess
import tempfile
import threading
import time
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
HB = os.path.join(ROOT, "bin", "herdr-browser")

# `r:<path>` reads a file, `w:<path>` writes one; every argument and AGENT_BROWSER_CONFIG are printed.
STAND_IN = r'''
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <unistd.h>
int main(int argc, char **argv) {
  if (argc > 1 && !strcmp(argv[1], "--version")) { puts("agent-browser 0.41.1"); return 0; }
  if (argc > 1 && !strcmp(argv[1], "idle")) { sleep(60); return 0; }  // a running daemon
  for (int i = 1; i < argc; i++) {
    char *a = argv[i];
    if (!strncmp(a, "r:", 2) || !strncmp(a, "w:", 2)) {
      FILE *f = fopen(a + 2, a[0] == 'r' ? "r" : "w");
      printf("%c %s %s\n", a[0], f ? "ok" : "refused", a + 2);
      if (f) fclose(f);
    } else printf("arg %s\n", a);
  }
  const char *c = getenv("AGENT_BROWSER_CONFIG"), *d = getenv("AGENT_BROWSER_CDP");
  printf("config %s\ncdp %s\n", c ? c : "-", d ? d : "-");
  return 0;
}
'''


def can_sandbox():
    """sandbox-exec doesn't nest: inside another sandbox there's nothing to test with."""
    return platform.system() == "Darwin" and shutil.which("cc") and subprocess.run(
        ["/usr/bin/sandbox-exec", "-p", "(version 1)(allow default)", "/usr/bin/true"],
        capture_output=True).returncode == 0


@unittest.skipUnless(can_sandbox(), "needs macOS's sandbox-exec (not from inside a sandbox) and cc")
class Confined(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.build = tempfile.mkdtemp(prefix="shep-confine-bin-")
        src = os.path.join(cls.build, "ab.c")
        with open(src, "w") as f:
            f.write(STAND_IN)
        cls.bin = os.path.join(cls.build, "agent-browser")
        subprocess.run(["cc", "-o", cls.bin, src], check=True, capture_output=True)

    @classmethod
    def tearDownClass(cls):
        shutil.rmtree(cls.build, True)

    def setUp(self):
        self.home = os.path.realpath(tempfile.mkdtemp(prefix="shep-confine-"))
        self.addCleanup(shutil.rmtree, self.home, True)
        self.work = os.path.join(self.home, "work")
        self.tmp = os.path.join(self.home, "tmp")
        for d in (self.work, self.tmp, os.path.join(self.home, ".herdr", "tasks")):
            os.makedirs(d)
        self.hidden = self.file(os.path.join(self.home, ".hidden"))
        self.inside = self.file(os.path.join(self.work, "page.html"))
        mangled = "".join(c if c.isascii() and c.isalnum() else "-" for c in self.work)
        self.scratch = os.path.join(self.tmp, f"claude-{os.getuid()}", mangled)
        self.tasks(worktree=self.work)

    def file(self, path):
        with open(path, "w") as f:
            f.write("x")
        return path

    def tasks(self, folder=None, **task):
        with open(os.path.join(self.home, ".herdr", "tasks", "dev-shop.json"), "w") as f:
            json.dump({"folder": folder or self.work, "tasks": [{"id": 2, **task}]}, f)

    def run_it(self, *args, agent="dev-shop#2", **env):
        e = {"HOME": self.home, "PATH": "/usr/bin:/bin", "HERDR_BROWSER_BIN": self.bin, "CLAUDE_CODE_TMPDIR": self.tmp, **env}
        # (with no agent: a person's call, which names the task itself)
        if agent:
            e["HERDR_BROWSER_TASK"] = agent
        else:
            args = ("--task", "dev-shop#2", *args)
        return subprocess.run(["sh", HB, *args], env=e, cwd=self.work, capture_output=True, text=True, timeout=60)

    def said(self, *args, **kw):
        p = self.run_it(*args, **kw)
        self.assertEqual(p.returncode, 0, p.stderr)
        return p.stdout.splitlines()

    def test_the_folder_and_the_scratch_folder_only(self):
        kept = os.path.join(self.scratch, "shot.png")
        out = os.path.join(self.home, "out.png")
        said = self.said("x", f"r:{self.inside}", f"r:{self.hidden}", f"w:{self.work}/a.png", f"w:{kept}", f"w:{out}")
        for line in (f"r ok {self.inside}", f"r refused {self.hidden}", f"w ok {self.work}/a.png", f"w ok {kept}",
                     f"w refused {out}"):
            self.assertIn(line, said)

    def test_a_link_in_the_folder_reaches_no_further(self):
        link = os.path.join(self.work, "link")
        os.symlink(self.hidden, link)
        self.assertIn(f"r refused {link}", self.said("x", f"r:{link}"))

    def test_a_folder_holding_the_home_grants_nothing(self):
        self.tasks(folder=self.home)
        p = self.run_it("x", f"r:{self.hidden}", f"r:{self.inside}")
        self.assertIn(f"r refused {self.hidden}", p.stdout)
        self.assertIn(f"r refused {self.inside}", p.stdout)
        self.assertIn("folder couldn't be found", p.stderr)

    def test_the_worktree_not_the_lists_folder(self):
        other = os.path.join(self.home, "project")
        os.makedirs(other)
        kept = self.file(os.path.join(other, "a"))
        self.tasks(folder=other, worktree=self.work)
        said = self.said("x", f"r:{self.inside}", f"r:{kept}")
        self.assertIn(f"r ok {self.inside}", said)
        self.assertIn(f"r refused {kept}", said)

    def test_a_worktree_turned_into_a_link_grants_nothing(self):
        link = os.path.join(self.home, "wt")
        os.symlink(self.work, link)
        self.tasks(worktree=link)
        self.assertIn(f"r refused {self.inside}", self.run_it("x", f"r:{self.inside}").stdout)

    def test_it_never_writes_what_the_agents_sandbox_protects(self):
        names = (".claude/settings.local.json", ".CLAUDE/x", ".git/config", ".codex/config.toml", ".agents/x", ".mcp.json",
                 "sub/.claude/settings.json")
        for n in names:
            os.makedirs(os.path.dirname(os.path.join(self.work, n)), exist_ok=True)
        said = self.said("x", *[f"w:{self.work}/{n}" for n in names], f"w:{self.work}/.gitignore")
        for n in names:
            self.assertIn(f"w refused {self.work}/{n}", said)
        self.assertIn(f"w ok {self.work}/.gitignore", said)

    def test_temporary_folders_outside_the_old_four_are_refused(self):
        fd, path = tempfile.mkstemp(dir="/private/var/tmp", prefix="shep-confine-")
        os.close(fd)
        self.addCleanup(os.remove, path)
        self.assertIn(f"r refused {path}", self.said("x", f"r:{path}", "r:/private/etc/hosts"))

    def test_a_helper_known_by_its_terminals_label_is_confined(self):
        fake = os.path.join(self.home, "fake")
        os.makedirs(fake)
        with open(os.path.join(fake, "hc"), "w") as f:
            f.write('#!/bin/sh\necho \'{"labels":{"herdr.task":"dev-shop#2"}}\'\n')
        os.chmod(os.path.join(fake, "hc"), 0o755)
        env = {"HC_TERMINAL_ID": "t1", "PATH": f"{fake}:/usr/bin:/bin"}
        # the person's arguments (--task), but no HERDR_BROWSER_TASK
        said = self.said("x", f"r:{self.hidden}", agent=None, **env)
        self.assertIn(f"r refused {self.hidden}", said)

    def test_name_tells_the_folders_and_runs_nothing(self):
        p = self.run_it("--name")
        self.assertEqual(json.loads(p.stdout)["files"], [self.work, self.scratch])
        self.assertNotIn("files", json.loads(self.run_it("--name", agent=None).stdout))

    def daemon(self, *wrap):
        p = subprocess.Popen([*wrap, self.bin, "idle"])
        self.addCleanup(p.kill)
        os.makedirs(os.path.join(self.home, ".agent-browser"), exist_ok=True)
        with open(os.path.join(self.home, ".agent-browser", "herdr-dev-shop-2.pid"), "w") as f:
            f.write(str(p.pid))
        time.sleep(0.5)
        return p

    def test_a_browser_running_unconfined_is_closed_first(self):
        d = self.daemon()
        t = threading.Thread(target=d.wait)  # reaped as it ends, as a real daemon (init's child) is
        t.start()
        p = self.run_it("get", "url")
        t.join(10)
        self.assertEqual(p.returncode, 0, p.stderr)
        self.assertIsNotNone(d.returncode)
        self.assertIn("open outside your sandbox", p.stderr)

    def test_a_confined_one_stays(self):
        d = self.daemon("/usr/bin/sandbox-exec", "-p", "(version 1)(allow default)")
        p = self.run_it("get", "url")
        self.assertEqual(p.returncode, 0, p.stderr)
        self.assertIsNone(d.poll())

    def test_task_output_in_the_scratch_folder_is_not_written(self):
        tasks = os.path.join(self.scratch, "session", "tasks")
        os.makedirs(tasks)
        for base in (self.tmp, os.path.join(self.tmp, f"claude-{os.getuid()}")):  # the variable's two forms
            said = self.said("x", f"w:{tasks}/a.output", f"w:{self.scratch}/session/a.png", CLAUDE_CODE_TMPDIR=base)
            self.assertIn(f"w refused {tasks}/a.output", said)
            self.assertIn(f"w ok {self.scratch}/session/a.png", said)

    def test_its_own_chrome_args_keep_no_sandbox(self):
        self.assertIn("arg --no-sandbox,--x", self.said("--args", "--x", "get", "url"))
        self.assertIn("arg --args=--no-sandbox,--x", self.said("--args=--x", "get", "url"))
        self.assertIn("arg --x", self.said("--args", "--x", "get", "url", agent=None))

    def test_the_persons_own_use_is_not_confined(self):
        self.assertIn(f"r ok {self.hidden}", self.said("x", f"r:{self.hidden}", agent=None))

    def test_its_settings_are_herdr_browsers(self):
        said = self.said("get", "url", AGENT_BROWSER_CDP="9222", AGENT_BROWSER_CONFIG="/x.json")
        self.assertIn("cdp -", said)
        self.assertIn(f"config {self.home}/.herdr/browser/dev-shop-2.config.json", said)

    def test_what_would_reach_another_browser_is_refused(self):
        for args in (("connect", "9222"), ("--json", "connect", "9222"), ("--session-x", "y", "connect", "9222"),
                     ("batch", "get url"), ("chat", "hi"), ("mcp",), ("dashboard",), ("--config", "x.json", "get", "url"),
                     ("-p", "ios", "get", "url"), ("--cdp", "9222", "get", "url"), ("--task", "dev-shop#3", "get", "url")):
            p = self.run_it(*args)
            self.assertEqual(p.returncode, 2, args)
            self.assertNotIn("arg ", p.stdout, args)

    def test_a_selector_or_text_with_those_words_is_fine(self):
        self.assertIn("arg connect", self.said("fill", "@e1", "connect"))


class PlantedModules(unittest.TestCase):
    """herdr-browser runs outside the agent's sandbox: its python must not load a module from the agent's folder."""

    def test_a_module_in_the_folder_is_not_run(self):
        home = tempfile.mkdtemp(prefix="shep-planted-")
        self.addCleanup(shutil.rmtree, home, True)
        ran = os.path.join(home, "ran")
        for name in ("socket", "json"):
            with open(os.path.join(home, name + ".py"), "w") as f:
                f.write(f"open({ran!r}, 'w').close()\n")
        ab = os.path.join(home, "agent-browser")
        with open(ab, "w") as f:
            f.write('#!/bin/sh\n[ "$1" = --version ] && echo "agent-browser 0.41.1"\nexit 0\n')
        os.chmod(ab, 0o755)
        env = {"HOME": home, "PATH": os.environ["PATH"], "HERDR_BROWSER_BIN": ab}
        for args in (("--task", "dev-shop#2", "open", "http://127.0.0.1:1"), ("--status",)):
            subprocess.run(["sh", HB, *args], env=env, cwd=home, capture_output=True, timeout=60)
        self.assertFalse(os.path.exists(ran))


if __name__ == "__main__":
    unittest.main()
