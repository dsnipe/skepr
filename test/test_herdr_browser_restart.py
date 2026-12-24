"""herdr-browser starts again after a failed start or an idle close (GitHub #1): a background process that can't write
the profile (started inside a sandbox) is stopped, a dead Chrome's lock is cleared, a live one is never touched, and a
failure says why."""
import home_guard  # noqa: F401  (first: every test on a throwaway home, never the real one)
import os
import platform
import shutil
import signal
import subprocess
import sys
import tempfile
import time
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
HB = os.path.join(ROOT, "bin", "herdr-browser")
SESSION = "herdr-dev-shop-2"

# Logs what it's asked; fails the way the file `fail` says.
FAKE = r'''#!/bin/sh
[ "$1" = --version ] && { echo "agent-browser 0.41.1"; exit 0; }
echo "$*" >> "%(log)s"
if [ -f "%(fail)s" ]; then cat "%(fail)s" >&2; exit 1; fi
echo ran
'''
LOCKED = ("Chrome exited early (exit code: 21) without writing DevToolsActivePort\n"
          "Failed to create SingletonLock: Operation not permitted (1)\n")


def alive(pid):
    try:
        os.kill(pid, 0)
        return True
    except OSError:
        return False


def can_sandbox():
    return platform.system() == "Darwin" and subprocess.run(
        ["/usr/bin/sandbox-exec", "-p", "(version 1)(allow default)", "/usr/bin/true"],
        capture_output=True).returncode == 0


