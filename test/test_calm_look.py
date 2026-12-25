"""SF-180: Calm look, a switch in Settings > Look (off by default), is an option of the layouts skepr and
skepr-projects: its "set" patches nodes by id while it is on. No Herdr runs here, so the rules it applies (its AGENTS.md,
Layout options) are held here in words: which fields a patch may set, that each id names one node, and what the window
gets with the switch on and off."""
import home_guard  # noqa: F401  (first: every test on a throwaway home, never the real one)
import copy
import json
import os
import re
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
NAMES = ("skepr", "skepr-projects")
# What an option's set may change on a node, and on a tab block's existing content.pane (never structure or content).
NODE = {"hidden", "size", "min", "max", "gap", "padding", "divider", "background", "border", "focus", "shadow", "radius",
        "corners", "font", "font_size", "ui_font", "font_weight", "font_weight_bold", "terminal_padding", "terminal_line_height",
        "terminal_cell_width", "terminal_scroll_speed", "terminal_opacity"}
PANE = {"gap", "radius", "background", "border", "focus", "focus_lone", "veil", "lone", "corners", "shadow", "header"}


def load(name):
    with open(os.path.join(ROOT, "layouts", name + ".json"), encoding="utf-8") as f:
        return json.load(f)


def nodes(n):
    yield n
    for c in n.get("children", []):
        yield from nodes(c)


def by_id(d):
    return {n["id"]: n for n in nodes(d)}


def shown(d, on):
    """The layout as the window draws it with the switch on or off: each field of the patch replaces the node's (null
    clears it); content.pane's fields one by one."""
    d = copy.deepcopy(d)
    ids = by_id(d)
    for node, patch in d["options"]["calm_look"]["set"].get("on" if on else "off", {}).items():
        for k, v in patch.items():
            at, fields = (ids[node]["content"]["pane"], v["pane"]) if k == "content" else (ids[node], {k: v})
            for f, x in fields.items():
                if x is None:
                    at.pop(f, None)
                else:
                    at[f] = x
    return d


class CalmLook(unittest.TestCase):
    def test_the_switch_is_declared_alike_and_off(self):
        a, b = (load(n)["options"] for n in NAMES)
        self.assertEqual(a, b)
        self.assertEqual(list(a), ["calm_look"])
        o = a["calm_look"]
        self.assertEqual((o["kind"], o["label"], o["default"]), ("switch", "Calm look", False))
        self.assertEqual(list(o["set"]), ["on"], "off sets nothing: the layout as it is written")
        with open(os.path.join(ROOT, "lib", "look.js"), encoding="utf-8") as f:
            self.assertIn('CALM_OPTION = "calm_look"', f.read(), "the key every mod reads")

    def test_it_sets_only_what_herdr_lets_an_option_set(self):
        for name in NAMES:
            d = load(name)
            ids = [n["id"] for n in nodes(d)]
            for node, patch in d["options"]["calm_look"]["set"]["on"].items():
                self.assertEqual(ids.count(node), 1, f"{name}: {node}")
                content = patch.get("content", {"pane": {}})
                self.assertLessEqual(set(patch) - {"content"}, NODE, node)
                self.assertEqual(list(content), ["pane"], node)
                self.assertLessEqual(set(content["pane"]), PANE, node)
                if "content" in patch:
                    self.assertIn("pane", by_id(d)[node]["content"], "only a pane style that is there")

    def test_on_no_frames_one_sheet_no_bottom_row(self):
        for name in NAMES:
            d = shown(load(name), True)
            n = by_id(d)
            pane = n["main"]["content"]["pane"]
            # the pane with the keyboard has the same line as the others, in the panes' own colour: no frame to see
            self.assertEqual(pane["focus"], pane["border"])
            self.assertEqual(pane["border"]["color"], pane["background"])
            self.assertNotIn("accent", json.dumps({k: v for k, v in d.items() if k != "options"}))
            # one pixel of the block behind them, in the border colour, is the line between two panes
            self.assertEqual((pane["gap"], n["main"]["background"]), (1, "border"))
            self.assertEqual(n["work-body"]["divider"], {"width": 1, "color": "border"})
            self.assertEqual((n["work-body"]["gap"], n["work-body"]["padding"]), (0, 0))
            self.assertEqual(pane["veil"], 0.18, "the other panes stay a little dimmed, in both layouts")
            # the sheet's round corners are cut only over one plain colour, with nothing inside rounded or framed
            self.assertEqual(n["work-body"]["corners"]["outside"], d["background"])
            self.assertEqual(pane["radius"], 0)
            for x in nodes(n["work-body"]):
                self.assertFalse(x.get("radius") or x.get("border"), x["id"])
            self.assertTrue(n["status"]["hidden"])
            self.assertFalse(n["work-edge"]["hidden"] or n["work-bottom"]["hidden"], "a margin right of the sheet and under it")

    def test_off_the_window_is_as_it_was(self):
        for name, focus, veil in (("skepr", 1, None), ("skepr-projects", 2, 0.18)):
            d = load(name)
            self.assertEqual(shown(d, False), d)
            n = by_id(d)
            pane = n["main"]["content"]["pane"]
            self.assertEqual((pane["focus"], pane.get("veil"), pane["gap"], pane["radius"]), ({"width": focus, "color": "accent"}, veil, 8, 10))
            self.assertEqual((n["work-body"]["padding"], n["work-body"]["gap"], n["status"].get("hidden")), (8, 8, None))
            self.assertEqual((d["background"], d["divider"]), ("canvas", {"width": 1, "color": "border"}))
            # the two margins are there only for the switch; the row around the sheet draws nothing itself
            for x in ("work-edge", "work-bottom"):
                self.assertEqual((n[x]["hidden"], n[x]["children"]), (True, []))
            self.assertEqual(set(n["work-sheet"]), {"id", "type", "children", "resizable"})
            self.assertEqual([c["id"] for c in n["work-sheet"]["children"]], ["work-body", "work-edge"])

    def test_a_mod_asks_look_js_and_nothing_else(self):
        """One place: no mod reads Herdr's layoutOptions itself, nor imports it by name (an older Herdr lacks it, and the
        mod would not load)."""
        import glob
        for p in glob.glob(os.path.join(ROOT, "mods", "**", "*.js"), recursive=True):
            if os.path.basename(p) != "look.js":
                with open(p, encoding="utf-8") as f:
                    self.assertIsNone(re.search(r"\blayoutOptions\b", f.read()), os.path.relpath(p, ROOT))


if __name__ == "__main__":
    unittest.main()
