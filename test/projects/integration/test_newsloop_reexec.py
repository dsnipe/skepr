"""NEWS-36 and the bytecode rule with a real `hp news --loop` process.

The loop runs from a COPY of the mod folder in a temporary directory, with the fake hc: no real loop is started, no real home is
touched. The copy's code is changed while the loop runs. HP_LOOP_WATCH_S makes the loop look every 0.1 s instead of every 15 s.
"""
import json
import os
import shutil
import signal
import subprocess
import sys
import time

from projects.support import fixtures
from projects.support.sandbox import SandboxTestCase
from projects.support.tiers import real_process

LIST_ALL = "herdr-task list --all"


@real_process("a real `news --loop` process that starts itself again (os.execv)")
class LoopReexec(SandboxTestCase):
    def setUp(self):
        super().setUp()
        self.mod = os.path.join(self._tmp.name, "mod")
        shutil.copytree(fixtures.MOD, self.mod, ignore=shutil.ignore_patterns("__pycache__", "*.pyc", "node_modules"))
        self.put_projects("star")
        self.scenario(data={"task_list_all": fixtures.task_listing("base")})
        self.mark = os.path.join(self._tmp.name, "mark")
        self.procs = []

    def start(self):
        env = self.env(HP_LOOP_WATCH_S="0.1", HP_TEST_MARK=self.mark, HOME=self.home)      # HOME: test/home_guard.py wants one
        proc = subprocess.Popen([sys.executable, os.path.join(self.mod, "bin", "hp"), "news", "--loop"], env=env,
                                stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
        self.procs.append(proc)
        self.addCleanup(lambda: (proc.poll() is None and proc.kill(), proc.wait(), proc.stdout.close(), proc.stderr.close()))
        return proc

    def wait_until(self, what, ok, timeout=20):
        end = time.time() + timeout
        while time.time() < end:
            if ok():
                return
            time.sleep(0.05)
        self.fail("never happened: " + what)

    def ticks(self):
        return len([c for c in self.calls() if c.startswith(LIST_ALL)])

    def log_text(self):
        try:
            with open(os.path.join(self.data, "log", "hp.log"), encoding="utf-8") as f:
                return f.read()
        except OSError:
            return ""

    def marks(self):
        try:
            with open(self.mark) as f:
                return f.read().split()
        except OSError:
            return []

    def beat_pid(self):
        with open(os.path.join(self.news_dir, "heartbeat"), encoding="utf-8") as f:
            return json.load(f)["pid"]

    def stop(self, proc):
        proc.send_signal(signal.SIGTERM)
        proc.communicate(timeout=15)
        return proc.returncode

    def test_t_nl_20_changed_code_restarts_the_loop_once_in_the_same_process(self):      # NEWS-36
        proc = self.start()
        self.wait_until("the first tick", lambda: self.ticks() == 1 and os.path.exists(os.path.join(self.news_dir, "heartbeat")))
        self.assertEqual(self.marks(), [])
        with open(os.path.join(self.mod, "lib", "hp", "__init__.py"), "a") as f:      # the new code: it writes its pid when it is imported
            f.write("\nimport os as _os\nif _os.environ.get('HP_TEST_MARK'):\n"
                    "    open(_os.environ['HP_TEST_MARK'], 'a').write('%d\\n' % _os.getpid())\n")
        self.wait_until("the new code to run", lambda: self.marks())
        self.wait_until("the first tick of the new code", lambda: self.ticks() == 2)
        time.sleep(1.5)                                  # fifteen looks at the code: no second start, no storm
        self.assertEqual(self.marks(), [str(proc.pid)])      # one start, the same process (os.execv keeps the pid)
        self.assertEqual(self.ticks(), 2)
        self.assertIsNone(proc.poll())
        self.assertEqual(self.beat_pid(), proc.pid)
        self.assertEqual(self.log_text().count("its code changed"), 1, self.log_text())
        self.assertEqual(self.stop(proc), 0)             # and it is still the loop that obeys SIGTERM

    def test_t_nl_21_unchanged_code_never_restarts(self):                                 # NEWS-36
        proc = self.start()
        self.wait_until("the first tick", lambda: self.ticks() == 1)
        time.sleep(1.0)
        self.assertEqual((self.ticks(), self.marks()), (1, []))
        self.assertNotIn("its code changed", self.log_text())
        self.assertEqual(self.stop(proc), 0)

    def test_t_nl_22_a_loop_holds_no_lock_and_starts_no_terminal_when_it_restarts(self):    # NEWS-36
        proc = self.start()
        self.wait_until("the first tick", lambda: self.ticks() == 1)
        with open(os.path.join(self.mod, "lib", "hp", "__init__.py"), "a") as f:
            f.write("\n# changed\n")
        self.wait_until("the restart", lambda: self.ticks() == 2)
        self.assertEqual([c for c in self.calls() if c.startswith(("hc run", "hc kill"))], [])      # the label and the terminal are the process's own
        os.makedirs(self.news_dir, exist_ok=True)
        import fcntl
        with open(os.path.join(self.news_dir, "ensure.lock"), "a") as lock:      # `--ensure` can take its lock at any time
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        self.assertEqual(self.stop(proc), 0)
