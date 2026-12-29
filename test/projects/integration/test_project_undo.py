"""hp project undo by project (docs/projects/09-spec.md PC-15, PC-32..PC-35, SF-244): the last change of the named project goes back and
nothing else, the first project and a deleted one included; what was changed since stays, and is said before anything is written; the
session that led leads again. Processes against the fakes; nothing touches the real ~/.config or ~/.local."""
import json
import os
import re
import shutil
import unittest

from projects.integration.test_lead_session import KEY, LeadSessionCase
from projects.integration.test_project import ProjectCase
from projects.integration.test_project_stale import window_folder
from projects.support import fixtures
from projects.support.fixtures import AMBER, COORD, COORD2, INFRA, MACHINE, SITE


class UndoCase(ProjectCase):
    def members(self, slug):
        return self.read()["projects"][slug]["members"]

    def title(self, slug):
        return self.read()["projects"][slug]["title"]

    def plan(self, *args, code=0):
        done = self.hp("project", "undo", *args, "--dry-run", "--json")
        self.assertEqual(done.returncode, code, done.stdout + done.stderr)
        return json.loads(done.stdout) if code == 0 else done.stderr

    def records(self):
        folder = os.path.join(self.data, "backups", "changes")
        return sorted(os.listdir(folder)) if os.path.isdir(folder) else []

    def two(self):
        """Apricot (apricot-site, apricot-infra) and Blog (Amber)."""
        self.write("new", "Blog", "--space", "Amber")


class Next(UndoCase):
    """PC-38: what the next undo of each project takes back, read-only, for the window's menus."""

    def said(self):
        done = self.hp("project", "undo", "--next", "--json")
        self.assertEqual(done.returncode, 0, done.stderr)
        return json.loads(done.stdout)

    def test_pc38_each_project_says_its_own_and_a_deleted_one_can_come_back(self):
        self.assertEqual((self.said()["next"], self.said()["deleted"]), ({}, None))
        self.two()
        self.write("rename", "Apricot", "Shop")
        before = self.raw()
        said = self.said()
        self.assertEqual((said["next"], said["deleted"]), ({"apricot": "rename", "blog": "new project"}, None))
        self.assertEqual(self.raw(), before)
        self.write("delete", "Shop")
        said = self.said()
        self.assertEqual(said["deleted"].pop("at"), "2026-11-19T12:00:00Z")          # when: the "+" offers it for a day (SF-251)
        self.assertEqual((said["next"], said["deleted"]), ({"blog": "new project"}, {"id": "apricot", "title": "Shop", "name": "delete Shop"}))
        self.write("undo", "apricot")
        self.assertEqual((self.said()["next"]["apricot"], self.said()["deleted"]), ("rename", None))

    def test_pc38_a_write_says_which_change_it_was_and_next_says_which_is_newest(self):
        # SF-251: the toast's Undo takes back its own change at once only while that is still the project's newest
        self.two()

        def written(*argv):
            done = self.hp("project", *argv, "--json", "--yes")
            self.assertEqual(done.returncode, 0, done.stderr)
            return json.loads(done.stdout)["change"]

        renamed = written("rename", "Apricot", "Shop")
        self.assertRegex(renamed, r"^\d+\.json 2026-11-19T12:00:00Z$")
        self.assertEqual(self.said()["changes"]["apricot"], renamed)
        paused = written("pause", "Shop")
        self.assertNotEqual(paused, renamed)
        self.assertEqual(self.said()["changes"]["apricot"], paused)
        self.write("undo", "Shop")
        self.assertEqual(self.said()["changes"]["apricot"], renamed)
        deleted = written("delete", "Shop")
        self.assertEqual(self.said()["changes"]["apricot"], deleted)

    def test_pc38_a_change_of_the_lead_says_who_was_made_it(self):
        self.two()
        self.write("lead", "Apricot", "--space", "apricot-site")
        self.assertEqual(self.said()["next"]["apricot"], "make apricot-site lead")
        self.write("lead", "Apricot", "--none")
        self.assertEqual(self.said()["next"]["apricot"], "remove the lead")

    def test_pc38_by_id_a_deleted_project_is_never_another_of_its_name(self):
        self.two()
        self.write("rename", "Apricot", "Shop")
        self.write("delete", "Shop")
        self.write("rename", "Blog", "Shop")
        self.assertIsNone(self.said()["deleted"])                # its name is taken: it cannot come back yet
        refused = self.plan("apricot", "--id", code=2)
        self.assertIn("Another project is called Shop now", refused)
        self.assertEqual(self.title("blog"), "Shop")
        self.write("rename", "Shop", "Blog")
        self.assertEqual(self.said()["deleted"]["id"], "apricot")

    def test_pc38_a_deleted_project_whose_spaces_are_all_elsewhere_is_not_offered_and_hides_no_older_one(self):
        self.two()
        self.write("new", "Docs", "--space", "herdr-projects")
        self.write("delete", "Docs")
        self.write("delete", "Blog")
        self.write("add", "Apricot", "Amber")                    # Blog would come back with no space: undo refuses it
        self.assertIn("cannot be taken back", self.plan("blog", "--id", code=2))
        self.assertEqual(self.said()["deleted"]["id"], "docs")

    def test_pc38_by_id_after_a_new_project_took_the_old_name(self):
        self.two()
        self.write("rename", "Apricot", "Store")
        self.write("delete", "Store")
        self.write("new", "apricot", "--space", "apricot-site")
        said = self.said()
        self.assertEqual(said["deleted"]["id"], "apricot")
        self.assertIn("Bring back Store?", self.plan("apricot", "--id")["card"]["title"])

    def test_pc38_an_id_nobody_has_is_refused(self):
        self.two()
        self.assertIn("no project with the id 'nowhere'", self.plan("nowhere", "--id", code=2))

    def test_pc38_with_no_projects_file_there_is_nothing(self):
        os.unlink(self.projects_path)
        self.assertEqual((self.said()["next"], self.said()["deleted"]), ({}, None))


