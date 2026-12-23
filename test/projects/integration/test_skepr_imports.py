"""M5.5: hp calls herdr_task by import, and the imports work on the fork's own seams.

The other tests answer hp's imports from the stand-in package of test/projects/support/fake_tasks. These run the REAL herdr_task of the
checkout: a throwaway task store (HERDR_TASK_STORE), a reach map in it, and a fake `hc` on PATH that records what it is asked. A fake
`herdr-task` that records its calls sits on PATH too and is never called (hp runs no herdr-task any more).

herdr_task refuses hc under a changed HOME (base.not_real), as the fork's own tests know: they let it through in a process of their own.
Here the test process is that process, so these tests need hp in the test process (HP_TEST_PROCESS=inproc, the default): in the other
mode they are skipped.
"""
import json
import os
import stat
import sys
import time
import unittest
from unittest import mock

from projects.integration.test_news import t
from projects.support import fixtures, inproc, reachmap, scratch_tasks
from projects.support.sandbox import SandboxTestCase

TASKS_BIN = os.path.join(fixtures.CHECKOUT, "mods", "tasks", "bin")
FAKE_HC = """#!%s
import json, os, sys, time
args = sys.argv[1:]
with open(os.environ["FAKE_HC_LOG"], "a") as f:
    f.write(json.dumps(args) + "\\n")
mode = os.environ.get("FAKE_HC_MODE", "idle")
if args[:1] == ["get"]:
    if mode == "hang":
        time.sleep(float(os.environ.get("FAKE_HC_HANG", "30")))
    labels = {"herdr.typing": str(int(time.time() * 1000))} if mode == "typing" else {}
    print(json.dumps({"address": args[1], "state": "live", "labels": labels, "status": {"state": "idle"}}))
"""
RECORDER = "#!/bin/sh\necho \"$@\" >> \"$FAKE_HERDR_TASK_LOG\"\nexit 1\n"


def forget_herdr_task():
    for name in [n for n in sys.modules if n == "herdr_task" or n.startswith("herdr_task.")]:
        del sys.modules[name]


@unittest.skipUnless(inproc.mode() == "inproc", "the real herdr_task is let past its home check in the test process: hp has to run in it")
class RealHerdrTask(SandboxTestCase):
    """The real herdr_task of the checkout on a throwaway store, a fake hc and a recording fake herdr-task on PATH."""

    def setUp(self):
        super().setUp()
        self.store = os.path.join(self._tmp.name, "tasks-store")
        self.bin = os.path.join(self._tmp.name, "fakebin")
        os.makedirs(self.bin)
        self.hc_log = os.path.join(self._tmp.name, "hc.log")
        self.task_log = os.path.join(self._tmp.name, "herdr-task.log")
        for name, text in (("hc", FAKE_HC % sys.executable), ("herdr-task", RECORDER)):
            path = os.path.join(self.bin, name)
            with open(path, "w") as f:
                f.write(text)
            os.chmod(path, os.stat(path).st_mode | stat.S_IXUSR)
        patch = mock.patch.dict(os.environ, {"HERDR_TASK_STORE": self.store})      # base.STORE is read at import
        patch.start()
        saved = list(sys.path)
        forget_herdr_task()

        def undo():
            sys.path[:] = saved
            forget_herdr_task()
            patch.stop()
        self.addCleanup(undo)
        sys.path.insert(0, self.herdr_task_path())
        import herdr_task.base as base
        base.not_real = lambda: None            # as test_herdr_task does for a fake hc on a throwaway HOME
        self.assistants = fixtures.ref("assistants.json")
        reachmap.write(self.store, self.assistants, at=int(time.time() * 1000) + 10 * 24 * 3600 * 1000)      # fresh: no probe

    def herdr_task_path(self):
        """The folder the test process imports herdr_task from: the checkout's."""
        return TASKS_BIN

    def env(self, terminal=None, **extra):
        extra.setdefault("HERDR_TASK_STORE", self.store)
        extra.setdefault("PYTHONPATH", "")
        extra.setdefault("PATH", self.bin + ":" + os.path.dirname(os.path.realpath(sys.executable)) + ":/usr/bin:/bin")      # (not super().env(): it rewrites the map)
        extra.setdefault("FAKE_HC_LOG", self.hc_log)
        extra.setdefault("FAKE_HERDR_TASK_LOG", self.task_log)
        return super().env(terminal, **extra)

    def hc_calls(self):
        if not os.path.exists(self.hc_log):
            return []
        with open(self.hc_log, encoding="utf-8") as f:
            return [json.loads(line) for line in f.read().splitlines()]

    def assert_no_herdr_task_was_run(self):
        self.assertFalse(os.path.exists(self.task_log), "a herdr-task was run: %s" % open(self.task_log).read() if os.path.exists(self.task_log) else "")


