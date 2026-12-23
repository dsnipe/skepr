"""hp doctor (docs/projects/09b 7.8): every check of the table, levels, exit codes, --json, read-only."""
import json
import os
import re
import shutil
import subprocess
import sys
import unittest

from projects.support import fixtures
from projects.support.fork_tree import ForkTree
from projects.support.install_env import Base, tree_hash

CODES = ("DOC-CODEX-EVENTS", "DOC-CODEX-TRUST", "DOC-PROJECTS", "DOC-NAMES", "DOC-LABELS", "DOC-OFF", "DOC-NEWS-SCOPE", "DOC-PATH", "DOC-NEWS",
         "DOC-UNKNOWN", "DOC-SYNC", "DOC-SIDEBAR", "DOC-LEAD-TAB", "DOC-NOTES-DIR", "DOC-NUDGE", "DOC-LEADLESS", "DOC-MEMBER-ASSISTANT",
         "DOC-ENFORCE", "DOC-SIDEBAR-SETTINGS", "DOC-HOOK-PYTHON", "DOC-HOOK-TIMEOUT", "DOC-HOOK-SLOW", "DOC-STALE-SPACE", "DOC-SPACE-FOLDERS")
RETIRED = ("DOC-FILES", "DOC-INSTALLED", "DOC-HOOKS-OURS", "DOC-HOOKS-SHEPHERDR", "DOC-HOOK-ORDER", "DOC-ASSISTANTS", "DOC-TAG", "DOC-LINK",
           "DOC-SHEPHERDR-VER", "DOC-PYTHON", "DOC-BYTECODE")        # the checks the installer does not make


class DoctorCase(ForkTree, Base):
    """A home that looks installed by the fork's installer (fork_tree writes what `shepherdr install` leaves of the Projects add-on, without
    running it; test_fork_tree compares it with a real one) and `hp doctor` run directly from the installed mod. There is no
    DATA/installed.json, no copy of hp under DATA and no example file any more (M5.1b)."""

    def setUp(self):
        super().setUp()
        self.both()
        self.fork_tree()
        self.write(os.path.join(self.conf, "projects.json"), fixtures.project_text("star"))

    def untrusted_codex(self):
        """Codex's config.toml without a trust for our hook entries: DOC-CODEX-TRUST is a WARN."""
        with open(os.path.join(fixtures.FIX, "configs", "codex-config-untrusted.toml"), encoding="utf-8") as f:
            self.write(self.p(".codex/config.toml"), f.read().replace("{hooks}", self.codex))

    def healthy_news(self):
        """A fresh heartbeat and a state for every project: the news loop looks alive."""
        self.write(os.path.join(self.data, "state", "news", "heartbeat"),
                   json.dumps({"ts": "2026-11-20T11:59:30Z", "pid": 4242}) + "\n")
        for slug in fixtures.project_data("star")["projects"]:
            self.write(os.path.join(self.data, "state", "news", slug + ".json"), json.dumps(
                {"snapshot": {}, "folders": [], "pending": [], "sent": {}, "attempts": 0}))

    def check(self, code, *args, **kw):
        done, checks = self.doctor_json(*args, **kw)
        return checks[code], done

    def level(self, code, *args, **kw):
        return self.check(code, *args, **kw)[0]["level"]