class ByProject(UndoCase):
    def test_pc15_the_named_projects_change_goes_and_the_others_later_one_stays(self):              # T-UN-01
        self.two()
        self.write("rename", "Apricot", "Shop")
        self.write("rename", "Blog", "Journal")
        plan = self.plan("Shop")
        self.assertEqual(plan["plan"][:2], ["Plan: undo the last change of Shop: rename", '  Back: the name "Apricot".'])
        self.assertEqual((plan["undo"]["name"], plan["undo"]["project"], plan["undo"]["stays"]), ("rename", "Shop", []))
        self.write("undo", "Shop")
        self.assertEqual((self.title("apricot"), self.title("blog")), ("Apricot", "Journal"))
        self.write("undo", "Journal")
        self.assertEqual(self.title("blog"), "Blog")

    def test_pc15_without_a_name_it_is_the_last_change_of_any_project_and_only_that(self):          # T-UN-02
        self.two()
        self.write("rename", "Apricot", "Shop")
        self.write("rename", "Blog", "Journal")
        plan = self.plan()
        self.assertEqual((plan["plan"][0], plan["undo"]["project"]), ("Plan: undo the last change (rename Blog Journal)", "Journal"))
        self.write("undo")
        self.assertEqual((self.title("apricot"), self.title("blog")), ("Shop", "Blog"))

    def test_pc15_two_undos_of_one_project_go_two_changes_back(self):                               # T-UN-03
        self.two()
        self.write("rename", "Apricot", "One")
        self.write("rename", "Blog", "Journal")
        self.write("rename", "One", "Two")
        self.write("set", "Journal", "icon", "B")
        self.write("undo", "Two")
        self.write("undo", "One")
        self.assertEqual(self.title("apricot"), "Apricot")
        self.assertEqual((self.title("blog"), self.read()["projects"]["blog"]["icon"]), ("Journal", "B"))
        done = self.hp("project", "undo", "Apricot", "--yes")
        self.assertEqual(done.returncode, 2)
        self.assertIn("nothing to undo in Apricot", done.stderr)

    def test_pc33_a_space_that_moved_goes_back_in_both_projects(self):                              # T-UN-04
        self.two()
        self.write("add", "Blog", "apricot-infra")
        self.write("rename", "Blog", "Journal")
        said = self.plan("Apricot")
        plan = said["plan"]
        self.assertEqual((plan[0], said["undo"]["name"], said["undo"]["project"]),
                         ("Plan: undo the last change of Apricot: move apricot-infra to Journal", "move apricot-infra to Journal", "Apricot"))
        self.assertIn("  Back: apricot-infra.", plan)
        self.assertIn("  Goes: apricot-infra from Journal.", plan)
        self.write("undo", "Apricot")
        self.assertEqual((self.members("apricot"), self.members("blog"), self.title("blog")), ([SITE, INFRA], [AMBER], "Journal"))

    def test_pc15_without_a_name_a_move_is_the_change_of_the_project_it_was_made_for(self):          # T-UN-12
        self.two()
        self.write("add", "Blog", "apricot-infra")
        self.assertEqual([self.plan()["undo"][k] for k in ("name", "project")], ["add apricot-infra", "Blog"])
        self.write("new", "Docs", "--space", "apricot-site")
        self.assertEqual([self.plan()["undo"][k] for k in ("name", "project")], ["new project", "Docs"])
        self.assertEqual(self.plan("Apricot")["undo"]["name"], "move apricot-site to Docs")
        self.assertEqual(self.plan("Docs")["undo"]["name"], "new project")

    def test_pc33_a_space_a_new_project_took_comes_back_whatever_that_project_did_since(self):      # T-UN-13
        self.write("new", "Docs", "--space", "apricot-infra", "--space", "Amber")
        self.write("rename", "Docs", "Papers")
        plan = self.plan("Apricot")["plan"]
        self.assertEqual(plan, ["Plan: undo the last change of Apricot: move apricot-infra to Papers",
                                "  Back: apricot-infra.", "  Goes: apricot-infra from Papers.", "  Stays: every tab, session, Assistant and task."])
        self.write("undo", "Apricot")
        self.assertEqual((self.members("apricot"), self.members("docs"), self.title("docs")), ([SITE, INFRA], [AMBER], "Papers"))

    def test_pc33_a_space_that_leads_the_new_project_that_took_it_stays(self):                      # T-UN-14
        self.write("new", "Docs", "--space", "apricot-infra", "--space", "Amber")
        self.write("lead", "Docs", "--space", "apricot-infra")
        before = self.raw()
        self.assertIn("cannot be taken back: apricot-infra in Docs: it leads the project", self.plan("Apricot", code=2))
        self.assertEqual(self.raw(), before)

    def test_pc15_a_change_put_back_by_hand_is_passed_over_whatever_else_was_changed(self):         # T-UN-15
        self.write("rename", "Apricot", "Shop")
        self.write("rename", "Shop", "Store")
        data = self.read()
        data["projects"]["apricot"].update(title="Shop", icon="H")
        self.put_projects(json.dumps(data), raw=True)
        self.write("undo", "Shop")
        self.assertEqual((self.title("apricot"), self.read()["projects"]["apricot"]["icon"], self.records()), ("Apricot", "H", []))

    def test_pc33_a_space_that_moved_on_stays_where_it_is(self):                                    # T-UN-05
        self.two()
        self.write("new", "Docs", "--space", "demo-verify")
        self.write("add", "Blog", "apricot-infra")
        self.write("add", "Docs", "apricot-infra")
        before = self.raw()
        said = self.plan("Apricot", code=2)
        self.assertIn("cannot be taken back: apricot-infra in Docs: it was put there since", said)
        self.assertEqual(self.raw(), before)

    def test_pc33_a_space_that_leads_the_project_it_moved_to_stays(self):                           # T-UN-06
        self.two()
        self.write("add", "Blog", "apricot-infra")
        self.write("lead", "Blog", "--space", "apricot-infra")
        said = self.plan("Apricot", code=2)
        self.assertTrue(said.endswith("cannot be taken back: apricot-infra in Blog: it leads the project\n"), said)

    def test_pc33_a_field_changed_by_hand_since_stays(self):                                        # T-UN-07
        self.write("rename", "Apricot", "Shop")
        data = self.read()
        data["projects"]["apricot"].update(title="By hand", icon="H")
        self.put_projects(json.dumps(data), raw=True)
        self.assertIn("the name of By hand: it was changed since", self.plan("By hand", code=2))

    def test_pc33_a_name_that_another_project_has_now_is_refused(self):                             # T-UN-08
        self.write("rename", "Apricot", "Shop")
        self.write("new", "Apricot", "--space", "Amber", "--id", "second")
        before = self.raw()
        self.assertIn("Another project is called Apricot now", self.plan("Shop", code=2))
        self.assertEqual(self.raw(), before)

    def test_pc15_every_kind_of_change_goes_back_with_another_projects_change_after_it(self):       # T-UN-09
        self.two()
        self.write("lead", "Apricot", "--space", "apricot-site")
        for change in (("rename", "Apricot", "Shop"), ("add", "Apricot", "demo-verify"), ("remove", "Apricot", "apricot-infra"),
                       ("set", "Apricot", "color", "violet"), ("set", "Apricot", "notes_dir", "~/notes"), ("set", "Apricot", "policy.news_nudge", "off"),
                       ("pause", "Apricot"), ("lead", "Apricot", "--none"), ("lead", "Apricot", "--space", "apricot-infra"),
                       ("lead", "Apricot", "--tab", "apricot-site#Coordinator"), ("delete", "Apricot")):
            with self.subTest(change=change):
                before = self.read()["projects"]["apricot"]
                self.write(*change)
                self.assertNotEqual(self.read()["projects"].get("apricot"), before)
                self.write("set", "Blog", "icon", change[0] + str(len(change)))
                self.write("undo", "apricot")
                now = self.read()["projects"]
                self.assertEqual(json.dumps(now["apricot"]), json.dumps(before))
                self.assertEqual(now["blog"]["icon"], change[0] + str(len(change)))
                self.assertEqual(list(now), ["apricot", "blog"])
                self.assertEqual(self.hp("validate").returncode, 0)

    def test_pc34_an_unknown_name_is_refused_and_names_what_there_is(self):                         # T-UN-10
        self.two()
        self.write("delete", "Blog")
        self.assertIn("no project 'Nope' to undo a change of (the projects: Apricot; deleted: Blog)", self.plan("Nope", code=2))

    def test_pc32_many_changes_of_one_project_keep_the_others_last(self):                           # T-UN-11
        self.write("rename", "Apricot", "Shop")
        self.two()
        for n in range(24):
            self.write("rename", "blog", "Name %d" % n)
        self.assertEqual(len(self.records()), 21)
        self.write("undo", "Shop")
        self.assertEqual((self.title("apricot"), self.title("blog")), ("Apricot", "Name 23"))


