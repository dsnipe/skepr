"""HP-32 (stale space ids): hp project repair, add and remove next to a closed space, show and status saying "closed"
(PC-24..PC-27, CLI-30). Processes against the fakes; nothing touches the real ~/.config or ~/.local."""
import json

from projects.integration.test_project import ProjectCase, SITE_NAME, INFRA_NAME
from projects.support import fixtures
from projects.support.fixtures import AMBER, INFRA, SITE

DEAD = "sp" + "9" * 32                       # the id the space called apricot-site had before it was closed and opened again
DEAD2 = "sp" + "8" * 32


def window_folder(name):
    return next(s["folder"] for s in fixtures.ref("herdr-app-ls.json")["spaces"] if s["name"] == name)


class StaleCase(ProjectCase):
    def setUp(self):
        super().setUp()
        self.stale_file()

    def stale_file(self, folders=False, **project):
        """Apricot: the closed apricot-site (DEAD) and the open apricot-infra; SITE is the same space opened again under a new id.
        `folders`: the file records the folders (PJ-43), so SITE is "reopened"; without them it is only an offer by name."""
        data = fixtures.project_data("no-lead-two-spaces")
        data["projects"]["apricot"].update(dict({"members": [DEAD, INFRA]}, **project))
        data["names"] = {DEAD: SITE_NAME, INFRA: INFRA_NAME}
        if folders:
            data["folders"] = {DEAD: window_folder(SITE_NAME), INFRA: window_folder(INFRA_NAME)}
        self.put_projects(json.dumps(data, indent=2), raw=True)

    def members(self, slug="apricot"):
        return self.read()["projects"][slug]["members"]