class Table(DoctorCase):
    def test_t_doc_01_every_check_of_the_table_exists_and_has_a_level(self):
        done, checks = self.doctor_json()
        self.assertEqual(sorted(checks), sorted(CODES))
        for code, c in checks.items():
            self.assertIn(c["level"], ("OK", "INFO", "WARN", "FAIL"), code)
            self.assertTrue(c["message"], code)

    def test_t_doc_01_doctor_writes_nothing(self):
        before = self.hashes()
        self.doctor()
        self.doctor("--json")
        self.assertEqual(self.hashes(), before)
        self.assertFalse(any(".tmp-" in k for k in self.hashes()))

    def test_t_doc_01_text_lines_are_level_code_message(self):
        done = self.doctor("--all")
        lines = done.stdout.strip().splitlines()[:-1]            # the last line is the summary (DOC-10)
        self.assertTrue(all(re.match(r"^(OK|INFO|WARN|FAIL) DOC-[A-Z-]+ \S", l) for l in lines), lines)

    def test_t_doc_01_the_retired_checks_are_not_there(self):
        done, checks = self.doctor_json()
        self.assertEqual(sorted(set(RETIRED) & set(checks)), [])
        text = self.doctor("--all").stdout
        self.assertNotIn("install.sh", text)
        self.assertNotIn("installed.json", text)

    def test_t_doc_02_exit_codes_0_1_7(self):
        self.healthy_news()
        done, checks = self.doctor_json()
        self.assertEqual({k: v["level"] for k, v in checks.items() if v["level"] in ("WARN", "FAIL")}, {})
        self.assertEqual(done.returncode, 0)
        self.untrusted_codex()                                          # one WARN
        self.assertEqual(self.doctor().returncode, 1)
        self.write(os.path.join(self.conf, "projects.json"), "{ not json")      # and one FAIL
        self.assertEqual(self.doctor().returncode, 7)

    def test_t_doc_02_a_warning_alone_is_code_1_and_info_never_changes_the_code(self):
        self.healthy_news()
        self.untrusted_codex()                                          # DOC-CODEX-TRUST: WARN
        self.assertEqual(self.doctor().returncode, 1)
        done, checks = self.doctor_json()
        self.assertEqual(checks["DOC-NEWS-SCOPE"]["level"], "INFO")
        self.assertEqual(checks["DOC-CODEX-EVENTS"]["level"], "INFO")

    def test_doc_json_is_an_array_of_checks(self):
        data = json.loads(self.doctor("--json").stdout)
        self.assertIsInstance(data, list)
        self.assertEqual(set(data[0]), {"code", "level", "message"})

    def test_doc_a_home_with_no_hooks_in_its_configs_still_answers_and_judges_nothing_of_them(self):
        self.clear_fork_tree()                      # the installer is the fork's: hp no longer says "not installed"
        os.unlink(self.claude)
        os.unlink(self.codex)
        done, checks = self.doctor_json()
        self.assertEqual(sorted(checks), sorted(CODES))
        self.assertEqual(checks["DOC-HOOK-TIMEOUT"]["level"], "INFO")                 # nothing of ours to judge: not an OK
        self.assertIn("no timeout to judge", checks["DOC-HOOK-TIMEOUT"]["message"])
        self.assertEqual(checks["DOC-CODEX-TRUST"]["level"], "INFO")
        self.assertEqual(checks["DOC-CODEX-EVENTS"]["level"], "INFO")

    def test_the_installed_copy_runs_doctor_too(self):
        done = subprocess.run([sys.executable, os.path.join(self.mod, "bin", "hp"), "doctor", "--json", "--home", self.root],
                              env=self.env(), capture_output=True, text=True)
        self.assertEqual(sorted(c["code"] for c in json.loads(done.stdout)), sorted(CODES))


class Switch(DoctorCase):
    def test_t_doc_04_off_is_informational_and_names_the_switch(self):
        self.assertEqual(self.check("DOC-OFF")[0]["level"], "OK")
        for name, says in (("projects", "disabled by the user"), ("herdr-projects", "not disabled")):       # GEN-8: only the id
            self.write(self.p(".config/shepherdr/settings.json"), json.dumps({"everywhere": {"off": [name]}}))
            c, done = self.check("DOC-OFF")
            self.assertEqual(c["level"], "OK")
            self.assertIn(says, c["message"], name)


class Hooks(DoctorCase):
    def test_a_missing_codex_half_is_info_when_it_was_never_installed(self):
        self.clear_fork_tree()
        shutil.rmtree(self.p(".codex"))
        self.fork_tree()
        self.assertEqual(self.level("DOC-HOOK-TIMEOUT"), "OK")
        self.assertEqual(self.level("DOC-CODEX-TRUST"), "INFO")
        self.assertEqual(self.level("DOC-CODEX-EVENTS"), "INFO")

    def test_a_codex_config_without_our_entries_has_no_codex_half(self):
        self.clear_fork_tree()                                          # the fork's uninstall: Shepherdr's own entries stay, ours go
        self.assertEqual(self.level("DOC-CODEX-TRUST"), "INFO")
        self.assertEqual(self.level("DOC-CODEX-EVENTS"), "INFO")

    def test_t_doc_04_the_codex_events_line_says_not_yet_proven(self):
        c, _ = self.check("DOC-CODEX-EVENTS")
        self.assertIn("not yet proven in a live Codex run", c["message"])
        self.assertEqual(c["level"], "INFO")