class FirstAndDeleted(UndoCase):
    def test_pc34_the_very_first_project_goes_and_the_file_stays(self):                             # T-UN-20
        os.unlink(self.projects_path)
        self.write("new", "Project A", "--space", "Amber")
        self.assertEqual(self.backups(), [])
        self.assertIn("  Goes: the project Project A; its spaces stay open.", self.plan("Project A")["plan"])
        self.write("undo", "Project A")
        self.assertEqual(self.read(), {"version": 1, "projects": {}})
        self.assertEqual(self.hp("validate").returncode, 0)
        self.assertIn("nothing to undo", self.plan(code=2))
        self.write("new", "Project A", "--space", "Amber")
        self.assertEqual(self.members("project-a"), [AMBER])

    def test_pc33_undo_of_a_new_project_keeps_its_space_and_folder(self):                          # T-UN-62
        folder = os.path.join(self._tmp.name, "shop-app")
        os.makedirs(folder)
        kept = os.path.join(folder, "notes.txt")
        with open(kept, "w", encoding="utf-8") as f:
            f.write("mine")
        window = fixtures.ref("herdr-app-ls.json")
        next(s for s in window["spaces"] if s["name"] == "Amber")["folder"] = folder
        self.scenario(data={"herdr_app_ls": window})
        self.write("new", "Project A", "--space", "Amber")
        self.write("undo", "Project A")
        self.assertNotIn("project-a", self.read()["projects"])
        with open(kept, encoding="utf-8") as f:
            self.assertEqual(f.read(), "mine")
        asked = [c for c in self.calls() if re.search(r"space\.(close|new|rename|move)|tab\.close", c)]
        self.assertEqual(asked, [])                                                                # hp only ever reads the window
        self.write("new", "Project B", "--space", "Amber")                                         # the space is still there to take

    def test_pc34_a_deleted_project_comes_back_by_its_name(self):                                   # T-UN-21
        before = self.raw()
        self.write("delete", "Apricot")
        plan = self.plan("apricot")
        self.assertEqual(plan["plan"], ["Plan: undo the last change: delete Apricot",
                                        "  Back: its name, its colour, apricot-site and apricot-infra.", "  Stays: every tab, session, Assistant and task."])
        self.write("undo", "Apricot")
        self.assertEqual(self.raw(), before)

    def test_pc33_a_space_put_elsewhere_since_the_delete_stays_there(self):                         # T-UN-22
        self.two()
        self.write("delete", "Apricot")
        self.write("add", "Blog", "apricot-infra")
        plan = self.plan("Apricot")
        self.assertEqual(plan["plan"][1:], ["  Back: its name, its colour and apricot-site.",
                                            "  Stays: apricot-infra in Blog: it was put there after Apricot was deleted."])
        self.assertEqual(plan["undo"]["stays"], ["apricot-infra in Blog: it was put there after Apricot was deleted"])
        self.write("undo", "Apricot")
        self.assertEqual((self.members("apricot"), self.members("blog")), ([SITE], [AMBER, INFRA]))
        self.assertEqual(list(self.read()["projects"]), ["apricot", "blog"])                       # where it stood

    def test_pc34_a_new_project_never_takes_the_id_of_a_deleted_one(self):                          # T-UN-23
        self.write("rename", "Apricot", "Shop")
        self.write("delete", "Shop")
        self.write("new", "Apricot!", "--space", "Amber")
        self.assertEqual(list(self.read()["projects"]), ["apricot-2"])
        done = self.hp("project", "new", "Other", "--space", "apricot-infra", "--id", "apricot", "--yes")
        self.assertEqual(done.returncode, 2)
        self.assertIn("--id apricot is kept for Shop, which was deleted and can still come back", done.stderr)
        self.write("undo", "Shop")
        self.assertEqual(sorted(self.read()["projects"]), ["apricot", "apricot-2"])

    def test_pc34_deleted_and_made_again_under_one_name_goes_back_through_both(self):               # T-UN-24
        before = self.raw()
        self.write("delete", "Apricot")
        self.write("new", "Apricot", "--space", "Amber")
        self.write("undo", "Apricot")
        self.assertEqual(self.read()["projects"], {})
        self.write("undo", "Apricot")
        self.assertEqual(self.read()["projects"], json.loads(before)["projects"])

    def test_pc34_a_deleted_projects_title_wins_over_a_made_id_nobody_sees(self):                   # T-UN-16
        self.write("new", "お店", "--space", "Amber")
        self.write("new", "Project", "--space", "apricot-infra")
        self.assertEqual({s: self.title(s) for s in ("project", "project-2")}, {"project": "お店", "project-2": "Project"})
        before = self.read()
        self.write("delete", "Project")
        self.assertEqual(self.plan("Project")["plan"][0], "Plan: undo the last change: delete Project")
        self.write("undo", "Project")
        self.assertEqual(self.read(), before)

    def test_pc34_a_deleted_projects_title_wins_over_the_id_of_a_renamed_one(self):                 # T-UN-17
        self.write("rename", "Apricot", "Fruit")
        self.write("new", "Apricot", "--space", "Amber")
        before = self.read()
        self.write("delete", "Apricot")
        said = self.plan("apricot", code=2)                       # the id of Fruit as written, and the deleted title in another case
        self.assertIn('"apricot" is ambiguous: Fruit; Apricot (deleted). Type the title of the one you mean exactly', said)
        self.write("undo", "Apricot")
        self.assertEqual(self.read(), before)

    def test_pc33_a_new_project_changed_by_hand_is_not_thrown_away(self):                           # T-UN-25
        self.two()
        data = self.read()
        data["projects"]["blog"]["icon"] = "H"
        self.put_projects(json.dumps(data), raw=True)
        self.assertIn("Blog was changed after it was made", self.plan("Blog", code=2))


