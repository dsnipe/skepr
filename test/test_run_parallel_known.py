"""run_parallel.py --known (test/projects/tools): a unit is forgiven only when every failure of it is listed."""
import home_guard  # noqa: F401  (first: every test on a throwaway home, never the real one)
import contextlib
import importlib.util
import io
import os
import sys
import unittest
from unittest import mock

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
spec = importlib.util.spec_from_file_location("run_parallel", os.path.join(ROOT, "test", "projects", "tools", "run_parallel.py"))
run_parallel = importlib.util.module_from_spec(spec)
spec.loader.exec_module(run_parallel)


def unit(out, ran=2):
    return {"out": out, "ran": ran, "selected": 2, "code": 1}


class Known(unittest.TestCase):
    OLD = "FAIL: test_a (projects.unit.test_x.C)\nRan 2 tests in 0.1s\n\nFAILED (failures=1)\n"        # 3.9, 3.10
    NEW = "ERROR: test_a (projects.unit.test_x.C.test_a)\nRan 2 tests in 0.1s\n\nFAILED (errors=1)\n"  # 3.11+
    ID = "projects.unit.test_x.C.test_a"

    def test_both_report_forms_name_the_test(self):
        for out in (self.OLD, self.NEW):
            self.assertEqual(run_parallel.failed_tests(out), {self.ID})
            self.assertTrue(run_parallel.only_known(unit(out), {self.ID}))

    def test_anything_else_stays_a_failure(self):
        self.assertFalse(run_parallel.only_known(unit(self.NEW), {"projects.unit.test_x.C.test_b"}))
        two = self.NEW.replace("errors=1", "errors=2") + "ERROR: setUpClass (projects.unit.test_x.D)\n"
        self.assertFalse(run_parallel.only_known(unit(two), {self.ID}))
        self.assertFalse(run_parallel.only_known(unit(self.NEW, ran=1), {self.ID}))       # tests that never ran
        self.assertFalse(run_parallel.only_known(unit("Segmentation fault\n", ran=0), {self.ID}))


class Broken(unittest.TestCase):
    def test_a_module_that_does_not_import_says_why(self):
        # it gets no unit, so nothing else prints its traceback: a red CI job would only name it
        def discover(errors):
            errors.append("Failed to import test module: test_x\nModuleNotFoundError: No module named 'why_mark'\n")
            return [], ["test_x"], {}
        out = io.StringIO()
        with mock.patch.object(run_parallel, "discover", discover), mock.patch.object(run_parallel.os, "chdir"), \
                mock.patch.object(run_parallel.sys, "path", list(sys.path)), contextlib.redirect_stdout(out):
            self.assertEqual(run_parallel.main([]), 1)
        self.assertIn("why_mark", out.getvalue())

    def test_discovery_hands_back_why(self):
        errors = []
        loader = mock.Mock(errors=["why_mark"])
        loader.discover.return_value = unittest.TestSuite()
        with mock.patch.object(run_parallel.unittest, "TestLoader", return_value=loader), \
                mock.patch.dict(sys.modules, {"projects": mock.Mock(), "projects.support": mock.Mock()}):
            run_parallel.discover(errors)
        self.assertEqual(errors, ["why_mark"])


if __name__ == "__main__":
    unittest.main()
