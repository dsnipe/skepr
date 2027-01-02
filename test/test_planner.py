"""SF-43: the planner link (herdr_task/planner) against a fake itsaplan (test/fake_itsaplan.py): delegations become To
do tasks, a task's status reaches the issue through the outbox, a hand move and an edit on the server are told, "Add to
plan" and the per-project switch. herdr-task runs as the person runs it, a process of its own on a throwaway home,
store and settings; only `security` (the Keychain) and `hc` are stand-ins."""
import home_guard  # noqa: F401  (first: every test on a throwaway home, never the real one)
import json
import os
import shutil
import subprocess
import sys
import tempfile
import types
import unittest
import zipfile
from unittest import mock

import fake_itsaplan

BIN = os.path.join(home_guard.ROOT, "mods", "tasks", "bin")
sys.path.insert(0, BIN)
# a start goes at once however busy the machine the tests run on is
IDLE = ("if os.environ.get('TEST_IDLE'):\n"
        "    import herdr_task.overload as o, herdr_task.queues as q; o.hold = lambda *a, **k: None; q.machine_hold = lambda: None\n"
        "if os.environ.get('TEST_LATER'):\n"  # so many seconds from now
        "    import time; clock = time.time; time.time = lambda: clock() + float(os.environ['TEST_LATER'])\n")
# on this run's throwaway HOME herdr-task refuses hc (base.not_real): hc here is a fake, so let it
ENTER = ("import sys, runpy; sys.dont_write_bytecode = True; sys.path.insert(0, sys.argv[1]);"
         "import herdr_task.base as base; base.not_real = lambda: None;"
         "import os, herdr_task.planner as p, herdr_task.planner.tasks as t\n"
         "def fail(*a): raise p.PlannerError('the disk is full', 'refused')\n"
         "if os.environ.get('TEST_ADD_FAILS'): t.add = fail\n"
         "base.ENTRY = os.environ.get('TEST_ENTRY') or base.ENTRY\n"
         "if os.environ.get('TEST_PLANNER'): sys.path.append(os.environ['TEST_PLANNER']); import fake_poor_planner\n"
         + IDLE +
         "sys.argv = sys.argv[2:]; runpy.run_path(sys.argv[0], run_name='__main__')")
# the link runs other herdr-task commands (start, plan --confirm) in processes of their own: the same stand-ins
WRAPPER = ("import os, sys, runpy; sys.dont_write_bytecode = True; sys.path.insert(0, {bin!r})\n"
           "import herdr_task.base as base; base.not_real = lambda: None; base.ENTRY = __file__\n"
           "if os.environ.get('TEST_PLANNER'): sys.path.append(os.environ['TEST_PLANNER']); import fake_poor_planner\n"
           + IDLE +
           "sys.argv = [os.path.join({bin!r}, 'herdr-task'), *sys.argv[1:]]; runpy.run_path(sys.argv[0], run_name='__main__')\n")
# terminals from $FAKE_HC/terminals.json (none until a test puts an agent there), every call logged; nothing launches
FAKE_HC = """#!{python}
import json, os, sys
root, a = os.environ["FAKE_HC"], sys.argv[1:]
with open(os.path.join(root, "hc.log"), "a") as f:
    f.write(json.dumps(a) + "\\n")
try:
    with open(os.path.join(root, "terminals.json")) as f:
        terminals = json.load(f)
except FileNotFoundError:
    sys.exit(1)
if a[:1] == ["ls"]:
    print(json.dumps({{"terminals": terminals}}))
elif a[:1] == ["get"]:
    print(json.dumps(next((k for k in terminals if k["address"] == a[1]), None)))
elif a[:1] == ["run"]:
    sys.exit(1)
"""


def script(path, text):
    with open(path, "w") as f:
        f.write(text)
    os.chmod(path, 0o755)


