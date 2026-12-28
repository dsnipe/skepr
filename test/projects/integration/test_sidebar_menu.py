"""The project menu of the sidebar against the real hp (docs/projects/sidebar-contract.md section 11; SB-16..SB-18): T-SB-21, T-SB-23.

The mod's own node tests run its views on stand-ins with a scripted hp; here the words it builds go to the real `hp`, and the real
views are clicked through with the real `hp` behind them. Nothing touches the real ~/.config or ~/.local."""
import json
import os
import re
import shutil
import subprocess
import sys
import unittest

from projects.integration.test_project import ProjectCase
from projects.support.inproc import real_process
from projects.support import fixtures
from projects.support.fixtures import INFRA, SITE
from projects.support.sandbox import HP

DIR = os.path.join(fixtures.FIX, "sidebar-menu")
SPACES = ("new", "add", "remove")
# The goldens use invented space names; the fake Herdr lists these, so the same words are run with them.
LIVE = {"new": {"notes": "Amber", "scratch pad": "demo-verify"}, "add": {"notes": "Amber", "scratch": "demo-verify"}, "remove": {"notes": "apricot-infra"}}
LISTED = ("Amber", "demo-verify", "apricot-infra", "apricot-site")
E2E = os.path.join(fixtures.TESTS, "support", "menu_e2e.mjs")


def goldens(kind):
    """[(case, given, expected)] of one kind of golden."""
    out = []
    for name in sorted(os.listdir(DIR)):
        if name.endswith(".expected.json"):
            case = name[:-len(".expected.json")]
            with open(os.path.join(DIR, case + ".json"), encoding="utf-8") as f, open(os.path.join(DIR, name), encoding="utf-8") as g:
                given, expected = json.load(f), json.load(g)
            if given["kind"] == kind:
                out.append((case, given, expected))
    return out


def window_spaces():
    """The spaces of the stand-in window: the real ids and names of the fake Herdr's list, so hp finds the names the views give it."""
    with open(os.path.join(fixtures.FIX, "app-ls", "lead-tab-missing.json"), encoding="utf-8") as f:
        listed = {s["name"]: s["id"] for s in json.load(f)["spaces"]}
    with open(os.path.join(fixtures.FIX, "app-ls", "lead-tab-missing.json"), encoding="utf-8") as f:
        tabs = {s["name"]: [{"name": t["name"]} for t in s["tabs"]] for s in json.load(f)["spaces"]}
    return [{"id": listed[n], "name": n, "tabs": tabs[n]} for n in ("apricot-site", "apricot-infra", "Amber", "herdr-projects")]


