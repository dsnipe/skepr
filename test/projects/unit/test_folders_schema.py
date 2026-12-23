"""HP-39: `folders` in projects.json (PJ-43): id -> folder, next to `names`, validated like `names`."""
import copy
import json
import unittest

from hp import projectops, schema, stale
from hp.projectops import Doc, Spaces

M = "mac-a"
A, B = "sp" + "1" * 8, "sp" + "2" * 8


def data(**extra):
    d = {"version": 1, "machine": M, "projects": {"shop": {"title": "Shop", "members": [A, B]}}}
    d.update(extra)
    return d


def load(d):
    return schema.load_text(json.dumps(d), lambda: M)


class Folders(unittest.TestCase):
    def test_pj43_a_valid_folders_object_loads_and_is_in_the_model(self):                                  # T-FLD-01
        got = load(data(folders={A: "/w/a", "%s/%s" % (M, B): ""}))
        self.assertEqual(got.status, "ok")
        self.assertEqual(got.model.folders, {"%s/%s" % (M, A): "/w/a", "%s/%s" % (M, B): ""})

    def test_pj43_a_folder_that_is_not_a_string_is_e_type(self):                                           # T-FLD-02
        got = load(data(folders={A: 5}))
        self.assertEqual(got.status, "invalid")
        self.assertIn("E-TYPE", [p.code for p in got.problems])
        self.assertEqual(load(data(folders=[])).status, "invalid")

    def test_pj43_a_key_that_is_not_a_space_id_is_e_spaceref(self):                                         # T-FLD-03
        got = load(data(folders={"not an id": "/x"}))
        self.assertEqual(got.status, "invalid")
        self.assertIn("E-SPACEREF", [p.code for p in got.problems])

    def test_pj43_a_file_without_folders_loads_and_has_none(self):                                          # T-FLD-04
        got = load(data())
        self.assertEqual((got.status, got.model.folders), ("ok", {}))

    def test_pj43_folders_is_a_known_top_level_field_no_warning(self):                                       # T-FLD-05
        got = load(data(folders={A: "/w"}))
        self.assertNotIn("W-UNKNOWN-FIELD", [p.code for p in got.problems])


class Writes(unittest.TestCase):
    def spaces(self):
        return Spaces([("%s/%s" % (M, A), "Web", "/w/web"), ("%s/%s" % (M, B), "Api", "")], local=M)

    def test_pj43_refresh_records_names_and_folders_of_the_projects_spaces_even_an_empty_folder(self):       # T-FLD-10
        d = Doc(data(), M)
        d.refresh_names("shop", self.spaces())
        self.assertEqual(d.data["names"], {A: "Web", B: "Api"})
        self.assertEqual(d.data["folders"], {A: "/w/web", B: ""})

    def test_pj43_refresh_does_not_write_when_nothing_changed_and_keeps_the_key_form_of_the_file(self):      # T-FLD-11
        d = Doc(data(names={"%s/%s" % (M, A): "Web"}, folders={"%s/%s" % (M, A): "/w/web"}), M)
        before = copy.deepcopy(d.data)
        d.refresh_names("shop", Spaces([("%s/%s" % (M, A), "Web", "/w/web")], local=M))
        self.assertEqual(d.data, before)

    def test_pj43_entries_of_ids_nothing_names_any_more_are_dropped_from_names_and_folders(self):             # T-FLD-12
        gone = "sp" + "9" * 8
        d = Doc(data(names={A: "Web", gone: "Old"}, folders={A: "/w", gone: "/o"}, home=[B]), M)
        stale.prune(d)
        self.assertEqual((d.data["names"], d.data["folders"]), ({A: "Web"}, {A: "/w"}))
        d = Doc(data(names={gone: "Old"}), M)
        stale.prune(d)
        self.assertNotIn("names", d.data)

    def test_pj43_a_folder_the_window_does_not_give_is_not_recorded(self):                                    # T-FLD-13
        d = Doc(data(), M)
        d.refresh_names("shop", Spaces([("%s/%s" % (M, A), "Web", None)], local=M))
        self.assertEqual(d.data.get("folders"), None)
        self.assertEqual(d.data["names"], {A: "Web"})


if __name__ == "__main__":
    unittest.main()
