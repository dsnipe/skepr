"""herdr-task restore-spaces: what a backup says it would recreate."""
import home_guard  # noqa: F401  (first: a throwaway HOME)
import json
import os
import sys
import tempfile
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "mods", "tasks", "bin"))
from herdr_task import backups  # noqa: E402


def tab(tid, *contents):
    return {"id": tid, "name": tid, "root": {"type": "row", "children": [{"type": "block", "id": f"p{i}", "content": c} for i, c in enumerate(contents)]}}


class RestorePlan(unittest.TestCase):
    def test_a_view_of_the_lead_is_not_a_second_agent(self):
        """The lead's pinned tab (SF-223) is one more view of a chat: the plan names the lead once, in its own space."""
        view = {"mod": "chat", "props": {"terminal": "t1", "copy": True, "lead": "shop"}}
        doc = {"spaces": [{"id": "a", "tabs": [tab("own", {"terminal": "t1"})]},
                          {"id": "b", "tabs": [tab("mixed", {"terminal": "t2"}, view), tab("pinned", view), tab("empty")]}]}
        with tempfile.TemporaryDirectory() as folder:
            with open(os.path.join(folder, "box.json"), "w") as f:
                json.dump({"doc": doc, "terminals": []}, f)
            spaces = backups.restore_plan(folder)["machines"][0]["spaces"]
        got = {t["name"]: [p["terminal"] for p in t["panes"]] for s in spaces for t in s["tabs"]}
        self.assertEqual(got, {"own": ["t1"], "mixed": ["t2"], "empty": []})


if __name__ == "__main__":
    unittest.main()
