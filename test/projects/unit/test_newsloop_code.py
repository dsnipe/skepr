"""NEWS-36: the news loop follows its code (docs/projects/09a section 6.4).

The logic of newsloop.CodeWatch / run_loop without processes: what the signature covers, and when the loop starts itself again.
The same thing as a real process is in test/projects/integration/test_newsloop_reexec.py. Test style as test_zipapp_swap and the
scheduler's re-exec (herdr_task.scheduler.script_hash): a hash of the code, taken at the start, compared after a sleep.
"""
import os
import tempfile
import threading
import unittest

from hp import newsloop


class Tree(unittest.TestCase):
    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self._tmp.cleanup)
        self.root = os.path.realpath(self._tmp.name)
        self.write("bin/hp", "main\n")
        self.write("lib/hp/a.py", "A = 1\n")
        self.write("lib/hp/cli.py", "main = 1\n")
        self.write("lib/hp/sub/b.py", "B = 1\n")

    def write(self, rel, text):
        path = os.path.join(self.root, rel)
        os.makedirs(os.path.dirname(path), exist_ok=True)
        with open(path, "w") as f:
            f.write(text)

    def signature(self):
        return newsloop.code_signature(self.root)


class Signature(Tree):
    def test_t_nl_01_it_covers_bin_hp_and_every_py_under_lib_hp(self):                 # NEWS-36
        first = self.signature()
        self.assertEqual(first, self.signature())
        for rel, text in (("bin/hp", "main2\n"), ("lib/hp/a.py", "A = 2\n"), ("lib/hp/sub/b.py", "B = 2\n")):
            before = self.signature()
            self.write(rel, text)
            self.assertNotEqual(self.signature(), before, rel)

    def test_t_nl_02_it_ignores_what_the_loop_does_not_import(self):                    # NEWS-36
        before = self.signature()
        self.write("lib/hp/__pycache__/a.cpython-39.pyc", "x")
        self.write("lib/hp/sub/__pycache__/b.pyc", "x")
        self.write("lib/hp/notes.txt", "x")
        self.write("prompts/role.md", "x")
        self.write("main.js", "x")
        self.assertEqual(self.signature(), before)

    def test_t_nl_03_a_new_or_removed_module_and_a_rename_count(self):                  # NEWS-36
        before = self.signature()
        self.write("lib/hp/c.py", "C = 1\n")
        added = self.signature()
        self.assertNotEqual(added, before)
        os.rename(os.path.join(self.root, "lib/hp/c.py"), os.path.join(self.root, "lib/hp/d.py"))
        self.assertNotEqual(self.signature(), added)
        os.remove(os.path.join(self.root, "lib/hp/d.py"))
        self.assertEqual(self.signature(), before)

    def test_t_nl_04_it_does_not_look_at_mtimes(self):                                  # NEWS-36
        before = self.signature()
        os.utime(os.path.join(self.root, "lib/hp/a.py"), (1, 1))
        self.assertEqual(self.signature(), before)