class CodexTrust(DoctorCase):
    def toml(self, name):
        with open(os.path.join(fixtures.FIX, "configs", name), encoding="utf-8") as f:
            self.write(self.p(".codex/config.toml"), f.read().replace("{hooks}", self.codex))

    def test_t_ins_25_untrusted_is_a_warning_with_the_instruction(self):
        self.toml("codex-config-untrusted.toml")
        c, done = self.check("DOC-CODEX-TRUST")
        self.assertEqual(c["level"], "WARN")
        self.assertIn("open Codex's Hooks screen and trust the hook", c["message"])
        self.assertIn("shepherdr cannot do this for you", c["message"])

    def test_t_ins_25_trusted_entries_are_ok_with_or_without_enabled(self):
        for name in ("codex-config-trusted.toml", "codex-config-trusted-without-enabled.toml"):
            self.toml(name)
            self.assertEqual(self.level("DOC-CODEX-TRUST"), "OK", name)

    def test_t_ins_25_a_missing_config_toml_is_info(self):
        self.assertFalse(os.path.exists(self.p(".codex/config.toml")))
        self.assertEqual(self.level("DOC-CODEX-TRUST"), "INFO")

    def test_t_ins_25_the_key_follows_the_index_when_an_entry_is_inserted_before_ours(self):
        self.toml("codex-config-trusted.toml")
        data = self.read_json(self.codex)
        data["hooks"]["SessionStart"].insert(0, {"hooks": [{"type": "command", "command": "/opt/other/hook"}]})
        self.write(self.codex, json.dumps(data, indent=2) + "\n")
        c, _ = self.check("DOC-CODEX-TRUST")
        self.assertEqual(c["level"], "WARN")                            # ours is now group 2: no table for it
        self.assertIn("session_start", c["message"])


class Projects(DoctorCase):
    def test_a_valid_file_is_ok(self):
        self.assertEqual(self.level("DOC-PROJECTS"), "OK")

    def test_no_file_is_a_warning_that_names_the_command_that_makes_one(self):
        os.unlink(os.path.join(self.conf, "projects.json"))
        c, _ = self.check("DOC-PROJECTS")
        self.assertEqual(c["level"], "WARN")
        self.assertIn("project new", c["message"])
        self.assertNotIn("example", c["message"])                          # the example file went with the old installer (question 10)

    def test_empty_broken_and_foreign_version_files_are_fails(self):
        for label, text in (("empty", ""), ("broken", "{nope"), ("v2", fixtures.project_text("v2"))):
            self.write(os.path.join(self.conf, "projects.json"), text)
            c, done = self.check("DOC-PROJECTS")
            self.assertEqual(c["level"], "FAIL", label)
            self.assertEqual(done.returncode, 7)
            self.assertIn("hp validate", c["message"])

    def test_validator_warnings_are_warnings(self):
        self.write(os.path.join(self.conf, "projects.json"), fixtures.project_text("unknown-fields"))
        self.assertEqual(self.level("DOC-PROJECTS"), "WARN")

    def test_t_doc_06_home_is_optional_the_same_output_whatever_home_says(self):
        outputs = []
        for fixture in ("star", "no-home", "home-only", "two-homes", "home-no-assistant"):
            self.write(os.path.join(self.conf, "projects.json"), fixtures.project_text(fixture))
            _, checks = self.doctor_json()
            outputs.append({k: v["level"] for k, v in checks.items() if k not in ("DOC-NAMES", "DOC-NEWS", "DOC-PROJECTS", "DOC-SPACE-FOLDERS")})      # the folders row is about the projects, which differ
            self.assertNotIn("home", " ".join(v["message"].lower() for k, v in checks.items() if k == "DOC-PROJECTS" and v["level"] == "OK"))
        self.assertTrue(all(o == outputs[0] for o in outputs), outputs)


