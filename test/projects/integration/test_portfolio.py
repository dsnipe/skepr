"""hp portfolio (docs/projects/09-spec.md CLI-32): one row per project of what waits on the person; read-only; --publish makes one artifact."""
import json
import os
import stat
import sys
from datetime import datetime, timezone

from projects.support import fixtures
from projects.support.sandbox import SandboxTestCase

BASE = "/Users/robin/Code/Acme Vendors/"
SITE_DIR, INFRA_DIR, AMBER_DIR = BASE + "apricot-site", BASE + "apricot-infra", BASE + "Amber"
HERDR_DIR = "/Users/robin/Code/herdr-projects"
NOW = datetime(2026, 11, 19, 12, 0, 0, tzinfo=timezone.utc).timestamp()      # HP_NOW of the sandbox
HOUR, DAY = 3600, 86400


def ms(seconds_ago):
    return int((NOW - seconds_ago) * 1000)


def task(base, ref, status, **fields):
    return dict(base, ref=ref, id=int(ref.rpartition("-")[2]), status=status, state=status, title=fields.pop("title", "Task " + ref), **fields)


def listing(extra=None):
    """The reference listing with times: the site folder has a ready task (3 h), a task that needs the person (a blocked agent: first seen 30 min ago in progress.paused_at), one working,
    a task done 2 days ago and one done 10 days ago; the herdr-projects folder (no project's member in `star`) has a ready task of 2 days."""
    groups = fixtures.task_listing("member-started")
    base = groups[0]["tasks"][0]
    site = [task(base, "APS-80", "ready", ready_at=ms(3 * HOUR), title="Rotate the keys"),
            task(base, "APS-81", "needs", needs="asks", progress={"paused_at": ms(30 * 60)}, title="Answer about the DNS zone"),
            task(base, "APS-82", "working", title="Move the cron"),
            task(base, "APS-83", "done", done_at=ms(2 * DAY), title="Fixed the footer"),
            task(base, "APS-84", "done", done_at=ms(10 * DAY), title="Old one")]
    groups[0]["tasks"] = site
    groups.append({"folder": HERDR_DIR, "name": "herdr-projects", "kind": "repo", "archived": [],
                   "tasks": [task(base, "HP-9", "ready", ready_at=ms(2 * DAY), title="Portfolio view")]})
    for g in groups:
        g.update(extra.get(g["folder"], {}) if extra else {})
    return groups


class PortfolioCase(SandboxTestCase):
    def setUp(self):
        super().setUp()
        self.sc = {"data": {"task_list_all": listing()}}
        self.write_scenario()
        self.put_projects("star")

    def write_scenario(self):
        self.scenario(**self.sc)

    @staticmethod
    def file_bytes(path):
        with open(path, "rb") as f:
            return f.read()

    def portfolio(self, *args, **env):
        return self.hp("portfolio", *args, **env)

    def got(self, *args, **env):
        done = self.portfolio("--json", *args, **env)
        self.assertEqual(done.returncode, 0, done.stderr)
        return json.loads(done.stdout)

    def project(self, data, slug):
        return next(p for p in data["projects"] if p["slug"] == slug)