class Loop(Tree):
    def run_ticks(self, ticks, on_tick=None, reexec_raises=None, signature=None):
        """Run run_loop for `ticks` ticks; `on_tick(n)` runs inside tick n (the files change between two sleeps)."""
        stop, logs, execs, count = threading.Event(), [], [], []
        sig = signature or self.signature

        def step():
            count.append(1)
            if on_tick:
                on_tick(len(count))
            if len(count) >= ticks:
                stop.set()
            return 0.05

        def reexec():
            execs.append(len(count))
            if reexec_raises:
                raise reexec_raises
            watch.started = sig()           # what the new process does: it reads its own signature at its start

        watch = newsloop.CodeWatch(signature=sig, reexec=reexec, settle_s=0, sleep=lambda s: None)
        newsloop.run_loop(step, stop, logs.append, watch=watch, watch_every_s=0.01)
        return execs, logs, len(count)

    def test_t_nl_10_nothing_changed_nothing_restarts(self):                            # NEWS-36
        execs, logs, ticks = self.run_ticks(4)
        self.assertEqual((execs, ticks), ([], 4))
        self.assertEqual(logs, [])

    def test_t_nl_11_a_change_restarts_once_and_not_in_a_storm(self):                   # NEWS-36
        execs, logs, ticks = self.run_ticks(5, on_tick=lambda n: self.write("lib/hp/a.py", "A = 2\n") if n == 1 else None)
        self.assertEqual(len(execs), 1)          # several watch periods followed the change; one start on the new code
        self.assertEqual(execs[0], 1)            # between tick 1 and tick 2, never inside a tick
        self.assertEqual([m for m in logs if "code changed" in m].__len__(), 1)

    def test_t_nl_12_a_second_change_restarts_again(self):                              # NEWS-36
        def edit(n):
            if n in (1, 3):
                self.write("lib/hp/a.py", "A = %d\n" % (n + 10))
        execs, _, _ = self.run_ticks(5, on_tick=edit)
        self.assertEqual(execs, [1, 3])

    def test_t_nl_13_a_change_that_is_still_moving_is_not_run(self):                    # NEWS-36
        n = []
        execs, _, _ = self.run_ticks(3, signature=lambda: "sig%d" % len(n) if n.append(1) is None else "")      # differs on every read
        self.assertEqual(execs, [])

    def test_t_nl_14_a_failed_exec_keeps_the_old_loop_and_does_not_retry_in_a_storm(self):   # NEWS-36
        execs, logs, ticks = self.run_ticks(5, on_tick=lambda n: self.write("lib/hp/a.py", "A = 2\n") if n == 1 else None,
                                            reexec_raises=OSError("no such file"))
        self.assertEqual((len(execs), ticks), (1, 5))
        self.assertTrue([m for m in logs if "cannot start again" in m], logs)

    def test_t_nl_15_a_loop_that_is_told_to_stop_does_not_restart(self):                # NEWS-36
        stop, execs = threading.Event(), []
        watch = newsloop.CodeWatch(signature=self.signature, reexec=lambda: execs.append(1), settle_s=0, sleep=lambda s: None)

        def step():
            self.write("lib/hp/a.py", "A = 3\n")
            stop.set()
            return 5

        newsloop.run_loop(step, stop, lambda m: None, watch=watch, watch_every_s=0.01)
        self.assertEqual(execs, [])

    def test_t_nl_17_a_stop_during_the_settle_wait_wins(self):                           # NEWS-36
        stop, execs = threading.Event(), []
        watch = newsloop.CodeWatch(signature=self.signature, reexec=lambda: execs.append(1), settle_s=0, sleep=lambda s: stop.set())
        self.write("lib/hp/a.py", "A = 5\n")
        newsloop.run_loop(lambda: 5, stop, lambda m: None, watch=watch, watch_every_s=0.01)
        self.assertEqual(execs, [])

    def test_t_nl_18_code_that_is_missing_is_never_run(self):                           # NEWS-36
        execs, _, _ = self.run_ticks(4, on_tick=lambda n: os.remove(os.path.join(self.root, "lib/hp/cli.py")) if n == 1 else None)
        self.assertEqual(execs, [])
        self.write("lib/hp/cli.py", "x = 1\n")
        self.write("bin/hp", "main\n")
        self.assertIsNotNone(self.signature())
        os.remove(os.path.join(self.root, "bin/hp"))
        self.assertIsNone(self.signature())

    def test_t_nl_16_a_loop_without_a_watch_sleeps_as_before(self):                     # NEWS-11
        stop, count = threading.Event(), []

        def step():
            count.append(1)
            if len(count) == 3:
                stop.set()
            return 0.01

        newsloop.run_loop(step, stop, lambda m: None)
        self.assertEqual(len(count), 3)


if __name__ == "__main__":
    unittest.main()