class Link(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.tmp = os.path.realpath(tmp.name)
        self.server = fake_itsaplan.Fake()
        self.addCleanup(self.server.close)
        self.addCleanup(lambda: self.assertEqual(self.server.broken, [], "requests outside the v1.15.0 contract"))
        fakes = os.path.join(self.tmp, "bin")
        os.makedirs(fakes)
        script(os.path.join(fakes, "security"),
               f'#!/bin/sh\ncase "$5" in itsaplan-api-key) echo {fake_itsaplan.API_KEY};; itsaplan-basic-auth) echo {fake_itsaplan.BASIC};; *) exit 44;; esac\n')
        script(os.path.join(fakes, "hc"), FAKE_HC.format(python=sys.executable))
        wrapper = os.path.join(fakes, "herdr-task-wrapper")
        script(wrapper, WRAPPER.format(bin=BIN))
        self.repo = self.make_repo("shop")
        self.settings = os.path.join(self.tmp, "settings.json")
        self.env = {**os.environ, "PATH": fakes + os.pathsep + os.environ["PATH"], "HERDR_TASK_STORE": os.path.join(self.tmp, "store"),
                    "HERDR_TASK_SETTINGS": self.settings, "SKEPR_NO_MIGRATE": "1", "FAKE_HC": self.tmp,
                    "HERDR_APP_HOME": os.path.join(self.tmp, "app"), "TEST_ENTRY": wrapper}
        self.env.pop("HC_TERMINAL_ID", None)
        self.run_cli("planner", "connect", "itsaplan", "--url", self.server.url)
        self.run_cli("planner", "project", "add", "itsaplan", "MKT", "--folder", self.repo)

    def make_repo(self, name):
        path = os.path.join(self.tmp, name)
        os.makedirs(path)
        for args in (["init", "-q", "-b", "main"], ["commit", "-q", "--allow-empty", "-m", "x"]):
            subprocess.run(["git", "-C", path, *args], check=True, env=os.environ)
        return path

    def run_cli(self, *argv, folder=None, ok=True, entry=None):
        args = list(argv)
        if folder:
            args += ["--folder", folder]
        how = [entry] if entry else ["-c", ENTER, BIN, os.path.join(BIN, "herdr-task")]
        r = subprocess.run([sys.executable, *how, *args], capture_output=True, text=True, env=self.env, cwd=self.tmp, timeout=60)
        if ok:
            self.assertEqual(r.returncode, 0, r.stderr + r.stdout)
        return r

    def json(self, *argv, **kw):
        return json.loads(self.run_cli(*argv, "--json", **kw).stdout)

    def sync(self):
        return self.json("planner", "sync")

    def add(self, title, folder=None, *more):
        return self.json("add", title, "--here", *more, folder=folder or self.repo)["ref"]

    def tasks(self, folder=None):
        return {t["ref"]: t for t in self.json("list", folder=folder or self.repo)["tasks"]}

    def task(self, ref):
        return self.tasks()[ref]

    def set(self, ref, **fields):
        """What the task's life does to it (start, ready, accept), written into its list as those commands do."""
        path = self.json("where", folder=self.repo)["store"]
        with open(path) as f:
            d = json.load(f)
        t = next(t for t in d["tasks"] if t["id"] == int(ref.split("-")[1]))
        t.update(fields)
        with open(path, "w") as f:
            json.dump(d, f)

    def delegated(self, **issue):
        i = self.server.issue(**issue)
        self.server.delegate(i)
        self.sync()
        return i, next(ref for ref, t in self.tasks().items() if (t.get("planner") or {}).get("issue") == i["id"])

    # ---- in ------------------------------------------------------------------------------------
    def test_a_delegation_makes_a_to_do_task_never_started(self):
        i, ref = self.delegated(title="Fix the cart", priority="urgent")
        t = self.task(ref)
        self.assertEqual((t["state"], t["title"], t["priority"]), ("todo", "Fix the cart", "urgent"))
        url = f"{self.server.url}/acme/issue/MKT-{i['sequenceNumber']}"
        self.assertEqual(t["planner"], {"service": "itsaplan", "project": "MKT", "issue": i["id"], "key": i["identifier"], "url": url,
                                        "delegated": True})
        self.assertEqual(t["prompt"], f"Fix the cart\n\nTotals are wrong.\n\nPlan issue {i['identifier']}: {url}")
        self.assertEqual(self.server.results, [(1, {"status": "success", "output": f"Queued as {ref}."})])
        shown = self.run_cli("show", ref, folder=self.repo).stdout
        self.assertIn(f"plan: {i['identifier']} {url}", shown)
        self.assertIn("only the person starts it", shown)
        self.assertIn("[from the plan: only the person starts it]", self.run_cli("list", folder=self.repo).stdout)
        self.assertEqual(self.server.column(i), "Todo")

    def test_a_delegation_that_cannot_be_added_shows_in_status_until_it_is(self):
        i = self.server.issue()
        self.server.delegate(i)
        self.env["TEST_ADD_FAILS"] = "1"
        self.sync()
        self.assertEqual((self.tasks(), self.server.results), ({}, []))
        self.assertIn(f"{i['identifier']}: not added as a task: the disk is full", self.run_cli("planner", "status").stdout)
        del self.env["TEST_ADD_FAILS"]
        self.server.delegate(i)  # handed out again after its lease
        self.sync()
        self.assertEqual(len(self.tasks()), 1)
        self.assertNotIn("not added", self.run_cli("planner", "status").stdout)

    def test_the_same_issue_delegated_again_makes_no_second_task(self):
        i, ref = self.delegated()
        self.server.delegate(i)
        self.sync()
        self.assertEqual(list(self.tasks()), [ref])
        self.assertEqual(self.server.results[-1][1]["output"], f"Queued as {ref}.")

    def test_a_run_whose_answer_was_lost_is_not_added_twice(self):
        i = self.server.issue()
        self.server.delegate(i)
        self.server.lose.append(("POST", "agent-runs/{id}/result"))
        self.sync()
        self.server.delegate(i)  # handed out again after its lease
        self.sync()
        self.assertEqual(len(self.tasks()), 1)

    def test_other_triggers_and_other_projects_are_only_seen(self):
        self.server.delegate(self.server.issue(), trigger="mention")
        self.server.delegate(self.server.issue(key="OPS"))
        self.sync()
        self.assertEqual(self.tasks(), {})
        self.assertEqual([r[1]["output"] for r in self.server.results],
                         ["Seen by Skepr; it takes only delegations.", "Seen by Skepr; this project is not set up there."])

    def test_offers_are_asked_for_when_their_mark_moves(self):
        claims = lambda: sum(1 for m, p, _ in self.server.calls if p == "/api/agent-runs/claim")
        state = os.path.join(self.tmp, "store", ".planner.json")

        def tick():
            with open(state) as f:
                d = json.load(f)
            d["ran"] = 0  # a later tick
            with open(state, "w") as f:
                json.dump(d, f)
            self.run_cli("tick")

        self.server.bump("agentRuns", 7)
        self.sync()
        before = claims()
        tick()
        self.assertEqual(claims(), before, "nothing moved")
        self.server.delegate(self.server.issue())
        tick()
        self.assertGreater(claims(), before)
        self.assertEqual(len(self.tasks()), 1)

    # ---- out -----------------------------------------------------------------------------------
    def test_status_reaches_the_issue_with_short_redacted_comments(self):
        i, ref = self.delegated()
        self.set(ref, state="queued")
        self.sync()
        self.assertEqual(self.server.column(i), "In Progress")
        self.assertEqual(self.server.said(i), [])
        summary = f"Totals add up now; see /var/log/shop/cart.log and {self.tmp}/shop/x, mail a@b.co"
        self.set(ref, state="ready", summary=summary, pr={"url": "https://github.com/acme/shop/pull/3"})
        self.sync()
        self.assertEqual(self.server.column(i), "In review")
        said = self.server.said(i)
        self.assertEqual(len(said), 1)
        self.assertTrue(said[0].startswith("Ready for review. Totals add up now"), said)
        self.assertTrue(said[0].endswith("\nPull request: https://github.com/acme/shop/pull/3"), said)
        for secret in ("/var/log", self.tmp, "a@b.co"):
            self.assertNotIn(secret, said[0])
        self.set(ref, state="running")  # sent back
        self.sync()
        self.assertEqual(self.server.column(i), "In Progress")
        self.assertEqual(self.server.said(i)[-1], "Sent back for more work.")
        self.set(ref, state="ready")
        self.sync()
        self.set(ref, state="done", summary="Totals add up now")
        self.sync()
        self.assertEqual(self.server.column(i), "Done")
        self.assertEqual(self.server.said(i)[-1], "Done. Totals add up now")
        calls = len(self.server.comments)
        self.sync()
        self.assertEqual(len(self.server.comments), calls, "only changes are pushed")

    def test_the_review_column_is_the_projects_own(self):
        self.run_cli("planner", "project", "add", "itsaplan", "MKT", "--review-column", "In Progress")
        i, ref = self.delegated()
        self.set(ref, state="ready")
        self.sync()
        self.assertEqual(self.server.column(i), "In Progress")

    def test_writes_wait_in_the_outbox_while_the_server_is_away(self):
        i, ref = self.delegated()
        self.server.down = True
        self.set(ref, state="ready", summary="Totals add up")
        self.sync()
        self.set(ref, state="done")
        self.sync()
        d = self.json("planner", "status")
        self.assertEqual(d["outbox"], 3)  # the latest column, both comments
        self.assertFalse(d["services"]["itsaplan"]["ok"])
        self.assertIn("HTTP 503", d["services"]["itsaplan"]["error"])
        self.server.down = False
        self.sync()
        self.assertEqual(self.server.column(i), "Done")
        self.assertEqual([c.split(".")[0] for c in self.server.said(i)], ["Ready for review", "Done"])
        d = self.json("planner", "status")
        self.assertEqual((d["outbox"], d["services"]["itsaplan"]["ok"]), (0, True))
        self.assertTrue(d["services"]["itsaplan"]["last_sync"])

    def test_a_write_the_server_refuses_is_given_up_and_said(self):
        i, ref = self.delegated()
        self.server.refuse.append(("PATCH", "issues/{id}"))
        self.set(ref, state="ready")
        for _ in range(5):
            report = self.sync()["report"]
        self.assertIn("checklist_open", json.dumps(report))
        self.assertEqual(self.json("planner", "status")["outbox"], 0)
        self.assertEqual(len(self.server.said(i)), 1, "the comment still goes")

    def test_a_move_whose_answer_was_lost_is_not_a_persons_hand(self):
        i, ref = self.delegated()
        self.set(ref, state="running")
        self.server.lose.append(("PATCH", "issues/{id}"))
        self.sync()
        self.sync()
        self.assertNotIn("plan_note", self.task(ref))
        self.set(ref, state="ready")
        self.sync()
        self.assertEqual(self.server.column(i), "In review")

    def test_an_edit_before_the_start_is_taken_and_after_it_is_a_note(self):
        i, ref = self.delegated()
        self.server.edit(i, title="Fix cart totals", description="Also tax.", priority="low")
        self.sync()
        t = self.task(ref)
        self.assertEqual((t["title"], t["priority"]), ("Fix cart totals", "low"))
        self.assertIn("Also tax.", t["prompt"])
        self.assertNotIn("plan_note", t)
        self.set(ref, state="running")
        self.sync()
        self.server.edit(i, description="And shipping.")
        self.sync()
        t = self.task(ref)
        self.assertIn("Also tax.", t["prompt"], "never a new brief")
        self.assertEqual(t["plan_note"]["text"], f"{i['identifier']} changed in the plan (description). The task keeps its brief.")

    # ---- tasks made here ------------------------------------------------------------------------
    def test_tasks_stay_local_until_added_to_the_plan(self):
        ref = self.add("Refactor", None, "--priority", "medium", "--prompt", f"Look in {self.tmp}/shop/cart.py")
        self.sync()
        self.assertEqual(self.server.issues, {})
        d = self.json("plan", ref, folder=self.repo)
        i, = self.server.issues.values()
        self.assertEqual((i["title"], i["priority"], self.server.column(i)), ("Refactor", "medium", "Todo"))
        self.assertNotIn(self.tmp, i["description"])
        self.assertEqual(d["planner"]["key"], i["identifier"])
        self.assertEqual(self.task(ref)["planner"]["issue"], i["id"])
        r = self.run_cli("plan", ref, folder=self.repo, ok=False)
        self.assertIn(f"already {i['identifier']}", r.stderr)
        self.set(ref, state="running")
        self.sync()
        self.assertEqual(self.server.column(i), "In Progress")

    def test_a_working_task_added_lands_where_it_is(self):
        ref = self.add("Refactor")
        self.set(ref, state="ready", summary="Tidier")
        self.json("plan", ref, folder=self.repo)
        self.sync()
        i, = self.server.issues.values()
        self.assertEqual(self.server.column(i), "In review")
        self.assertEqual(self.server.said(i), ["Ready for review. Tidier"])

    def test_adding_while_the_server_is_away_waits_and_makes_one_issue(self):
        ref = self.add("Refactor")
        self.server.lose.append(("POST", "projects/{key}/issues"))
        d = self.json("plan", ref, folder=self.repo)
        self.assertTrue(d["planner"]["pending"])
        self.sync()
        self.assertEqual(len(self.server.issues), 1)
        self.assertEqual(self.task(ref)["planner"]["issue"], next(iter(self.server.issues)))
        self.assertNotIn("pending", self.task(ref)["planner"])

    def test_a_folder_not_mirrored_is_refused(self):
        other = self.make_repo("blog")
        ref = self.add("Post", other)
        r = self.run_cli("plan", ref, folder=other, ok=False)
        self.assertIn("isn't mirrored", r.stderr)

    def test_unlink_keeps_both_and_drops_the_link(self):
        i, ref = self.delegated()
        self.run_cli("plan", ref, "--unlink", folder=self.repo)
        self.set(ref, state="ready")
        self.sync()
        self.assertNotIn("planner", self.task(ref))
        self.assertIn(i["id"], self.server.issues)
        self.assertEqual((self.server.column(i), self.server.said(i)), ("Todo", []))

    def test_new_tasks_go_to_the_plan_only_when_switched_on(self):
        self.run_cli("planner", "project", "add", "itsaplan", "MKT", "--new-tasks")
        ref = self.add("From here")
        self.sync()
        i, = self.server.issues.values()
        self.assertEqual(self.task(ref)["planner"]["key"], i["identifier"])
        self.run_cli("planner", "project", "add", "itsaplan", "MKT", "--no-new-tasks")
        self.assertNotIn("planner", self.task(self.add("Local")))

    def test_a_plan_edit_never_replaces_a_brief_written_here(self):
        brief = f"Look in {self.tmp}/shop/cart.py"
        ref = self.add("Refactor", None, "--prompt", brief)
        self.json("plan", ref, folder=self.repo)
        i, = self.server.issues.values()
        self.server.edit(i, priority="urgent")
        self.sync()
        t = self.task(ref)
        self.assertEqual((t["prompt"], t["priority"], t.get("plan_note")), (brief, "urgent", None))
        self.server.edit(i, description="Other words.")
        self.sync()
        t = self.task(ref)
        self.assertEqual(t["prompt"], brief)
        self.assertIn("(description). The task keeps its brief.", t["plan_note"]["text"])

    def test_a_cancel_before_the_first_push_is_asked_and_never_undone(self):
        i, ref = self.delegated()
        self.server.edit(i, columnId=1)  # back to the backlog: planning
        self.sync()
        self.assertEqual((self.task(ref)["status"], self.task(ref).get("plan_note")), ("todo", None))
        self.server.edit(i, columnId=6)
        self.sync()
        t = self.task(ref)
        self.assertEqual((t["status"], t["needs"]), ("needs", "board"))
        self.assertIn("Cancel from the planner?", t["why"])
        self.sync()
        self.assertEqual(self.server.column(i), "Canceled")

    def test_ready_wins_over_a_note_and_shows_it(self):
        i, ref = self.delegated()
        self.set(ref, state="running")
        self.sync()
        self.server.edit(i, title="Other words")
        self.sync()
        self.set(ref, state="ready")
        t = self.task(ref)
        self.assertEqual(t["status"], "ready")
        self.assertIn("changed in the plan (title)", t["why"])

    def test_its_agents_own_turn_after_ready_is_not_a_send_back(self):
        i, ref = self.delegated()
        self.set(ref, state="ready")
        self.sync()
        said = self.server.said(i)
        self.set(ref, state="running", back={"at": 1, "why": "its agent is at work again", "auto": True})
        self.sync()
        self.assertEqual((self.server.column(i), self.server.said(i)), ("In review", said))

    def test_the_title_leaves_this_machine_redacted(self):
        ref = self.add("Fix /var/log/shop/cart.log for a@b.co")
        self.json("plan", ref, folder=self.repo)
        i, = self.server.issues.values()
        self.assertEqual(i["title"].count("/var/log") + i["title"].count("a@b.co"), 0, i["title"])

    def test_a_create_the_server_refuses_is_given_up_and_told(self):
        ref = self.add("Refactor")
        self.server.refuse.append(("POST", "projects/{key}/issues"))
        self.run_cli("plan", ref, folder=self.repo)
        for _ in range(6):
            self.sync()
        t = self.task(ref)
        self.assertIn("Couldn't be added to the plan", t["plan_note"]["text"])
        self.assertEqual((t["status"], t["planner"]["pending"]), ("needs", False))
        self.assertEqual(self.json("planner", "status")["outbox"], 0)

    def test_another_machines_folder_is_mapped_as_typed(self):
        self.run_cli("planner", "project", "add", "itsaplan", "OPS", "--machine", "vmb", "--folder", "/srv/only/there")
        ops = next(p for p in self.json("planner", "status")["projects"] if p["project"] == "OPS")
        self.assertEqual((ops["machine"], ops["folder"]), ("vmb", "/srv/only/there"))

    def test_done_goes_even_after_its_agent_took_it_back_from_ready(self):
        i, ref = self.delegated()
        self.set(ref, state="ready")
        self.sync()
        self.set(ref, state="running", back={"at": 1, "why": "its agent is at work again", "auto": True})
        self.sync()
        self.set(ref, state="done")
        self.sync()
        self.assertEqual(self.server.column(i), "Done")

    def test_a_brief_edited_here_outlives_a_change_in_the_plan(self):
        i, ref = self.delegated()
        self.set(ref, prompt="My own instructions")
        self.server.edit(i, title="New words")
        self.sync()
        t = self.task(ref)
        self.assertEqual((t["title"], t["prompt"]), ("New words", "My own instructions"))
        self.assertIn("changed in the plan (title)", t["plan_note"]["text"])

    def test_a_machine_that_is_away_holds_only_its_own_tasks(self):
        script(os.path.join(self.tmp, "bin", "ssh"), "#!/bin/sh\nexit 255\n")
        i, ref = self.delegated()
        with open(self.settings) as f:
            d = json.load(f)
        away = os.path.join(self.tmp, "store", ".planner.json")
        d["planner"]["projects"].append({"service": "itsaplan", "project": "OPS", "folder": "/srv/away", "machine": "vmb"})
        with open(self.settings, "w") as f:
            json.dump(d, f)
        theirs = self.server.issue(key="OPS")
        with open(away) as f:
            st = json.load(f)
        st["issues"][f"itsaplan:{theirs['id']}"] = {"project": "OPS", "issue": theirs["id"], "key": theirs["identifier"],
                                                  "folder": "/srv/away", "machine": "vmb", "ref": "X-1", "phase": None,
                                                  "column": 2, "snap": None, "pushed": False, "paused": False}
        with open(away, "w") as f:
            json.dump(st, f)
        self.server.edit(theirs, columnId=6)
        self.set(ref, state="ready")
        report = self.sync()["report"]
        self.assertEqual(self.server.column(i), "In review", report)
        self.assertIn(theirs["identifier"], report["errors"])

    # ---- settings and the machine ----------------------------------------------------------------
    def test_only_the_link_machine_runs_it(self):
        with open(self.settings) as f:
            d = json.load(f)
        d.update(pushed_from="herdr-app", here="vm")
        with open(self.settings, "w") as f:
            json.dump(d, f)
        self.server.delegate(self.server.issue())
        self.sync()
        self.assertEqual((self.server.calls, self.tasks()), ([], {}))
        d["planner"]["machine"] = "vm"
        d["planner"]["projects"][0]["machine"] = "vm"
        with open(self.settings, "w") as f:
            json.dump(d, f)
        self.sync()
        self.assertEqual(len(self.tasks()), 1)
        r = self.run_cli("planner", "machine", "other", ok=False)
        self.assertIn("copy", r.stderr)

    def test_check_reads_and_writes_nothing(self):
        out = self.run_cli("planner", "check").stdout
        self.assertIn("MKT: reached. working → In Progress, review → In review, done → Done.", out)
        self.assertEqual({m for m, _, _ in self.server.calls}, {"GET"})
        self.assertNotIn(fake_itsaplan.API_KEY, out)

    def test_both_secrets_ride_every_request_and_never_leave_the_server(self):
        other = fake_itsaplan.Fake()
        self.addCleanup(other.close)
        self.server.redirect = other.url + "/api/projects/MKT"
        out = self.run_cli("planner", "check").stdout
        self.assertIn("HTTP 302", out)
        self.assertEqual(other.calls, [], "a redirect is never followed with the secrets")
        headers = self.server.calls[-1][2]
        self.assertEqual(headers.get("x-api-key") or headers.get("X-Api-Key"), fake_itsaplan.API_KEY)
        r = self.run_cli("planner", "connect", "itsaplan", "--url", "http://example.com", ok=False)
        self.assertIn("https://", r.stderr)

    # ---- no planner by default (SF-322) --------------------------------------------------------
    def read(self, path=None):
        with open(path or self.settings) as f:
            return json.load(f)

    def save(self, d):
        with open(self.settings, "w") as f:
            json.dump(d, f)

    def before_names(self, keep_names):
        """The settings as saved before a link had to name its planner: no "named", and (unless keep_names) no
        "service"."""
        d = self.read()
        d["planner"].pop("named", None)
        if not keep_names:
            for p in d["planner"]["projects"]:
                p.pop("service")
        self.save(d)
        return d

    def test_an_update_keeps_every_link_and_queued_write(self):
        for keep_names in (True, False):
            with self.subTest(keep_names=keep_names):
                moved, ref = self.delegated(title=f"Cart {keep_names}")
                asked, other = self.delegated(title=f"Coupon {keep_names}")
                local = self.add(f"Local {keep_names}")
                self.server.down = True  # writes wait in the outbox, and one task waits to be added
                self.set(ref, state="ready", summary="Totals add up")
                self.set(other, state="queued")
                self.run_cli("plan", local, folder=self.repo)
                self.sync()
                waiting = self.json("planner", "status")["outbox"]
                self.assertEqual(waiting, 4)  # two moves, a comment, a create
                links = {r: t.get("planner") for r, t in self.tasks().items()}
                issues, patched = len(self.server.issues), [c for c in self.server.calls if c[0] == "PATCH"]
                self.before_names(keep_names)
                self.server.down = False
                self.sync()
                after = self.read()["planner"]
                self.assertEqual((after["named"], [p["service"] for p in after["projects"]]), (True, ["itsaplan"]))
                self.assertEqual((self.server.column(moved), self.server.column(asked)), ("In review", "In Progress"))
                self.assertEqual(len(self.server.said(moved)), 1)
                self.assertEqual(len(self.server.issues), issues + 1, "the waiting task was added once")
                for r in (ref, other):
                    t = self.task(r)
                    self.assertEqual((t["planner"], t.get("plan_note")), (links[r], None))
                self.assertTrue(self.task(local)["planner"]["issue"])
                self.assertEqual(len([c for c in self.server.calls if c[0] == "PATCH"]) - len(patched), 2, "no card moved otherwise")
                self.assertEqual(self.json("planner", "status")["outbox"], 0)
                with open(self.settings, "rb") as f:
                    written = f.read()
                self.sync()
                with open(self.settings, "rb") as f:
                    self.assertEqual(f.read(), written, "written once")

    def test_a_copy_from_a_machine_not_updated_is_read_and_left_alone(self):
        i, ref = self.delegated()
        d = self.before_names(keep_names=False)
        d.update(pushed_from="herdr-app", here="vm")
        d["planner"]["machine"] = "vm"
        d["planner"]["projects"][0]["machine"] = "vm"
        self.save(d)
        self.set(ref, state="ready")
        self.sync()
        self.assertEqual(self.server.column(i), "In review")
        self.assertEqual(self.read(), d)

    def test_a_link_that_names_no_planner_after_that_is_never_filled_in(self):
        d = self.read()
        del d["planner"]["projects"][0]["service"]
        self.save(d)
        self.server.delegate(self.server.issue())
        self.sync()
        self.assertEqual((self.tasks(), self.server.calls, self.read()), ({}, [], d))
        out = self.run_cli("planner", "status").stdout
        self.assertIn(f"MKT in {self.repo} names no planner", out)
        self.assertIn("planners: itsaplan", out)
        self.run_cli("planner", "project", "add", "itsaplan", "MKT", "--folder", self.repo)
        self.assertEqual([p["service"] for p in self.read()["planner"]["projects"]], ["itsaplan"])

    def test_linking_without_naming_a_planner_is_refused_with_the_choices(self):
        before = self.read()
        for argv in (("connect", "--url", self.server.url), ("project", "add", "OPS", "--folder", self.repo),
                     ("project", "remove", "MKT"), ("project", "add"), ("connect", "trello", "--url", self.server.url)):
            with self.subTest(argv=argv):
                r = self.run_cli("planner", *argv, ok=False)
                self.assertNotEqual(r.returncode, 0)
                self.assertIn("Name the planner (itsaplan): herdr-task planner", r.stderr)
        self.assertEqual(self.read(), before)
        # an option between the planner and the key, as before
        self.run_cli("planner", "project", "add", "itsaplan", "--folder", self.repo, "OPS")
        self.assertEqual([p["project"] for p in self.read()["planner"]["projects"]], ["MKT", "OPS"])

    def test_a_link_added_by_hand_after_connect_alone_is_not_filled_in(self):
        os.remove(self.settings)
        self.run_cli("planner", "connect", "itsaplan", "--url", self.server.url)
        d = self.read()
        d["planner"]["projects"] = [{"project": "MKT", "folder": self.repo}]
        self.save(d)
        self.sync()
        self.assertEqual((self.server.calls, self.read()), ([], d))

    def test_a_new_install_has_no_planner_and_names_none(self):
        os.remove(self.settings)
        ref = self.add("Fix the cart")
        said = [self.run_cli("planner", "status").stdout, self.run_cli("list", folder=self.repo).stdout,
                self.run_cli("show", ref, folder=self.repo).stdout]
        self.assertEqual(self.view(), {"configured": False})
        self.run_cli("tick")
        self.assertFalse(os.path.exists(self.settings) and "planner" in self.read())
        self.assertIn("No planner is linked.", said[0])
        self.assertNotIn("planner", said[1] + said[2])

    # ---- what the Plan window shows ------------------------------------------------------------
    def view(self):
        return self.json("planner", "view")

    def test_the_view_has_the_goals_the_board_and_each_issues_due_date_and_blockers(self):
        self.server.initiative("MKT", "Settings v2", "2026-12-20T00:00:00.000Z", 4, 10, canceled=1)
        self.server.initiative("MKT", "Old one", None, 1, 1, status="completed")
        first = self.server.issue(title="Import")
        done = self.server.issue(title="Shipped", column=5)
        i = self.server.issue(title="Keys")
        i["dueDate"] = "2026-12-31"
        self.server.blocks(first, i)
        self.server.blocks(done, i)
        self.server.delegate(i)
        self.sync()
        ref, = self.tasks()
        d = self.view()
        self.assertEqual((d["configured"], d["runs_here"], d["health"]["ok"], d["outbox"]), (True, True, True, 0))
        self.assertEqual(d["projects"], [{"service": "itsaplan", "project": "MKT", "name": "Project MKT", "folder": self.repo, "machine": "",
                                          "board": f"{self.server.url}/acme/MKT"}])
        # every goal, a completed one too (its tasks still show their goal's numbers), each with its page
        self.assertEqual([(g["title"], g["status"], g["target"], g["done"], g["total"], g["project"], g["folder"], g["machine"]) for g in d["goals"]],
                         [("Settings v2", "active", "2026-12-20", 4, 9, "MKT", self.repo, ""), ("Old one", "completed", None, 1, 1, "MKT", self.repo, "")])
        self.assertEqual(d["goals"][0]["url"], f"{self.server.url}/acme/MKT/initiatives/{d['goals'][0]['id']}")
        self.assertEqual(d["issues"], {f":{self.repo}:{ref}": {"due": "2026-12-31", "after": [first["identifier"]], "unsure": [], "goal": None}})
        # the blocker is finished: the next pass takes it off
        self.server.edit(first, columnId=5)
        i["links"][0]["issue"]["columnId"] = 5
        self.sync()
        self.assertEqual(self.view()["issues"][f":{self.repo}:{ref}"]["after"], [])

    def test_no_goals_where_the_planner_has_none_to_give(self):
        self.server.no_initiatives = True
        self.sync()
        d = self.view()
        self.assertEqual((d["goals"], d["health"]["ok"]), ([], True))

    def test_goals_that_cannot_be_read_never_hold_what_waits_to_be_sent(self):
        self.server.initiative("MKT", "Launch", None, 1, 2)
        i, ref = self.delegated()
        self.set(ref, state="ready")
        self.server.initiative("MKT", "Later", None, 0, 1)  # the board's mark moves: goals are asked again
        self.server.lose.append(("GET", "projects/{key}/initiatives"))
        d = self.sync()
        self.assertEqual(self.server.column(i), "In review")
        self.assertEqual([g["title"] for g in self.view()["goals"]], ["Launch"], "the last ones read stay")
        self.assertEqual(self.server.lose, [], "the goals were asked for and failed")

    def test_a_history_that_cannot_be_read_never_holds_a_delegation_back(self):
        self.run_cli("planner", "connect", "itsaplan", "--url", self.server.url, "--me", "Me")
        self.server.lose.append(("GET", "issues/{id}/feed"))
        i, ref = self.delegated()
        self.assertNotIn("colleague", self.task(ref)["planner"])
        self.assertEqual(self.server.results[-1][1]["output"], f"Queued as {ref}.")

    def test_a_blocker_in_another_project_holds_nothing_once_finished_or_unknown(self):
        self.run_cli("planner", "project", "add", "itsaplan", "OPS", "--folder", self.make_repo("ops"))
        done = self.server.issue(key="OPS", column=5)
        i = self.server.issue()
        self.server.blocks(done, i)
        self.server.delegate(i)
        self.sync()
        ref, = self.tasks()
        info = self.view()["issues"][f":{self.repo}:{ref}"]
        self.assertEqual((info["after"], info["unsure"]), ([], []))
        # a column of no mirrored project: named, and never a firm "blocked"
        i["links"][0]["issue"]["columnId"] = 99
        self.sync()
        info = self.view()["issues"][f":{self.repo}:{ref}"]
        self.assertEqual((info["after"], info["unsure"]), ([], [done["identifier"]]))

    def test_the_view_says_when_the_server_is_away_and_that_nothing_is_set_up(self):
        self.sync()
        self.server.down = True
        self.sync()
        d = self.view()
        self.assertIs(d["health"]["ok"], False)
        self.assertIn("503", d["health"]["error"])
        self.assertTrue(d["health"]["last_sync"])
        self.run_cli("planner", "project", "remove", "itsaplan", "MKT")
        self.assertEqual(self.view(), {"configured": False})

    def test_a_delegation_by_someone_else_is_marked_from_your_colleague(self):
        self.run_cli("planner", "connect", "itsaplan", "--url", self.server.url, "--me", "Sam Doe")
        mine, theirs = self.server.issue(title="Mine"), self.server.issue(title="Theirs")
        self.server.handed_by(mine, "u1", "sam doe")
        self.server.handed_by(theirs, "u2", "Alex Roe")
        self.server.delegate(mine)
        self.server.delegate(theirs)
        self.sync()
        marked = {t["title"]: t["planner"].get("colleague", False) for t in self.tasks().values()}
        self.assertEqual(marked, {"Mine": False, "Theirs": True})

    def test_without_your_name_nobody_is_called_a_colleague(self):
        i = self.server.issue()
        self.server.handed_by(i, "u2", "Alex Roe")
        self.server.delegate(i)
        self.sync()
        self.assertNotIn("colleague", list(self.tasks().values())[0]["planner"])
        self.assertNotIn("/feed", " ".join(c[1] for c in self.server.calls))

    def test_the_bundle_other_machines_get_holds_the_package(self):
        zipped = os.path.join(self.tmp, "herdr-task-zip")
        code = "import sys; sys.path.insert(0, sys.argv[1]); from herdr_task import base; sys.stdout.buffer.write(base.bundle())"
        r = subprocess.run([sys.executable, "-c", code, BIN], capture_output=True, env={**self.env, "HOME": self.tmp}, check=True)
        with open(zipped, "wb") as f:
            f.write(r.stdout)
        self.assertIn("herdr_task/planner/itsaplan.py", zipfile.ZipFile(zipped).namelist())
        self.assertIn("MKT", self.run_cli("planner", "status", entry=zipped).stdout)

# ---- the board as a control surface (SF-66): a person's move is a request -------------------------

BACKLOG, TODO, PROGRESS, REVIEW, DONE, CANCELED = 1, 2, 3, 4, 5, 6
NOT_A_STEP = "Skepr sets this column: use Accept in Skepr, or move it to In Progress to start."
WAITING = "Waiting for confirmation in Skepr."


class Board(Link):
    """Only its own tests: Link's run once."""

    def linked(self, state="todo", **task):
        i, ref = self.delegated()
        if state != "todo":
            self.set(ref, state=state, **task)
            self.sync()
        return i, ref

    def drag(self, i, column, **who):
        self.server.drag(i, column, **who)
        return self.sync()

    def asked(self, ref):
        return (self.task(ref).get("planner") or {}).get("ask")

    def agent(self, ref, status="idle"):
        rows = [{"address": "t1", "state": "live", "status": {"state": status}, "agent": "claude",
                 "foreground": {"name": "claude"}, "labels": {}}]
        with open(os.path.join(self.tmp, "terminals.json"), "w") as f:
            json.dump(rows, f)

    def sent(self):
        try:
            with open(os.path.join(self.tmp, "hc.log")) as f:
                return [c for c in map(json.loads, f) if c[:1] == ["send"]]
        except FileNotFoundError:
            return []

    def later(self, ms):
        """The link's requests made `ms` earlier."""
        path = os.path.join(self.tmp, "store", ".planner.json")
        with open(path) as f:
            d = json.load(f)
        for e in d["issues"].values():
            if e.get("request"):
                e["request"]["at"] -= ms
        with open(path, "w") as f:
            json.dump(d, f)

    # ---- the table ------------------------------------------------------------------------------
    def test_to_in_progress_starts_the_task_which_queues_when_it_must_wait(self):
        first = self.add("First")
        i, ref = self.linked()
        self.set(ref, after=[int(first.split("-")[1])], space="sp1")
        self.drag(i, PROGRESS)
        self.assertEqual(self.task(ref)["state"], "queued", self.task(ref))
        self.assertEqual((self.server.column(i), self.server.said(i)), ("In Progress", []))
        self.sync()
        self.assertEqual((self.server.column(i), self.asked(ref)), ("In Progress", None))

    def test_a_start_that_fails_moves_the_card_back_and_says_why(self):
        i, ref = self.linked()
        self.drag(i, PROGRESS)  # no hc here can launch an agent
        self.assertEqual((self.task(ref)["state"], self.server.column(i)), ("todo", "Todo"))
        self.assertIn("Couldn't start it from the plan", self.task(ref)["plan_note"]["text"])

    def test_backlog_and_to_do_are_planning(self):
        i, ref = self.linked()
        self.drag(i, BACKLOG)
        self.drag(i, TODO)
        self.assertEqual((self.server.column(i), self.asked(ref), self.server.said(i)), ("Todo", None, []))

    def test_a_move_that_is_no_step_is_moved_back_with_one_comment(self):
        i, ref = self.linked()
        self.drag(i, DONE)
        self.assertEqual((self.server.column(i), self.server.said(i)), ("Todo", [NOT_A_STEP]))
        self.assertEqual(self.task(ref)["state"], "todo")
        i2, ref2 = self.linked("running")
        self.drag(i2, REVIEW)
        self.assertEqual((self.server.column(i2), self.server.said(i2)), ("In Progress", [NOT_A_STEP]))
        self.sync()
        self.assertEqual(len(self.server.said(i2)), 1, "its own move back is never a request")

    def test_an_accept_from_the_board_waits_and_keep_moves_the_card_back(self):
        i, ref = self.linked("ready")
        self.drag(i, DONE)
        t = self.task(ref)
        self.assertEqual((t["state"], t["status"], t["needs"]), ("ready", "needs", "board"))
        self.assertEqual(t["why"], f"Accept from the planner? {i['identifier']} was moved on the board by Sam Doe.")
        self.assertEqual((self.server.column(i), self.server.said(i)[-1]), ("Done", WAITING))
        self.sync()
        self.assertEqual(self.server.column(i), "Done", "it stays where the person put it")
        self.run_cli("plan", ref, "--keep", folder=self.repo)
        self.assertEqual((self.server.column(i), self.asked(ref)), ("In review", None))
        self.assertEqual(self.task(ref)["status"], "ready")
        self.sync()
        self.assertEqual(self.server.column(i), "In review")

    def test_an_accept_confirmed_finishes_the_task(self):
        i, ref = self.linked("ready", summary="Totals add up")
        self.drag(i, DONE)
        self.run_cli("plan", ref, "--confirm", folder=self.repo)
        t = self.task(ref)
        self.assertEqual((t["state"], self.asked(ref)), ("done", None))
        self.assertEqual((self.server.column(i), self.server.said(i)[-1]), ("Done", "Done. Totals add up"))

    def test_a_cancel_is_asked_and_confirmed_takes_the_task_off(self):
        i, ref = self.linked("running")
        self.drag(i, CANCELED)
        self.assertEqual(self.asked(ref)["kind"], "cancel")
        self.assertEqual(self.task(ref)["state"], "running", "nothing is stopped before the yes")
        self.run_cli("plan", ref, "--confirm", folder=self.repo)
        self.assertEqual((self.tasks(), self.server.column(i)), ({}, "Canceled"))

    def test_a_reopen_is_asked_and_only_then_done(self):
        i, ref = self.linked("ready")
        self.set(ref, state="done", started=1)  # it ran: a reopen alone would put it back to work
        self.sync()
        self.drag(i, PROGRESS)
        self.assertEqual((self.asked(ref)["kind"], self.task(ref)["status"]), ("reopen", "needs"))
        self.assertEqual(self.task(ref)["state"], "done")
        self.run_cli("plan", ref, "--keep", folder=self.repo)
        self.assertEqual((self.server.column(i), self.asked(ref)), ("Done", None))
        self.drag(i, TODO)
        self.run_cli("plan", ref, "--confirm", folder=self.repo)
        self.sync()
        self.assertEqual(self.task(ref)["state"], "todo")
        self.assertEqual((self.server.column(i), self.asked(ref)), ("Todo", None))

    def test_back_to_to_do_is_asked_then_stops_the_task_and_the_next_start_moves_the_card_again(self):
        i, ref = self.linked("running")
        self.drag(i, TODO)
        self.assertEqual((self.asked(ref)["kind"], self.task(ref)["state"]), ("stop", "running"))
        self.run_cli("plan", ref, "--confirm", folder=self.repo)
        self.sync()
        self.assertEqual((self.task(ref)["state"], self.server.column(i)), ("todo", "Todo"))
        self.set(ref, state="running")
        self.sync()
        self.assertEqual(self.server.column(i), "In Progress")

    # ---- send back ------------------------------------------------------------------------------
    def test_a_send_back_takes_the_cards_newest_comment_to_the_agent(self):
        i, ref = self.linked("ready")
        self.agent(ref)
        self.server.says(i, "An old word, before the move.", by=("u-old", "Old"))
        for line in self.server.feeds[i["id"]]:
            if line["body"] == "An old word, before the move.":
                line["createdAt"] = "2026-01-01T00:00:00.000000Z"
        self.server.drag(i, PROGRESS)
        self.server.says(i, "Round the totals too.")
        self.sync()
        self.assertEqual(self.task(ref)["state"], "running", self.task(ref))
        words = self.sent()[-1][-1]
        self.assertIn("Sam Doe wrote there:\n\nRound the totals too.", words)
        self.assertNotIn("An old word", words)
        self.assertEqual((self.server.column(i), self.asked(ref)), ("In Progress", None))
        self.sync()
        self.assertEqual((len(self.sent()), self.server.column(i)), (1, "In Progress"))

    def test_a_send_back_with_no_comment_asks_what_to_change_after_two_minutes(self):
        i, ref = self.linked("ready")
        self.agent(ref)
        self.drag(i, PROGRESS)
        self.assertEqual((self.asked(ref), self.task(ref)["status"]), (None, "ready"))
        self.later(120001)
        self.sync()
        self.assertEqual(self.task(ref)["why"].split(":")[0], "Sent back from the planner")
        self.assertEqual((self.task(ref)["needs"], self.server.column(i)), ("board", "In Progress"))
        r = self.run_cli("plan", ref, "--confirm", folder=self.repo, ok=False)
        self.assertIn("Say what to change", r.stderr)
        self.run_cli("plan", ref, "--confirm", "--note", "Round them", folder=self.repo)
        self.assertEqual((self.sent()[-1][-1], self.task(ref)["state"], self.asked(ref)), ("Round them", "running", None))
        self.sync()
        self.assertEqual(self.server.column(i), "In Progress")

    def test_keeping_a_send_back_in_review_moves_the_card_back(self):
        i, ref = self.linked("ready")
        self.drag(i, PROGRESS)
        self.later(120001)
        self.sync()
        self.run_cli("plan", ref, "--keep", folder=self.repo)
        self.assertEqual((self.server.column(i), self.task(ref)["status"]), ("In review", "ready"))

    # ---- who moved it ---------------------------------------------------------------------------
    def test_the_agent_members_own_move_is_never_a_request(self):
        i, ref = self.linked("running")
        self.drag(i, CANCELED, by=fake_itsaplan.AGENT)
        self.assertEqual((self.server.column(i), self.server.said(i), self.asked(ref)), ("In Progress", [], None))

    def test_an_automations_move_is_moved_back_and_named(self):
        i, ref = self.linked("running")
        self.drag(i, DONE, by=(None, "Close finished parents"), source="automation")
        self.assertEqual((self.server.column(i), self.asked(ref)), ("In Progress", None))
        self.assertEqual(self.server.said(i), ["Moved back: Close finished parents is an automation, and Skepr sets "
                                               "this column."])

    def test_where_the_history_cannot_be_read_a_move_is_a_persons(self):
        i, ref = self.linked("running")
        self.server.no_feed = True
        self.drag(i, CANCELED, by=fake_itsaplan.AGENT)
        self.assertEqual(self.asked(ref)["kind"], "cancel")

    def test_a_move_while_the_links_own_move_waits_is_the_persons(self):
        i, ref = self.linked("running")
        self.server.refuse.append(("PATCH", "issues/{id}"))
        self.set(ref, state="ready")
        self.sync()
        self.server.refuse.clear()
        self.assertEqual(self.json("planner", "status")["outbox"], 1)
        self.drag(i, CANCELED)
        self.assertEqual((self.server.column(i), self.asked(ref)["kind"]), ("Canceled", "cancel"))
        self.assertEqual(self.json("planner", "status")["outbox"], 0)

    def test_only_the_latest_column_counts(self):
        i, ref = self.linked("ready")
        self.server.drag(i, CANCELED)
        self.server.drag(i, DONE)
        self.sync()
        self.assertEqual(self.asked(ref)["kind"], "accept")
        self.server.drag(i, CANCELED)
        self.sync()
        self.assertEqual(self.asked(ref)["kind"], "cancel")
        self.drag(i, REVIEW)  # put back by hand
        self.assertEqual((self.asked(ref), self.server.column(i), self.task(ref)["status"]), (None, "In review", "ready"))

    def test_a_task_that_moved_on_in_skepr_drops_what_the_board_asked(self):
        i, ref = self.linked("ready")
        self.drag(i, CANCELED)
        self.set(ref, state="running")  # sent back in Skepr
        self.sync()
        self.assertEqual((self.asked(ref), self.server.column(i)), (None, "In Progress"))

    def test_a_yes_to_a_question_that_has_changed_does_nothing(self):
        i, ref = self.linked("ready")
        self.drag(i, DONE)
        seen = str(self.asked(ref)["at"])
        self.drag(i, CANCELED)
        r = self.run_cli("plan", ref, "--confirm", "--asked", seen, folder=self.repo, ok=False)
        self.assertIn("changed, so nothing was done", r.stderr)
        self.assertEqual((self.task(ref)["state"], self.asked(ref)["kind"]), ("ready", "cancel"))
        self.run_cli("plan", ref, "--keep", "--asked", str(self.asked(ref)["at"]), folder=self.repo)
        self.assertEqual(self.server.column(i), "In review")

    def test_a_send_back_still_asks_when_the_history_cannot_be_read(self):
        i, ref = self.linked("ready")
        self.server.no_feed = True
        self.drag(i, PROGRESS)
        self.later(120001)
        self.sync()
        self.assertEqual(self.asked(ref)["kind"], "sendback")

    def test_a_question_that_no_longer_fits_a_to_do_task_is_dropped(self):
        i, ref = self.linked("running")
        self.drag(i, CANCELED)
        self.set(ref, state="todo")
        self.drag(i, CANCELED)
        self.assertEqual(self.asked(ref)["kind"], "cancel", "a To do can still be canceled")
        self.drag(i, TODO)
        self.set(ref, state="running")
        self.sync()
        self.drag(i, TODO)
        self.assertEqual(self.asked(ref)["kind"], "stop")
        self.set(ref, state="todo")  # reopened or stopped in Skepr
        self.sync()
        self.assertEqual((self.asked(ref), self.server.column(i)), (None, "Todo"))

    def test_hands_off_stops_the_link_for_a_card_and_taking_it_off_resumes(self):
        i, ref = self.linked("running")
        self.server.label(i, "skepr: hands off")
        self.drag(i, CANCELED)
        self.set(ref, state="ready", summary="Done it")
        self.sync()
        self.assertEqual((self.server.column(i), self.server.said(i), self.asked(ref)), ("Canceled", [], None))
        self.assertEqual(self.json("planner", "status")["projects"][0]["hands_off"], [ref])
        i["labelIds"] = []
        self.server.edit(i)
        self.sync()
        self.sync()
        self.assertEqual((self.server.column(i), self.server.said(i)), ("In review", []))

    def test_a_read_only_board_moves_every_move_back(self):
        self.run_cli("planner", "project", "add", "itsaplan", "MKT", "--board", "readonly")
        i, ref = self.linked()
        self.drag(i, PROGRESS)
        self.assertEqual((self.server.column(i), self.server.said(i), self.task(ref)["state"]), ("Todo", [NOT_A_STEP], "todo"))

    def test_a_card_paused_before_moves_were_requests_is_taken_as_it_stands(self):
        i, ref = self.linked("running")
        self.server.drag(i, CANCELED)
        path = os.path.join(self.tmp, "store", ".planner.json")
        with open(path) as f:
            d = json.load(f)
        next(iter(d["issues"].values()))["paused"] = True
        with open(path, "w") as f:
            json.dump(d, f)
        self.sync()
        self.assertEqual((self.asked(ref), self.server.column(i)), (None, "Canceled"))
        self.set(ref, state="ready")
        self.sync()
        self.assertEqual(self.server.column(i), "In review")

    # ---- issues made before the link ------------------------------------------------------------
    def test_link_ties_an_issue_to_a_task_and_its_column_follows_it(self):
        ref = self.add("Refactor")
        self.set(ref, state="ready", summary="Tidier")
        i = self.server.issue(column=TODO)
        self.run_cli("planner", "link", i["identifier"], ref)
        self.assertEqual(self.task(ref)["planner"]["issue"], i["id"])
        self.assertNotIn("delegated", self.task(ref)["planner"])
        self.assertEqual((self.server.column(i), self.server.said(i)), ("In review", ["Ready for review. Tidier"]))
        r = self.run_cli("planner", "link", i["identifier"], ok=False)
        self.assertIn(f"already linked to {ref}", r.stderr)
        r = self.run_cli("planner", "link", self.server.issue()["identifier"], ref, ok=False)
        self.assertIn("already", r.stderr)

    def test_link_finds_an_issue_a_cut_list_leaves_out(self):
        old = self.server.issue(title="Old one")
        self.server.issue(title="Newer")
        self.server.page = 1  # the server cuts a list; its newest change first
        self.run_cli("planner", "link", old["identifier"])
        self.assertEqual([t["title"] for t in self.tasks().values()], ["Old one"])

    def test_link_says_what_it_cannot_take(self):
        r = self.run_cli("planner", "link", "MKT-999", ok=False)
        self.assertIn("MKT-999 isn't an issue of MKT", r.stderr)
        gone = self.server.issue()
        gone["archivedAt"] = gone["updatedAt"]
        r = self.run_cli("planner", "link", gone["identifier"], ok=False)
        self.assertIn("archived", r.stderr)
        moved = self.server.issue("OPS")
        moved["aliases"] = [(7, 55)]  # its number in MKT, before it moved
        r = self.run_cli("planner", "link", "MKT-55", ok=False)
        self.assertIn(f"MKT-55 is now {moved['identifier']}", r.stderr)
        self.assertEqual(self.tasks(), {})

    def test_an_answer_of_another_shape_is_said_in_words(self):
        i = self.server.issue()
        del i["identifier"]
        self.server.listed = {"items": []}  # a paged list, as a later server might give
        for argv in (["planner", "link", "MKT-%d" % i["sequenceNumber"]], ["planner", "import", "MKT"]):
            r = self.run_cli(*argv, ok=False)
            self.assertNotIn("Traceback", r.stderr)
            self.assertIn("isn't as Skepr reads it", r.stderr)

    def test_link_takes_a_started_card_back_for_a_to_do_task(self):
        ref = self.add("Later")
        i = self.server.issue(column=PROGRESS)
        self.run_cli("planner", "link", i["identifier"], ref)
        self.assertEqual((self.server.column(i), self.asked(ref), self.task(ref)["state"]), ("Todo", None, "todo"))

    def test_link_with_no_task_makes_a_to_do_as_a_delegation_does(self):
        i = self.server.issue(title="Old one")
        out = self.run_cli("planner", "link", i["identifier"]).stdout
        (ref, t), = self.tasks().items()
        self.assertEqual((t["state"], t["title"], t["planner"]["delegated"]), ("todo", "Old one", True), out)
        self.assertEqual(self.server.column(i), "Todo")

    def test_import_lists_first_then_makes_to_dos_and_starts_none(self):
        _, ref = self.linked()
        a = self.server.issue(title="A", column=BACKLOG)
        b = self.server.issue(title="B", column=PROGRESS)
        self.server.issue(title="Finished", column=DONE)
        self.server.issue(title="Dropped", column=CANCELED)
        dry = self.json("planner", "import", "MKT", "--dry-run")
        self.assertEqual([x["title"] for x in dry["issues"]], ["A", "B"])
        self.assertEqual((len(self.tasks()), dry["added"]), (1, []))
        only = self.json("planner", "import", "MKT", "--column", "backlog")
        self.assertEqual(len(only["added"]), 1)
        rest = self.json("planner", "import", "MKT")
        self.assertEqual([x["title"] for x in rest["issues"]], ["B"])
        self.assertEqual({t["state"] for t in self.tasks().values()}, {"todo"})
        self.sync()
        self.assertEqual([self.server.column(x) for x in (a, b)], ["Backlog", "In Progress"])
        self.assertEqual(self.json("planner", "import", "MKT")["issues"], [])

    def test_import_looks_at_each_open_column_and_says_when_one_is_cut(self):
        self.server.issue(title="Old open", column=BACKLOG)
        for n in range(3):
            self.server.issue(title=f"Finished {n}", column=DONE)
        self.server.page = 2  # the finished ones are the newest: they must not fill the answer
        self.assertEqual([x["title"] for x in self.json("planner", "import", "MKT", "--dry-run")["issues"]], ["Old open"])
        self.server.page = 500
        for n in range(500):
            self.server.issue(title=f"B{n}", column=BACKLOG)
        out = self.run_cli("planner", "import", "MKT", "--dry-run").stdout
        self.assertIn("Backlog: only the 500 most recently changed", out)


class RemoteActions(unittest.TestCase):
    """A start on another machine that outlasts one wait is waited for, never read as a failure."""

    def test_a_pending_start_is_followed_to_its_result(self):
        from herdr_task import cli
        from herdr_task.planner import tasks, PlannerError
        codes, calls = [75, 75, 0], []

        def remote_run(machine, argv, timeout=None):
            calls.append(argv[0])
            code = codes[min(len(calls), len(codes)) - 1]
            out = {"error": "Still running", "pending": "j1"} if code == 75 else {"ref": "SF-1"}
            said = json.dumps(out) if "--json" in argv else ""  # as link._say: else the words are on stderr
            return types.SimpleNamespace(returncode=code, stdout=said, stderr="")

        with mock.patch.object(cli, "remote_run", remote_run):
            self.assertEqual(tasks.act("m1", "/f", ["start", "SF-1"]), {"ref": "SF-1"})
            self.assertEqual(calls, ["start", "_job", "_job"])
            codes[:] = [75]
            with mock.patch.object(tasks, "ACT_TIMEOUT", 0.05), self.assertRaises(PlannerError) as e:
                tasks.act("m1", "/f", ["start", "SF-1"])
        self.assertEqual(e.exception.kind, "running")


for _name in [n for n in vars(Link) if n.startswith("test_")]:
    setattr(Board, _name, None)  # Link's own tests run as Link's


if __name__ == "__main__":
    unittest.main()