class Interrupted(UndoCase):
    def test_pc16_a_record_whose_change_never_came_to_pass_is_passed_over(self):                    # T-UN-26
        self.write("rename", "Apricot", "Shop")
        before = self.raw()
        self.write("rename", "Shop", "Store")
        with open(self.projects_path, "wb") as f:                 # as if the write had stopped between the record and the file
            f.write(before)
        self.write("undo", "Shop")
        self.assertEqual((self.title("apricot"), self.records(), self.backups()), ("Apricot", [], []))

    def test_pc32_a_write_that_fails_leaves_no_record(self):                                        # T-UN-27
        os.chmod(self.conf, 0o500)
        self.addCleanup(os.chmod, self.conf, 0o700)
        done = self.hp("project", "rename", "Apricot", "Shop", "--yes")
        self.assertNotEqual(done.returncode, 0)
        self.assertEqual((self.records(), self.backups(), self.title("apricot")), ([], [], "Apricot"))

    def test_pc33_a_space_closed_and_opened_again_in_another_project_does_not_come_back(self):      # T-UN-28
        self.two()
        self.write("delete", "Apricot")
        folder = os.path.join(self.data, "backups", "changes")
        path = os.path.join(folder, self.records()[-1])           # it was recorded under an id the window no longer has
        with open(path, encoding="utf-8") as f:
            text = f.read()
        with open(path, "w", encoding="utf-8") as f:
            f.write(text.replace(INFRA, "sp" + "9" * 32))
        self.write("add", "Blog", "apricot-infra")
        plan = self.plan("Apricot")["plan"]
        self.assertIn("  Back: its name, its colour and apricot-site.", plan)
        self.assertIn("  Stays: apricot-infra, which was closed and opened again: it is in another project now.", plan)
        self.write("undo", "Apricot")
        self.assertEqual((self.members("apricot"), self.members("blog")), ([SITE], [AMBER, INFRA]))

    def test_pc33_a_change_that_was_only_such_a_space_is_refused_and_kept(self):                    # T-UN-29
        self.two()
        self.write("remove", "Apricot", "apricot-infra")
        path = os.path.join(self.data, "backups", "changes", self.records()[-1])
        with open(path, encoding="utf-8") as f:
            text = f.read()
        with open(path, "w", encoding="utf-8") as f:
            f.write(text.replace(INFRA, "sp" + "9" * 32))
        self.write("add", "Blog", "apricot-infra")
        before = (self.raw(), self.records(), self.backups())
        done = self.hp("project", "undo", "Apricot", "--yes")
        self.assertEqual(done.returncode, 2, done.stdout + done.stderr)
        self.assertIn("cannot be taken back: apricot-infra, which was closed and opened again: it is in another project now", done.stderr)
        self.assertEqual((self.raw(), self.records(), self.backups()), before)

    def held_elsewhere(self, active):
        """apricot-infra is in Apricot under the id it had before it was closed, and in Blog under its new one: undoing a change that never
        touched it leaves it."""
        self.put_projects(self.raw().decode("utf-8").replace(INFRA, "sp" + "9" * 32), raw=True)
        self.assertIn("sp" + "9" * 32, self.read()["folders"])
        self.write("add", "Blog", "apricot-infra")
        before = self.raw()
        self.write("pause", "Apricot")
        plan = self.plan("Apricot")
        self.assertEqual((plan["plan"][1], plan["undo"]["stays"]), ("  Back: %s." % active, []))
        self.assertNotIn("without a lead", " ".join(plan["plan"]))
        self.write("undo", "Apricot")
        self.assertEqual(self.raw(), before)
        self.write("pause", "Apricot")
        self.write("rename", "Blog", "Journal")                   # not the exact copy this time
        self.write("undo", "Apricot")
        self.assertEqual(self.read()["projects"]["apricot"], json.loads(before.decode("utf-8"))["projects"]["apricot"])

    def test_pc15_a_repair_of_every_project_is_undone_in_one_and_then_in_another(self):             # T-UN-51
        self.two()
        self.put_projects(self.raw().decode("utf-8").replace(INFRA, "sp" + "9" * 32).replace(AMBER, "sp" + "8" * 32), raw=True)
        data = self.read()
        data["names"], data["folders"] = ({"sp" + d * 32: v for d, v in (("9", nine), ("8", eight))} for nine, eight in
                                          (("apricot-infra", "Amber"), tuple(window_folder(n) for n in ("apricot-infra", "Amber"))))
        self.put_projects(json.dumps(data), raw=True)
        before = self.read()["projects"]
        self.write("repair")
        self.assertEqual((self.members("apricot"), self.members("blog")), ([SITE, INFRA], [AMBER]))
        self.write("undo", "Apricot")
        self.assertEqual((self.members("apricot"), self.members("blog")), (before["apricot"]["members"], [AMBER]))
        self.write("undo", "Blog")
        self.assertEqual(self.read()["projects"], before)
        self.write("repair")
        self.write("undo", "Blog")
        self.write("repair", "Blog")                              # the very bytes the first repair left: still a later change of Blog
        self.write("undo", "Apricot")
        self.assertEqual((self.members("apricot"), self.members("blog")), (before["apricot"]["members"], [AMBER]))

    def test_pc33_an_order_and_a_spelling_somebody_gave_since_stay(self):                           # T-UN-52
        self.two()
        self.write("add", "Apricot", "herdr-projects")
        data = self.read()
        shop = data["projects"]["apricot"]
        shop["members"] = ["%s/%s" % (MACHINE, INFRA), SITE] + shop["members"][2:]
        data["projects"]["apricot"] = {k: shop[k] for k in reversed(list(shop))}
        self.put_projects(json.dumps(data), raw=True)
        self.write("undo", "Apricot")
        self.assertEqual((self.members("apricot"), list(self.read()["projects"]["apricot"])), (["%s/%s" % (MACHINE, INFRA), SITE], list(reversed(list(shop)))))
        self.write("remove", "Apricot", "apricot-site")
        self.write("rename", "Blog", "Journal")
        self.write("undo", "Apricot")
        self.assertEqual(self.members("apricot"), ["%s/%s" % (MACHINE, INFRA), SITE])

    def test_pc15_a_closed_space_the_change_never_touched_stays_a_member(self):                     # T-UN-18
        self.two()
        self.write("set", "Apricot", "icon", "S")
        self.held_elsewhere("its active state")

    def test_pc15_a_closed_space_the_change_never_touched_stays_the_lead(self):                     # T-UN-19
        self.two()
        self.write("lead", "Apricot", "--space", "apricot-infra")
        self.held_elsewhere("the news of its tasks")