class Names(DoctorCase):
    def test_a_space_that_does_not_exist_is_a_warning(self):
        data = fixtures.project_data("star")
        data["projects"][next(iter(data["projects"]))]["members"].append("sp" + "e" * 32)
        self.write(os.path.join(self.conf, "projects.json"), json.dumps(data))
        c, _ = self.check("DOC-NAMES")
        self.assertEqual(c["level"], "WARN")
        self.assertIn("sp" + "e" * 32, c["message"])

    def test_names_that_differ_from_the_assistants_are_a_warning(self):
        self.write(os.path.join(self.conf, "projects.json"), fixtures.project_text("names-wrong"))
        c, _ = self.check("DOC-NAMES")
        self.assertEqual(c["level"], "WARN")


class Path(DoctorCase):
    def test_t_doc_05_not_on_the_path_is_info_and_says_prompts_use_the_absolute_path(self):
        c, _ = self.check("DOC-PATH")
        self.assertEqual(c["level"], "INFO")
        self.assertIn("absolute path", c["message"])

    def test_t_doc_05_ours_is_ok(self):
        bindir = os.path.join(self.base, "bin1")
        os.makedirs(bindir)
        os.symlink(os.path.join(self.mod, "bin", "hp"), os.path.join(bindir, "hp"))        # the hp link of the fork's installer: it leads to the mod (CLI-1)
        c, _ = self.check("DOC-PATH", env=self.env(HP_AGENT_PATH=bindir + ":/usr/bin"))
        self.assertEqual(c["level"], "OK")

    def test_t_doc_05_a_foreign_herdr_projects_command_is_a_warning_naming_the_file_and_nothing_is_removed(self):
        bindir = os.path.join(self.base, ".herdr-projects", "data", "bin")
        self.write(os.path.join(bindir, "herdr-projects"), "#!/bin/sh\necho old board\n")
        os.chmod(os.path.join(bindir, "herdr-projects"), 0o755)
        before = tree_hash(bindir)
        c, _ = self.check("DOC-PATH", env=self.env(HP_AGENT_PATH=bindir + ":/usr/bin"))
        self.assertEqual(c["level"], "WARN")
        self.assertIn(os.path.join(bindir, "herdr-projects"), c["message"])
        self.assertEqual(tree_hash(bindir), before)

    def test_t_doc_05_a_path_without_the_local_bin_works_too(self):
        c, _ = self.check("DOC-PATH", env=self.env(HP_AGENT_PATH="/usr/bin:/bin"))
        self.assertEqual(c["level"], "INFO")


class News(DoctorCase):
    def test_no_active_project_means_nothing_to_check(self):
        os.unlink(os.path.join(self.conf, "projects.json"))
        self.assertEqual(self.level("DOC-NEWS"), "OK")

    def test_l_6_2_a_lead_without_a_loop_is_a_fail_with_the_command(self):
        c, done = self.check("DOC-NEWS")
        self.assertEqual(c["level"], "FAIL")
        self.assertIn("hp news --ensure", c["message"])
        self.assertEqual(done.returncode, 7)

    def heartbeat(self, ts):
        self.write(os.path.join(self.data, "state", "news", "heartbeat"), json.dumps({"ts": ts, "pid": 4242}) + "\n")

    def test_a_fresh_heartbeat_and_a_state_per_project_is_ok(self):
        self.healthy_news()
        c, _ = self.check("DOC-NEWS")
        self.assertEqual(c["level"], "OK", c["message"])

    def test_held_digests_of_the_last_24_hours_are_an_info(self):
        """NEWS-10 (Q-O11): a digest Shepherdr accepted as held is counted; one can be lost if Shepherdr restarts."""
        self.healthy_news()
        slug = next(iter(fixtures.project_data("star")["projects"]))
        path = os.path.join(self.data, "state", "news", slug + ".json")
        with open(path) as f:
            state = json.load(f)
        state["held"] = ["2026-11-20T11:30:00Z", "2026-11-18T11:30:00Z"]
        self.write(path, json.dumps(state))
        c, done = self.check("DOC-NEWS")
        self.assertEqual(c["level"], "INFO", c["message"])
        self.assertIn("1 digest(s) in the last 24 h", c["message"])
        self.assertIn("lost if Shepherdr restarts", c["message"])

    def test_an_old_heartbeat_is_a_dead_loop_fail(self):
        self.heartbeat("2026-11-20T11:00:00Z")
        c, _ = self.check("DOC-NEWS")
        self.assertEqual(c["level"], "FAIL")
        self.assertIn("dead", c["message"])

    def test_a_live_loop_without_a_state_for_a_project_is_a_warning(self):
        self.heartbeat("2026-11-20T11:59:30Z")
        c, _ = self.check("DOC-NEWS")
        self.assertEqual(c["level"], "WARN")

    def test_three_failed_deliveries_in_a_row_are_a_warning_naming_the_project(self):
        self.heartbeat("2026-11-20T11:59:30Z")
        slug = next(iter(fixtures.project_data("star")["projects"]))
        self.write(os.path.join(self.data, "state", "news", slug + ".json"), json.dumps(
            {"snapshot": {}, "folders": [], "pending": [], "sent": {}, "attempts": 3}))
        c, _ = self.check("DOC-NEWS")
        self.assertEqual(c["level"], "WARN")
        self.assertIn(slug, c["message"])

    def test_a_paused_project_does_not_need_a_loop(self):
        self.write(os.path.join(self.conf, "projects.json"), fixtures.project_text("paused"))
        self.assertEqual(self.level("DOC-NEWS"), "OK")


