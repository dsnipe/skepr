"""HP-39 (space identity, step I1): folders recorded by every write, three words
(reopened / closed / away or cannot tell) in show, list, status and add/remove/new, repair with --space/--as. Processes against the
fakes; nothing touches the real ~/.config or ~/.local."""
import json

from projects.integration.test_project import ProjectCase, SITE_NAME, INFRA_NAME
from projects.integration.test_project_stale import DEAD, StaleCase, window_folder
from projects.support import fixtures
from projects.support.fixtures import AMBER, INFRA, SITE

TWIN = "sp" + "7" * 32


class Recorded(StaleCase):
    """The file records the folders, so the open SITE is "reopened" (PJ-44)."""

    def setUp(self):
        ProjectCase.setUp(self)
        self.stale_file(folders=True)


class Words(Recorded):
    def test_pj44_show_says_reopened_as_with_the_fix_and_the_json_has_it(self):                              # T-ID-40
        out = self.hp("project", "show", "apricot").stdout
        self.assertIn("%s (reopened as %s; not written yet: hp project repair Apricot)" % (SITE_NAME, SITE_NAME), out)
        done, data = self.run_json("project", "show", "apricot")
        self.assertEqual(data["project"]["reopened"], {SITE_NAME: SITE_NAME})

    def test_pj44_list_counts_the_spaces_that_are_not_open_with_their_word(self):                            # T-ID-41
        out = self.hp("project", "list").stdout
        self.assertRegex(out, r"apricot\s+Apricot.*2 spaces \(1 reopened\)")
        done, data = self.run_json("project", "list")
        self.assertEqual(data["projects"][0]["not_open"], {"reopened": 1})

    def test_pj44_status_says_reopened_as(self):                                                              # T-ID-42
        self.scenario(data={"task_list_all": fixtures.task_listing("member-started")})
        out = self.hp("status", "apricot").stdout
        self.assertRegex(out, r"%s\s+reopened as %s" % (SITE_NAME, SITE_NAME))
        done, data = self.run_json("status", "apricot")
        entry = next(s for s in data["projects"][0]["spaces"] if s["name"] == SITE_NAME)
        self.assertEqual((entry["state"], entry["reopened_as"]), ("reopened", SITE_NAME))

    def test_pj44_a_renamed_and_reopened_space_is_closed_not_guessed(self):                                   # T-ID-43
        data = self.read()
        data["names"][DEAD] = "old-name"
        self.put_projects(json.dumps(data, indent=2), raw=True)
        out = self.hp("project", "show", "apricot").stdout
        self.assertIn("old-name (closed)", out)
        self.assertNotIn("reopened as", out)

    def test_pj44_a_space_of_another_machine_is_away_and_a_list_that_does_not_answer_is_cannot_tell(self):    # T-ID-44
        data = self.read()
        data["projects"]["apricot"]["members"] = ["far/" + DEAD, INFRA]
        data["names"]["far/" + DEAD] = "edge"
        self.put_projects(json.dumps(data, indent=2), raw=True)
        self.assertIn("(away: another machine)", self.hp("project", "show", "apricot").stdout)
        self.assertRegex(self.hp("project", "list").stdout, r"2 spaces \(1 away\)")
        self.stale_file(folders=True)
        self.scenario(commands={"herdr-app ls": {"exit": 1, "stderr": "window closed"}})
        out = self.hp("project", "show", "apricot").stdout
        self.assertNotIn("closed", out)
        self.assertNotIn("reopened", out)
        self.assertIn("nothing can be told", out)

    def test_pj44_two_open_spaces_of_the_recorded_name_and_folder_are_ambiguous(self):                      # T-ID-45
        app = fixtures.ref("herdr-app-ls.json")
        site = next(s for s in app["spaces"] if s["name"] == SITE_NAME)
        app["spaces"].append(dict(site, id=TWIN))
        self.scenario(data={"herdr_app_ls": app})
        out = self.hp("project", "show", "apricot").stdout
        self.assertIn("%s (ambiguous: 2 open spaces are called" % SITE_NAME, out)
        done = self.hp("project", "repair", "apricot", "--yes")
        self.assertIn("stays as it is", done.stdout)
        self.assertEqual(self.members(), [DEAD, INFRA])


