"""hp project (docs/projects/09 section 3.8, PC-*, HP-24, rollout R4 and R5): create and change projects by names, with a plan, a backup, a
log, an undo and a guard. Processes against the fakes; nothing touches the real ~/.config or ~/.local."""
import io
import json
import os
import unicodedata
import unittest
from unittest import mock

from hp import cli
from projects.support import fixtures
from projects.support.fixtures import COORD, INFRA, SITE
from projects.support.sandbox import SandboxTestCase

SITE_NAME, INFRA_NAME, AMBER_NAME = "apricot-site", "apricot-infra", "Amber"
# Names in Cyrillic, by code point (test_sources keeps the letters themselves out of the files): "shop", "my" and "stock" in Russian.
SHOP_RU, MY_RU, STOCK_RU = ("".join(map(chr, codes)) for codes in
                            ((0x41C, 0x430, 0x433, 0x430, 0x437, 0x438, 0x43D), (0x41C, 0x43E, 0x439), (0x421, 0x43A, 0x43B, 0x430, 0x434)))


class ProjectCase(SandboxTestCase):
    def setUp(self):
        super().setUp()
        self.put_projects("no-lead-two-spaces")          # Apricot: apricot-site + apricot-infra, no lead

    def read(self):
        with open(self.projects_path, encoding="utf-8") as f:
            return json.load(f)

    def raw(self):
        with open(self.projects_path, "rb") as f:
            return f.read()

    def backups(self):
        folder = os.path.join(self.data, "backups")
        return sorted(n for n in os.listdir(folder) if n.startswith("projects.json.")) if os.path.isdir(folder) else []

    def log_lines(self):
        path = os.path.join(self.data, "log", "project.log")
        if not os.path.exists(path):
            return []
        with open(path, encoding="utf-8") as f:
            return [json.loads(line) for line in f.read().splitlines()]

    def run_json(self, *args, **kw):
        done = self.hp(*args, "--json", **kw)
        return done, (json.loads(done.stdout) if done.stdout.strip().startswith("{") else None)

    def write(self, *args, **kw):
        """A write with --yes; fails the test when it did not exit 0."""
        done = self.hp("project", *args, "--yes", **kw)
        self.assertEqual(done.returncode, 0, done.stdout + done.stderr)
        return done


class ReadOnly(ProjectCase):
    def test_pc1_list_shows_projects_by_names_and_writes_nothing(self):                        # T-PC-01
        before = self.raw()
        done = self.hp("project", "list")
        self.assertEqual(done.returncode, 0, done.stderr)
        self.assertRegex(done.stdout, r"apricot\s+Apricot\s+active\s+no lead\s+2 spaces")
        self.assertNotIn(SITE, done.stdout)
        self.assertEqual(self.raw(), before)
        self.assertEqual(self.backups(), [])
        self.assertEqual(self.log_lines(), [])

    def test_pc1_list_with_no_file_says_so(self):                                              # T-PC-02
        os.unlink(self.projects_path)
        done = self.hp("project", "list")
        self.assertEqual(done.returncode, 0, done.stderr)
        self.assertIn("no projects", done.stdout)

    def test_pc1_show_is_a_card_with_names_not_ids(self):                                      # T-PC-03
        self.put_projects("star")
        done = self.hp("project", "show", "Apricot")
        self.assertEqual(done.returncode, 0, done.stderr)
        out = done.stdout
        self.assertIn("Project Apricot (apricot)", out)
        self.assertRegex(out, r"Lead:\s+the Assistant of Amber")
        self.assertRegex(out, r"Members:\s+apricot-site, apricot-infra")
        self.assertNotIn(SITE, out)

    def test_pc1_show_names_a_tab_lead_and_a_space_gone_from_the_window(self):                # T-PC-04
        self.put_projects("tab-lead")
        out = self.hp("project", "show", "apricot").stdout
        self.assertRegex(out, r'Lead:\s+your session, picked in the tab "Coordinator" in apricot-site')
        data = self.read()
        data["projects"]["apricot"]["members"].append("sp" + "1" * 32)
        self.put_projects(json.dumps(data), raw=True)
        out = self.hp("project", "show", "apricot").stdout
        self.assertIn("(closed)", out)                                  # HP-32: a space that is not in the window is closed (PC-27)
        self.assertNotIn("not in the window now", out)

    def test_pc1_show_and_list_have_json(self):                                                # T-PC-05
        done, data = self.run_json("project", "show", "apricot")
        self.assertEqual(done.returncode, 0, done.stderr)
        self.assertEqual((data["schema"], data["project"]["slug"], data["project"]["title"]), (1, "apricot", "Apricot"))
        self.assertEqual(data["project"]["members"], [SITE_NAME, INFRA_NAME])
        done, data = self.run_json("project", "list")
        self.assertEqual([p["slug"] for p in data["projects"]], ["apricot"])

    def test_pc1_an_unknown_project_is_a_usage_error_with_the_choices(self):                  # T-PC-06
        done = self.hp("project", "show", "nope")
        self.assertEqual(done.returncode, 2)
        self.assertIn("no project", done.stderr)
        self.assertIn("Apricot", done.stderr)

    def test_pc1_a_project_is_found_by_id_title_or_title_in_any_case(self):                    # T-PC-07
        for name in ("apricot", "Apricot", "aPricot"):
            self.assertEqual(self.hp("project", "show", name).returncode, 0, name)