class Restart(unittest.TestCase):
    def setUp(self):
        self.home = os.path.realpath(tempfile.mkdtemp(prefix="shep-browser-restart-"))
        self.addCleanup(shutil.rmtree, self.home, True)
        self.profile = os.path.join(self.home, ".herdr", "browser", "dev-shop-2")
        self.socks = os.path.join(self.home, ".agent-browser")
        os.makedirs(self.profile)
        os.makedirs(self.socks)
        self.log = os.path.join(self.home, "ab.log")
        self.fail_file = os.path.join(self.home, "fail")
        self.bin = os.path.join(self.home, "agent-browser")
        with open(self.bin, "w") as f:
            f.write(FAKE % {"log": self.log, "fail": self.fail_file})
        os.chmod(self.bin, 0o755)
        self.pids = []
        self.addCleanup(lambda: [os.kill(p, signal.SIGKILL) for p in self.pids if alive(p)])

    def run_it(self, *args, path=None, **more):
        env = {"HOME": self.home, "PATH": path or os.environ["PATH"], "HERDR_BROWSER_BIN": self.bin, **more}
        p = subprocess.run(["sh", HB, "--task", "dev-shop#2", *args], env=env, cwd=self.home,
                           capture_output=True, text=True, timeout=60)
        self.assertNotIn("not found", p.stderr)  # the script's own mistake, which it would carry on past
        return p

    def ran(self):
        try:
            with open(self.log) as f:
                return f.read()
        except OSError:
            return ""

    def process(self, argument, sandbox=None, sock=None):
        """A process that isn't this one's child (so it's gone once killed), with `argument` in its command line,
        holding the unix socket `sock` of the daemons' folder when given."""
        code = "import time; time.sleep(60)"
        if sock:  # by its short name, from its folder: a socket's path has a small limit
            code = f"import os,socket,time; os.chdir({self.socks!r}); s = socket.socket(socket.AF_UNIX); s.bind({sock!r}); time.sleep(60)"
        before = ["/usr/bin/sandbox-exec", "-p", sandbox] if sandbox else []
        out = subprocess.run(["sh", "-c", '"$@" >/dev/null 2>&1 & echo $!', "sh", *before, sys.executable, "-c", code, argument],
                             capture_output=True, text=True, check=True).stdout
        pid = int(out)
        self.pids.append(pid)
        time.sleep(0.5)
        return pid

    def daemon(self, sandbox=None, session=SESSION):
        pid = self.process("agent-browser-daemon", sandbox, sock=session + ".sock")
        with open(os.path.join(self.socks, SESSION + ".pid"), "w") as f:
            f.write(str(pid))
        return pid

    def dead_pid(self):
        p = subprocess.Popen(["true"])
        p.wait()
        return p.pid

    def lock(self, pid):
        for name, target in (("SingletonLock", f"vm-demo-{pid}"), ("SingletonCookie", "1"), ("SingletonSocket", "/nowhere")):
            os.symlink(target, os.path.join(self.profile, name))

    def locked(self):
        return os.path.islink(os.path.join(self.profile, "SingletonLock"))

    def test_a_dead_chromes_lock_is_cleared(self):
        self.lock(self.dead_pid())
        p = self.run_it("open", "about:blank")
        self.assertEqual(p.returncode, 0, p.stderr)
        self.assertEqual([n for n in os.listdir(self.profile) if n.startswith("Singleton")], [])

    def test_a_live_chromes_lock_is_never_touched(self):
        self.lock(self.process("chrome"))
        self.assertEqual(self.run_it("open", "about:blank").returncode, 0)
        self.assertTrue(self.locked())

    def test_a_chrome_on_the_profile_keeps_the_lock_whatever_its_number_says(self):
        self.lock(self.dead_pid())
        self.process(f"--user-data-dir={self.profile}")
        self.assertEqual(self.run_it("open", "about:blank").returncode, 0)
        self.assertTrue(self.locked())

    def test_a_chrome_on_another_profile_does_not_keep_it(self):
        self.lock(self.dead_pid())
        self.process(f"--user-data-dir={self.profile}7")
        self.assertEqual(self.run_it("open", "about:blank").returncode, 0)
        self.assertFalse(self.locked())

    def test_a_lock_stays_when_the_processes_cant_be_listed(self):
        self.lock(self.dead_pid())
        shim = os.path.join(self.home, "shim")
        os.makedirs(shim)
        with open(os.path.join(shim, "ps"), "w") as f:
            f.write("#!/bin/sh\nexit 1\n")
        os.chmod(os.path.join(shim, "ps"), 0o755)
        self.run_it("open", "about:blank", path=shim + os.pathsep + os.environ["PATH"])
        self.assertTrue(self.locked())

    @unittest.skipUnless(shutil.which("lsof") or os.path.exists("/usr/sbin/lsof"), "needs lsof")
    def test_another_sessions_process_under_a_reused_number_is_left(self):
        with open(self.fail_file, "w") as f:
            f.write(LOCKED)
        other = self.daemon(session="herdr-dev-shop-22")
        p = self.run_it("open", "about:blank")
        self.assertTrue(alive(other))
        self.assertNotIn("was stopped", p.stderr)

    def test_a_lock_stays_inside_a_bubblewrap_sandbox(self):
        self.lock(self.dead_pid())
        comm = os.path.join(self.home, "comm")
        with open(comm, "w") as f:
            f.write("bwrap\n")
        self.run_it("open", "about:blank", HERDR_BROWSER_PID1_COMM=comm)
        self.assertTrue(self.locked())

    def test_an_lsof_that_cant_say_still_lets_the_stuck_process_be_stopped(self):
        shim = os.path.join(self.home, "shim")
        os.makedirs(shim)
        with open(os.path.join(shim, "lsof"), "w") as f:  # BusyBox's rows, whatever it's asked
            f.write("#!/bin/sh\nprintf '1\\t/bin/busybox\\t/dev/null\\n'\n")
        os.chmod(os.path.join(shim, "lsof"), 0o755)
        with open(self.fail_file, "w") as f:
            f.write(LOCKED)
        stuck = self.daemon()
        self.run_it("open", "about:blank", path=shim + os.pathsep + os.environ["PATH"])
        self.assertFalse(alive(stuck))

    def test_a_close_that_leaves_a_chrome_says_so(self):
        with open(self.fail_file, "w") as f:
            f.write(LOCKED)
        stuck = self.daemon()
        chrome = self.process(f"--user-data-dir={self.profile}")
        p = self.run_it("close")
        self.assertEqual(p.returncode, 1)
        self.assertIn("a Chrome is still running", p.stderr)
        self.assertFalse(alive(stuck))
        self.assertTrue(alive(chrome))

    def test_a_lock_that_cant_be_removed_is_said(self):
        self.lock(self.dead_pid())
        shim = os.path.join(self.home, "shim")
        os.makedirs(shim)
        with open(os.path.join(shim, "rm"), "w") as f:
            f.write('#!/bin/sh\ncase "$*" in *SingletonLock*) echo "rm: not permitted" >&2; exit 1 ;; esac\nexec /bin/rm "$@"\n')
        os.chmod(os.path.join(shim, "rm"), 0o755)
        p = self.run_it("open", "about:blank", path=shim + os.pathsep + os.environ["PATH"])
        self.assertEqual(p.returncode, 1)
        self.assertIn("can't be removed (rm: not permitted)", p.stderr)
        self.assertEqual(self.ran(), "")

    @unittest.skipIf(os.getuid() == 0, "root writes anywhere")
    def test_a_profile_this_command_cant_write_starts_no_browser(self):
        os.chmod(self.profile, 0o500)
        self.addCleanup(os.chmod, self.profile, 0o700)
        p = self.run_it("open", "about:blank")
        self.assertEqual(p.returncode, 1)
        self.assertIn("run herdr-browser as a plain command", p.stderr)
        self.assertEqual(self.ran(), "")

    @unittest.skipUnless(can_sandbox(), "needs macOS's sandbox-exec (not from inside a sandbox)")
    def test_open_after_a_failed_idle_close_starts_a_fresh_browser(self):
        deny = f'(version 1)(allow default)(deny file-write* (subpath "{self.profile}"))'
        stuck = self.daemon(deny)
        p = self.run_it("open", "about:blank")
        self.assertEqual(p.returncode, 0, p.stderr)
        self.assertIn("can't write its profile", p.stderr)
        self.assertFalse(alive(stuck))
        self.assertIn("open about:blank", self.ran())

    @unittest.skipUnless(can_sandbox(), "needs macOS's sandbox-exec (not from inside a sandbox)")
    def test_a_browser_that_can_write_its_profile_is_left_running(self):
        ok = self.daemon("(version 1)(allow default)")
        self.assertEqual(self.run_it("open", "about:blank").returncode, 0)
        self.assertTrue(alive(ok))

    def test_a_lock_failure_stops_the_background_process_and_says_why(self):
        with open(self.fail_file, "w") as f:
            f.write(LOCKED)
        stuck = self.daemon()
        p = self.run_it("open", "about:blank")
        self.assertEqual(p.returncode, 1)
        self.assertIn("couldn't lock this task's profile", p.stderr)
        self.assertFalse(alive(stuck))
        self.assertEqual(self.ran().count("open"), 1)  # no retry loop

    def test_a_lock_failure_beside_a_live_chrome_stops_nothing(self):
        with open(self.fail_file, "w") as f:
            f.write(LOCKED)
        running = self.daemon()
        chrome = self.process(f"--user-data-dir={self.profile}")
        p = self.run_it("open", "about:blank")
        self.assertIn("already running on this task's profile", p.stderr)
        self.assertTrue(alive(running))
        self.assertTrue(alive(chrome))

    def test_close_ends_a_background_process_whose_browser_never_started(self):
        with open(self.fail_file, "w") as f:
            f.write(LOCKED)
        stuck = self.daemon()
        p = self.run_it("close")
        self.assertEqual(p.returncode, 0, p.stderr)
        self.assertFalse(alive(stuck))
        self.assertFalse(os.path.exists(os.path.join(self.socks, SESSION + ".pid")))


if __name__ == "__main__":
    unittest.main()
