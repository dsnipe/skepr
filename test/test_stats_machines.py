"""SF-109: `herdr-task stats` over the linked machines. A fake hc on PATH lists the links and runs `exec --on vm1` as a
real herdr-task on vm1's own throwaway home and store; a fake ssh logs any call. Nothing else is ever contacted."""
import home_guard  # noqa: F401  (first: every test on a throwaway home, never the real one)
import argparse
import io
import json
import os
import shutil
import sys
import tempfile
import time
import unittest
from contextlib import redirect_stdout
from unittest import mock

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
BIN = os.path.join(ROOT, "mods", "tasks", "bin")
sys.dont_write_bytecode = True
sys.path.insert(0, BIN)
from herdr_task import base, cli, stats  # noqa: E402

FAKE_HC = r"""#!/bin/sh
echo "hc $*" >> "$FAKE_LOG"
case "$1 $2" in
  "server status") echo '{"core": {"id": "c-here", "name": "here"}}'; exit 0 ;;
  "machine ls") [ -f "$FAKE_LINKS" ] || exit 1; cat "$FAKE_LINKS"; exit 0 ;;
esac
if [ "$1" = exec ]; then
  m=$3
  while [ "$1" != "--" ]; do shift; done; shift
  case $m in
    vm1) HOME="$FAKE_VM/home" HERDR_TASK_STORE="$FAKE_VM/tasks" HP_PROJECTS="$FAKE_VM/projects.json" exec "$@" ;;
    old) echo "herdr-task: error: unrecognized arguments: --feed 1" >&2; exit 2 ;;
    *) echo "hc: $m: connection refused" >&2; exit 1 ;;
  esac
fi
exit 1
"""
FAKE_SSH = '#!/bin/sh\necho "ssh $*" >> "$FAKE_LOG"\nexit 255\n'
H = 3600000