class Ambiguity(ProjectCase):
    def two_projects(self, a_title="Alpha", b_title="Beta"):
        data = self.read()
        base = data["projects"]["apricot"]
        data["projects"] = {"alpha": dict(base, title=a_title, members=[SITE]), "beta": dict(base, title=b_title, members=[INFRA])}
        self.put_projects(json.dumps(data), raw=True)

    def test_pc1_a_name_that_two_projects_answer_to_is_ambiguous_and_lists_them(self):             # T-PC-08
        self.two_projects(a_title="Beta", b_title="Second")  # alpha's title reads like beta's id
        before = self.raw()
        for args in (("show", "beta"), ("delete", "beta", "--yes"), ("remove", "beta", INFRA_NAME, "--yes")):
            done = self.hp("project", *args)
            self.assertEqual(done.returncode, 2, args)
            self.assertIn('"beta" is ambiguous', done.stderr)
            self.assertIn("alpha", done.stderr)
        self.assertEqual(self.raw(), before)

    def test_pc1_the_title_as_written_wins_over_another_projects_id(self):                       # T-PC-89
        self.two_projects(a_title="beta", b_title="Second")  # the window names a project by its title
        done, data = self.run_json("project", "show", "beta")
        self.assertEqual(done.returncode, 0, done.stderr)
        self.assertEqual(data["project"]["slug"], "alpha")

    def test_pc4_a_name_that_another_project_has_is_refused_in_any_case_and_form(self):          # T-PC-09
        self.two_projects(a_title="Café Shop", b_title=SHOP_RU)
        before = self.raw()
        decomposed = unicodedata.normalize("NFD", "café shop")
        cases = [("beta", "CAFÉ SHOP", "Café Shop"), ("beta", decomposed, "Café Shop"), ("beta", "ＣＡＦÉ Shop", "Café Shop"),
                 ("alpha", SHOP_RU.upper(), SHOP_RU)]
        for other, name, taken in cases:
            for args in (("rename", other, name), ("new", name, "--space", "Amber")):
                done = self.hp("project", *args, "--yes")
                self.assertEqual(done.returncode, 2, args)
                self.assertIn("There is already a %s." % taken, done.stderr, args)
        self.assertEqual(self.raw(), before)
        self.write("rename", "alpha", "CAFÉ SHOP")                                  # its own name in another case is a change
        self.assertEqual(self.read()["projects"]["alpha"]["title"], "CAFÉ SHOP")

    def test_pc1_an_id_that_reads_like_a_title_is_advised_by_title(self):                       # T-PC-95
        self.two_projects(a_title="Store", b_title="Alpha")                              # "alpha" is the id of Store
        done = self.hp("project", "delete", "alpha")
        self.assertEqual(done.returncode, 2)
        self.assertIn("Type the title of the one you mean exactly", done.stderr)
        for name, slug in (("Store", "alpha"), ("Alpha", "beta")):
            done, shown = self.run_json("project", "show", name)
            self.assertEqual(shown["project"]["slug"], slug, done.stderr)
        self.assertIn("hp project lead Store ", self.hp("project", "show", "Store").stdout)

    def test_pc1_a_title_that_starts_with_a_dash_is_advised_by_its_id(self):                    # T-PC-96
        self.two_projects(a_title="-shop")
        self.assertIn("hp project lead alpha ", self.hp("project", "show", "alpha").stdout)

    def test_pc4_an_id_nobody_sees_blocks_no_name(self):                                        # T-PC-90
        self.two_projects(a_title="Store", b_title="Second")
        self.write("new", "Alpha", "--space", "Amber")                                    # "alpha" is the id of Store
        data = self.read()["projects"]
        self.assertEqual((data["alpha"]["title"], data["alpha-2"]["title"]), ("Store", "Alpha"))
        done, shown = self.run_json("project", "show", "Alpha")
        self.assertEqual(shown["project"]["slug"], "alpha-2", done.stderr)
        self.write("rename", "Second", "Beta")

    def test_pc3_two_tabs_with_one_name_are_ambiguous_exactly_and_ignoring_case(self):             # T-PC-16
        app = fixtures.ref("herdr-app-ls.json")
        site = next(s for s in app["spaces"] if s["name"] == "apricot-site")
        site["tabs"].append(dict(site["tabs"][1], id="tb" + "7" * 32, name="Coordinator"))
        site["tabs"].append(dict(site["tabs"][1], id="tb" + "8" * 32, name="Notes"))
        site["tabs"].append(dict(site["tabs"][1], id="tb" + "9" * 32, name="NOTES"))
        self.scenario(data={"herdr_app_ls": app})
        before = self.raw()
        done = self.hp("project", "lead", "apricot", "--tab", "apricot-site#Coordinator", "--yes")
        self.assertEqual(done.returncode, 2)
        self.assertIn('the tab "Coordinator" in apricot-site is ambiguous', done.stderr)
        done = self.hp("project", "lead", "apricot", "--tab", "apricot-site#notes", "--yes")
        self.assertEqual(done.returncode, 2)
        self.assertIn("ambiguous", done.stderr)
        self.assertIn("Notes", done.stderr)
        self.assertIn("NOTES", done.stderr)
        self.assertEqual(self.raw(), before)
        self.assertEqual(self.hp("project", "lead", "apricot", "--tab", "apricot-site#NOTES", "--yes").returncode, 0)   # exact beats case-folded


class Names(ProjectCase):
    def test_pc2_an_unknown_space_name_lists_close_names_and_free_spaces(self):                # T-PC-10
        before = self.raw()
        done = self.hp("project", "new", "Shop", "--space", "Ambr", "--yes")
        self.assertEqual(done.returncode, 2)
        self.assertIn('No space called "Ambr"', done.stderr)
        self.assertIn("Did you mean Amber?", done.stderr)
        self.assertIn("Spaces not in a project:", done.stderr)
        self.assertNotIn("apricot-site", done.stderr.split("Spaces not in a project:")[1])   # a taken space is not offered as free
        self.assertEqual(self.raw(), before)

    def test_pc2_names_match_ignoring_case_and_the_space_id_is_a_fallback(self):               # T-PC-11
        self.write("new", "Shop", "--space", "AMBER", "--space", "Home")
        self.assertEqual(self.read()["projects"]["shop"]["members"], ["spb757738aa67e5ea8971a86d16a2d7916", "sp4abb9f30ea9d19439397f2abf7a62c47"])
        self.write("new", "Tools", "--space", "spa4fa50783d10bbccd99e428b2863d422" if False else "herdr-projects")

    def test_pc2_two_spaces_with_one_name_is_an_error_listing_both(self):                      # T-PC-12
        app = fixtures.ref("herdr-app-ls.json")
        app["spaces"].append(dict(app["spaces"][0], id="sp" + "2" * 32, folder="/Users/robin/Other"))
        self.scenario(data={"herdr_app_ls": app})
        done = self.hp("project", "new", "Shop", "--space", "Home", "--yes")
        self.assertEqual(done.returncode, 2)
        self.assertIn('"Home" is ambiguous', done.stderr)
        self.assertIn("/Users/robin/Other", done.stderr)
        self.assertNotIn("shop", self.read()["projects"])

    def test_pc2_a_remote_space_is_written_with_its_machine(self):                             # T-PC-13
        self.write("new", "Far", "--space", "demo-verify")
        self.assertEqual(self.read()["projects"]["far"]["members"], ["box-east/spc32c2f70bd86e38ed47ade35f4a253a9"])

    def test_pc3_a_tab_is_named_space_hash_tab_and_a_wrong_tab_lists_the_tabs(self):           # T-PC-14
        done = self.hp("project", "lead", "apricot", "--tab", "apricot-site#Coordnator", "--yes")
        self.assertEqual(done.returncode, 2)
        self.assertIn('No tab called "Coordnator" in apricot-site', done.stderr)
        self.assertIn("Did you mean Coordinator?", done.stderr)
        self.assertIn("Coordinator", done.stderr)
        self.assertEqual(self.hp("project", "lead", "apricot", "--tab", "nohash", "--yes").returncode, 2)

    def test_pc2_herdr_not_answering_is_code_6_and_the_file_is_untouched(self):                # T-PC-15
        before = self.raw()
        self.scenario(commands={"herdr-app ls": {"exit": 1, "stderr": "window closed"},
                                "herdr-task assistants": {"exit": 1, "stderr": "no"}})
        done = self.hp("project", "add", "apricot", "Amber", "--yes")
        self.assertEqual(done.returncode, 6, done.stderr)
        self.assertEqual(self.raw(), before)