class Picture(PortfolioCase):
    def test_cli32_counts_the_oldest_wait_and_every_waiting_task_with_its_age(self):               # T-PF-1
        data = self.got()
        self.assertEqual(data["schema"], 1)
        p = self.project(data, "apricot")
        self.assertEqual(p["counts"], {"needs_you": 1, "ready": 1, "working": 3, "done_week": 1})
        self.assertEqual(p["oldest_wait_s"], 3 * HOUR)
        self.assertEqual([(w["ref"], w["status"], w["age_s"]) for w in p["waiting"]], [("APS-81", "needs", 30 * 60), ("APS-80", "ready", 3 * HOUR)])
        w = p["waiting"][1]
        self.assertEqual((w["title"], w["space"], w["machine"]), ("Rotate the keys", "apricot-site", fixtures.MACHINE))
        self.assertIsNone(p["priority"])

    def test_cli32_a_project_has_the_highest_priority_of_its_open_tasks(self):                    # T-PF-42
        groups = self.sc["data"]["task_list_all"]
        base = groups[0]["tasks"][0]
        groups[0]["tasks"] += [task(base, "APS-90", "todo", priority="high"), task(base, "APS-91", "queued", priority="low"),
                               task(base, "APS-92", "done", priority="urgent", done_at=ms(HOUR))]
        self.write_scenario()
        p = self.project(self.got(), "apricot")
        self.assertEqual(p["priority"], "high")                                    # a done task's urgent counts no more
        self.assertEqual(p["counts"], {"needs_you": 1, "ready": 1, "working": 3, "done_week": 2})
        self.assertEqual([w["ref"] for w in p["waiting"]], ["APS-81", "APS-80"])   # a to do task waits on nobody

    def test_cli32_a_task_done_more_than_a_week_ago_is_not_this_week(self):                      # T-PF-2
        site = [s for s in self.project(self.got(), "apricot")["spaces"] if s["name"] == "apricot-site"][0]
        self.assertEqual(site["counts"]["done_week"], 1)

    def test_cli32_spaces_of_no_project_are_one_row_at_the_end(self):                              # T-PF-3
        data = self.got()
        loose = data["loose"]
        self.assertEqual(sorted(s["name"] for s in loose["spaces"]), ["Home", "Log Relay", "herdr-projects"])
        self.assertEqual(loose["counts"]["ready"], 1)
        self.assertEqual(loose["waiting"][0]["ref"], "HP-9")
        self.assertEqual(loose["oldest_wait_s"], 2 * DAY)
        self.assertEqual(data["totals"], {"needs_you": 1, "ready": 2, "working": 3, "done_week": 1})
        text = self.portfolio().stdout.splitlines()
        self.assertTrue(text[0].startswith("Apricot"), text)
        self.assertTrue([l for l in text if l.startswith("(no project)")], text)

    def test_cli32_a_blocked_agent_with_no_kept_time_has_no_age_not_a_made_up_one(self):         # T-PF-4
        groups = listing()
        for t in groups[0]["tasks"]:
            t.pop("progress", None)
        self.sc["data"]["task_list_all"] = groups
        self.write_scenario()
        data = self.got()
        w = self.project(data, "apricot")["waiting"]
        self.assertEqual([x["ref"] for x in w], ["APS-81", "APS-80"])          # waiting, listed first, even with no age
        self.assertIsNone(w[0]["age_s"])
        self.assertEqual(self.project(data, "apricot")["oldest_wait_s"], 3 * HOUR)
        self.assertIn("age unknown", self.portfolio().stdout)

    def test_cli32_projects_come_in_the_order_of_what_waits_on_the_person(self):                    # T-PF-5
        self.put_projects("two-projects")
        groups = listing()
        base = groups[0]["tasks"][0]
        groups[-1]["tasks"] = [task(base, "HP-%d" % n, "ready", ready_at=ms(n * HOUR)) for n in (1, 2, 3)]
        self.sc["data"]["task_list_all"] = groups
        self.write_scenario()
        slugs = [p["slug"] for p in self.got()["projects"]]
        self.assertEqual(slugs, ["herdr", "apricot"])

    def test_cli32_failed_tasks_count_as_needing_the_person(self):                                # T-PF-6
        groups = listing()
        groups[0]["tasks"].append(task(groups[0]["tasks"][0], "APS-85", "failed", attention_at=ms(HOUR)))
        self.sc["data"]["task_list_all"] = groups
        self.write_scenario()
        p = self.project(self.got(), "apricot")
        self.assertEqual(p["counts"]["needs_you"], 2)
        self.assertEqual([w["ref"] for w in p["waiting"]][:2], ["APS-85", "APS-81"])          # the oldest first