class Repairs(Recorded):
    def test_pj44_repair_of_a_reopened_space_is_labelled_reopened_and_writes_the_new_id_and_its_folder(self):        # T-ID-50
        plan = self.hp("project", "repair", "apricot").stdout
        self.assertNotIn("folder not recorded", plan)
        self.write("repair", "apricot")
        data = self.read()
        self.assertEqual(self.members(), [SITE, INFRA])
        self.assertEqual(data["folders"], {SITE: window_folder(SITE_NAME), INFRA: window_folder(INFRA_NAME)})
        self.assertNotIn(DEAD, json.dumps(data))
        self.write("undo")
        self.assertEqual(self.members(), [DEAD, INFRA])

    def test_pj43_repair_backfills_the_folders_of_the_open_spaces_of_a_file_that_has_none_and_then_has_nothing_to_do(self):   # T-ID-51
        self.put_projects("no-lead-two-spaces")
        done = self.hp("project", "repair", "apricot")
        self.assertIn("record the names and folders", done.stdout)
        self.write("repair", "apricot")
        self.assertEqual(self.read()["folders"], {SITE: window_folder(SITE_NAME), INFRA: window_folder(INFRA_NAME)})
        again = self.hp("project", "repair", "apricot", "--yes")
        self.assertIn("Nothing to do", again.stdout)
        self.assertEqual(len(self.backups()), 1)

    def test_pj44_repair_refuses_with_code_6_and_writes_nothing_when_the_list_is_empty(self):                    # T-ID-52
        before = self.raw()
        self.scenario(data={"herdr_app_ls": {"spaces": []}, "assistants": []})
        done = self.hp("project", "repair", "apricot", "--yes")
        self.assertEqual(done.returncode, 6, done.stdout + done.stderr)
        self.assertEqual((self.raw(), self.backups()), (before, []))

    def test_pj44_an_empty_herdr_app_ls_is_no_list_even_when_the_assistants_directory_lists_spaces(self):       # T-ID-54
        before = self.raw()
        self.scenario(data={"herdr_app_ls": {"spaces": []}})
        done = self.hp("project", "repair", "apricot", "--yes")
        self.assertEqual(done.returncode, 6, done.stdout + done.stderr)
        out = self.hp("project", "show", "apricot").stdout
        self.assertNotIn("closed", out)
        self.assertNotIn("reopened", out)
        self.assertIn("nothing can be told", out)
        self.assertEqual((self.raw(), self.backups()), (before, []))

    def test_pj44_a_list_with_only_another_machines_spaces_is_no_list_for_this_machine(self):                       # T-ID-55
        before = self.raw()
        app = fixtures.ref("herdr-app-ls.json")
        app["spaces"] = [dict(app["spaces"][0], machine="far-away-machine")]
        self.scenario(data={"herdr_app_ls": app})
        done = self.hp("project", "repair", "apricot", "--yes")
        self.assertEqual(done.returncode, 6, done.stdout + done.stderr)
        self.assertEqual((self.raw(), self.backups()), (before, []))

    def test_pj44_with_an_old_file_the_name_only_offer_is_labelled_in_the_plan(self):                           # T-ID-53
        self.stale_file()
        plan = self.hp("project", "repair", "apricot").stdout
        self.assertIn("same name, folder not recorded", plan)