class Repair(StaleCase):
    def test_pc25_without_yes_it_prints_the_plan_and_the_diff_and_writes_nothing(self):                       # T-STL-100
        before = self.raw()
        done = self.hp("project", "repair", "apricot")
        self.assertEqual(done.returncode, 0, done.stderr)
        self.assertIn("Plan: repair Apricot: 1 closed entry replaced by the space reopened", done.stdout)
        self.assertIn(SITE_NAME, done.stdout)
        self.assertIn("Nothing written. Run it again with --yes", done.stdout)
        self.assertRegex(done.stdout, r"-\s+\"%s\"" % DEAD)
        self.assertRegex(done.stdout, r"\+\s+\"%s\"" % SITE)
        self.assertEqual((self.raw(), self.backups(), self.log_lines()), (before, [], []))

    def test_pc25_yes_swaps_the_id_in_members_and_names_keeps_a_backup_and_logs_it(self):                       # T-STL-101
        self.write("repair", "apricot")
        data = self.read()
        self.assertEqual(self.members(), [SITE, INFRA])
        self.assertEqual(data["names"], {SITE: SITE_NAME, INFRA: INFRA_NAME})
        self.assertEqual(len(self.backups()), 1)
        line = self.log_lines()[-1]
        self.assertTrue(line["command"].startswith("repair apricot"), line)

    def test_pc25_dry_run_never_writes_even_with_yes(self):                                                   # T-STL-102
        before = self.raw()
        done = self.hp("project", "repair", "apricot", "--yes", "--dry-run")
        self.assertEqual(done.returncode, 0, done.stderr)
        self.assertEqual((self.raw(), self.backups()), (before, []))

    def test_pc25_undo_gives_the_file_back_byte_for_byte(self):                                               # T-STL-103
        before = self.raw()
        self.write("repair", "apricot")
        self.write("undo")
        self.assertEqual(self.raw(), before)

    def test_pc25_json_carries_the_plan_the_diff_and_whether_it_was_written(self):                             # T-STL-104
        done, data = self.run_json("project", "repair", "apricot", "--dry-run")
        self.assertEqual(done.returncode, 0, done.stderr)
        self.assertEqual((data["changed"], data["written"]), (True, False))
        self.assertTrue(data["plan"][0].startswith("Plan: repair Apricot"))
        self.assertTrue(data["diff"])

    def test_pc25_without_a_project_it_looks_at_every_project_and_leaves_the_clean_ones_alone(self):             # T-STL-105
        data = self.read()
        data["projects"]["docs"] = {"title": "Docs", "members": [AMBER]}
        self.put_projects(json.dumps(data, indent=2), raw=True)
        done = self.hp("project", "repair", "--yes")
        self.assertEqual(done.returncode, 0, done.stderr)
        self.assertEqual(self.members(), [SITE, INFRA])
        self.assertEqual(self.members("docs"), [AMBER])
        self.assertIn("Apricot", done.stdout)

    def test_pc25_a_project_with_nothing_closed_is_nothing_to_do(self):                                       # T-STL-106
        data = fixtures.project_data("no-lead-two-spaces")           # every space open, every folder recorded: nothing to record either (HP-39)
        data["names"] = {SITE: SITE_NAME, INFRA: INFRA_NAME}
        data["folders"] = {SITE: window_folder(SITE_NAME), INFRA: window_folder(INFRA_NAME)}
        self.put_projects(json.dumps(data, indent=2), raw=True)
        before = self.raw()
        done = self.hp("project", "repair", "apricot", "--yes")
        self.assertEqual(done.returncode, 0, done.stderr)
        self.assertIn("Nothing to do", done.stdout)
        self.assertEqual((self.raw(), self.backups(), self.log_lines()), (before, [], []))

    def test_pc25_a_closed_entry_with_no_twin_stays_and_the_plan_says_why(self):                                # T-STL-107
        data = self.read()
        data["names"][DEAD] = "no-such-space"
        self.put_projects(json.dumps(data, indent=2), raw=True)
        before = self.raw()
        done = self.hp("project", "repair", "apricot", "--yes")
        self.assertEqual(done.returncode, 0, done.stderr)
        self.assertIn('no open space is called "no-such-space"', done.stdout)
        self.assertIn("stays as it is", done.stdout)
        self.assertEqual(self.read()["projects"], json.loads(before)["projects"])        # nothing replaced: only names and folders may be recorded (HP-39)

    def test_pc25_two_open_spaces_with_the_name_are_never_guessed_between(self):                               # T-STL-108
        app = fixtures.ref("herdr-app-ls.json")
        site = next(s for s in app["spaces"] if s["name"] == SITE_NAME)
        twin = dict(site, id="sp" + "7" * 32)
        app["spaces"].append(twin)
        self.scenario(data={"herdr_app_ls": app})
        before = self.raw()
        done = self.hp("project", "repair", "apricot", "--yes")
        self.assertIn("2 open spaces are called", done.stdout)
        self.assertEqual(self.read()["projects"], json.loads(before)["projects"])

    def test_pc25_a_tab_lead_follows_its_space_and_keeps_its_tab_name(self):                                     # T-STL-109
        self.stale_file(lead="tab:%s#Coordinator" % DEAD, members=[INFRA])
        done = self.hp("project", "repair", "apricot", "--yes")
        self.assertEqual(done.returncode, 0, done.stderr)
        self.assertEqual(self.read()["projects"]["apricot"]["lead"], "tab:%s#Coordinator" % SITE)
        self.assertIn("stays the lead wherever in its space it is put", done.stdout)

    def test_pc25_links_follow_too_and_the_result_stays_valid(self):                                           # T-STL-110
        self.stale_file(lead=INFRA, members=[DEAD, AMBER], links=[{"from": "space:%s" % DEAD, "to": "space:%s" % AMBER, "note": "x"}])
        self.write("repair", "apricot")
        project = self.read()["projects"]["apricot"]
        self.assertEqual((project["members"], project["links"][0]["from"]), ([SITE, AMBER], "space:" + SITE))
        self.assertEqual(self.hp("validate").returncode, 0)

    def test_pc25_a_twin_that_another_project_holds_is_not_taken(self):                                        # T-STL-111
        data = self.read()
        data["projects"]["other"] = {"title": "Other", "members": [SITE, AMBER]}
        self.put_projects(json.dumps(data, indent=2), raw=True)
        before = self.raw()
        done = self.hp("project", "repair", "apricot", "--yes")
        self.assertIn("is in project Other already", done.stdout)
        self.assertEqual(self.read()["projects"], json.loads(before)["projects"])

    def test_pc24_when_herdr_does_not_list_the_window_nothing_is_judged_and_the_code_is_6(self):                   # T-STL-112
        before = self.raw()
        self.scenario(commands={"herdr-app ls": {"exit": 1, "stderr": "window closed"}})
        done = self.hp("project", "repair", "apricot", "--yes")
        self.assertEqual(done.returncode, 6, done.stdout + done.stderr)
        self.assertIn("herdr-app ls is not answering", done.stderr)
        self.assertEqual(self.raw(), before)

    def test_pc25_a_members_assistant_is_refused_like_for_every_write(self):                                      # T-STL-113
        before = self.raw()
        done = self.hp("project", "repair", "apricot", "--dry-run", terminal="t1cf")
        self.assertEqual(done.returncode, 1, done.stdout + done.stderr)
        self.assertIn("ask the person", done.stderr)
        self.assertEqual(self.raw(), before)

    def test_pc25_an_unknown_project_is_a_usage_error(self):                                                  # T-STL-114
        done = self.hp("project", "repair", "nope")
        self.assertEqual(done.returncode, 2)
        self.assertIn("no project", done.stderr)

    def test_pc25_without_a_file_there_is_nothing_to_repair(self):                                            # T-STL-115
        import os
        os.unlink(self.projects_path)
        done = self.hp("project", "repair")
        self.assertEqual(done.returncode, 0, done.stdout + done.stderr)
        self.assertIn("no projects", done.stdout + done.stderr)

    def test_cli30_help_lists_repair(self):                                                                   # T-STL-116
        self.assertIn("repair", self.hp("project", "--help").stdout)


