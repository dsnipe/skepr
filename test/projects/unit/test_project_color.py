"""SF-32: a project's own colour, `projects.<slug>.color` (docs/projects/09-spec.md PJ-45; PC-10; sidebar contract section 20)."""
import json
import os
import re
import unittest
from unittest import mock

from hp import schema
from projects.support import fixtures
from projects.support.fixtures import INFRA, MACHINE, SITE

GOLDEN = os.path.join(fixtures.FIX, "project-colour")
COLOUR_JS = os.path.join(fixtures.CHECKOUT, "mods", "projects-sidebar", "project-colour.js")


def load(color=...):
    project = {"lead": SITE, "members": [INFRA]}
    if color is not ...:
        project["color"] = color
    return schema.load_text(json.dumps({"version": 1, "machine": MACHINE, "projects": {"p": project}}), lambda: MACHINE)


def problems(result):
    return [(p.level, p.code, p.path) for p in result.problems]


class ProjectColor(unittest.TestCase):
    def test_pj45_no_color_is_the_automatic_one(self):                                       # T-PJ-24
        result = load()
        self.assertEqual((result.status, result.problems, result.model.projects["p"].color), ("ok", [], None))
        self.assertEqual(schema.color_of(result.model.projects["p"]), (schema.auto_color("p"), False))

    def test_pj45_each_of_the_eight_names_loads_and_is_a_known_field(self):                 # T-PJ-24
        self.assertEqual(schema.COLORS, ("olive", "teal", "cyan", "blue", "indigo", "violet", "pink", "copper"))
        for name in schema.COLORS:
            result = load(name)
            self.assertEqual((result.status, result.problems), ("ok", []), name)       # no W-UNKNOWN-FIELD
            self.assertEqual(schema.color_of(result.model.projects["p"]), (name, True))

    def test_pj45_an_unknown_name_is_refused_and_another_type_too(self):                    # T-PJ-25
        for value in ("red", "Violet", " violet", "", "purple"):
            result = load(value)
            self.assertEqual(problems(result), [("error", "E-ENUM", "projects.p.color")], value)
            self.assertIn("olive, teal, cyan, blue, indigo, violet, pink, copper", result.problems[0].message)
            self.assertIsNone(result.model)
        for value in (5, None, True, [], {}):
            result = load(value)
            self.assertEqual(problems(result), [("error", "E-TYPE", "projects.p.color")], value)

    def test_pj45_an_older_hp_keeps_the_field_as_unknown_and_loads(self):                   # T-PJ-26
        older = tuple(k for k in schema._PROJECT if k != "color")
        with mock.patch.object(schema, "_PROJECT", older):
            result = load("violet")
        self.assertEqual(result.status, "ok")
        self.assertEqual(problems(result), [("warning", "W-UNKNOWN-FIELD", "projects.p.color")])
        self.assertIn("kept, ignored", result.problems[0].message)

    def test_sb55_the_automatic_colour_is_the_sidebars_hash_on_every_golden_id(self):       # T-SB-80
        with open(os.path.join(GOLDEN, "ids.json"), encoding="utf-8") as f:
            golden = json.load(f)["colours"]
        for slug, want in golden.items():
            self.assertEqual(schema.auto_color(slug), want["name"], slug)

    def test_sb55_the_names_are_the_sidebars_palette_in_its_order(self):                    # T-SB-80
        with open(COLOUR_JS, encoding="utf-8") as f:
            names = re.findall(r'^\s*\["([a-z]+)", \d+, "#', f.read(), re.M)
        self.assertEqual(tuple(names), schema.COLORS)

    def test_sb55_the_picked_goldens_hold_for_every_file_hp_finds_valid(self):              # T-SB-80
        with open(os.path.join(GOLDEN, "picked.json"), encoding="utf-8") as f:
            cases = json.load(f)["cases"]
        self.assertGreaterEqual(len(cases), 5)
        checked = []
        for case in cases:
            result = schema.load_text(case["projects"], lambda: MACHINE)
            if result.status != "ok":
                continue
            checked += [slug for slug, project in result.model.projects.items() if project.color]
            for slug, project in result.model.projects.items():
                name, picked = schema.color_of(project)
                self.assertEqual({"name": name, "index": schema.COLORS.index(name), "picked": picked}, case["colours"][slug], (case["name"], slug))
        self.assertEqual(sorted(checked), ["api", "shop"])          # a valid file with picks: both sides agree on them


if __name__ == "__main__":
    unittest.main()