class Reads(PortfolioCase):
    def folder_calls(self):
        return [c for c in self.calls() if c.startswith("herdr-task list")]

    def test_cli32_it_is_cheap_read_only_and_sends_nothing(self):                                   # T-PF-7
        before = self.file_bytes(self.projects_path)
        self.portfolio()
        calls = self.folder_calls()
        self.assertEqual(sorted(set(calls)), sorted("herdr-task list --folder " + d for d in (SITE_DIR, INFRA_DIR, AMBER_DIR, HERDR_DIR, "/Users/robin")))
        self.assertEqual(len(calls), len(set(calls)))                                                # one call per folder
        self.assertEqual([c for c in self.calls() if "--all" in c and c.startswith("herdr-task list")], [])
        self.assertEqual([c for c in self.calls() if c.startswith(("hc send", "hc run", "herdr-task tell", "herdr-artifact"))], [])
        self.assertEqual(self.file_bytes(self.projects_path), before)
        self.assertFalse(os.path.exists(os.path.join(self.data, "state", "portfolio.json")))

    def test_cli32_a_folder_that_fails_makes_that_space_unknown_and_the_rest_is_shown(self):        # T-PF-8
        self.sc["commands"] = {"herdr-task list --folder " + SITE_DIR: {"exit": 1, "stderr": "boom"}}
        self.write_scenario()
        done = self.portfolio("--json")
        self.assertEqual(done.returncode, 0, done.stderr)
        p = self.project(json.loads(done.stdout), "apricot")
        spaces = {s["name"]: s for s in p["spaces"]}
        self.assertEqual((spaces["apricot-site"]["state"], spaces["apricot-site"]["reason"]), ("unknown", "not answered"))
        self.assertEqual(spaces["apricot-infra"]["state"], "ok")
        self.assertEqual(p["unknown_spaces"], 1)
        self.assertEqual(p["waiting"], [])
        self.assertIn("(1 space not read)", self.portfolio().stdout)

    def test_cli32_without_the_machine_name_every_space_is_unknown_and_it_still_answers(self):       # T-PF-9
        self.sc["commands"] = {"hc server status": {"exit": 1, "stderr": "no core"}}
        self.write_scenario()
        done = self.portfolio("--json")
        self.assertEqual(done.returncode, 0, done.stderr)
        data = json.loads(done.stdout)
        self.assertEqual(self.project(data, "apricot")["unknown_spaces"], 3)
        self.assertIsNone(data["loose"])
        self.assertEqual(self.folder_calls(), [])

    def test_cli32_the_text_lists_each_project_then_what_waits(self):                              # T-PF-10
        out = self.portfolio().stdout
        self.assertRegex(out, r"Apricot\s+needs-you 1, ready 1, working 3, done this week 1, oldest wait 3 h")
        self.assertRegex(out, r"APS-81\s+needs-you\s+30 min\s+Answer about the DNS zone  \(apricot-site\)")
        self.assertRegex(out, r"APS-80\s+ready\s+3 h\s+Rotate the keys")
        self.assertRegex(out, r"\(no project\)\s+needs-you 0, ready 1")

    def test_cli32_no_file_means_only_the_loose_row(self):                                         # T-PF-11
        os.unlink(self.projects_path)
        data = self.got()
        self.assertEqual(data["projects"], [])
        self.assertEqual(data["loose"]["counts"]["ready"], 2)          # the site's ready task too: its space belongs to no project now


class Recipe(PortfolioCase):
    def recipe(self, *args):
        out = os.path.join(self._tmp.name, "recipe-out")
        done = self.portfolio("--out", out, *args)
        self.assertEqual(done.returncode, 0, done.stderr)
        with open(os.path.join(out, "recipe.json"), encoding="utf-8") as f:
            return json.load(f), done

    def test_cli32_out_writes_a_recipe_and_publishes_nothing(self):                                # T-PF-12
        recipe, _done = self.recipe()
        self.assertEqual(recipe["recipe"], 1)
        kinds = [b["type"] for b in recipe["blocks"]]
        self.assertEqual(kinds, ["text", "stats", "table", "heading", "text"])
        table = recipe["blocks"][2]
        self.assertEqual([r[0] for r in table["rows"]], ["Apricot", "No project"])           # projects first, the loose row last
        self.assertEqual(table["rows"][0][1:6], ["1", "1", "3", "1", "3 h"])
        listed = recipe["blocks"][4]["md"]
        self.assertIn("APS-81", listed)
        self.assertLess(listed.index("APS-81"), listed.index("APS-80"))
        self.assertEqual([c for c in self.calls() if c.startswith("herdr-artifact")], [])


