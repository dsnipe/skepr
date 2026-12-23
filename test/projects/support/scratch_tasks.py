"""A `herdr_task` package of a test's own (M5.5): put its folder in the call's PYTHONPATH (it comes before the stand-in's and the
checkout's) and hp imports it. Two uses: a Shepherdr that is broken or older (the test says what `news` is), and a mix of the real
Shepherdr's modules with the stand-in's (`real`: which modules are the checkout's own, the others stay the stand-in's)."""
import os
import shutil

from projects.support import fixtures
from projects.support.sandbox import FAKE_TASKS

REAL_PACKAGE = os.path.join(fixtures.CHECKOUT, "mods", "tasks", "bin", "herdr_task")
STAND_IN = os.path.join(FAKE_TASKS, "herdr_task")
REPLACED = ("machines", "commands", "news")      # what the stand-in answers instead of the real module


def write(root, news=None, init=None, real=()):
    """<root>/herdr_task/__init__.py and, when `news` is given, news.py with that text; returns `root`. Every module it lacks is the
    stand-in's (the package's __path__ goes on into test/projects/support/fake_tasks), unless `init` says otherwise. `real`: names of
    the modules of REPLACED that are the checkout's herdr_task's own here (a copy of the stand-in's goes in for every other one)."""
    package = os.path.join(root, "herdr_task")
    os.makedirs(package, exist_ok=True)
    for name in REPLACED:
        if name not in real and not (name == "news" and news is not None):
            shutil.copyfile(os.path.join(STAND_IN, name + ".py"), os.path.join(package, name + ".py"))
    with open(os.path.join(package, "__init__.py"), "w", encoding="utf-8") as f:
        f.write(init if init is not None else "__path__.extend(%r)\n" % ([REAL_PACKAGE, STAND_IN],))
    if news is not None:
        with open(os.path.join(package, "news.py"), "w", encoding="utf-8") as f:
            f.write(news)
    return root