class Unknown(DoctorCase):
    def test_t_doc_03_unknown_caller_entries_of_the_last_24_hours_are_counted(self):
        log = os.path.join(self.data, "log", "unknown-caller.jsonl")
        self.assertEqual(self.level("DOC-UNKNOWN"), "OK")
        rows = [{"ts": "2026-11-20T12:10:00Z", "terminal": "t1", "command": "x", "reason": "r", "candidates": []},
                {"ts": "2026-11-20T12:20:00Z", "terminal": "t2", "command": "x", "reason": "r", "candidates": []},
                {"ts": "2026-11-18T11:00:00Z", "terminal": "t3", "command": "x", "reason": "r", "candidates": []}]
        self.write(log, "".join(json.dumps(r) + "\n" for r in rows) + "not json\n")
        c, _ = self.check("DOC-UNKNOWN", env=self.env(HP_NOW="2026-11-20T13:00:00Z"))      # the install ran at noon (DOC-11)
        self.assertEqual(c["level"], "WARN")
        self.assertIn("2 ", c["message"])


class SidebarSettings(DoctorCase):
    """DOC-SIDEBAR-SETTINGS (DOC-17, SB-19, T-SB-26): the person's sidebar.json; a broken one is one WARN row, the sidebar then
    uses its defaults; doctor never writes it."""

    def put(self, text):
        self.write(os.path.join(self.conf, "sidebar.json"), text)

    def test_t_sb_26_no_file_and_a_good_file_are_ok(self):
        c, _ = self.check("DOC-SIDEBAR-SETTINGS")
        self.assertEqual(c["level"], "OK")
        self.assertIn("no ~/.config/herdr-projects/sidebar.json: the sidebar uses its defaults", c["message"])
        self.put('{}')
        c, _ = self.check("DOC-SIDEBAR-SETTINGS")
        self.assertEqual(c["level"], "OK")
        self.assertIn("nothing differs from the defaults", c["message"])
        self.put('{"combined": true, "show_lead_tab_in_space": true}')
        c, _ = self.check("DOC-SIDEBAR-SETTINGS")
        self.assertEqual(c["level"], "OK")
        self.assertIn("set differently from the defaults: show_lead_tab_in_space", c["message"])
        self.assertNotIn("combined", c["message"])

    def test_t_sb_26_a_broken_file_is_one_warn_row_that_names_the_problems(self):
        self.healthy_news()
        for text, words in (("{", "it is not JSON"), ("[]", "it is not a JSON object"), ("", "the file is empty"),
                            ('{"combined": 1, "colour": 2}', "combined must be true or false; colour is not a setting"),
                            ('{"a\\nb": 1}', "is not a setting")):
            self.put(text)
            done = self.doctor("--json")
            rows = [r for r in json.loads(done.stdout) if r["code"] == "DOC-SIDEBAR-SETTINGS"]
            self.assertEqual([r["level"] for r in rows], ["WARN"], text)
            self.assertIn(words, rows[0]["message"])
            self.assertIn("~/.config/herdr-projects/sidebar.json", rows[0]["message"])
            self.assertIn("default", rows[0]["message"])
            self.assertNotIn("\n", rows[0]["message"])
            self.assertEqual(done.returncode, 1)
            self.assertEqual(self.read_text(os.path.join(self.conf, "sidebar.json")), text)

    def test_t_sb_26_a_file_that_cannot_be_read_is_a_warn_and_never_a_crash(self):
        path = os.path.join(self.conf, "sidebar.json")
        os.makedirs(path)
        c, _ = self.check("DOC-SIDEBAR-SETTINGS")
        self.assertEqual(c["level"], "WARN")
        self.assertIn("cannot be read", c["message"])
        os.rmdir(path)
        with open(path, "wb") as f:
            f.write(b'{"combined": "\xff"}')
        c, _ = self.check("DOC-SIDEBAR-SETTINGS")
        self.assertEqual(c["level"], "WARN")
        self.assertIn("UTF-8", c["message"])