class Words(ProjectCase):
    """T-SB-21: every argument list the menu can build is one the real hp understands, and its answer has what the menu reads."""

    def titled(self, title):
        data = json.loads(fixtures.project_text("no-lead-two-spaces"))
        data["projects"]["apricot"]["title"] = title
        self.put_projects(json.dumps(data), raw=True)

    def test_t_sb_21_every_golden_argv_runs_and_answers_in_the_shape_the_menu_reads(self):
        seen = 0
        for case, given, expected in goldens("argv"):
            argv = expected["argv"]
            if argv is None or given["action"] in SPACES or given["action"] in ("repair", "lead"):      # repair has its own test: it needs a closed space
                continue
            seen += 1
            with self.subTest(case=case):
                shutil.rmtree(os.path.join(self.data, "backups"), ignore_errors=True)
                self.titled(given.get("project") or "Shop")
                if given["action"] in ("resume", "undo"):
                    self.write("set", "apricot", "status", "paused")
                if given["action"] == "undo" and given.get("project"):      # the golden names the project by its id
                    argv = argv[:-1] + ["apricot"]
                if given["action"] == "colour" and given["args"]["colour"] is None:      # back to the automatic one: a pick first
                    self.write("set", "apricot", "color", "teal")
                done = self.hp(*argv)
                self.assertEqual(done.returncode, 0, done.stderr)
                data = json.loads(done.stdout)
                self.assertTrue(data["plan"][0].startswith("Plan: "), data["plan"])
                self.assertTrue(all(isinstance(line, str) for line in data["plan"] + data["diff"]))
                self.assertEqual((data["changed"], data["written"]), (True, given["how"] == "write"))
        self.assertGreaterEqual(seen, 7)

    def test_t_sb_29_new_project_takes_another_machines_space_by_name_and_by_its_full_id(self):
        # the New project dialog gives the full id when two spaces share a name (SB-24)
        for space in ("demo-verify", "box-east/spc32c2f70bd86e38ed47ade35f4a253a9"):
            with self.subTest(space=space):
                self.titled("Shop")
                done = self.hp("project", "new", "--json", "--yes", "--space=" + space, "--", "Docs " + space[:4])
                self.assertEqual(done.returncode, 0, done.stderr)
                self.assertTrue(json.loads(done.stdout)["written"])

    def test_t_sb_37_the_words_for_repair_run_on_the_real_hp_plan_then_write_and_a_dash_title_stays_a_name(self):
        seen = 0
        for case, given, expected in goldens("argv"):
            if given["action"] != "repair" or not expected["argv"]:
                continue
            seen += 1
            with self.subTest(case=case):
                shutil.rmtree(os.path.join(self.data, "backups"), ignore_errors=True)
                data = json.loads(fixtures.project_text("no-lead-two-spaces"))
                data["projects"]["apricot"].update(title=given["project"], members=["sp" + "9" * 32, INFRA])
                data["names"] = {"sp" + "9" * 32: "apricot-site"}
                self.put_projects(json.dumps(data), raw=True)
                done = self.hp(*expected["argv"])
                self.assertEqual(done.returncode, 0, done.stderr)
                answer = json.loads(done.stdout)
                self.assertTrue(answer["plan"][0].startswith("Plan: repair "), answer["plan"])
                self.assertEqual((answer["changed"], answer["written"]), (True, given["how"] == "write"))
        self.assertEqual(seen, 4)

    def test_t_sb_29_the_words_for_new_add_and_remove_run_on_the_real_hp_and_a_name_with_a_dash_stays_a_name(self):
        seen = 0
        for case, given, expected in goldens("argv"):
            argv = list(expected["argv"] or [])
            if not argv or given["action"] not in SPACES:
                continue
            seen += 1
            with self.subTest(case=case):
                shutil.rmtree(os.path.join(self.data, "backups"), ignore_errors=True)
                self.titled("Shop")
                names = LIVE[given["action"]]
                if given["action"] == "new":
                    argv = ["--space=" + names.get(a[8:], a[8:]) if a.startswith("--space=") else a for a in argv]
                    spaces = [a[8:] for a in argv if a.startswith("--space=")]
                else:
                    at = argv.index("--") + 2                              # after "--": the project, then its spaces
                    argv[at:] = [names.get(a, a) for a in argv[at:]]
                    spaces = argv[at:]
                done = self.hp(*argv)
                if all(s in LISTED for s in spaces):
                    self.assertEqual(done.returncode, 0, done.stderr)
                    data = json.loads(done.stdout)
                    self.assertTrue(data["plan"][0].startswith("Plan: "), data["plan"])
                    self.assertEqual((data["changed"], data["written"]), (True, given["how"] == "write"))
                else:                                                    # a name hp does not know is hp's own refusal, never a usage error
                    self.assertEqual(done.returncode, 2, done.stdout)
                    self.assertTrue(done.stderr.startswith("hp project: No space called"), done.stderr)
        self.assertEqual(seen, 9)

    def test_t_sb_41_the_words_for_lead_run_on_the_real_hp_and_a_name_hp_does_not_know_is_hps_own_refusal(self):
        seen = 0
        for case, given, expected in goldens("argv"):
            argv = list(expected["argv"] or [])
            if not argv or given["action"] != "lead":
                continue
            seen += 1
            with self.subTest(case=case):
                shutil.rmtree(os.path.join(self.data, "backups"), ignore_errors=True)
                self.titled(given["project"])
                argv = [a.replace("shop-data#Main", "apricot-infra#Deployer").replace("--space=shop-data", "--space=apricot-infra") for a in argv]
                known = any(a in ("--none", "--space=apricot-infra", "--tab=apricot-infra#Deployer") for a in argv)
                if "--none" in argv:
                    self.write("lead", given["project"], "--space", "apricot-site")          # there is a lead to take away
                done = self.hp(*argv)
                if known:
                    self.assertEqual(done.returncode, 0, done.stderr)
                    data = json.loads(done.stdout)
                    self.assertTrue(data["plan"][0].startswith("Plan: "), data["plan"])
                    self.assertEqual((data["changed"], data["written"]), (True, given["how"] == "write"))
                else:                                                    # a name hp does not know is hp's own refusal, never a usage error
                    self.assertEqual(done.returncode, 2, done.stdout)
                    self.assertRegex(done.stderr, r"^hp project: (No space called|No tab called)")
        self.assertEqual(seen, 9)

    def test_t_sb_46_the_words_for_delete_run_on_the_real_hp_and_a_members_assistant_gets_the_refusal_the_card_shows(self):
        for how, flag in (("plan", "--dry-run"), ("write", "--yes")):
            self.titled("Shop")
            done = self.hp("project", "delete", "--json", flag, "--", "Shop")
            self.assertEqual(done.returncode, 0, done.stderr)
            data = json.loads(done.stdout)
            self.assertTrue(data["plan"][0].startswith("Plan: delete project Shop ("), data["plan"])
            self.assertEqual((data["changed"], data["written"]), (True, how == "write"))
        self.titled("Shop")
        refused = self.hp("project", "delete", "--json", "--dry-run", "--", "Shop", terminal="t1cf")      # the Assistant of a member space
        self.assertEqual(refused.returncode, 1)
        golden = {c: g for c, g, _ in goldens("card")}["card-delete-refused"]["result"]
        self.assertEqual((golden["code"], golden["stderr"]), (1, refused.stderr))                           # the golden is hp's own refusal
        self.assertEqual(self.read()["projects"]["apricot"]["title"], "Shop")

    def test_t_sb_21_status_finds_the_project_by_its_title_also_with_a_leading_dash(self):
        for case, given, expected in goldens("status-argv"):
            with self.subTest(case=case):
                self.titled(given["project"])
                done = self.hp(*expected["argv"])
                self.assertEqual(done.returncode, 0, done.stderr)
                self.assertIn('"%s"' % given["project"], done.stdout)

    def test_t_sb_21_the_failures_the_menu_shows_are_hps_one_line_on_stderr(self):
        self.titled("Shop")
        for argv, code, words in ((["project", "pause", "--json", "--yes", "--", "nope"], 2, "hp project: no project 'nope'"),
                                  (["project", "undo", "--json", "--dry-run"], 2, "hp project: nothing to undo"),
                                  (["status", "--", "nope"], 2, "hp: no project 'nope'")):
            done = self.hp(*argv)
            self.assertEqual((done.returncode, done.stdout), (code, ""))
            self.assertEqual(len(done.stderr.strip().splitlines()), 1)
            self.assertTrue(done.stderr.startswith(words), done.stderr)


