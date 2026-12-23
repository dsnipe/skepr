"""The fast and full tiers (test/projects/support/tiers.py, test/projects/tools/run_parallel.py). Test infrastructure: no spec ids."""
import os
import re
import subprocess
import sys
import unittest

from projects.support import fixtures, tiers

TOOLS = os.path.join(fixtures.TESTS, "tools")
RUNNER = os.path.join(TOOLS, "run_parallel.py")


def runner(*args):
    return subprocess.run([sys.executable, RUNNER] + list(args), cwd=fixtures.TOP, capture_output=True, text=True, timeout=120)


class Marks(unittest.TestCase):
    def test_a_real_process_test_is_full_only_and_a_class_mark_is_inherited(self):
        @tiers.real_process("why real")
        class Base(unittest.TestCase):
            def test_a(self):
                pass

        class Sub(Base):
            pass

        class Plain(unittest.TestCase):
            @tiers.full_only("why full")
            def test_marked(self):
                pass

            def test_plain(self):
                pass
        self.assertEqual((tiers.why_real(Sub("test_a")), tiers.why_full_only(Sub("test_a"))), ("why real", "why real"))
        self.assertEqual((tiers.why_real(Plain("test_marked")), tiers.why_full_only(Plain("test_marked"))), (None, "why full"))
        self.assertIsNone(tiers.why_full_only(Plain("test_plain")))

    def test_a_mark_needs_a_reason(self):
        for mark in (tiers.full_only, tiers.real_process):
            for why in ("", "  ", None):
                with self.subTest(mark=mark.__name__, why=why), self.assertRaises(ValueError):
                    mark(why)


class Runner(unittest.TestCase):
    def test_the_fast_list_says_how_many_of_how_many_it_selected_and_why_the_rest_are_left_out(self):
        full, fast = runner("--list"), runner("--fast", "--list")
        self.assertEqual((full.returncode, fast.returncode), (0, 0), full.stderr + fast.stderr)
        total = int(re.match(r"tier full: selected (\d+) of \1\n", full.stdout).group(1))
        chosen, of, left = map(int, re.match(r"tier fast: selected (\d+) of (\d+) \((\d+) full-only left out\)\n",
                                             fast.stdout).groups())
        self.assertEqual((of, chosen + left), (total, total))
        reasons = fast.stdout.split("left out (full-only), tests per reason:\n")[1]
        self.assertEqual(sum(int(line.split()[0]) for line in reasons.splitlines()), left)

    def test_a_selection_that_is_all_full_only_is_refused_under_fast_not_passed_as_empty(self):
        done = runner("--fast", "projects.integration.test_adapter.AdapterTests")
        self.assertEqual(done.returncode, 2, done.stdout)
        self.assertIn("without --fast", done.stderr)

    def test_fast_and_real_exclude_each_other(self):
        self.assertEqual(runner("--fast", "--real", "--list").returncode, 2)

    def test_every_test_of_the_serial_lane_is_full_only(self):
        """A test that needs the idle machine of the serial lane has no place in the edit loop."""
        code = ("import sys; sys.path[:0] = [%r, %r]\n"
                "import run_parallel as r\n"
                "ids, broken, full_only = r.discover()\n"
                "print([t for t in ids if r.serial_key(t) and t not in full_only])\n"
                "print([k for k in r.SERIAL if not any(r.serial_key(t) == k for t in ids)])\n") % (TOOLS, fixtures.TOP)
        done = subprocess.run([sys.executable, "-c", code], cwd=fixtures.TOP, capture_output=True, text=True, timeout=120)
        self.assertEqual(done.stdout, "[]\n[]\n", done.stderr)


if __name__ == "__main__":
    unittest.main()