class Plan(ProjectCase):
    def test_pc11_without_yes_it_prints_the_plan_and_writes_nothing(self):                     # T-PC-20
        before = self.raw()
        done = self.hp("project", "add", "apricot", "Amber")
        self.assertEqual(done.returncode, 0, done.stderr)
        self.assertIn("Plan: add Amber to Apricot", done.stdout)
        self.assertRegex(done.stdout, r"(?m)^\s*\+\s+\"spb757738aa67e5ea8971a86d16a2d7916\"")      # the short diff
        self.assertIn("Nothing written", done.stdout)
        self.assertEqual(self.raw(), before)
        self.assertEqual((self.backups(), self.log_lines()), ([], []))

    def test_pc11_dry_run_writes_nothing_even_with_yes(self):                                  # T-PC-21
        before = self.raw()
        done = self.hp("project", "add", "apricot", "Amber", "--yes", "--dry-run")
        self.assertEqual(done.returncode, 0, done.stderr)
        self.assertIn("Nothing written", done.stdout)
        self.assertEqual(self.raw(), before)

    def interactive(self, answer, *extra):
        """main() in-process with a terminal on stdin: (exit code, stdout, stderr)."""
        class Tty(io.StringIO):
            def isatty(self):
                return True
        out, err = io.StringIO(), io.StringIO()
        argv = ["project", "add", "apricot", "Amber", "--home", self.home] + list(extra)
        with mock.patch("sys.stdin", Tty(answer)), mock.patch("sys.stdout", out), mock.patch("sys.stderr", err):
            code = cli.main(argv, self.env())
        return code, out.getvalue(), err.getvalue()

    def test_pc11_an_interactive_y_writes_and_anything_else_does_not(self):                    # T-PC-22
        code, out, _err = self.interactive("n\n")
        self.assertEqual(code, 0)
        self.assertEqual(len(self.read()["projects"]["apricot"]["members"]), 2)
        self.assertIn("Nothing written.", out)
        code, out, _err = self.interactive("y\n")
        self.assertEqual(code, 0)
        self.assertEqual(len(self.read()["projects"]["apricot"]["members"]), 3)
        self.assertIn("Written:", out)

    def test_pc11_the_plan_is_on_the_screen_before_the_question_is_asked(self):               # T-PC-26
        for answer in ("y\n", "n\n"):
            _code, out, _err = self.interactive(answer)
            self.assertIn("Plan: add Amber to Apricot", out)
            self.assertLess(out.index("Plan: add Amber"), out.index("Write this change? [y/N] "))
            self.assertLess(out.index("Changes to projects.json:"), out.index("Write this change? [y/N] "))
            self.assertEqual(out.count("Plan: add Amber"), 1)                # not printed a second time after the answer
            if answer == "y\n":
                self.assertGreater(out.index("Written:"), out.index("Write this change? [y/N] "))
                self.hp("project", "remove", "apricot", "Amber", "--yes")

    def test_pc11_with_json_the_question_goes_to_stderr_and_stdout_is_one_document(self):     # T-PC-27
        code, out, err = self.interactive("y\n", "--json")
        self.assertEqual(code, 0)
        data = json.loads(out)
        self.assertEqual((data["written"], data["changed"]), (True, True))
        self.assertIn("Plan: add Amber to Apricot", err)
        self.assertIn("Write this change? [y/N] ", err)

    def test_pc11_json_carries_the_plan_and_whether_it_was_written(self):                      # T-PC-23
        done, data = self.run_json("project", "add", "apricot", "Amber")
        self.assertEqual((data["schema"], data["written"], data["changed"]), (1, False, True))
        self.assertIn("Plan: add Amber to Apricot", "\n".join(data["plan"]))
        self.assertTrue(data["diff"])
        done, data = self.run_json("project", "add", "apricot", "Amber", "--yes")
        self.assertEqual((data["written"], data["changed"]), (True, True))
        self.assertTrue(os.path.exists(data["backup"]))

    def test_pc12_a_change_that_makes_the_file_invalid_is_refused_and_the_file_is_untouched(self):   # T-PC-24
        data = self.read()
        data["projects"]["apricot"]["links"] = [{"from": "space:" + INFRA, "to": "space:" + SITE}]
        self.put_projects(json.dumps(data), raw=True)
        before = self.raw()
        done = self.hp("project", "remove", "apricot", INFRA_NAME, "--yes")
        self.assertEqual(done.returncode, 2)
        self.assertIn("E-LINK-FROM", done.stderr)
        self.assertIn("nothing was written", done.stderr)
        self.assertEqual(self.raw(), before)
        self.assertEqual(self.backups(), [])

    def test_pc12_a_broken_file_stops_every_write_with_code_4(self):                           # T-PC-25
        self.put_projects("broken-syntax")
        before = self.raw()
        for args in (("add", "apricot", "Amber"), ("delete", "apricot"), ("list",)):
            done = self.hp("project", *args, "--yes") if args[0] != "list" else self.hp("project", "list")
            self.assertEqual(done.returncode, 4, args)
        self.assertEqual(self.raw(), before)


