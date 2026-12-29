"""HP-28 addition (Q-39): DOC-HOOK-PYTHON, which python3 a hook will run on (docs/projects/09b DOC-16)."""
import os
import stat
import sys
import tempfile
import unittest
from types import SimpleNamespace

from hp import doctor, doctorhooks
from projects.integration.test_doctor import DoctorCase


class Shims(unittest.TestCase):
    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self._tmp.cleanup)
        self.base = os.path.realpath(self._tmp.name)

    def shim(self, name, version):
        """A directory holding a python3 that says it is `version` (a 'x.y.z' string)."""
        directory = os.path.join(self.base, name)
        os.makedirs(directory)
        path = os.path.join(directory, "python3")
        with open(path, "w") as f:
            f.write("#!/bin/sh\necho %s\n" % version)
        os.chmod(path, 0o755)
        return directory

    def row(self, path, minimal=None):
        environ = {"PATH": path}
        if minimal is not None:
            environ["HP_MINIMAL_PATH"] = minimal
        return doctor.check_hook_python(SimpleNamespace(ctx=SimpleNamespace(environ=environ)))

    def test_t_hpy_01_a_new_python_is_info_with_path_and_version(self):                         # DOC-16
        new = self.shim("new", "3.15.2")
        row = self.row(new, minimal=new)
        self.assertEqual((row.code, row.level), ("DOC-HOOK-PYTHON", "INFO"), row)
        self.assertIn(os.path.join(new, "python3"), row.message)
        self.assertIn("3.15.2", row.message)
        self.assertNotIn("short PATH", row.message)

    def test_t_hpy_02_a_3_9_python_is_a_warning_naming_the_fix(self):                          # DOC-16
        old = self.shim("old", "3.9.6")
        row = self.row(old, minimal=old)
        self.assertEqual(row.level, "WARN", row)
        self.assertIn("3.9.6", row.message)
        self.assertIn("put a newer python3 first on PATH, e.g. /opt/homebrew/bin", row.message)

    @unittest.skipUnless(os.path.exists("/usr/bin/python3"), "no system python3")
    def test_t_hpy_03_the_system_python_goes_by_its_version_too(self):                           # DOC-16
        row = self.row("/usr/bin", minimal="/usr/bin")
        self.assertIn("/usr/bin/python3", row.message)
        old = tuple(int(x) for x in doctorhooks.python_version("/usr/bin/python3").split(".")[:2]) < (3, 10)
        self.assertEqual(row.level, "WARN" if old else "INFO", row)   # 3.9 on macOS; a new Ubuntu's own is 3.12
        self.assertEqual("the system python" in row.message, old, row)

    def test_t_hpy_04_no_python3_is_a_warning_and_says_hooks_do_nothing(self):                 # DOC-16
        row = self.row(os.path.join(self.base, "nowhere"), minimal=os.path.join(self.base, "nowhere"))
        self.assertEqual(row.level, "WARN", row)
        self.assertIn("no python3", row.message)
        self.assertIn("do nothing", row.message)
        self.assertIn("/opt/homebrew/bin", row.message)

    def test_t_hpy_05_a_short_path_python_that_differs_is_said_in_the_row(self):                # DOC-16
        new, old = self.shim("new", "3.15.2"), self.shim("old", "3.9.6")
        row = self.row(new, minimal=old)
        self.assertEqual(row.level, "INFO", row)               # the level follows the python the hook gets on the doctor's PATH
        self.assertIn("hooks started with a short PATH would run on", row.message)
        self.assertIn(os.path.join(old, "python3"), row.message)
        self.assertIn("3.9.6", row.message)

    def test_t_hpy_06_no_python_on_the_short_path_is_said_too(self):                            # DOC-16
        new = self.shim("new", "3.12.0")
        row = self.row(new, minimal=os.path.join(self.base, "nowhere"))
        self.assertIn("short PATH", row.message)
        self.assertIn("no python3", row.message)

    def test_t_hpy_07_the_version_query_that_hangs_or_fails_is_a_warning(self):                 # DOC-16
        directory = os.path.join(self.base, "bad")
        os.makedirs(directory)
        path = os.path.join(directory, "python3")
        with open(path, "w") as f:
            f.write("#!/bin/sh\nexit 3\n")
        os.chmod(path, 0o755)
        row = self.row(directory, minimal=directory)
        self.assertEqual(row.level, "WARN", row)
        self.assertIn("version", row.message)
        self.assertIn("/opt/homebrew/bin", row.message)


class InDoctor(DoctorCase):
    def test_t_hpy_10_the_row_is_in_the_table_and_hidden_by_the_quiet_doctor_when_info(self):   # DOC-16
        done, checks = self.doctor_json("--all", env=self.env(HP_MINIMAL_PATH=os.path.dirname(os.path.realpath(sys.executable))))
        self.assertIn("DOC-HOOK-PYTHON", checks)
        if checks["DOC-HOOK-PYTHON"]["level"] == "INFO":
            self.assertNotIn("DOC-HOOK-PYTHON", self.doctor(env=self.env(HP_MINIMAL_PATH=os.path.dirname(os.path.realpath(sys.executable)))).stdout)


if __name__ == "__main__":
    unittest.main()