class AddRemove(StaleCase):
    def test_pc26_add_of_the_reopened_space_replaces_the_closed_entry_instead_of_adding_a_duplicate(self):          # T-STL-120
        done = self.hp("project", "add", "apricot", SITE_NAME)
        self.assertIn("replaces the closed entry %s" % SITE_NAME, done.stdout)
        self.write("add", "apricot", SITE_NAME)
        self.assertEqual(self.members(), [SITE, INFRA])
        self.assertEqual(self.read()["names"], {SITE: SITE_NAME, INFRA: INFRA_NAME})
        self.assertEqual(self.undo_rows()[:2], [["Back", "the closed %s." % SITE_NAME], ["Goes", "%s from Apricot." % SITE_NAME]])          # not one name twice (SB-71)

    def test_pc24_a_space_that_is_out_of_reach_is_not_called_closed_by_an_undo(self):                              # T-STL-123
        app, hc = fixtures.ref("herdr-app-ls.json"), dict(fixtures.ref("hc-ls.json"), machines=[{"name": "box-east", "state": "connected"}])
        self.scenario(data={"herdr_app_ls": app, "hc_ls": hc})
        self.write("add", "apricot", "demo-verify")
        away = dict(app, spaces=[s for s in app["spaces"] if s["name"] != "demo-verify"])
        self.scenario(data={"herdr_app_ls": away, "hc_ls": dict(hc, machines=[{"name": "box-east", "state": "disconnected"}])})
        self.assertEqual(self.undo_rows()[0], ["Goes", "demo-verify from Apricot."])

    def undo_rows(self):
        return json.loads(self.hp("project", "undo", "apricot", "--dry-run", "--json").stdout)["card"]["rows"]

    def test_pc26_remove_takes_the_closed_entry_out_by_its_recorded_name_and_the_plan_says_closed_space(self):        # T-STL-121
        done = self.hp("project", "remove", "apricot", SITE_NAME)
        self.assertEqual(done.returncode, 0, done.stderr)
        self.assertIn("closed space", done.stdout)
        self.write("remove", "apricot", SITE_NAME)
        self.assertEqual(self.members(), [INFRA])
        self.assertEqual(self.undo_rows()[0], ["Back", "the closed %s." % SITE_NAME])

    def test_pc26_remove_of_a_name_nobody_has_is_still_the_old_refusal(self):                                     # T-STL-122
        done = self.hp("project", "remove", "apricot", "nothing-like-it")
        self.assertEqual(done.returncode, 2)
        self.assertIn("No space called", done.stderr)


class Wording(StaleCase):
    def test_pc27_show_says_closed_and_reopened_as_the_space_with_that_name(self):                               # T-STL-130
        out = self.hp("project", "show", "apricot").stdout
        self.assertIn("%s (closed; a space of that name is open, but its folder was never recorded: hp project repair Apricot)" % SITE_NAME, out)
        self.assertNotIn("not in the window now", out)
        self.assertIn(INFRA_NAME, out)

    def test_pc27_show_says_plain_closed_when_no_open_space_has_the_name(self):                                    # T-STL-131
        data = self.read()
        data["names"][DEAD] = "no-such-space"
        self.put_projects(json.dumps(data, indent=2), raw=True)
        out = self.hp("project", "show", "apricot").stdout
        self.assertIn("no-such-space (closed)", out)

    def test_pc27_show_json_lists_the_closed_spaces_and_their_reopened_names(self):                                  # T-STL-132
        done, data = self.run_json("project", "show", "apricot")
        self.assertEqual(done.returncode, 0, done.stderr)
        self.assertEqual(data["project"]["gone"], [SITE_NAME])
        self.assertEqual(data["project"]["reopened"], {})              # no folder was recorded: an offer by name, not a reopened space

    def test_pc27_status_says_closed_and_reopened_as_instead_of_unknown(self):                                      # T-STL-133
        self.scenario(data={"task_list_all": fixtures.task_listing("member-started")})
        done = self.hp("status", "apricot")
        self.assertEqual(done.returncode, 0, done.stderr)
        self.assertRegex(done.stdout, r"%s\s+closed \(a space of that name is open, but its folder was never recorded\)" % SITE_NAME)
        done, data = self.run_json("status", "apricot")
        entry = next(s for s in data["projects"][0]["spaces"] if s["name"] == SITE_NAME)
        self.assertEqual((entry["state"], entry["reopened_as"]), ("closed", None))

    def test_pc27_nothing_is_called_closed_while_herdr_does_not_answer(self):                                        # T-STL-134
        self.scenario(commands={"herdr-app ls": {"exit": 1, "stderr": "window closed"}})
        out = self.hp("project", "show", "apricot").stdout
        self.assertNotIn("closed", out)