class Writes(ProjectCase):
    def test_pc4_new_creates_the_file_lead_less_by_default(self):                              # T-PC-30
        os.unlink(self.projects_path)
        done = self.write("new", "Shop Front", "--space", SITE_NAME, "--space", INFRA_NAME)
        data = self.read()
        project = data["projects"]["shop-front"]
        self.assertEqual((project["title"], "lead" in project), ("Shop Front", False))
        self.assertEqual(project["members"], [SITE, INFRA])
        self.assertEqual(data["version"], 1)
        self.assertEqual(self.hp("validate").returncode, 0)
        self.assertEqual(self.backups(), [])                       # nothing to back up: there was no file
        self.assertIn("Written", done.stdout)

    def test_pc4_new_next_to_others_keeps_them_and_unknown_fields_and_backs_up(self):          # T-PC-31
        data = self.read()
        data["note"] = {"keep": "me"}
        data["projects"]["apricot"]["members"] = [SITE]
        self.put_projects(json.dumps(data), raw=True)
        before = self.raw()
        self.write("new", "Shop", "--space", "Amber")
        after = self.read()
        self.assertEqual(after["note"], {"keep": "me"})
        self.assertEqual(after["projects"]["apricot"]["members"], [SITE])
        self.assertEqual(list(after["projects"]), ["apricot", "shop"])
        backups = self.backups()
        self.assertEqual(len(backups), 1)
        with open(os.path.join(self.data, "backups", backups[0]), "rb") as f:
            self.assertEqual(f.read(), before)

    def test_pc4_new_with_a_taken_slug_or_title_is_refused(self):                              # T-PC-32
        done = self.hp("project", "new", "Apricot", "--space", "Amber", "--yes")
        self.assertEqual(done.returncode, 2)
        self.assertIn("There is already a Apricot.", done.stderr)
        self.assertNotIn("hp project add", done.stderr)                     # the window shows these words: no advice for a terminal

    def test_pc4_a_name_with_no_latin_letters_gets_a_plain_id_by_itself(self):                  # T-PC-28
        names = ((SHOP_RU, "project"), ("商店", "project-2"), ("🛒", "project-3"), ("!!!", "project-4"), (SHOP_RU + " 2", "2"),
                 (MY_RU + " shop", "shop"), ("Shop 🛒", "shop-2"), ("👨" + chr(0x200D) + "💻", "project-5"),
                 (chr(0x1FAFF), "project-6"))                        # a code point this Python may not know yet: a newer emoji
        for name, slug in names:
            self.write("new", name, "--space", "Amber")
            self.assertEqual(self.read()["projects"][slug]["title"], name)
            self.assertEqual(self.hp("project", "show", name).returncode, 0, name)
            self.assertEqual(self.hp("status", name).returncode, 0, name)
        self.assertIn(self.hp("validate").returncode, (0, 1))             # 1: a project whose space moved on has none

    def test_pc4_a_very_long_name_keeps_its_title_and_gets_a_short_id(self):                    # T-PC-91
        long = "shop " * 60
        self.write("new", long, "--space", "Amber")
        self.write("new", long + "two", "--space", "Amber")
        data = self.read()["projects"]
        slugs = [s for s in data if s != "apricot"]
        self.assertEqual([data[s]["title"] for s in slugs], [long.strip(), long + "two"])
        self.assertTrue(all(len(s) <= 40 for s in slugs), slugs)
        self.assertTrue(slugs[1].endswith("-2"), slugs)
        self.assertIn(self.hp("validate").returncode, (0, 1))

    def test_pc4_an_empty_name_or_one_of_several_lines_is_refused_in_plain_words(self):          # T-PC-92
        before = self.raw()
        for name in ("", "   ", chr(0xA0), chr(0x200B) + chr(0x200D)):
            for args in (("new", name, "--space", "Amber"), ("rename", "apricot", name)):
                done = self.hp("project", *args, "--yes")
                self.assertEqual(done.returncode, 2, args)
                self.assertIn("A project needs a name.", done.stderr, args)
        for args in (("new", "a\nb", "--space", "Amber"), ("rename", "apricot", "a\tb")):
            done = self.hp("project", *args, "--yes")
            self.assertEqual(done.returncode, 2, args)
            self.assertIn("A name is one line of text.", done.stderr, args)
        self.assertEqual(self.raw(), before)

    def test_pc4_an_id_given_by_hand_is_still_taken_and_checked(self):                          # T-PC-93
        for bad in ("Bad Id", "apricot", "shop\n"):
            self.assertEqual(self.hp("project", "new", "商店", "--space", "Amber", "--id", bad, "--yes").returncode, 2, bad)
        self.write("new", "商店", "--space", "Amber", "--id", "shop")
        self.assertEqual(self.read()["projects"]["shop"]["title"], "商店")

    def test_pc4_an_old_id_and_entry_are_not_touched(self):                                     # T-PC-94
        data = self.read()
        data["projects"] = {"shop-1": dict(data["projects"]["apricot"], title=SHOP_RU)}
        self.put_projects(json.dumps(data), raw=True)
        was = self.read()["projects"]["shop-1"]
        self.write("new", STOCK_RU, "--space", "Amber")
        after = self.read()["projects"]
        self.assertEqual(list(after), ["shop-1", "project"])
        self.assertEqual((after["shop-1"]["title"], after["shop-1"]["members"]), (was["title"], was["members"]))

    def test_pc4_one_space_is_written_with_no_note_about_its_size(self):                       # T-PC-33
        done = self.write("new", "Shop", "--space", "Amber")
        self.assertNotIn("one space", done.stdout)
        self.assertIn("shop", self.read()["projects"])

    def test_pc4_a_space_that_is_in_another_project_moves_and_the_plan_says_so(self):          # T-PC-34
        plan = self.hp("project", "new", "Shop", "--space", INFRA_NAME, "--space", "Amber")
        self.assertIn("moves %s out of Apricot" % INFRA_NAME, plan.stdout)
        self.write("new", "Shop", "--space", INFRA_NAME, "--space", "Amber")
        data = self.read()["projects"]
        self.assertEqual(data["apricot"]["members"], [SITE])
        self.assertEqual(data["shop"]["members"], [INFRA, "spb757738aa67e5ea8971a86d16a2d7916"])
        self.assertEqual(self.hp("validate").returncode, 0)

    def test_pc5_add_appends_and_a_repeat_has_nothing_to_do(self):                             # T-PC-35
        self.write("add", "apricot", "Amber")
        self.assertEqual(self.read()["projects"]["apricot"]["members"][-1], "spb757738aa67e5ea8971a86d16a2d7916")
        done = self.write("add", "apricot", "Amber")
        self.assertIn("Nothing to do", done.stdout)
        self.assertEqual(len(self.backups()), 1)

    def test_pc5_add_will_not_take_a_lead_space_or_a_home_space_from_where_it_is(self):        # T-PC-36
        self.put_projects("star")
        for args in (("add", "apricot", "Home"), ):          # Home is not a project space: fine
            pass
        done = self.hp("project", "new", "Shop", "--space", "Amber", "--yes")
        self.assertEqual(done.returncode, 2)
        self.assertIn("is the lead space of Apricot", done.stderr)
        data = self.read()
        data["home"] = ["sp4abb9f30ea9d19439397f2abf7a62c47"]
        self.put_projects(json.dumps(data), raw=True)
        done = self.hp("project", "add", "apricot", "Home", "--yes")
        self.assertEqual(done.returncode, 2)
        self.assertIn("home space", done.stderr)

    def test_pc6_remove_takes_a_member_out_and_refuses_the_lead_and_strangers(self):           # T-PC-37
        self.put_projects("star")
        self.write("remove", "apricot", INFRA_NAME)
        self.assertEqual(self.read()["projects"]["apricot"]["members"], [SITE])
        done = self.hp("project", "remove", "apricot", "Amber", "--yes")
        self.assertEqual(done.returncode, 2)
        self.assertIn("is the lead", done.stderr)
        self.assertIn("Make lead… in its menu", done.stderr)
        done = self.hp("project", "remove", "apricot", "Home", "--yes")
        self.assertEqual(done.returncode, 2)
        self.assertIn("is not in Apricot", done.stderr)

    def test_pc7_rename_changes_the_title_and_never_the_id(self):                              # T-PC-38
        self.write("rename", "apricot", "Apricot 2")
        data = self.read()["projects"]
        self.assertEqual((list(data), data["apricot"]["title"]), (["apricot"], "Apricot 2"))
        self.assertEqual(self.hp("project", "show", "Apricot 2").returncode, 0)

    def test_pc8_delete_removes_the_entry_only(self):                                          # T-PC-39
        self.put_projects("two-projects")
        slugs = list(self.read()["projects"])
        done = self.write("delete", slugs[0])
        after = self.read()
        self.assertEqual(list(after["projects"]), slugs[1:])
        self.assertIn("nothing in the spaces changes", done.stdout)
        self.assertEqual(self.hp("validate").returncode, 0)

    def test_pc9_lead_tab_writes_the_tab_endpoint_and_the_lead_space_leaves_the_members(self):   # T-PC-40
        done = self.write("lead", "apricot", "--tab", "apricot-site#Coordinator")
        project = self.read()["projects"]["apricot"]
        self.assertEqual(project["lead"], "tab:%s#Coordinator" % SITE)
        self.assertEqual(project["members"], [INFRA])
        self.assertEqual(self.hp("validate").returncode, 0)
        self.assertIn("roles refresh on each terminal's next prompt", done.stdout)
        self.assertIn("stays the lead wherever in its space it is put", done.stdout)

    def test_pc9_lead_space_names_the_assistant_and_hints_nothing_about_tabs(self):            # T-PC-41
        done = self.write("lead", "apricot", "--space", "Amber")
        self.assertEqual(self.read()["projects"]["apricot"]["lead"], "spb757738aa67e5ea8971a86d16a2d7916")
        self.assertIn("roles refresh on each terminal's next prompt", done.stdout)
        self.assertNotIn("stays the lead wherever in its space it is put", done.stdout)

    def test_pc9_a_new_lead_makes_the_old_lead_space_a_member_and_none_strips_the_lead(self):   # T-PC-42
        self.put_projects("tab-lead")
        self.write("lead", "apricot", "--space", "Amber")
        project = self.read()["projects"]["apricot"]
        self.assertEqual(project["lead"], "spb757738aa67e5ea8971a86d16a2d7916")
        self.assertEqual(sorted(project["members"]), sorted([INFRA, SITE]))             # the old lead tab's space stays in the project
        self.write("lead", "apricot", "--none")
        project = self.read()["projects"]["apricot"]
        self.assertNotIn("lead", project)
        self.assertEqual(sorted(project["members"]), sorted([INFRA, SITE, "spb757738aa67e5ea8971a86d16a2d7916"]))
        self.assertEqual(self.hp("validate").returncode, 0)

    def test_pc9_the_same_lead_again_has_nothing_to_do_and_a_foreign_space_is_refused(self):   # T-PC-43
        self.put_projects("tab-lead")
        done = self.write("lead", "apricot", "--tab", "apricot-site#Coordinator")
        self.assertIn("Nothing to do", done.stdout)
        self.assertEqual(self.backups(), [])
        self.write("new", "Shop", "--space", "Home")
        done = self.hp("project", "lead", "apricot", "--space", "Home", "--yes")
        self.assertEqual(done.returncode, 2)
        self.assertIn("is in Shop", done.stderr)

    def test_pc9_exactly_one_lead_option_is_needed(self):                                      # T-PC-44
        self.assertEqual(self.hp("project", "lead", "apricot").returncode, 2)
        self.assertEqual(self.hp("project", "lead", "apricot", "--none", "--space", "Amber").returncode, 2)

    def test_pc10_set_changes_the_listed_keys_and_unset_removes_them(self):                    # T-PC-45
        self.write("set", "apricot", "icon", "🚀")
        self.write("set", "apricot", "status", "paused")
        self.write("set", "apricot", "notes_dir", "~/notes/apricot")
        self.write("set", "apricot", "policy.news_nudge", "off")
        project = self.read()["projects"]["apricot"]
        self.assertEqual((project["icon"], project["status"], project["notes_dir"], project["policy"]), ("🚀", "paused", "~/notes/apricot", {"news_nudge": False}))
        self.write("set", "apricot", "policy.news_nudge", "--unset")
        self.write("set", "apricot", "icon", "--unset")
        project = self.read()["projects"]["apricot"]
        self.assertNotIn("policy", project)
        self.assertNotIn("icon", project)

    def test_pc10_a_bad_key_or_value_is_refused_and_says_what_is_allowed(self):                # T-PC-46
        before = self.raw()
        done = self.hp("project", "set", "apricot", "colour", "red", "--yes")
        self.assertEqual(done.returncode, 2)
        self.assertIn("notes_dir, icon, status, policy.news_nudge, color", done.stderr)
        done = self.hp("project", "set", "apricot", "status", "sleeping", "--yes")
        self.assertEqual(done.returncode, 2)
        self.assertIn("active or paused", done.stderr)
        self.assertEqual(self.hp("project", "set", "apricot", "notes_dir", "relative/dir", "--yes").returncode, 2)
        self.assertEqual(self.hp("project", "set", "apricot", "policy.news_nudge", "maybe", "--yes").returncode, 2)
        self.assertEqual(self.raw(), before)

    def test_pc10_color_takes_one_of_the_eight_names_and_unset_goes_back_to_the_automatic_one(self):     # T-PC-88
        from hp import schema
        auto = schema.auto_color("apricot")
        self.assertIn("  Colour:  %s (automatic)" % auto, self.hp("project", "show", "apricot").stdout)
        done = self.hp("project", "set", "apricot", "color", " Violet ", "--yes")      # trimmed, any case: written as the name
        self.assertEqual(done.returncode, 0, done.stderr)
        self.assertIn("Plan: set color of", done.stdout)
        self.assertIn(" to violet\n", done.stdout)                         # the plan names what is written
        self.assertEqual(self.read()["projects"]["apricot"]["color"], "violet")
        self.assertIn("  Colour:  violet (picked)", self.hp("project", "show", "apricot").stdout)
        shown = json.loads(self.hp("project", "show", "apricot", "--json").stdout)["project"]
        self.assertEqual((shown["color"], shown["color_picked"]), ("violet", True))
        before = self.raw()
        for bad in ("red", "purple", ""):
            done = self.hp("project", "set", "apricot", "color", bad, "--yes")
            self.assertEqual(done.returncode, 2, bad)
            self.assertIn("color must be one of olive, teal, cyan, blue, indigo, violet, pink, copper", done.stderr)
        self.assertEqual(self.raw(), before)
        done = self.hp("project", "set", "apricot", "color", "--unset", "--yes")
        self.assertEqual(done.returncode, 0, done.stderr)
        self.assertIn("Plan: set color of", done.stdout)
        self.assertIn("to the automatic colour", done.stdout)
        self.assertNotIn("color", self.read()["projects"]["apricot"])
        shown = json.loads(self.hp("project", "show", "apricot", "--json").stdout)["project"]
        self.assertEqual((shown["color"], shown["color_picked"]), (auto, False))
        self.assertEqual(self.hp("project", "set", "apricot", "color", "--unset", "--yes").stdout.strip().splitlines()[-1],
                         "Nothing to do: the file is already like that.")

    def test_pc21_a_write_refreshes_the_names_of_the_projects_spaces(self):                    # T-PC-47
        self.write("add", "apricot", "Amber")
        names = self.read()["names"]
        self.assertEqual((names[SITE], names[INFRA], names["spb757738aa67e5ea8971a86d16a2d7916"]), (SITE_NAME, INFRA_NAME, AMBER_NAME))


