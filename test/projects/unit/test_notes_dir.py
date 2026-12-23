"""HP-17 addendum (E1): the optional notes_dir of a project (docs/projects/09-spec.md PJ-36)."""
import json
import unittest

from hp import schema
from projects.support import fixtures
from projects.support.fixtures import INFRA, MACHINE, SITE


def load(notes_dir, lead=None):
    project = {"lead": lead or "tab:%s#Coordinator" % SITE, "members": [INFRA]}
    if notes_dir is not ...:
        project["notes_dir"] = notes_dir
    return schema.load_text(json.dumps({"version": 1, "machine": MACHINE, "projects": {"p": project}}), lambda: MACHINE)


def errors(result):
    return [(p.code, p.path) for p in result.problems if p.level == "error"]


class NotesDirTests(unittest.TestCase):
    def test_pj36_absent_means_none(self):                                                   # T-LT-160
        result = load(...)
        self.assertEqual((result.status, result.problems, result.model.projects["p"].notes_dir), ("ok", [], None))

    def test_pj36_an_absolute_path_and_a_tilde_path_are_kept_as_written(self):               # T-LT-161
        for value in ("/Users/x/notes/p", "~/notes/p", "~", "/"):
            result = load(value)
            self.assertEqual((result.status, result.problems), ("ok", []), value)
            self.assertEqual(result.model.projects["p"].notes_dir, value)

    def test_pj36_surrounding_whitespace_is_trimmed(self):
        self.assertEqual(load("  /x/y  ").model.projects["p"].notes_dir, "/x/y")

    def test_pj36_a_relative_empty_or_other_user_path_is_an_error(self):                      # T-LT-162
        for value in ("notes", "./notes", "../x", "", "   ", "~bob/notes", "~notes"):
            self.assertEqual(errors(load(value)), [("E-PATH", "projects.p.notes_dir")], value)

    def test_pj36_a_non_string_is_a_type_error(self):
        for value in (5, ["/x"], {"a": 1}, True, None):
            self.assertEqual(errors(load(value)), [("E-TYPE", "projects.p.notes_dir")], repr(value))

    def test_pj36_the_field_is_known_not_an_unknown_field_warning(self):
        self.assertEqual(load("/x").problems, [])

    def test_pj36_a_bare_lead_project_may_set_it_too(self):
        result = load("/x/notes", lead=fixtures.AMBER)
        self.assertEqual((result.status, result.model.projects["p"].notes_dir), ("ok", "/x/notes"))

    def test_pj36_expand_path_uses_the_given_home(self):                                       # T-LT-163
        self.assertEqual(schema.expand_path("~/n/p", "/home/z"), "/home/z/n/p")
        self.assertEqual(schema.expand_path("~", "/home/z/"), "/home/z")
        self.assertEqual(schema.expand_path("/a/b/", "/home/z"), "/a/b")
        self.assertEqual(schema.expand_path("/", "/home/z"), "/")

    def test_pj36_the_new_codes_are_in_the_table(self):
        self.assertIn("E-PATH", schema.CODES)
        self.assertIn("W-NOTES-DIR", schema.CODES)


if __name__ == "__main__":
    unittest.main()
