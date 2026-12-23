import os
import sys

import home_guard  # noqa: F401  (test/home_guard.py: every test of this tree runs on a throwaway HOME, first of all)

# The package under test lives in the mod's lib/; make it importable for every test module.
sys.path.insert(0, os.path.join(os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))), "mods", "projects-sidebar", "lib"))