class BackupLogUndo(ProjectCase):
    def test_pc13_a_backup_per_write_keeps_the_last_twenty(self):                              # T-PC-50
        for n in range(23):
            self.write("rename", "apricot", "Name %d" % n)
        backups = self.backups()
        self.assertEqual(len(backups), 20)
        with open(os.path.join(self.data, "backups", backups[-1]), encoding="utf-8") as f:
            self.assertEqual(json.load(f)["projects"]["apricot"]["title"], "Name 21")
        with open(os.path.join(self.data, "backups", backups[0]), encoding="utf-8") as f:
            self.assertEqual(json.load(f)["projects"]["apricot"]["title"], "Name 2")

    def test_pc14_one_log_line_per_write_with_who_command_and_both_shas(self):                 # T-PC-51
        import hashlib
        before = hashlib.sha256(self.raw()).hexdigest()
        self.write("rename", "apricot", "Shop")
        self.hp("project", "rename", "apricot", "Dry")                     # a plan is not a write
        lines = self.log_lines()
        self.assertEqual(len(lines), 1)
        line = lines[0]
        self.assertEqual((line["who"], line["command"]), ("person", "rename apricot Shop"))
        self.assertEqual((line["before"], line["after"]), (before, hashlib.sha256(self.raw()).hexdigest()))
        self.assertEqual(line["ts"], "2026-11-19T12:00:00Z")

    def test_pc15_undo_restores_the_newest_backup_after_a_plan_and_a_yes(self):                # T-PC-52
        original = self.raw()
        self.write("add", "apricot", "Amber")
        changed = self.raw()
        plan = self.hp("project", "undo")
        self.assertEqual(plan.returncode, 0, plan.stderr)
        self.assertIn("Plan: undo the last change (add apricot Amber)", plan.stdout)
        self.assertIn("Nothing written", plan.stdout)
        self.assertEqual(self.raw(), changed)
        self.write("undo")
        self.assertEqual(json.loads(self.raw()), json.loads(original))

    def test_pc15_undo_walks_back_one_change_at_a_time_and_then_has_nothing(self):             # T-PC-53
        self.write("rename", "apricot", "One")
        self.write("rename", "apricot", "Two")
        self.write("undo")
        self.assertEqual(self.read()["projects"]["apricot"]["title"], "One")
        self.write("undo")
        self.assertEqual(self.read()["projects"]["apricot"]["title"], "Apricot")
        done = self.hp("project", "undo", "--yes")
        self.assertEqual(done.returncode, 2)
        self.assertIn("nothing to undo", done.stderr)
        lines = self.log_lines()
        self.assertEqual([l["command"] for l in lines], ["rename apricot One", "rename apricot Two", "undo", "undo"])

    def test_pc15_what_undo_replaced_is_kept_and_undo_works_on_a_broken_file(self):            # T-PC-54
        self.write("rename", "apricot", "One")
        self.put_projects("broken-syntax")
        broken = self.raw()
        self.write("undo")
        self.assertEqual(self.read()["projects"]["apricot"]["title"], "Apricot")
        undone = os.path.join(self.data, "backups", "undone")
        kept = [os.path.join(undone, n) for n in os.listdir(undone)]
        self.assertEqual(len(kept), 1)
        with open(kept[0], "rb") as f:
            self.assertEqual(f.read(), broken)

    def test_pc15_undo_of_a_file_of_the_wrong_shape_has_a_card_and_restores(self):           # SB-69: the card never stops an undo
        original = self.read()
        for broken in ("[]", '{"version": 1, "projects": {"apricot": "x"}}', '{"version": 1, "projects": {"apricot": {"lead": "tab:x"}}}'):
            with self.subTest(broken=broken):
                self.write("rename", "apricot", "One")
                self.put_projects(broken, raw=True, enforcement=None)
                done, data = self.run_json("project", "undo", "--dry-run")
                self.assertEqual(done.returncode, 0, done.stderr)
                self.assertEqual((data["card"]["title"], data["card"]["button"]), ("Undo the last change?", "Undo"))
                self.write("undo")
                self.assertEqual(self.read()["projects"]["apricot"]["title"], original["projects"]["apricot"]["title"])

    def test_pc16_the_write_is_atomic_and_keeps_the_permissions(self):                         # T-PC-55
        os.chmod(self.projects_path, 0o640)
        self.write("rename", "apricot", "Shop")
        self.assertEqual(os.stat(self.projects_path).st_mode & 0o777, 0o640)
        self.assertEqual([n for n in os.listdir(self.conf) if n.startswith(".tmp")], [])

    def test_pc16_a_file_changed_while_the_plan_was_made_is_not_overwritten(self):             # T-PC-56
        from hp import projectcmd
        before = self.raw()
        with open(self.projects_path, "wb") as f:
            f.write(before + b"\n")
        with self.assertRaises(projectcmd.Refused) as caught:
            projectcmd.commit(self.data, self.projects_path, before, "{}\n", "x", "person", "2026-11-19T12:00:00Z")
        self.assertIn("changed while", str(caught.exception))
        self.assertEqual(self.raw(), before + b"\n")


