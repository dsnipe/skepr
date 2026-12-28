"""A space made a project in the window (docs/projects/09-spec.md PC-4, PC-7, SF-247): `new --from-space` is undone as "make it a
project", and the name written right after it (`rename --naming`) is part of that same step. Processes against the fakes."""
import unittest

from projects.integration.test_project_undo import UndoCase


class Make(UndoCase):
    def said(self):
        done = self.hp("project", "undo", "--next", "--json")
        self.assertEqual(done.returncode, 0, done.stderr)
        import json
        return json.loads(done.stdout)["next"]

    def test_pc4_a_project_made_from_a_space_is_undone_as_make_it_a_project(self):
        self.write("new", "--from-space", "Blog", "--space", "Amber")
        self.assertEqual(self.said(), {"blog": "make it a project"})
        self.write("undo", "blog", "--id")
        self.assertNotIn("blog", self.read()["projects"])

    def test_pc7_the_name_written_right_after_is_part_of_the_make(self):
        before = self.read()["projects"]
        self.write("new", "--from-space", "Blog", "--space", "Amber")
        self.write("rename", "--naming", "Blog", "Journal")
        self.assertEqual(self.title("blog"), "Journal")
        self.assertEqual(self.said(), {"blog": "make it a project"})
        self.write("undo", "blog", "--id")
        self.assertEqual(self.read()["projects"], before)

    def test_pc7_naming_after_a_change_of_another_project_leaves_that_change_to_stand(self):
        self.write("new", "Shop", "--space", "apricot-infra")
        self.write("new", "--from-space", "Blog", "--space", "Amber")
        self.write("pause", "Shop")
        self.write("rename", "--naming", "Blog", "Journal")
        paused = self.read()["projects"]["shop"]
        self.write("undo", "blog", "--id")
        self.assertNotIn("blog", self.read()["projects"])
        self.assertEqual(self.read()["projects"]["shop"], paused)

    def test_pc7_the_naming_s_backup_is_not_taken_for_an_older_version_s(self):
        self.write("new", "--from-space", "Blog", "--space", "Amber")
        self.write("rename", "--naming", "Blog", "Journal")
        self.write("undo", "blog", "--id")
        done = self.hp("project", "undo", "--yes")
        self.assertNotEqual(done.returncode, 0)
        self.assertIn("nothing to undo", done.stderr)
        self.assertNotIn("older version", done.stderr)

    def test_pc4_a_space_of_a_project_is_not_made_one_of_its_own(self):
        self.write("new", "Shop", "--space", "Amber")
        before = self.read()
        done = self.hp("project", "new", "--from-space", "Blog", "--space", "Amber", "--yes")
        self.assertNotEqual(done.returncode, 0)
        self.assertIn("Amber is in Shop", done.stderr)
        self.assertEqual(self.read(), before)

    def test_pc7_naming_after_another_change_is_a_rename_of_its_own(self):
        self.write("new", "--from-space", "Blog", "--space", "Amber")
        self.write("add", "Blog", "apricot-infra")
        self.write("rename", "--naming", "Blog", "Journal")
        self.assertEqual(self.said()["blog"], "rename")

    def test_pc7_naming_a_project_nothing_made_is_an_ordinary_rename(self):
        self.write("new", "Blog", "--space", "Amber")
        self.write("rename", "--naming", "Blog", "Journal")
        self.assertEqual(self.said()["blog"], "rename")


if __name__ == "__main__":
    unittest.main()