NODE = unittest.skipUnless(shutil.which("node"), "node is not on PATH: the sidebar's menu was not run against the real hp")


@NODE
@real_process("end to end: node drives the real sidebar views with the real hp")
class Clicked(ProjectCase):
    """The real views, clicked, with the real hp behind them: the helpers of EndToEnd and Names (no tests of its own)."""

    def setUp(self):
        super().setUp()
        version = subprocess.run(["node", "--version"], capture_output=True, text=True, timeout=30).stdout.strip()
        match = re.match(r"v(\d+)\.(\d+)", version)
        if not match or (int(match.group(1)), int(match.group(2))) < (22, 7):
            self.skipTest("node %s is older than 22.7" % version)
        data = json.loads(fixtures.project_text("no-lead-two-spaces"))
        data["machine"] = "mac-a"                                      # the stand-in window's core name
        data["projects"]["apricot"]["title"] = "Shop"
        self.put_projects(json.dumps(data, indent=2), raw=True)

    def menu(self, *steps, **env):
        env = dict(self.env(HP_MACHINE="mac-a", MENU_E2E_IDS=json.dumps([SITE, INFRA]), MENU_E2E_SPACES=json.dumps(window_spaces())), HC_TERMINAL_ID="t1cf", **env)
        env["PATH"] = os.path.dirname(shutil.which("node")) + ":" + env["PATH"]        # the window's own terminal id is a member's: hp must not see it
        done = subprocess.run(["node", E2E, sys.executable, HP, self.projects_path] + list(steps), env=env, capture_output=True,
                              text=True, timeout=120, cwd=fixtures.CHECKOUT)
        self.assertEqual(done.returncode, 0, done.stdout + done.stderr)
        return [json.loads(line) for line in done.stdout.splitlines()]

    def project(self):
        return self.read()["projects"]["apricot"]


@NODE
class EndToEnd(Clicked):
    """T-SB-23: pause, undo, resume and status, the real views, clicked, with the real hp behind them."""

    def test_t_sb_23_pause_undo_from_the_toast_and_the_file_is_as_it_was(self):
        before = self.raw()
        first, paused, again, card, undone, last = self.menu("menu", "pause", "menu", "toast", "apply", "menu")
        self.assertEqual(first["text"], "Show status Rename Colour… Add space… Remove space… Set lead… Pause New project… Delete project…")      # nothing to undo yet
        self.assertEqual((paused["toast"]["title"], paused["toast"]["level"]), ("Shop is paused", "info"))         # no green dot (SB-70)
        self.assertIn("Resume New project… Undo: pause", again["text"])
        self.assertTrue(card["text"].startswith("Undo the pause of Shop? Back its active state. Stays every tab"), card["text"])
        self.assertNotIn("projects.json", card["text"])
        self.assertIn('"status": "paused"', card["details"])
        self.assertEqual(undone["toast"]["title"], "Undone")
        self.assertIn("Pause", last["text"])
        self.assertNotIn("Undo", last["text"])                                              # it was the only change
        self.assertEqual(self.raw(), before)
        log = self.log_lines()
        self.assertEqual([(l["who"], l["command"]) for l in log], [("person", "pause Shop"), ("person", "undo Shop")])

    def test_t_sb_23_the_toast_opens_the_plan_and_cancel_writes_nothing(self):
        self.menu("pause", "toast", "cancel")
        self.assertEqual(self.project()["status"], "paused")
        self.assertEqual(len(self.log_lines()), 1)

    def test_t_sb_23_resume_from_the_menu(self):
        self.write("pause", "Shop")
        steps = self.menu("menu", "resume", "menu")
        self.assertIn("Resume", steps[0]["text"])
        self.assertEqual(steps[1]["toast"]["title"], "Shop is active again")
        self.assertIn("Pause", steps[2]["text"])
        self.assertEqual(self.project()["status"], "active")

    def test_t_sb_23_a_change_made_while_the_card_is_open_is_not_undone_unseen(self):
        self.write("pause", "Shop")
        other = "env -u HC_TERMINAL_ID %s %s project rename Shop Store --yes" % (sys.executable, HP)
        steps = self.menu("undo", "sh:" + other, "apply")
        self.assertIn("Undo the pause of Shop?", steps[0]["text"])
        self.assertIn("Undo the rename of Store?", steps[2]["text"])          # asked by id: a rename does not lose it
        self.assertIn("The plan changed while the card was open", steps[2]["text"])
        self.assertEqual((self.project()["title"], self.project()["status"]), ("Store", "paused"))       # nothing was undone

    def test_t_sb_23_status_shows_what_hp_prints_and_with_nothing_to_undo_there_is_no_line(self):
        steps = self.menu("status", "menu", "plus")
        self.assertTrue(steps[0]["text"].startswith('Status of Shop Project "Shop" (active)'), steps[0]["text"])
        self.assertNotIn("Undo", steps[1]["text"])
        self.assertIn("New space…", steps[2]["text"])                                        # the "+" menu
        self.assertNotIn("Undo", steps[2]["text"])
        self.assertEqual(self.log_lines(), [])

    def test_t_sb_23_a_broken_file_made_meanwhile_is_hps_own_line_on_the_toast(self):
        steps = self.menu("menu", "sh:printf '{' > %s" % self.projects_path, "late:pause")
        toast = steps[2]["toast"]
        self.assertEqual((toast["title"], toast["level"]), ("Could not pause Shop", "error"))
        self.assertIn("projects.json is broken", toast["body"])
        self.assertNotIn("action", toast)