class OldCopies(UndoCase):
    """Backups an older hp made: no record goes with them."""

    def forget(self):
        shutil.rmtree(os.path.join(self.data, "backups", "changes"))

    def test_pc35_one_with_nothing_written_since_is_taken_back_by_project(self):                    # T-UN-30
        before = self.raw()
        self.write("rename", "Apricot", "Shop")
        self.forget()
        self.assertEqual(self.plan("Shop")["plan"][0], "Plan: undo the last change of Shop: rename")
        self.write("undo", "Shop")
        self.assertEqual((self.raw(), self.backups()), (before, []))

    def test_pc35_its_change_is_named_from_its_command(self):                                       # T-UN-34
        for args, title in ((("add", "Apricot", "Amber"), "Undo adding Amber to Apricot?"), (("remove", "Apricot", "apricot-infra"), "Undo taking apricot-infra out of Apricot?"),
                            (("set", "Apricot", "color", "teal"), "Undo the change of the colour of Apricot?"), (("delete", "Apricot"), "Bring back Apricot?")):
            with self.subTest(args=args):
                self.write(*args)
                self.forget()
                self.assertEqual(self.plan("Apricot")["card"]["title"], title)
                self.write("undo", "Apricot")

    def test_pc35_one_with_a_later_change_stays_and_is_said(self):                                  # T-UN-31
        self.write("rename", "Apricot", "Shop")
        self.forget()
        self.two()
        self.write("undo")
        data = self.read()
        data["projects"]["apricot"]["icon"] = "H"
        self.put_projects(json.dumps(data), raw=True)
        said = self.plan(code=2)
        self.assertIn("nothing to undo: no change is kept. Copies of the whole file that an older version made stay in", said)
        self.assertEqual(len(self.backups()), 1)

    def test_pc35_one_that_was_taken_back_in_part_stays(self):                                       # T-UN-33
        self.two()
        self.put_projects(self.raw().decode("utf-8").replace(INFRA, "sp" + "9" * 32).replace(AMBER, "sp" + "8" * 32), raw=True)
        data = self.read()
        data["names"] = {"sp" + "9" * 32: "apricot-infra", "sp" + "8" * 32: "Amber"}
        data["folders"] = {"sp" + "9" * 32: window_folder("apricot-infra"), "sp" + "8" * 32: window_folder("Amber")}
        self.put_projects(json.dumps(data), raw=True)
        self.write("repair")
        self.forget()
        kept = self.backups()
        self.write("undo", "Apricot")
        self.assertEqual((self.members("apricot"), self.members("blog"), self.backups()), ([SITE, "sp" + "9" * 32], [AMBER], kept))

    def test_pc35_a_broken_file_gets_the_whole_copy_back_and_a_name_does_not_help(self):            # T-UN-32
        self.write("rename", "Apricot", "Shop")
        self.put_projects("broken-syntax")
        done = self.hp("project", "undo", "Shop", "--yes")
        self.assertEqual(done.returncode, 4)
        self.assertIn("without a name puts the newest copy of the whole file back", done.stderr)
        self.assertIn("with every project as it was then", " ".join(self.plan()["plan"]))
        self.write("undo")
        self.assertEqual((self.title("apricot"), self.backups(), self.records()), ("Apricot", [], []))


