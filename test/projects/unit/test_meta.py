import os
import subprocess
import sys
import unittest

from projects.support import fixtures


class TraceabilityTests(unittest.TestCase):
    def test_meta01_every_spec_requirement_is_covered_and_nothing_dangles(self):
        done = subprocess.run([sys.executable, os.path.join(fixtures.TESTS, "tools", "check_trace.py")],
                              capture_output=True, text=True)
        self.assertEqual(done.returncode, 0, done.stdout + done.stderr)
        self.assertIn(" 0 uncovered, 0 references to non-existent ids", done.stdout)


if __name__ == "__main__":
    unittest.main()