class Format(ProjectCase):
    def test_pj42_the_file_is_indented_ends_with_a_newline_and_a_new_lead_goes_after_the_title(self):   # T-PC-57
        self.write("lead", "apricot", "--space", "Amber")
        raw = self.raw().decode("utf-8")
        self.assertTrue(raw.endswith("}\n"))
        self.assertEqual(raw, json.dumps(json.loads(raw), indent=2, ensure_ascii=False) + "\n")
        self.assertEqual(list(self.read()["projects"]["apricot"]), ["title", "lead", "members"])

    def test_pc14_a_log_that_cannot_be_written_is_a_warning_and_the_write_stands(self):                 # T-PC-58
        os.makedirs(self.data)
        with open(os.path.join(self.data, "log"), "w") as f:
            f.write("a file where the folder should be")
        done = self.hp("project", "rename", "apricot", "Shop", "--yes")
        self.assertEqual(done.returncode, 0, done.stderr)
        self.assertIn("warning", done.stderr)
        self.assertEqual(self.read()["projects"]["apricot"]["title"], "Shop")

    def test_cli30_help_lists_every_action(self):                                                      # T-PC-80
        done = self.hp("project", "--help")
        self.assertEqual(done.returncode, 0, done.stderr)
        for action in ("list", "show", "new", "add", "remove", "rename", "delete", "lead", "set", "pause", "resume", "repair", "undo"):
            self.assertIn(action, done.stdout)
        self.assertIn("project", self.hp("--help").stdout)


