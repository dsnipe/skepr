"""SF-196: Skepr's look is the layouts' own: one sheet with thin lines, no frames, no bottom row, and no switch for another
one. No Herdr runs here, so what its window draws from these values is held in words. How an installed layout gets
them: test_look_carry.py."""
import home_guard  # noqa: F401  (first: every test on a throwaway home, never the real one)
import glob
import json
import os
import re
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
NAMES = ("skepr", "skepr-projects")


def load(name):
    with open(os.path.join(ROOT, "layouts", name + ".json"), encoding="utf-8") as f:
        return json.load(f)


def nodes(n):
    yield n
    for c in n.get("children", []):
        yield from nodes(c)


def by_id(d):
    return {n["id"]: n for n in nodes(d)}


class Look(unittest.TestCase):
    def test_no_frames_one_sheet_no_bottom_row(self):
        for name in NAMES:
            d = load(name)
            n = by_id(d)
            pane = n["main"]["content"]["pane"]
            # the pane with the keyboard has the same line as the others, in the panes' own colour: no frame to see
            self.assertEqual(pane["focus"], pane["border"])
            self.assertEqual(pane["border"]["color"], pane["background"])
            self.assertNotIn("accent", json.dumps(d))
            # one pixel of the block behind them, in the border colour, is the line between two panes
            self.assertEqual((pane["gap"], n["main"]["background"]), (1, "border"))
            self.assertEqual(n["work-body"]["divider"], {"width": 1, "color": "border"})
            self.assertEqual((n["work-body"]["gap"], n["work-body"]["padding"]), (0, 0))
            self.assertEqual(pane["veil"], 0.18, "the other panes are a little dimmed, in both layouts")
            # the left panel and the sheet's margins are one plain colour, with no line between them
            self.assertEqual((d["background"], n["sidebar"]["background"]), ("chrome", "chrome"))
            self.assertNotIn("divider", d)
            # the sheet's round corners are cut only over one plain colour, with nothing inside rounded or framed
            self.assertEqual(n["work-body"]["corners"]["outside"], d["background"])
            self.assertEqual(pane["radius"], 0)
            for x in nodes(n["work-body"]):
                self.assertFalse(x.get("radius") or x.get("border"), x["id"])

    def test_the_bottom_row_is_there_and_hidden_the_margins_are_seen(self):
        """The row keeps its place and id: a person's layout can show it again."""
        for name in NAMES:
            n = by_id(load(name))
            self.assertEqual((n["status"]["hidden"], n["status"]["content"]), (True, {"mod": "workspace-status-chat"}))
            for x in ("work-edge", "work-bottom"):
                self.assertEqual((n[x].get("hidden"), n[x]["size"], n[x]["children"]), (None, {"px": 8}, []))
            self.assertEqual([c["id"] for c in n["work-sheet"]["children"]], ["work-body", "work-edge"])
            self.assertEqual([c["id"] for c in n["work"]["children"]], ["tabs", "work-sheet", "status", "work-bottom"])

    def test_there_is_no_switch(self):
        for name in NAMES:
            self.assertNotIn("options", load(name))
        for p in glob.glob(os.path.join(ROOT, "mods", "**", "*.js"), recursive=True) + glob.glob(os.path.join(ROOT, "lib", "*.js")):
            with open(p, encoding="utf-8") as f:
                self.assertIsNone(re.search(r"\blayoutOptions\b|\bcalm_look\b|look\.calm\b", f.read()), os.path.relpath(p, ROOT))


if __name__ == "__main__":
    unittest.main()