class LoopTellsByImport(RealHerdrTask):
    """The news loop hands a digest to an Assistant lead through machines.tell (the real one) and the fake hc."""

    def herdr_task_path(self):
        # machines and news are the real ones; the task lists come from the stand-in (the real ones are StatusByImport's)
        return scratch_tasks.write(os.path.join(self._tmp.name, "pkg"), real=("machines", "news"))

    def setUp(self):
        super().setUp()
        self.put_projects("star")
        self.scenario(data={"task_list_all": fixtures.task_listing("base")})

    def tick(self, minutes, **env):
        return self.hp("news", "--once", HP_NOW=t(minutes), **env)

    def test_a_digest_to_an_assistant_lead_goes_through_machines_tell_and_hc_send(self):      # T-IMP-01
        self.tick(-2)
        self.scenario(data={"task_list_all": fixtures.task_listing("ready-added")})
        done = self.tick(0)
        self.assertEqual(done.returncode, 0, done.stderr)
        self.assertIn("apricot: sent 1", done.stdout)
        sends = [c for c in self.hc_calls() if c[0] == "send"]
        self.assertEqual(len(sends), 1)
        self.assertEqual(sends[0][1], "t1v")                           # the Assistant of the lead space, found in the reach map
        self.assertTrue(sends[0][2].startswith("<herdr-assistant "), sends[0][2])      # machines.tell's own wrapper
        self.assertIn('apricot-site: APS-78 ready "CI: local PR check"', sends[0][2])
        self.assertEqual([c for c in self.calls() if "tell-assistant" in c], [])         # the stand-in's tell was not used
        self.assert_no_herdr_task_was_run()

    def test_a_person_typing_to_the_lead_holds_the_digest_and_it_counts_as_sent(self):      # T-IMP-02
        self.tick(-2)
        self.scenario(data={"task_list_all": fixtures.task_listing("ready-added")})
        done = self.tick(0, FAKE_HC_MODE="typing")
        self.assertEqual(done.returncode, 0, done.stderr)
        self.assertIn("apricot: sent 1", done.stdout)
        self.assertEqual([c for c in self.hc_calls() if c[0] == "send"], [])             # machines.tell held it (news.py's held list)
        with open(os.path.join(self.store, ".held.json"), encoding="utf-8") as f:
            held = json.load(f)
        self.assertEqual(list(held), ["t1v"])
        self.assertEqual(self.state()["pending"], [])

    def test_a_send_that_waits_does_not_freeze_the_tick(self):      # T-IMP-03
        self.tick(-2)
        self.scenario(data={"task_list_all": fixtures.task_listing("ready-added")})
        # tell waits on hc (real tell waits as long as it takes), far past the run's own limit: a tick that waited for it would not end
        done = self.tick(0, FAKE_HC_MODE="hang", FAKE_HC_HANG="300", HP_TIMEOUT="1")
        self.assertEqual(done.returncode, 0, done.stderr)
        self.assertIn("apricot: failed", done.stdout)
        self.assertIn("timed out", self.log_text())
        self.assertEqual(self.state()["attempts"], 1)
        self.assertEqual(len(self.state()["pending"]), 1)                                # the digest waits for the next try

    def state(self):
        with open(os.path.join(self.news_dir, "apricot.json"), encoding="utf-8") as f:
            return json.load(f)

    def log_text(self):
        try:
            with open(os.path.join(self.data, "log", "hp.log"), encoding="utf-8") as f:
                return f.read()
        except OSError:
            return ""


class NudgeByImport(RealHerdrTask):
    """nudge.send reaches the real herdr_task.news.send_or_hold: typed now, or held while the person types."""

    def test_an_idle_tab_is_typed_to(self):      # T-IMP-04
        from hp import nudge
        with mock.patch.dict(os.environ, {"FAKE_HC_LOG": self.hc_log, "PATH": self.bin + ":" + os.environ["PATH"]}):
            self.assertEqual(nudge.send("t21t", nudge.text(2)), "sent")
        sends = [c for c in self.hc_calls() if c[0] == "send"]
        self.assertEqual(sends, [["send", "t21t", nudge.text(2)]])          # bare: the person's own words, no <hc from>
        self.assert_no_herdr_task_was_run()

    def test_a_tab_the_person_types_in_holds_it(self):      # T-IMP-05
        from hp import nudge
        with mock.patch.dict(os.environ, {"FAKE_HC_LOG": self.hc_log, "FAKE_HC_MODE": "typing", "PATH": self.bin + ":" + os.environ["PATH"]}):
            self.assertEqual(nudge.send("t21t", nudge.text(2)), "held")
        self.assertEqual([c for c in self.hc_calls() if c[0] == "send"], [])
        with open(os.path.join(self.store, ".held.json"), encoding="utf-8") as f:
            self.assertEqual(json.load(f)["t21t"][0]["how"], "news")

    def test_a_refusal_of_hc_is_unavailable(self):      # T-IMP-06
        from hp import nudge
        with mock.patch.dict(os.environ, {"PATH": self.bin + ":" + os.environ["PATH"], "FAKE_HC_LOG": self.hc_log}):
            with mock.patch("herdr_task.news.hc_json", return_value=None), mock.patch("herdr_task.news.news_send", return_value=False):
                with self.assertRaises(nudge.Unavailable):
                    nudge.send("t21t", "x")