@NODE
class Names(Clicked):
    """T-SB-30..T-SB-32: Rename, Add space, Remove space and New project, the real views with the real hp behind them (U2, U3, the "+" menu)."""

    def write(self, *args, **kw):
        kw.setdefault("HP_MACHINE", "mac-a")                    # the stand-in window's core name, so the ids hp writes are the window's
        return super().write(*args, **kw)

    def members(self, slug="apricot"):
        return self.read()["projects"][slug].get("members", [])

    def test_t_sb_30_rename_is_written_in_the_heading_and_keeps_the_id(self):
        written, = self.menu("rename:Store")
        self.assertEqual((written["toast"]["title"], written["toast"]["level"]), ("Renamed Shop to Store", "info"))
        self.assertEqual(written["toast"]["action"]["label"], "Undo")
        data = self.read()["projects"]
        self.assertEqual((list(data), data["apricot"]["title"]), (["apricot"], "Store"))
        self.assertEqual([(l["who"], l["command"]) for l in self.log_lines()], [("person", "rename Shop Store")])

    def test_t_sb_30_a_title_that_starts_with_a_dash_stays_a_title(self):
        done, = self.menu("rename:-x --yes")
        self.assertEqual(done["toast"]["title"], "Renamed Shop to -x --yes")
        self.assertEqual(self.read()["projects"]["apricot"]["title"], "-x --yes")

    def test_t_sb_30_a_name_another_project_has_is_said_under_the_field(self):
        self.write("new", "Tools", "--space", "Amber")
        before = self.raw()
        said, = self.menu("rename:tools")
        self.assertEqual(said["error"], "There is already a Tools.")
        self.assertEqual(self.raw(), before)

    def test_t_sb_109_a_space_is_made_a_project_and_the_name_typed_after_is_part_of_the_same_step(self):
        before = self.read()["projects"]
        made, named = self.menu("make:Amber", "name:Project A")
        self.assertEqual((made["field"], made["toast"]["title"], made["toast"]["body"]), ("Amber", "Amber is a project now", "Its tabs and tasks are unchanged"))
        self.assertEqual(made["toast"]["action"]["label"], "Undo")
        self.assertIsNone(named["toast"])
        data = self.read()["projects"]
        self.assertEqual((data["amber"]["title"], len(data["amber"]["members"]), data["apricot"]), ("Project A", 1, before["apricot"]))
        menu, = self.menu("menu")                                  # the menu of the first heading: Shop, whose undo is its own
        self.assertNotIn("Undo: make it a project", menu["text"])
        undone = self.hp("project", "undo", "Project A", "--yes")
        self.assertEqual(undone.returncode, 0, undone.stderr)
        self.assertEqual(self.read()["projects"], before)

    def test_t_sb_31_add_space_offers_the_spaces_that_are_not_in_the_project_and_writes_after_the_card(self):
        rows, = self.menu("rows:add")
        self.assertEqual([r.split(" ")[0] for r in rows["rows"]], ["Amber", "herdr-projects"])        # not the project's own two
        before = self.raw()
        card, done = self.menu("add:Amber", "apply")
        self.assertTrue(card["text"].startswith("Add Amber to Shop?"), card["text"])
        self.assertEqual(done["toast"]["title"], "Added Amber to Shop")
        self.assertEqual(len(self.members()), 3)
        self.assertNotEqual(self.raw(), before)
        self.assertEqual([(l["who"], l["command"]) for l in self.log_lines()], [("person", "add Shop Amber")])

    def test_t_sb_31_a_space_of_another_project_moves_and_the_card_says_so_before_anything_is_written(self):
        self.write("new", "Tools", "--space", "Amber", "--space", "herdr-projects")
        rows, = self.menu("rows:add")
        self.assertEqual([r for r in rows["rows"] if r.startswith("Amber")], ["Amber moves out of Tools"])
        before = self.raw()
        card, = self.menu("add:Amber")
        self.assertTrue(card["text"].startswith("Move Amber to Shop?"), card["text"])
        self.assertIn("the place of Amber in Tools", card["text"])
        self.assertEqual(self.raw(), before)
        done = self.menu("add:Amber", "apply")[-1]
        self.assertEqual((done["toast"]["title"], done["toast"]["body"]), ("Added Amber to Shop", "It left Tools; its tabs and sessions stay."))
        self.assertEqual(len(self.members()), 3)
        self.assertEqual(len(self.members("tools")), 1)                     # the other member stays

    def test_t_sb_31_remove_space_takes_a_member_out_and_the_rest_stay(self):
        rows, = self.menu("rows:remove")
        self.assertEqual(sorted(r.split(" ")[0] for r in rows["rows"]), ["apricot-infra", "apricot-site"])
        card, done = self.menu("remove:apricot-infra", "apply")
        self.assertTrue(card["text"].startswith("Take apricot-infra out of Shop?"), card["text"])
        self.assertEqual(done["toast"]["title"], "Took apricot-infra out of Shop")
        self.assertEqual(self.members(), [SITE])

    def test_t_sb_31_the_lead_space_cannot_be_taken_out_in_the_picker(self):
        self.write("lead", "Shop", "--space", "apricot-site")
        step, = self.menu("remove:apricot-site")
        self.assertIn("rows", step)                                         # no card: the row cannot be clicked
        self.assertTrue(any(r.startswith("apricot-site the lead's space") for r in step["rows"]), step["rows"])

    def test_t_sb_31_a_change_made_while_an_add_card_is_open_is_not_applied_unseen(self):
        other = "env -u HC_TERMINAL_ID HP_MACHINE=mac-a %s %s project add Shop Amber --yes" % (sys.executable, HP)
        steps = self.menu("add:Amber", "sh:" + other, "apply")
        self.assertEqual(steps[2]["step"], "apply")
        self.assertEqual(len(self.members()), 3)
        self.assertEqual([l["command"] for l in self.log_lines()], ["add Shop Amber"])                  # the other one's, once
        self.assertIn("Amber is already in Shop", steps[2].get("text", ""))
        self.assertNotIn("Add\n", steps[2].get("text", "") + "\n")                                    # and no button to apply it again

    def test_t_sb_32_new_project_from_the_plus_makes_the_first_project_at_once_with_the_names_chosen(self):
        self.put_projects(json.dumps({"version": 1, "machine": "mac-a", "projects": {}}), raw=True)
        done, = self.menu("new:Docs|Amber|herdr-projects")
        self.assertEqual((done["toast"]["title"], done["toast"]["level"]), ("Created Docs", "info"))
        self.assertEqual(done["toast"]["action"]["label"], "Undo")
        project = self.read()["projects"]["docs"]
        self.assertEqual((project["title"], len(project["members"]), "lead" in project), ("Docs", 2, False))
        self.assertEqual([(l["who"], l["command"]) for l in self.log_lines()[-1:]], [("person", "new Docs --space Amber --space herdr-projects")])

    def test_t_sb_32_the_first_project_with_no_projects_json_at_all_and_its_toast_undoes_it(self):
        os.unlink(self.projects_path)
        done, card, undone = self.menu("new:Docs|Amber", "toast", "apply")
        self.assertEqual(done["toast"]["title"], "Created Docs")             # the first project can be undone too (PC-34)
        self.assertEqual(undone["toast"]["title"], "Undone")
        self.assertNotIn("docs", self.read()["projects"])

    def test_t_sb_32_a_one_space_project_is_created_like_any_other(self):
        done = self.menu("new:Solo|herdr-projects")[-1]
        self.assertEqual(done["toast"]["title"], "Created Solo")
        self.assertEqual(done["toast"]["body"], '"Undo: …" in the project\'s menu takes it back.')