class Publish(PortfolioCase):
    """A stand-in herdr-artifact (HP_ARTIFACT): list answers from a state file, publish records its arguments and recipe."""
    FAKE = '#!%s\nimport json, os, shutil, sys\nstate = os.environ["FAKE_ART_STATE"]\ndata = json.load(open(state)) if os.path.exists(state) else {"artifacts": [], "calls": []}\n' \
           'args = sys.argv[1:]\ndata["calls"].append(args)\n' \
           'if os.environ.get("FAKE_ART_SLEEP"):\n    import time; time.sleep(float(os.environ["FAKE_ART_SLEEP"]))\n' \
           'if os.environ.get("FAKE_ART_FAIL"):\n    json.dump(data, open(state, "w")); print("no store", file=sys.stderr); sys.exit(3)\n' \
           'if args[0] == "list":\n    out = {"artifacts": [a for a in data["artifacts"] if "--all" in args or a.get("local", True)]}\n' \
           'else:\n    shutil.copy(os.path.join(args[1], "recipe.json"), state + ".recipe.json")\n    given = args[args.index("--id") + 1] if "--id" in args else None\n' \
           '    art = next((a for a in data["artifacts"] if a["id"] == given), None)\n    if art is None:\n        art = {"id": "portfolio-1f2e", "title": args[args.index("--title") + 1] if "--title" in args else "Portfolio", "version": 0}\n        data["artifacts"].insert(0, art)\n' \
           '    art["version"] += 1\n    out = dict(art, warnings=["at 390 px the table scrolls"] if os.environ.get("FAKE_ART_WARN") else [])\njson.dump(data, open(state, "w"))\nprint(json.dumps(out))\n'

    def setUp(self):
        super().setUp()
        self.fake = os.path.join(self._tmp.name, "fake-artifact")
        with open(self.fake, "w", encoding="utf-8") as f:
            f.write(self.FAKE % sys.executable)
        os.chmod(self.fake, os.stat(self.fake).st_mode | stat.S_IXUSR)
        self.state = os.path.join(self._tmp.name, "artifacts.json")

    def publish(self, *args, **env):
        return self.portfolio("--publish", *args, HP_ARTIFACT=self.fake, FAKE_ART_STATE=self.state, **env)

    def art_calls(self):
        with open(self.state, encoding="utf-8") as f:
            return json.load(f)["calls"]

    def test_cli32_the_first_run_makes_the_artifact_the_next_adds_a_version(self):                 # T-PF-13
        first = self.publish("--json")
        self.assertEqual(first.returncode, 0, first.stderr)
        self.assertEqual(json.loads(first.stdout)["published"], {"id": "portfolio-1f2e", "version": 1, "created": True, "warnings": []})
        second = self.publish("--json")
        self.assertEqual(json.loads(second.stdout)["published"], {"id": "portfolio-1f2e", "version": 2, "created": False, "warnings": []})
        calls = self.art_calls()
        publishes = [c for c in calls if c[0] == "publish"]
        self.assertNotIn("--id", publishes[0])
        self.assertEqual(publishes[1][publishes[1].index("--id") + 1], "portfolio-1f2e")
        self.assertEqual(publishes[0][publishes[0].index("--title") + 1], "Portfolio")
        self.assertNotIn("--title", publishes[1])                        # an existing one keeps its title
        self.assertEqual([c[0] for c in calls], ["list", "publish", "list", "publish"])
        self.assertNotIn("--all", calls[0])
        self.assertIn("--all", calls[2])                                  # the second run finds it by the id the first one kept: one artifact wherever hp runs
        with open(os.path.join(self.data, "state", "portfolio.json"), encoding="utf-8") as f:
            self.assertEqual(json.load(f), {"id": "portfolio-1f2e"})
        with open(self.state + ".recipe.json", encoding="utf-8") as f:
            self.assertEqual(json.load(f)["blocks"][0]["type"], "text")

    def test_cli32_a_folder_and_an_id_are_passed_through(self):                                    # T-PF-14
        done = self.publish("--folder", "/some/folder", "--id", "portfolio-zz")
        self.assertEqual(done.returncode, 0, done.stderr)
        publish = [c for c in self.art_calls() if c[0] == "publish"][0]
        self.assertEqual(publish[publish.index("--folder") + 1], "/some/folder")
        self.assertEqual(publish[publish.index("--id") + 1], "portfolio-zz")

    def test_cli32_an_unrelated_artifact_of_the_same_title_elsewhere_is_never_taken(self):         # T-PF-38
        with open(self.state, "w", encoding="utf-8") as f:
            json.dump({"artifacts": [{"id": "crm-portfolio", "title": "Portfolio", "version": 9, "local": False}], "calls": []}, f)
        done = self.publish("--json")
        self.assertEqual(json.loads(done.stdout)["published"]["id"], "portfolio-1f2e")
        self.assertEqual(json.loads(done.stdout)["published"]["created"], True)
        self.assertNotIn("--id", [c for c in self.art_calls() if c[0] == "publish"][0])

    def test_cli32_a_recorded_artifact_that_is_gone_falls_back_to_the_folder_then_a_new_one(self):   # T-PF-39
        os.makedirs(os.path.join(self.data, "state"))
        with open(os.path.join(self.data, "state", "portfolio.json"), "w", encoding="utf-8") as f:
            json.dump({"id": "deleted-1"}, f)
        done = self.publish("--json")
        self.assertEqual(done.returncode, 0, done.stderr)
        self.assertEqual(json.loads(done.stdout)["published"]["created"], True)
        with open(os.path.join(self.data, "state", "portfolio.json"), encoding="utf-8") as f:
            self.assertEqual(json.load(f), {"id": "portfolio-1f2e"})

    def test_cli32_a_folder_or_an_id_given_does_not_touch_the_record(self):                        # T-PF-40
        self.publish("--folder", "/some/folder")
        self.publish("--id", "portfolio-zz")
        self.assertFalse(os.path.exists(os.path.join(self.data, "state", "portfolio.json")))

    def test_cli32_a_bad_publish_timeout_is_refused_not_taken_as_zero(self):                       # T-PF-41
        for bad in ("0", "-3", "nan", "soon"):
            done = self.publish(HP_PUBLISH_TIMEOUT=bad)
            self.assertEqual(done.returncode, 6, bad)
            self.assertIn("HP_PUBLISH_TIMEOUT", done.stderr)

    def test_cli32_a_folder_without_an_id_looks_only_there(self):                                  # T-PF-18
        self.publish("--folder", "/some/folder")
        calls = self.art_calls()
        self.assertEqual(calls[0], ["list", "--json", "--folder", "/some/folder"])          # no recorded id, no --all
        publish = calls[1]
        self.assertEqual(publish[publish.index("--folder") + 1], "/some/folder")

    def test_cli32_a_slow_herdr_artifact_is_cut_at_its_limit_and_a_missing_one_is_said(self):       # T-PF-19
        slow = self.publish(HP_PUBLISH_TIMEOUT="0.5", FAKE_ART_SLEEP="5")
        self.assertEqual(slow.returncode, 6, slow.stderr)
        self.assertIn("timed out", slow.stderr)
        missing = self.portfolio("--publish", HP_ARTIFACT=os.path.join(self._tmp.name, "no-such-tool"))
        self.assertEqual(missing.returncode, 6, missing.stderr)
        self.assertIn("cannot run herdr-artifact", missing.stderr)

    def test_cli32_what_herdr_artifact_warns_about_is_printed_not_dropped(self):                  # T-PF-31
        done = self.publish(FAKE_ART_WARN="1")
        self.assertIn("herdr-artifact warns: at 390 px the table scrolls", done.stdout)
        self.assertEqual(json.loads(self.publish("--json", FAKE_ART_WARN="1").stdout)["published"]["warnings"], ["at 390 px the table scrolls"])

    def test_cli32_other_titles_are_not_taken_for_the_portfolio(self):                             # T-PF-15
        with open(self.state, "w", encoding="utf-8") as f:
            json.dump({"artifacts": [{"id": "other-1", "title": "Coverage", "version": 4}], "calls": []}, f)
        self.publish()
        publish = [c for c in self.art_calls() if c[0] == "publish"][0]
        self.assertNotIn("--id", publish)

    def test_cli32_the_title_a_task_agent_gets_is_still_the_portfolio(self):                        # T-PF-17
        with open(self.state, "w", encoding="utf-8") as f:
            json.dump({"artifacts": [{"id": "portfolio-old", "title": "SF-40: Portfolio", "version": 4}], "calls": []}, f)
        done = self.publish("--json")
        self.assertEqual(json.loads(done.stdout)["published"], {"id": "portfolio-old", "version": 5, "created": False, "warnings": []})

    def test_cli32_a_failing_herdr_artifact_is_exit_6_with_a_message_and_nothing_else_written(self):    # T-PF-16
        before = self.file_bytes(self.projects_path)
        done = self.publish(FAKE_ART_FAIL="1")
        self.assertEqual(done.returncode, 6, done.stderr)
        self.assertIn("herdr-artifact list failed", done.stderr)
        self.assertNotIn("Traceback", done.stderr)
        self.assertEqual(self.file_bytes(self.projects_path), before)