class StatusByImport(RealHerdrTask):
    """hp status reads each folder's tasks from the real list store."""

    def setUp(self):
        super().setUp()
        self.put_projects("star")
        self.folders = {}
        for space, name in ((fixtures.SITE, "site"), (fixtures.INFRA, "infra"), (fixtures.AMBER, "amber")):
            self.folders[space] = os.path.join(self._tmp.name, "work", name)
            os.makedirs(self.folders[space])
        app = fixtures.ref("herdr-app-ls.json")
        for space in app["spaces"]:
            if space["id"] in self.folders:
                space["folder"] = self.folders[space["id"]]
        for assistant in self.assistants:      # the directory names folders too: none outside the throwaway one
            if assistant.get("space") in self.folders:
                assistant["folder"] = os.path.join(self._tmp.name, "directory", os.path.basename(self.folders[assistant["space"]]))
                os.makedirs(assistant["folder"], exist_ok=True)        # its Assistant's folder, with no list of its own
        reachmap.write(self.store, self.assistants, at=int(time.time() * 1000) + 10 * 24 * 3600 * 1000)
        self.scenario(data={"herdr_app_ls": app})
        self.add_tasks(fixtures.SITE, [("needs", "Needs a go"), ("working", "Busy"), ("working", "Busy too")])
        self.add_tasks(fixtures.INFRA, [("working", "Deploy")])

    def add_tasks(self, space, states):
        from herdr_task.store import Store, locate
        with Store(locate(self.folders[space]), write=True) as s:
            for state, title in states:
                s.new(title)["state"] = state
            s.dirty = True

    def list_path(self, space):
        from herdr_task.store import store_path
        return store_path(os.path.realpath(self.folders[space]))[1]

    def test_the_counts_come_from_the_task_store_and_no_herdr_task_is_run(self):      # T-IMP-07
        done = self.hp("status")
        self.assertEqual(done.returncode, 0, done.stderr)
        self.assertRegex(done.stdout, r"site\s+needs-you 1, ready 0, working 2, failed 0")
        self.assertRegex(done.stdout, r"infra\s+needs-you 0, ready 0, working 1, failed 0")
        self.assertRegex(done.stdout, r"Amber\s+needs-you 0, ready 0, working 0, failed 0")        # a folder with no list: no tasks
        self.assert_no_herdr_task_was_run()

    def test_a_broken_list_is_unknown_for_that_folder_only(self):      # T-IMP-08
        with open(self.list_path(fixtures.SITE), "w") as f:
            f.write("{half")
        done = self.hp("status")
        self.assertEqual(done.returncode, 0, done.stderr)
        self.assertRegex(done.stdout, r"site\s+unknown \(not answered\)")
        self.assertRegex(done.stdout, r"infra\s+needs-you 0, ready 0, working 1")

    def test_a_store_that_does_not_answer_is_unknown_timed_out_and_the_command_ends(self):      # T-IMP-09; a subprocess could be killed at its limit, an import cannot
        path = self.list_path(fixtures.SITE)
        os.remove(path)
        os.mkfifo(path)                       # opening it waits for a writer that never comes
        self.addCleanup(lambda: os.close(os.open(path, os.O_RDWR)))     # ends the reader that is still waiting
        done = self.hp("status", HP_TIMEOUT="1", HP_MACHINE=fixtures.MACHINE)      # a read with no limit would never return
        self.assertEqual(done.returncode, 0, done.stderr)
        # herdr_task reads every list of the store to know which prefixes are taken, so one list that never opens holds every folder's answer
        for name in ("Amber", "site", "infra"):
            self.assertRegex(done.stdout, name + r"\s+unknown \(timed out\)")


class DoctorByImport(RealHerdrTask):
    """hp doctor asks the Assistants directory of the real machines.directory (the reach map in the store) and nothing else of herdr-task."""

    def test_names_are_checked_against_the_directory_of_the_map(self):      # T-IMP-10
        self.put_projects("star")
        done = self.hp("doctor", "--json")
        rows = {c["code"]: c for c in json.loads(done.stdout)}
        self.assertEqual(rows["DOC-NAMES"]["level"], "OK", rows["DOC-NAMES"])
        self.assert_no_herdr_task_was_run()


if __name__ == "__main__":
    unittest.main()