@NODE
class Lead(Clicked):
    """T-SB-43, T-SB-44: Make lead…, the real views with the real hp behind them (step U4)."""

    SITE_ROWS = ["apricot-site's Assistant", "tab AP Site · Design Skill in apricot-site", "tab AP Site Assistant in apricot-site"]
    INFRA_ROWS = ["apricot-infra's Assistant", "tab Infra Assistant in apricot-infra", "tab Deployer in apricot-infra", "tab MCP in apricot-infra"]

    def write(self, *args, **kw):
        kw.setdefault("HP_MACHINE", "mac-a")                    # the stand-in window's core name, so the ids hp writes are the window's
        return super().write(*args, **kw)

    def labels(self, step):
        return [r.split("  ")[0] if "  " in r else r for r in step["rows"]]

    def test_t_sb_43_the_picker_offers_the_project_spaces_and_their_tabs_and_no_no_lead_row_without_a_lead(self):
        rows, = self.menu("rows:lead")
        self.assertEqual([r[:len(l)] for r, l in zip(rows["rows"], self.SITE_ROWS + self.INFRA_ROWS)], self.SITE_ROWS + self.INFRA_ROWS)
        self.assertEqual(len(rows["rows"]), 7)                  # Amber and herdr-projects are in no project
        self.assertTrue(rows["text"].startswith("Make a lead for Shop"), rows["text"])

    def test_t_sb_43_a_tab_lead_shows_the_plan_first_and_only_apply_writes_it(self):
        before = self.raw()
        card, = self.menu("lead:tab Deployer in apricot-infra")
        self.assertTrue(card["text"].startswith("Make tab Deployer in apricot-infra the lead? Starts it can write to the Assistants and workers of the spaces of Shop"), card["text"])
        self.assertNotIn("lead-tab.md", card["text"])
        self.assertTrue(card["text"].endswith("Cancel Make lead"), card["text"])
        self.assertEqual(self.raw(), before)                                # the card alone wrote nothing
        self.assertEqual(self.log_lines(), [])
        done = self.menu("lead:tab Deployer in apricot-infra", "apply")[-1]
        self.assertEqual((done["toast"]["title"], done["toast"]["level"]), ("Tab Deployer in apricot-infra now leads Shop", "info"))
        self.assertEqual(self.project()["lead"], "tab:%s#Deployer" % INFRA)
        self.assertEqual([(l["who"], l["command"]) for l in self.log_lines()], [("person", "lead Shop --tab apricot-infra#Deployer")])
        rows, = self.menu("rows:lead")                                       # the file was read again: the lead now is marked
        self.assertTrue(any(r.startswith("tab Deployer in apricot-infra") and "the lead now" in r for r in rows["rows"]), rows["rows"])
        self.assertTrue(rows["rows"][-1].startswith("No lead"), rows["rows"])

    def test_t_sb_43_an_assistant_lead_then_a_tab_lead_names_the_old_lead_and_keeps_its_space_as_a_member(self):
        done = self.menu("lead:apricot-site's Assistant", "apply")[-1]
        self.assertEqual(done["toast"]["title"], "apricot-site's Assistant now leads Shop")
        self.assertEqual(self.project()["lead"], SITE)
        self.assertEqual(self.project()["members"], [INFRA])                # the lead's space is not also a member
        card, = self.menu("lead:tab Deployer in apricot-infra")
        self.assertIn("apricot-site stays in the project as a member", card["details"])
        self.assertIn("Stops apricot-site's Assistant leads no more.", card["text"])
        self.menu("lead:tab Deployer in apricot-infra", "apply")
        self.assertEqual(set(self.project()["members"]), {SITE})

    def test_t_sb_43_no_lead_takes_the_lead_away_and_the_spaces_stay_in_the_project(self):
        self.write("lead", "Shop", "--space", "apricot-site")
        card, = self.menu("lead:No lead")
        self.assertTrue(card["text"].startswith("Remove the lead of Shop? Stops apricot-site's Assistant leads no more"), card["text"])
        self.assertTrue(card["text"].endswith("Cancel Remove lead"), card["text"])
        done = self.menu("lead:No lead", "apply")[-1]
        self.assertEqual(done["toast"]["title"], "Shop has no lead now")
        self.assertNotIn("lead", self.project())
        self.assertEqual(set(self.project()["members"]), {SITE, INFRA})

    def test_t_sb_43_the_lead_now_cannot_be_taken_again(self):
        self.write("lead", "Shop", "--space", "apricot-site")
        step, = self.menu("lead:apricot-site's Assistant")
        self.assertIn("rows", step)                                         # no card: the row cannot be clicked
        self.assertTrue(step["rows"][0].endswith("the lead now"), step["rows"])

    def test_t_sb_43_a_space_in_no_project_is_not_offered_and_a_space_of_another_project_neither(self):
        self.write("new", "Tools", "--space", "Amber")
        rows, = self.menu("rows:lead")
        self.assertFalse(any("Amber" in r or "herdr-projects" in r for r in rows["rows"]), rows["rows"])

    def test_t_sb_43_a_change_made_while_the_lead_card_is_open_is_not_applied_unseen(self):
        other = "env -u HC_TERMINAL_ID HP_MACHINE=mac-a %s %s project lead Shop --space apricot-site --yes" % (sys.executable, HP)
        steps = self.menu("lead:tab Deployer in apricot-infra", "sh:" + other, "apply")
        self.assertEqual(steps[2]["step"], "apply")
        self.assertEqual(self.project()["lead"], SITE)                      # the other one's, not ours
        self.assertEqual([l["command"] for l in self.log_lines()], ["lead Shop --space apricot-site"])
        self.assertIn("The plan changed while the card was open", steps[2].get("text", ""))

    def test_t_sb_44_a_lead_tab_that_is_gone_makes_the_entry_unavailable_and_the_click_says_why(self):
        self.write("lead", "Shop", "--tab", "apricot-infra#Deployer")
        spaces = json.dumps([dict(s, tabs=[t for t in s["tabs"] if t["name"] != "Deployer"]) for s in window_spaces()])
        first, late = self.menu("menu", "late:lead", MENU_E2E_SPACES=spaces)
        self.assertIn("Make lead…", first["text"])
        self.assertEqual((late["toast"]["title"], late["toast"]["body"]), ("Make lead… is not available", "The lead's tab is not in this window"))
        self.assertEqual([l["command"] for l in self.log_lines()], ["lead Shop --tab apricot-infra#Deployer"])    # nothing was asked of hp


