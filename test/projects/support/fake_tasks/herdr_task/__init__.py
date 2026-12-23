"""A stand-in for Shepherdr's `herdr_task` package, for hp's tests (M5.5): hp imports herdr_task instead of running `herdr-task`, so the tests put
this folder first on the import path (PYTHONPATH, which SandboxTestCase.env sets) and the calls hp makes are answered from the scenario file.

Only the three modules hp's news loop, `hp status`, `hp doctor` and the nudge call are replaced (machines, commands, news); the rest of the
package is the real one (`directory`, the hooks' reader, comes from the checkout's mods/tasks/bin/herdr_task through the extended __path__), so
a hook still reads the reach map for real. A test of the real functions does not use this folder: it sets PYTHONPATH to "" (see
test/projects/integration/test_shepherdr_imports.py).
"""
import os

REAL = os.path.join(os.path.dirname(os.path.abspath(__file__)), *[".."] * 5, "mods", "tasks", "bin", "herdr_task")
__path__.append(os.path.normpath(REAL))