class Machines(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.mkdtemp()
        self.addCleanup(shutil.rmtree, self.tmp, True)
        fake, vm = os.path.join(self.tmp, "bin"), os.path.join(self.tmp, "vm1")
        self.store, self.vm_store = os.path.join(self.tmp, "tasks"), os.path.join(vm, "tasks")
        for d in (fake, self.store, self.vm_store, os.path.join(vm, "home", ".local", "bin"),
                  os.path.join(self.store, ".remote")):
            os.makedirs(d)
        for name, body in (("hc", FAKE_HC), ("ssh", FAKE_SSH)):
            self.script(os.path.join(fake, name), body)
        self.script(os.path.join(vm, "home", ".local", "bin", "herdr-task"),
                    f'#!/bin/sh\nPYTHONDONTWRITEBYTECODE=1 exec "{sys.executable}" "{BIN}/herdr-task" "$@"\n')
        for m in ("vm1", "old", "gone"):  # holds herdr-task already: nothing is copied there
            with open(os.path.join(self.store, ".remote", m), "w") as f:
                f.write("source")
        self.log, self.links = os.path.join(self.tmp, "calls.log"), os.path.join(self.tmp, "links.json")
        open(self.log, "w").close()
        self.link("vm1")
        self.projects = os.path.join(self.tmp, "projects.json")
        env = {"PATH": f"{fake}:/usr/bin:/bin", "FAKE_LOG": self.log, "FAKE_LINKS": self.links, "FAKE_VM": vm,
               "HERDR_TASK_STORE": self.store, "HP_PROJECTS": self.projects,
               "HERDR_TASK_SETTINGS": os.path.join(self.tmp, "settings.json")}
        for p in (mock.patch.dict(os.environ, env), mock.patch.object(base, "STORE", self.store),
                  mock.patch.object(stats, "STORE", self.store), mock.patch.object(cli, "STORE", self.store),
                  mock.patch("herdr_task.store.STORE", self.store),
                  # on this run's throwaway HOME herdr-task refuses hc; this one is a fake
                  mock.patch.object(base, "not_real", lambda: None)):
            p.start()
            self.addCleanup(p.stop)
        self.now = int(time.time() * 1000)

    def script(self, path, body):
        with open(path, "w") as f:
            f.write(body)
        os.chmod(path, 0o755)

    def link(self, *names, **states):
        with open(self.links, "w") as f:
            json.dump({"machines": [{"name": n, "state": "connected"} for n in names]
                       + [{"name": n, "state": s} for n, s in states.items()]}, f)

    def task(self, i, work=1, **more):
        done = self.now - 24 * H - i * 1000
        return {"id": i, "title": f"Task {i}", "prompt": "SECRET PROMPT", "state": "done", "created": done - 9 * H,
                "started": done - (work + 1) * H, "ready_at": done - H, "first_ready_at": done - H,
                "accepted_at": done, "done_at": done, "agents": [], **more}

    def write(self, store, slug, tasks, prefix="A"):
        with open(os.path.join(store, slug + ".json"), "w") as f:
            json.dump({"folder": "/work/" + slug, "name": slug, "prefix": prefix, "tasks": tasks}, f)

    def cli(self, **more):
        args = argparse.Namespace(since="7d", by="project", folder=None, project=None, json=True, rows=False,
                                  artifact=False, artifact_id=None, here=False, feed=None)
        vars(args).update(more)
        out = io.StringIO()
        with redirect_stdout(out):
            stats.cmd_stats(args)
        return out.getvalue()

    def calls(self, prog="hc", word="exec"):
        with open(self.log) as f:
            return [line.strip() for line in f if line.startswith(f"{prog} {word}")]

    def two_machines(self):
        self.write(self.store, "app", [self.task(1, work=1), self.task(2, work=1)])
        self.write(self.vm_store, "api", [self.task(3, work=4, space="sp7"), self.task(4, work=4)], "B")

    def test_rows_are_merged_and_each_machine_is_counted(self):
        self.two_machines()
        o = json.loads(self.cli(rows=True))
        here = o["machine"]
        self.assertEqual(o["machines"], [
            {"name": here, "here": True, "answered": True, "tasks": 2, "done": 2, "tokens": 0},
            {"name": "vm1", "here": False, "answered": True, "tasks": 2, "done": 2, "tokens": 0}])
        self.assertTrue(o["complete"])
        self.assertEqual(o["total"]["done"], 4)
        # a median over all four rows, not of two machines' medians
        self.assertEqual(o["total"]["time"]["work"]["median"], int(2.5 * H))
        self.assertEqual(sorted((r["ref"], r["machine"]) for r in o["rows"]),
                         [("A-1", here), ("A-2", here), ("B-3", "vm1"), ("B-4", "vm1")])
        self.assertNotIn("SECRET", json.dumps(o))
        self.assertNotIn("slug", o["rows"][0])
        self.assertEqual(self.calls("ssh", ""), [])

    def test_their_tasks_go_under_this_machines_projects(self):
        self.two_machines()
        with open(self.projects, "w") as f:
            json.dump({"projects": {"shop": {"title": "Shop", "members": ["vm1/sp7"]}}}, f)
        o = json.loads(self.cli())
        self.assertEqual({g["name"]: g["done"] for g in o["groups"]}, {"Shop": 1, "api": 1, "app": 2})
        o = json.loads(self.cli(project="shop", rows=True))
        self.assertEqual([r["ref"] for r in o["rows"]], ["B-3"])

    def test_the_same_task_on_both_counts_once(self):
        self.write(self.store, "app", [self.task(1)])
        self.write(self.vm_store, "app", [self.task(1)])
        o = json.loads(self.cli())
        self.assertEqual(o["total"]["done"], 1)
        self.assertEqual([m["tasks"] for m in o["machines"]], [1, 0])

    def test_one_that_does_not_answer_leaves_the_totals_incomplete(self):
        self.two_machines()
        self.link("vm1", "old", "gone", far="needs_login")
        o = json.loads(self.cli())
        self.assertFalse(o["complete"])
        got = {m["name"]: m for m in o["machines"]}
        self.assertEqual(o["total"]["done"], 4)
        self.assertFalse(got["gone"]["answered"] or got["old"]["answered"] or got["far"]["answered"])
        self.assertIn("older", got["old"]["error"])
        self.assertIn("connection refused", got["gone"]["error"])
        self.assertIn("needs_login", got["far"]["error"])
        self.assertNotIn("tasks", got["gone"])
        self.assertFalse([c for c in self.calls() if " far " in c], "a link that is down was contacted")
        text = self.cli(json=False)
        self.assertIn("Incomplete: the numbers leave out", text)
        self.assertIn("All (incomplete)", text)
        self.assertIn("vm1 2 tasks", text)

    def test_a_list_of_links_that_cannot_be_read_is_incomplete(self):
        self.two_machines()
        os.remove(self.links)
        o = json.loads(self.cli())
        self.assertFalse(o["complete"])
        self.assertIn("Couldn't list the linked machines", o["note"])
        self.assertIn("Incomplete", self.cli(json=False))

    def run_of(self, seconds, days=1):
        end = self.now - days * 24 * H
        return {"start": end - seconds * 1000, "end": end, "kind": "full", "on": "merge", "passed": True,
                "tasks": ["A-1"], "folder": "/work/app", "space": None}

    def keep(self, store, runs, asks):
        os.makedirs(os.path.join(store, ".merge"))
        with open(os.path.join(store, ".merge", "runs.jsonl"), "w") as f:
            f.write("".join(json.dumps(r) + "\n" for r in runs))
        log = os.path.join(os.path.dirname(store), "service")  # beside the store, as base.beside_store has it
        os.makedirs(log)
        with open(os.path.join(log, "usage.jsonl"), "w") as f:
            f.write("".join(json.dumps({"kind": "ask", "at": at, "type": "question", "ms": ms}) + "\n" for at, ms in asks))

    def test_check_runs_and_asks_are_merged_and_counted_once(self):
        both, ask = self.run_of(100), (self.now - H, 1000)
        self.keep(self.store, [both], [ask])
        self.keep(self.vm_store, [both, self.run_of(300, days=2)], [ask, (self.now - 2 * H, 3000)])
        o = json.loads(self.cli())
        self.assertEqual((o["total"]["checks"]["n"], o["total"]["checks"]["median"]), (2, 200000))
        self.assertEqual(o["asks"]["by_type"]["question"], {"count": 2, "ms": 4000})
        self.assertEqual(o["checks_since"], self.run_of(300, days=2)["start"])

    def test_their_older_runs_are_still_runs_that_were_kept(self):
        self.keep(self.vm_store, [self.run_of(100, days=30)], [])
        o = json.loads(self.cli())
        self.assertEqual(o["total"]["checks"]["note"], "no runs before a merge in this time")

    def test_here_and_folder_ask_nobody(self):
        self.two_machines()
        os.makedirs(os.path.join(self.tmp, "app"))
        for more in ({"here": True}, {"folder": os.path.join(self.tmp, "app")}):
            o = json.loads(self.cli(**more))
            self.assertEqual([m["name"] for m in o["machines"]], [o["machine"]])
            self.assertTrue(o["complete"])
        self.assertEqual(self.calls(), [])

    def test_the_add_on_off_asks_nobody(self):
        self.two_machines()
        with open(os.environ["HERDR_TASK_SETTINGS"], "w") as f:
            json.dump({"everywhere": {"off": ["machines"]}}, f)
        o = json.loads(self.cli())
        self.assertIn("Other machines is off", o["note"])
        self.assertEqual(len(o["machines"]), 1)
        self.assertEqual(self.calls(), [])

    def test_no_link_asks_nobody(self):
        self.two_machines()
        self.link()
        o = json.loads(self.cli())
        self.assertEqual((o["total"]["done"], len(o["machines"]), o["complete"]), (2, 1, True))
        self.assertEqual(self.calls() + self.calls("ssh", ""), [])

    def test_a_feed_holds_rows_and_counts_only(self):
        self.write(self.store, "app", [self.task(1), self.task(2, done_at=self.now - 90 * 24 * H,
                                                              ready_at=self.now - 90 * 24 * H)])
        d = json.loads(self.cli(feed=self.now - 7 * 24 * H))
        self.assertEqual([r["ref"] for r in d["rows"]], ["A-1"])
        self.assertIsNone(d["asks"])
        self.assertNotIn("SECRET", json.dumps(d))
        self.assertEqual(self.calls(), [])

    def test_the_artifact_says_what_it_covers(self):
        self.two_machines()
        self.link("vm1", "gone")
        docs = []
        with mock.patch.object(stats, "publish", lambda doc, artifact=None: docs.append(doc) or {"id": "x"}):
            self.cli(artifact=True, json=False)
        intro = docs[0]["blocks"][0]["md"]
        self.assertIn("vm1 2 tasks", intro)
        self.assertIn("gone didn't answer", intro)
        self.assertIn("**4 done**", intro)


if __name__ == "__main__":
    unittest.main()