@NODE
class Delete(Clicked):
    """T-SB-47..T-SB-50: Delete project…, the real views with the real hp behind them (step U5)."""

    DEAD = "sp" + "9" * 32

    def write(self, *args, **kw):
        kw.setdefault("HP_MACHINE", "mac-a")                    # the stand-in window's core name, so the ids hp writes are the window's
        return super().write(*args, **kw)

    def other_project(self):
        self.write("new", "Tools", "--space", "Amber", "--space", "herdr-projects")

    def test_t_sb_47_the_plan_comes_first_enter_does_nothing_and_only_the_click_deletes_the_entry_and_nothing_else(self):
        before = self.raw()
        card, red, enter = self.menu("delete", "card-red", "key:enter")
        self.assertTrue(card["text"].startswith("Delete Shop? Stays apricot-site and apricot-infra, open as plain spaces"), card["text"])
        self.assertIn("Goes the name, the colour and the message rules of the project.", card["text"])
        for word in ("projects.json", "notes_dir", "Roles:", "hp project"):
            self.assertNotIn(word, card["text"])
        self.assertIn("projects.json", card["details"])
        self.assertTrue(card["text"].endswith("Cancel Delete project"), card["text"])
        self.assertTrue(red["red"], red)
        self.assertEqual(enter["requests"], 0)                                          # Enter left no request
        self.assertEqual((self.raw(), self.log_lines()), (before, []))                  # the card alone wrote nothing
        done = self.menu("delete", "apply")[-1]
        self.assertEqual((done["toast"]["title"], done["toast"]["level"]), ("Deleted Shop", "info"))
        self.assertRegex(done["toast"]["action"]["name"], r"^projects-sidebar\.undo-\w+$")
        self.assertEqual(done["toast"]["action"]["label"], "Undo")
        self.assertEqual(self.read()["projects"], {})
        self.assertEqual([(l["who"], l["command"]) for l in self.log_lines()], [("person", "delete Shop")])

    def test_t_sb_47_cancel_writes_nothing(self):
        before = self.raw()
        self.menu("delete", "cancel")
        self.assertEqual((self.raw(), self.log_lines()), (before, []))

    def test_t_sb_48_the_toast_opens_the_undo_card_and_its_button_brings_the_project_back_as_it_was(self):
        before = self.raw()
        done, card, undone = self.menu("delete", "apply", "toast", "apply")[1:]
        self.assertTrue(card["text"].startswith("Bring back Shop? Back its name, its colour, "), card["text"])
        self.assertEqual(undone["toast"]["title"], "Undone")
        self.assertEqual(self.raw(), before)
        self.assertEqual([(l["who"], l["command"]) for l in self.log_lines()], [("person", "delete Shop"), ("person", "undo Shop")])

    def test_t_sb_48_the_last_project_leaves_no_group_and_the_plus_is_the_way_to_a_new_one(self):
        first, = self.menu("headers")
        self.assertEqual(first["headers"], ["project-apricot"])
        gone, done = self.menu("delete", "apply", "headers", "new:Docs|Amber|herdr-projects")[2:]
        self.assertEqual(gone["headers"], [])
        self.assertEqual(done["toast"]["title"], "Created Docs")

    def test_t_sb_48_later_the_plus_holds_the_undo_of_the_delete_and_another_projects_menu_does_not(self):
        self.other_project()
        before = self.raw()
        steps = self.menu("delete", "apply", "headers", "menu", "plus", "plus:undo", "apply")
        self.assertEqual(steps[2]["headers"], ["project-tools"])                         # Shop is gone, Tools stays
        self.assertIn("Undo: new project", steps[3]["text"])                             # Tools' own last change, not the delete
        self.assertEqual(steps[4]["text"], "New space… Ctrl+Shift+N New project… Undo: delete Shop")
        steps = steps[:3] + steps[5:]
        self.assertTrue(steps[3]["text"].startswith("Bring back Shop? Back its name, its colour, "), steps[3]["text"])
        self.assertEqual(self.raw(), before)
        self.assertEqual(sorted(self.read()["projects"]), ["apricot", "tools"])

    def test_t_sb_48_the_last_projects_delete_is_undone_from_the_plus_too(self):
        before = self.raw()
        steps = self.menu("delete", "apply", "plus", "plus:undo", "apply")
        self.assertEqual(steps[2]["text"], "New space… Ctrl+Shift+N New project… Undo: delete Shop")
        self.assertTrue(steps[3]["text"].startswith("Bring back Shop?"), steps[3]["text"])
        self.assertEqual(self.raw(), before)

    def test_t_sb_49_a_project_with_a_lead_tab_and_links_is_deleted_whole_and_undo_brings_the_lead_and_the_links_back(self):
        data = json.loads(fixtures.project_text("tab-lead-links"))
        data["machine"] = "mac-a"
        data["projects"]["apricot"]["title"] = "Shop"
        data["projects"]["apricot"]["members"] = [INFRA, fixtures.AMBER]
        data["projects"]["apricot"]["lead"] = "tab:%s#Coordinator" % SITE
        self.put_projects(json.dumps(data, indent=2), raw=True)
        before = self.raw()
        card, done, _, undone = self.menu("delete", "apply", "toast", "apply")                # the way back is the toast: the project's header is gone
        self.assertIn("-      \"lead\": \"tab:", card["details"])
        self.assertIn("-      \"links\": [", card["details"])
        self.assertIn("the lead's role", card["text"])
        self.assertEqual(undone["toast"]["title"], "Undone")
        self.assertEqual(self.raw(), before)                                              # the lead and the links are back, byte for byte

    def test_t_sb_49_a_project_whose_member_space_was_closed_is_deleted_too(self):
        data = self.read()
        data["projects"]["apricot"]["members"] = [self.DEAD, INFRA, fixtures.AMBER]
        data["names"] = {self.DEAD: "apricot-site", INFRA: "apricot-infra", fixtures.AMBER: "Amber"}
        self.put_projects(json.dumps(data, indent=2), raw=True)
        card, done = self.menu("delete", "apply")
        self.assertIn(self.DEAD, card["details"])                                       # the closed id is in the diff that goes
        self.assertNotIn(self.DEAD, card["text"])
        self.assertEqual(done["toast"]["title"], "Deleted Shop")
        self.assertEqual(self.read()["projects"], {})

    def test_t_sb_49_a_project_that_is_a_group_without_a_lead_is_deleted_like_any_other(self):
        self.assertNotIn("lead", self.project())
        done = self.menu("delete", "apply")[-1]
        self.assertEqual(done["toast"]["title"], "Deleted Shop")

    def test_t_sb_50_a_change_made_while_the_delete_card_is_open_is_not_applied_unseen(self):
        other = "env -u HC_TERMINAL_ID HP_MACHINE=mac-a %s %s project add Shop Amber --yes" % (sys.executable, HP)
        steps = self.menu("delete", "sh:" + other, "apply")
        self.assertIn(fixtures.AMBER, [m for m in self.project()["members"]])            # the project is still there, with what the other change gave it
        self.assertIn("The plan changed while the card was open", steps[2]["text"])
        self.assertIn("apricot-site, apricot-infra and Amber", steps[2]["text"])

    def test_t_sb_50_a_project_deleted_meanwhile_is_hps_own_line_on_a_toast(self):
        other = "env -u HC_TERMINAL_ID HP_MACHINE=mac-a %s %s project delete Shop --yes" % (sys.executable, HP)
        steps = self.menu("delete", "sh:" + other, "apply")
        self.assertEqual(self.read()["projects"], {})
        self.assertNotIn("toast", steps[2])                                              # the plan was not the one shown: a card, not a second write
        self.assertEqual([l["command"] for l in self.log_lines()], ["delete Shop"])      # one delete in the log, the other one's