class Sidebar(DoctorCase):
    """DOC-SIDEBAR (SB-6, T-SB-05): read-only; which channel draws the lead icon (no layout part since M3.4, no mod part since M5.1b:
    the fork records the mod and `shepherdr doctor` checks it)."""

    def layout(self, name, mods, app=None):
        app = app or self.app
        self.write(os.path.join(app, "layouts", name + ".json"), json.dumps({"mods": [{"mod": m} for m in mods]}))
        self.write(self.scenario_path, json.dumps({"commands": {"herdr-app status": {"stdout": json.dumps({"layout": name})}}}))

    def icons(self, icons, app=None):
        self.write(os.path.join(app or self.app, "shared.json"), json.dumps({"spaces-chat": {"icons": icons, "sections": []}}))

    def sidebar(self, **extra):
        c, done = self.check("DOC-SIDEBAR", env=self.env(HP_FAKE_SCENARIO=self.scenario_path, **extra))
        return c

    def test_an_unknown_layout_is_info(self):
        self.write(self.scenario_path, json.dumps({"commands": {"herdr-app status": {"exit": 1, "stderr": "window closed"}}}))
        c = self.sidebar()
        self.assertEqual(c["level"], "INFO")
        self.assertIn("layout is unknown", c["message"])

    def test_t_sb_05_a_layout_that_names_our_mod_is_only_information_about_the_web_channel(self):
        self.layout("shepherdr-projects", ["chat", "projects-sidebar"])
        self.icons({})
        c = self.sidebar()
        self.assertEqual(c["level"], "INFO")                # the web/stock channel is only information in this layout
        self.assertNotIn("draws the lead icon", c["message"])     # no layout part (M3.4): the layout is Shepherdr's, not checked here
        self.assertNotIn("not drawn", c["message"])

    def test_t_sb_05_no_layout_part_and_no_hint_to_the_removed_command(self):
        """M3.4: hp sidebar layout is gone, so the check never tells the person to run it, whichever layout is active."""
        for name, mods in (("my-layout", ["chat", "my-sidebar"]), ("shepherdr-projects", ["projects-sidebar"]), ("shepherdr", ["spaces-chat"])):
            self.layout(name, mods)
            c = self.sidebar()
            self.assertNotIn("sidebar layout", c["message"])
            self.assertNotIn("lead icon not drawn", c["message"])
            self.assertNotIn("draws the lead icon", c["message"])

    def test_t_sb_05_the_mod_is_not_judged_here_any_more(self):
        """M5.1b: a missing or changed mod file is the fork's to say (`shepherdr doctor`), so DOC-SIDEBAR neither warns nor names the mod."""
        self.layout("shepherdr-projects", ["projects-sidebar"])
        self.assertTrue(os.path.isfile(os.path.join(self.mod, "lead-icons.js")))
        os.unlink(os.path.join(self.mod, "lead-icons.js"))
        self.write(os.path.join(self.mod, "views", "spaces.js"), "// changed by hand\n")
        self.assertTrue(os.path.isdir(self.mod))                                        # the layout is read from the same app folder
        c = self.sidebar()
        self.assertEqual(c["level"], "INFO")
        for text in ("installed", "missing files", "modified locally"):
            self.assertNotIn(text, c["message"])


    def test_t_sb_05_my_sidebar_is_never_inspected_for_a_reader(self):
        self.layout("my-layout", ["my-sidebar"])
        self.write(os.path.join(self.app, "mods", "my-sidebar", "index.js"), "// no reader, and nobody asks\n")
        self.assertEqual(self.sidebar()["level"], "INFO")

    def test_t_sb_05_herdr_app_home_is_honoured(self):
        other = os.path.join(self.base, "elsewhere")
        os.makedirs(other)
        self.layout("stock", ["spaces-chat"], app=other)
        self.icons({fixtures.AMBER: "⭐"}, app=other)
        self.assertEqual(self.sidebar(HERDR_APP_HOME=other)["level"], "OK")          # read from the other app folder
        self.assertEqual(self.sidebar()["level"], "INFO")                            # the default one has no such layout

    def test_t_sb_05_a_spaces_chat_layout_compares_the_icon_and_warns_with_the_menu_instruction(self):
        self.layout("stock", ["spaces-chat"])
        self.icons({fixtures.AMBER: "🔧"})
        c = self.sidebar()
        self.assertEqual(c["level"], "WARN")
        self.assertIn("sidebar menu", c["message"])
        self.assertIn("sidebar plan", c["message"])

    def test_t_sb_05_a_missing_icon_in_a_spaces_chat_layout_is_a_warning_and_a_matching_one_is_ok(self):
        self.layout("stock", ["spaces-chat"])
        self.icons({})
        self.assertEqual(self.sidebar()["level"], "WARN")
        self.icons({fixtures.AMBER: "⭐"})
        self.assertEqual(self.sidebar()["level"], "OK")
        self.icons({"%s/%s" % (fixtures.MACHINE, fixtures.AMBER): "⭐"})        # the canonical form counts too (O-5)
        self.assertEqual(self.sidebar()["level"], "OK")

    def test_t_sb_05_a_custom_icon_is_what_is_compared(self):
        self.write(os.path.join(self.conf, "projects.json"), fixtures.project_text("star").replace('"title": "Apricot",', '"title": "Apricot", "icon": "🚀",'))
        self.layout("stock", ["spaces-chat"])
        self.icons({fixtures.AMBER: "⭐"})
        self.assertEqual(self.sidebar()["level"], "WARN")
        self.icons({fixtures.AMBER: "🚀"})
        self.assertEqual(self.sidebar()["level"], "OK")

    def test_t_sb_05_a_different_icon_is_only_information_when_the_layout_does_not_draw_it(self):
        self.layout("my-layout-projects", ["projects-sidebar"])
        self.icons({fixtures.AMBER: "🔧"})
        c = self.sidebar()
        self.assertEqual(c["level"], "INFO")
        self.assertIn("does not draw spaces-chat.icons", c["message"])
        self.assertIn("sidebar menu", c["message"])

    def test_t_sb_07_the_check_writes_nothing(self):
        self.layout("my-layout", ["my-sidebar", "spaces-chat"])
        self.icons({fixtures.AMBER: "🔧"})
        before = self.hashes()
        self.sidebar()
        self.sidebar()
        self.assertEqual(self.hashes(), before)

    def test_no_projects_file_means_nothing_to_compare_for_the_web_channel(self):
        os.unlink(os.path.join(self.conf, "projects.json"))
        self.layout("stock", ["spaces-chat"])
        self.assertEqual(self.sidebar()["level"], "INFO")


class Sync(DoctorCase):
    def test_the_sync_check_is_a_placeholder_until_step_8(self):
        c, _ = self.check("DOC-SYNC")
        self.assertEqual(c["level"], "INFO")
        self.assertIn("hp sync", c["message"])


if __name__ == "__main__":
    unittest.main()