class LeadComesBack(LeadSessionCase, UndoCase):
    """The binding of a lead to its session (PJ-46) is not in projects.json: undo keeps it itself."""

    def setUp(self):
        super().setUp()
        self.window(lead_in="Coordinator")
        self.bind()

    def kept(self):
        with open(self.record, encoding="utf-8") as f:
            return json.load(f)

    def forget_lead(self):
        """What herdr-task's tick does once the project has no lead."""
        with open(self.record, "w", encoding="utf-8") as f:
            f.write("{}")

    def test_pc34_delete_and_undo_give_the_session_its_lead_back(self):                             # T-UN-40
        before, entry = self.raw(), self.kept()["apricot"]
        self.assertEqual(entry["lead"], KEY)
        self.write("delete", "Apricot")
        self.forget_lead()
        plan = self.plan("Apricot")
        self.assertEqual(plan["card"], {"title": "Bring back Apricot?", "button": "Bring back", "note": None, "toast": "It is as it was before.",
                                        "rows": [["Back", "its name, its colour, apricot-site, apricot-infra, Amber and its lead, tab Coordinator in apricot-site."],
                                                 ["Stays", "every tab, session, Assistant and task."]]})
        self.assertEqual(plan["undo"]["leads"], {"Apricot": "back"})
        self.write("undo", "Apricot")
        self.assertEqual((self.raw(), self.kept()["apricot"]), (before, entry))
        self.assertEqual(self.calls()[-3:], ["herdr_task.leads hold", "herdr_task.leads restore apricot %s" % COORD, "herdr_task.leads release"])

    def test_pc34_a_lead_change_goes_back_to_the_session_before_it(self):                           # T-UN-41
        entry = self.kept()["apricot"]
        self.write("lead", "Apricot", "--none")
        self.assertNotIn("apricot", self.kept())
        self.write("undo", "Apricot")
        self.assertEqual(self.kept()["apricot"], entry)

    def test_pc34_a_session_that_is_gone_is_said_and_the_words_stay(self):                          # T-UN-42
        self.write("delete", "Apricot")
        self.forget_lead()
        self.scenario(again="closed")
        plan = self.plan("Apricot")
        self.assertEqual(plan["card"]["rows"], [["Back", "its name, its colour, apricot-site, apricot-infra and Amber."], ["Stays", "Apricot without a lead: the session that led it is closed. "
                                                 "Pick a lead again (Choose a lead… in its menu)."]])
        self.assertEqual(plan["card"]["toast"], "The session that led is closed: pick a lead again.")
        self.assertEqual(plan["undo"]["leads"], {"Apricot": "closed"})
        self.write("undo", "Apricot")
        self.assertTrue(self.read()["projects"]["apricot"]["lead"].startswith("tab:"))
        self.assertEqual(self.kept()["apricot"]["at"], COORD)              # its own closed session: nobody else in that tab is taken for it

    def test_pc16_a_lead_that_cannot_be_set_leaves_everything_as_it_was(self):                      # T-UN-43
        self.write("delete", "Apricot")
        self.forget_lead()
        before, records, backups = self.raw(), self.records(), self.backups()
        self.scenario(restore="couldn't mark the lead of apricot")
        done = self.hp("project", "undo", "Apricot", "--yes")
        self.assertEqual(done.returncode, 6, done.stdout + done.stderr)
        self.assertEqual((self.raw(), self.records(), self.backups(), self.kept()), (before, records, backups, {}))
        undone = os.path.join(self.data, "backups", "undone")
        self.assertEqual(os.listdir(undone) if os.path.isdir(undone) else [], [])
        self.scenario(restore=None)
        self.write("undo", "Apricot")
        self.assertIn("apricot", self.read()["projects"])

    def test_pc34_a_rename_undone_leaves_the_lead_alone(self):                                      # T-UN-44
        self.write("rename", "Apricot", "Shop")
        before = len(self.calls())
        self.write("undo", "Shop")
        self.assertEqual([c for c in self.calls()[before:] if "leads" in c], [])

    def test_pc34_another_session_of_the_same_tab_goes_back_too(self):                              # T-UN-45
        self.window(lead_in="Coordinator", others=[(COORD2, "Coordinator", "claude-code")])
        before, entry = self.raw(), self.kept()["apricot"]
        self.write("lead", "Apricot", "--session", COORD2)
        self.assertEqual((self.raw(), self.kept()["apricot"]["at"]), (before, COORD2))
        goes = ["Goes", "the session picked since in tab Coordinator in apricot-site as the lead of Apricot."]
        self.scenario(again="closed")
        self.assertEqual(self.plan("Apricot")["card"]["rows"], [goes, ["Stays", "Apricot without a lead: the session that led it is closed. "
                                                                      "Pick a lead again (Choose a lead… in its menu)."]])
        self.scenario(again=None)
        self.assertEqual(self.plan("Apricot")["card"]["rows"], [["Back", "the session that led it before."], goes, ["Stays", "every tab, session, Assistant and task."]])
        self.write("undo", "Apricot")
        self.assertEqual((self.raw(), self.kept()["apricot"]), (before, entry))

    def test_pc34_a_pick_of_one_session_goes_back_to_the_tab(self):                                  # T-UN-46
        self.window(lead_in="Coordinator", others=[(COORD2, "Coordinator", "claude-code")])
        self.forget_lead()
        self.write("lead", "Apricot", "--session", COORD2)
        card = self.plan("Apricot")["card"]
        self.assertEqual(card["rows"][0], ["Goes", "the pick of one session in tab Coordinator in apricot-site as the lead of Apricot."])
        self.assertIn("Which session led Apricot was not kept", card["note"])


if __name__ == "__main__":
    unittest.main()