class Safety(ProjectCase):
    def test_pc16_a_write_that_fails_leaves_no_backup_behind(self):                                # T-PC-59
        from hp import projectcmd
        real, calls = projectcmd.atomic_write, []

        def failing(path, data, mode=None):
            calls.append(path)
            if path == self.projects_path:
                raise OSError("disk full")
            return real(path, data, mode=mode)
        before = self.raw()
        with mock.patch.object(projectcmd, "atomic_write", failing):
            with self.assertRaises(OSError):
                projectcmd.commit(self.data, self.projects_path, before, "{}\n", "x", "person", "2026-11-19T12:00:00Z")
        self.assertEqual(self.backups(), [])
        self.assertEqual(self.raw(), before)
        self.assertEqual(len(calls), 2)                     # the backup was tried and then taken back

    def test_pc15_undo_skips_a_backup_that_equals_the_file(self):                                  # T-PC-72
        self.write("rename", "apricot", "One")
        self.write("rename", "apricot", "Two")
        newest = os.path.join(self.data, "backups", self.backups()[-1])
        with open(newest, "rb") as f, open(self.projects_path, "wb") as g:      # the person put the file back by hand
            g.write(f.read())
        self.write("undo")
        self.assertEqual(self.read()["projects"]["apricot"]["title"], "Apricot")
        self.assertEqual(self.backups(), [])                        # the skipped equal backup was dropped and the older one used up

    def test_pc15_two_undos_in_different_seconds_keep_both_replaced_files(self):                   # T-PC-73
        self.write("rename", "apricot", "One")
        self.write("rename", "apricot", "Two")
        self.write("undo", HP_NOW="2026-11-19T12:00:05Z")
        self.write("undo", HP_NOW="2026-11-19T12:00:09Z")
        undone = os.path.join(self.data, "backups", "undone")
        kept = {}
        for name in os.listdir(undone):
            with open(os.path.join(undone, name), encoding="utf-8") as f:
                kept[name] = json.load(f)["projects"]["apricot"]["title"]
        self.assertEqual(sorted(kept.values()), ["One", "Two"])


class Guard(ProjectCase):
    def setUp(self):
        super().setUp()
        self.put_projects("star")
        self.scenario(terminals={"t9w": {"labels": fixtures.label_fixture("worker")}})

    def attempt(self, terminal=None, **env):
        return self.hp("project", "rename", "apricot", "Shop", "--yes", terminal=terminal, **env)

    def refused(self, done):
        self.assertEqual(done.returncode, 1, done.stdout + done.stderr)
        self.assertEqual(len([l for l in done.stderr.splitlines() if l.strip()]), 1, done.stderr)
        self.assertIn("hp project: refused:", done.stderr)
        self.assertIn("ask the person", done.stderr)
        self.assertEqual(self.read()["projects"]["apricot"]["title"], "Apricot")
        self.assertEqual(self.log_lines(), [])

    def test_pc17_a_members_assistant_is_refused_even_for_a_dry_run(self):                     # T-PC-60
        self.refused(self.attempt("t1cf"))
        done = self.hp("project", "rename", "apricot", "Shop", "--dry-run", terminal="t1cf")
        self.assertEqual(done.returncode, 1)

    def test_pc17_a_task_worker_of_a_project_is_refused(self):                                 # T-PC-61
        self.refused(self.attempt("t9w"))

    def test_pc17_the_person_a_plain_tab_a_lead_and_the_lead_tab_may_write(self):              # T-PC-62
        for who, terminal, env in (("person", None, {}), ("plain tab of a member space", "t1bn", {}), ("lead Assistant", "t1v", {})):
            title = "By " + who
            done = self.hp("project", "rename", "apricot", title, "--yes", terminal=terminal, **env)
            self.assertEqual(done.returncode, 0, "%s: %s" % (who, done.stderr))
            self.assertEqual(self.read()["projects"]["apricot"]["title"], title)
        self.put_projects("tab-lead")
        self.scenario(terminals=fixtures.lead_tab_scenario_terminals())
        done = self.hp("project", "rename", "apricot", "By the lead tab", "--yes", terminal=COORD)
        self.assertEqual(done.returncode, 0, done.stderr)

    def test_pc17_a_member_assistant_named_by_hp_as_is_refused_too(self):                      # T-PC-63
        self.refused(self.attempt(HP_AS="%s/%s" % (fixtures.MACHINE, INFRA)))

    def test_pc17_a_space_of_a_lead_less_project_counts_as_a_member(self):                     # T-PC-64
        self.put_projects("no-lead-two-spaces")
        self.refused(self.attempt("t1cf"))

    def test_pc17_a_caller_outside_every_project_is_let_through(self):                         # T-PC-65
        self.put_projects("no-lead-two-spaces")
        done = self.hp("project", "rename", "apricot", "Shop", "--yes", terminal="t1v")        # Amber: not in this project
        self.assertEqual(done.returncode, 0, done.stderr)

    def test_pc17_every_writing_command_is_guarded_and_the_reading_ones_are_not(self):         # T-PC-66
        writes = (("new", "Z", "--space", "Home"), ("add", "apricot", "Home"), ("remove", "apricot", INFRA_NAME),
                  ("rename", "apricot", "Z"), ("delete", "apricot"), ("lead", "apricot", "--none"),
                  ("set", "apricot", "icon", "x"), ("pause", "apricot"), ("resume", "apricot"), ("undo",))
        for args in writes:
            done = self.hp("project", *args, "--yes", terminal="t1cf")
            self.assertEqual(done.returncode, 1, args)
        for args in (("list",), ("show", "apricot")):
            self.assertEqual(self.hp("project", *args, terminal="t1cf").returncode, 0, args)

    def test_pc17_while_the_file_is_broken_nothing_judges_the_caller_so_undo_is_let_through(self):   # T-PC-68
        self.write("rename", "apricot", "Shop")
        self.put_projects("broken-syntax")
        self.assertEqual(self.hp("project", "rename", "apricot", "x", "--yes", terminal="t1cf").returncode, 4)   # every other command stops at the file
        done = self.hp("project", "undo", "--yes", terminal="t1cf")
        self.assertEqual(done.returncode, 0, done.stderr)

    def test_pc18_an_unknown_caller_is_let_through_and_logged(self):                           # T-PC-67
        done = self.hp("project", "rename", "apricot", "Shop", "--yes", terminal="t77")
        self.assertEqual(done.returncode, 0, done.stderr)
        with open(os.path.join(self.data, "log", "unknown-caller.jsonl"), encoding="utf-8") as f:
            entry = json.loads(f.readline())
        self.assertEqual((entry["terminal"], entry["command"]), ("t77", "project rename"))
        self.assertEqual(self.log_lines()[0]["who"], "unknown")