if __name__ == "__main__":
    unittest.main()


@NODE
class Repair(Clicked):
    """T-SB-35, T-SB-36 (the words are T-SB-37 in Words): Repair… and the closed entry of Remove space…, the real views with the real hp behind them (HP-32)."""

    DEAD = "sp" + "9" * 32

    def setUp(self):
        super().setUp()
        data = self.read()
        data["projects"]["apricot"]["members"] = [self.DEAD, INFRA, fixtures.AMBER]      # apricot-site was closed and opened again: SITE is its twin
        data["names"] = {self.DEAD: "apricot-site", INFRA: "apricot-infra", fixtures.AMBER: "Amber"}
        self.put_projects(json.dumps(data, indent=2), raw=True)

    def test_t_sb_35_repair_shows_the_plan_and_only_apply_swaps_the_id(self):
        before = self.raw()
        menu, card = self.menu("menu", "repair")
        self.assertEqual(menu["text"], "Show status Rename Colour… Add space… Remove space… Set lead… Repair… Pause New project… Delete project…")
        self.assertTrue(card["text"].startswith("Repair Shop? Changes apricot-site: the closed space becomes the open space of that name"), card["text"])
        self.assertTrue(card["text"].endswith("Cancel Repair"), card["text"])
        self.assertEqual((self.raw(), self.log_lines()), (before, []))                  # the card alone wrote nothing
        done = self.menu("repair", "apply")[-1]
        self.assertEqual((done["toast"]["title"], done["toast"]["level"]), ("Repaired Shop", "info"))
        self.assertEqual(self.read()["projects"]["apricot"]["members"], [SITE, INFRA, fixtures.AMBER])
        self.assertEqual([(l["who"], l["command"]) for l in self.log_lines()], [("person", "repair Shop")])
        self.assertNotIn("Repair…", self.menu("menu")[0]["text"])                       # nothing is closed any more

    def test_t_sb_35_a_change_made_while_the_card_is_open_is_not_applied_unseen(self):
        other = "env -u HC_TERMINAL_ID HP_MACHINE=mac-a %s %s project repair Shop --yes" % (sys.executable, HP)
        steps = self.menu("repair", "sh:" + other, "apply")
        self.assertEqual(self.read()["projects"]["apricot"]["members"], [SITE, INFRA, fixtures.AMBER])
        self.assertNotIn("toast", steps[-1])                                            # the plan changed: the card is shown again, nothing written

    def test_t_sb_36_remove_space_lists_the_closed_entry_by_name_and_takes_it_out(self):
        rows, = self.menu("rows:remove")
        self.assertIn("apricot-site (closed)", [r for r in rows["rows"] if r.startswith("apricot-site")][0])
        card, done = self.menu("remove:apricot-site", "apply")
        self.assertTrue(card["text"].startswith("Take the closed apricot-site out of Shop?"), card["text"])
        self.assertEqual(done["toast"]["title"], "Took apricot-site out of Shop")
        self.assertEqual(self.read()["projects"]["apricot"]["members"], [INFRA, fixtures.AMBER])