class Explicit(Recorded):
    def renamed(self, name="old-name", **extra):
        data = self.read()
        data["names"][DEAD] = name
        self.put_projects(json.dumps(data, indent=2), raw=True)

    def test_pj44_space_and_as_repair_a_renamed_space_with_the_same_plan_backup_log_and_undo(self):             # T-ID-60
        self.renamed()
        plan = self.hp("project", "repair", "apricot", "--space", "old-name", "--as", SITE_NAME)
        self.assertEqual(plan.returncode, 0, plan.stderr)
        self.assertIn("(chosen by you)", plan.stdout)
        self.assertIn('its name was "old-name"', plan.stdout)
        self.assertIn("Nothing written", plan.stdout)
        self.write("repair", "apricot", "--space", "old-name", "--as", SITE_NAME)
        self.assertEqual(self.members(), [SITE, INFRA])
        self.assertEqual(self.read()["names"][SITE], SITE_NAME)
        self.assertEqual(self.log_lines()[-1]["command"], "repair apricot --space old-name --as %s" % SITE_NAME)
        self.assertEqual(len(self.backups()), 1)
        self.write("undo")
        self.assertEqual(self.members(), [DEAD, INFRA])

    def test_pj44_as_takes_an_id_for_two_namesakes(self):                                                          # T-ID-61
        app = fixtures.ref("herdr-app-ls.json")
        site = next(s for s in app["spaces"] if s["name"] == SITE_NAME)
        app["spaces"].append(dict(site, id=TWIN))
        self.scenario(data={"herdr_app_ls": app})
        self.write("repair", "apricot", "--space", SITE_NAME, "--as", TWIN)
        self.assertEqual(self.members(), [TWIN, INFRA])

    def test_pj44_the_explicit_form_never_guesses_or_moves_a_space_between_projects(self):                       # T-ID-62
        self.renamed()
        before = self.raw()
        for args, why in ((("--space", "old-name"), "go together"), (("--as", SITE_NAME), "go together"),
                          (("--space", "nobody", "--as", SITE_NAME), "is not a closed space"),
                          (("--space", "old-name", "--as", "no-such-space"), "No space called"),
                          (("--space", INFRA_NAME, "--as", SITE_NAME), "is not a closed space")):
            done = self.hp("project", "repair", "apricot", *args, "--yes")
            self.assertEqual(done.returncode, 2, (args, done.stdout, done.stderr))
            self.assertIn(why, done.stderr)
        data = self.read()
        data["projects"]["other"] = {"title": "Other", "members": [SITE, AMBER]}
        self.put_projects(json.dumps(data, indent=2), raw=True)
        before = self.raw()
        done = self.hp("project", "repair", "apricot", "--space", "old-name", "--as", SITE_NAME, "--yes")
        self.assertEqual(done.returncode, 2)
        self.assertIn("is in Other already", done.stderr)
        self.assertEqual(self.raw(), before)

    def test_pj44_the_explicit_form_needs_the_project_and_a_list_that_answered(self):                              # T-ID-63
        done = self.hp("project", "repair", "--space", "old-name", "--as", SITE_NAME)
        self.assertEqual(done.returncode, 2)
        self.assertIn("need the project", done.stderr)
        self.renamed()
        self.scenario(commands={"herdr-app ls": {"exit": 1, "stderr": "window closed"}})
        done = self.hp("project", "repair", "apricot", "--space", "old-name", "--as", SITE_NAME, "--yes")
        self.assertEqual(done.returncode, 6)


class Writes(ProjectCase):
    def test_pj43_every_write_records_names_and_folders_of_the_projects_spaces_and_drops_unused_entries(self):         # T-ID-70
        data = self.read()
        data["names"] = {"sp" + "5" * 32: "gone"}
        data["folders"] = {"sp" + "5" * 32: "/gone"}
        self.put_projects(json.dumps(data, indent=2), raw=True)
        self.write("rename", "apricot", "Apricot Shop")
        after = self.read()
        self.assertEqual(after["folders"], {SITE: window_folder(SITE_NAME), INFRA: window_folder(INFRA_NAME)})
        self.assertEqual(after["names"], {SITE: SITE_NAME, INFRA: INFRA_NAME})

    def test_pj44_add_by_name_says_when_the_folder_is_not_the_recorded_one(self):                                       # T-ID-73
        StaleCase.stale_file(self, folders=True)
        data = self.read()
        data["folders"][DEAD] = "/somewhere/else"
        self.put_projects(json.dumps(data, indent=2), raw=True)
        plan = self.hp("project", "add", "apricot", SITE_NAME).stdout
        self.assertIn("replaces the closed entry %s" % SITE_NAME, plan)
        self.assertIn("its folder was /somewhere/else", plan)

    def test_pj43_add_of_a_reopened_space_by_name_plans_no_duplicate_and_remove_finds_a_reopened_member_by_name(self):    # T-ID-71
        StaleCase.stale_file(self, folders=True)
        plan = self.hp("project", "add", "apricot", SITE_NAME)
        self.assertIn("replaces the closed entry %s" % SITE_NAME, plan.stdout)
        self.write("add", "apricot", SITE_NAME)
        self.assertEqual(self.read()["projects"]["apricot"]["members"], [SITE, INFRA])
        StaleCase.stale_file(self, folders=True)
        self.write("remove", "apricot", SITE_NAME)           # the open space of that name is not a member: the closed entry goes
        self.assertEqual(self.read()["projects"]["apricot"]["members"], [INFRA])

    def test_pj44_new_with_a_reopened_space_says_which_project_still_names_its_old_id(self):                          # T-ID-72
        StaleCase.stale_file(self, folders=True)
        plan = self.hp("project", "new", "Fresh", "--space", SITE_NAME)
        self.assertEqual(plan.returncode, 0, plan.stderr)
        self.assertIn("project Apricot still names its old id (Repair… in its menu)", plan.stdout)
        self.assertNotIn("hp project", plan.stdout.split("Changes to")[0])