class PauseResume(ProjectCase):
    """hp project pause / resume (PC-23, HP-27): the status field by its own words, under the same rules as every write."""

    def test_pc23_pause_and_resume_set_the_status_with_a_plan_a_backup_and_a_log_line(self):      # T-PC-82
        before = self.raw()
        done = self.write("pause", "Apricot")
        self.assertIn("Plan: pause Apricot", done.stdout)
        self.assertIn('"status": "paused"', done.stdout)                                        # the diff
        self.assertEqual(self.read()["projects"]["apricot"]["status"], "paused")
        done = self.write("resume", "apricot")
        self.assertIn("Plan: resume Apricot", done.stdout)
        self.assertEqual(self.read()["projects"]["apricot"]["status"], "active")
        self.assertEqual([l["command"] for l in self.log_lines()], ["pause Apricot", "resume apricot"])
        self.assertEqual(len(self.backups()), 2)
        self.assertEqual(self.hp("validate").returncode, 0)
        self.write("undo")
        self.assertEqual(self.read()["projects"]["apricot"]["status"], "paused")
        self.write("undo")
        self.assertEqual(self.raw(), before)

    def test_pc23_the_plan_says_what_a_pause_means_and_prints_no_role_line(self):                 # T-PC-83
        self.put_projects("star")
        for action, words in (("pause", "the lead gets no news until it is resumed, and news that waits now is dropped; the rules and the roles stay as they are"),
                              ("resume", "the lead gets news again, of what changes from now on")):
            done = self.write(action, "apricot")
            self.assertIn(words, done.stdout)
            self.assertNotIn("The roles refresh", done.stdout)
            self.assertNotIn("will have", done.stdout)                    # the lead and the members do not change
        self.put_projects("no-lead-two-spaces")                           # no lead: no news to speak of
        self.assertIn("the project has no lead, so there is no news to stop", self.write("pause", "apricot").stdout)
        self.assertIn("the project has no lead, so there is no news to start", self.write("resume", "apricot").stdout)

    def test_pc23_a_project_that_is_already_so_is_nothing_to_do(self):                            # T-PC-84
        before = self.raw()
        done = self.hp("project", "resume", "apricot", "--yes")
        self.assertEqual(done.returncode, 0, done.stderr)
        self.assertIn("Nothing to do", done.stdout)
        self.assertIn("already active", done.stdout)
        self.assertEqual((self.raw(), self.backups(), self.log_lines()), (before, [], []))
        self.write("pause", "apricot")
        done, data = self.run_json("project", "pause", "apricot", "--yes")
        self.assertEqual((data["changed"], data["written"], data["backup"]), (False, False, None))
        self.assertIn("already paused", "\n".join(data["plan"]))
        self.assertEqual(len(self.backups()), 1)

    def test_pc23_without_yes_and_with_dry_run_nothing_is_written(self):                          # T-PC-85
        before = self.raw()
        for extra in ((), ("--dry-run",), ("--dry-run", "--yes")):
            done = self.hp("project", "pause", "apricot", *extra)
            self.assertEqual(done.returncode, 0, done.stderr)
            self.assertIn("Plan: pause Apricot", done.stdout)
            self.assertIn("Nothing written", done.stdout)
        self.assertEqual((self.raw(), self.backups(), self.log_lines()), (before, [], []))

    def test_pc23_the_guard_and_an_unknown_project_refuse_as_for_every_write(self):               # T-PC-86
        before = self.raw()
        for action in ("pause", "resume"):
            done = self.hp("project", action, "apricot", "--yes", terminal="t1cf")                # a member's Assistant
            self.assertEqual(done.returncode, 1, done.stdout + done.stderr)
            self.assertIn("ask the person", done.stderr)
            done = self.hp("project", action, "nope", "--yes")
            self.assertEqual(done.returncode, 2)
            self.assertIn("no project 'nope'", done.stderr)
        self.assertEqual(self.raw(), before)

    def test_pc23_they_need_no_window_and_take_a_title_that_starts_with_a_dash_after_two(self):   # T-PC-87
        self.write("rename", "apricot", "Shop")
        data = self.read()
        data["projects"]["apricot"]["title"] = "-x Shop"
        self.put_projects(json.dumps(data), raw=True)
        self.scenario(commands={"herdr-app ls": {"exit": 1, "stderr": "window closed"},
                                "herdr-task assistants": {"exit": 1, "stderr": "no"}})
        done = self.hp("project", "pause", "--json", "--yes", "--", "-x Shop")
        self.assertEqual(done.returncode, 0, done.stderr)
        self.assertTrue(json.loads(done.stdout)["written"])
        self.assertEqual(self.read()["projects"]["apricot"]["status"], "paused")


class Prompts(unittest.TestCase):
    def test_pc22_the_lead_blocks_tell_the_lead_to_ask_the_person_for_project_changes(self):   # T-PC-70
        for name in ("lead.md", "lead-tab.md"):
            with open(os.path.join(fixtures.MOD, "prompts", name), encoding="utf-8") as f:
                text = f.read()
            self.assertIn("{{hp_path}} project", text, name)
            self.assertIn("never edit projects.json", text, name)
            self.assertIn("--dry-run", text, name)
        with open(os.path.join(fixtures.MOD, "prompts", "lead-tab.md"), encoding="utf-8") as f:
            self.assertIn("only when the person says so", f.read())


class AfterText(ProjectCase):
    def test_pc19_membership_changes_say_when_roles_refresh_and_a_title_change_does_not(self):  # T-PC-71
        self.assertIn("roles refresh on each terminal's next prompt", self.write("add", "apricot", "Amber").stdout)
        self.assertIn("roles refresh on each terminal's next prompt", self.write("remove", "apricot", "Amber").stdout)
        self.assertIn("roles refresh on each terminal's next prompt", self.write("delete", "apricot").stdout)
        self.write("new", "Shop", "--space", "Amber", "--space", "Home")
        self.assertNotIn("roles refresh", self.write("rename", "shop", "Shop 2").stdout)
        self.assertNotIn("roles refresh", self.write("set", "shop", "icon", "x").stdout)


if __name__ == "__main__":
    unittest.main()