@NODE
class Colour(Clicked):
    """T-SB-82 (SF-32, SB-56): Colour… in the real views with the real hp: a pick is written at once, its toast's Undo puts the file back,
    Automatic removes the key, and the colour in force writes nothing."""

    def test_t_sb_82_a_pick_is_written_at_once_and_the_toasts_undo_puts_the_file_back(self):
        before = self.raw()
        first, picked, card, undone = self.menu("menu", "colour:violet", "toast", "apply")
        self.assertIn("Rename Colour… Add space…", first["text"])
        self.assertEqual(picked["rows"][:3], ["Automatic (%s) ✓" % self.auto(), "Olive", "Teal"])
        self.assertEqual((picked["toast"]["title"], picked["toast"]["body"], picked["toast"]["action"]["label"]), ("Shop is violet now", "", "Undo"))
        self.assertTrue(card["text"].startswith("Undo the change of the colour of Shop? Back the automatic colour. Stays every tab"), card["text"])
        self.assertEqual(undone["toast"]["title"], "Undone")
        self.assertEqual(self.raw(), before)
        self.assertEqual([(l["who"], l["command"]) for l in self.log_lines()], [("person", "set Shop color violet"), ("person", "undo Shop")])

    def test_t_sb_82_automatic_removes_the_key_and_the_colour_in_force_writes_nothing(self):
        self.write("set", "Shop", "color", "pink")
        same, auto = self.menu("colour:pink", "colour:auto")
        self.assertIn("Pink ✓", same["rows"])
        self.assertIsNone(same["toast"])
        self.assertEqual(auto["toast"]["title"], "Shop has its automatic colour again")
        self.assertNotIn("color", self.project())
        self.assertEqual([l["command"] for l in self.log_lines()][-1], "set Shop color --unset")

    def auto(self):
        from hp import schema
        return schema.auto_color("apricot")
