"""SF-143: a line for an agent on another machine is handed, with an id, to that machine's own herdr-task (far.py). Both ends here,
each with its own files; what a stop at any outside call does is test_hang_points.OtherMachine's."""
import home_guard  # noqa: F401  (first: every test on a throwaway home, never the real one)
import contextlib
import io
import json
import os
import re
import shlex
import shutil
import subprocess
import sys
import tempfile
import unittest
from unittest import mock

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "mods", "tasks", "bin"))
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

import herdr_task.cli as cli
from herdr_task import base, far, news, overload, sent
import test_hang_points as hang

done = lambda code=0, out="", err="": subprocess.CompletedProcess([], code, out, err)
LINK_DOWN = done(5, '{"error": {"kind": "unavailable", "message": "vm is unreachable: cannot reach vm"}}')
OLD = done(2, "", "herdr-task: error: argument cmd: invalid choice: '_take' (choose from 'add')")


class Sender(unittest.TestCase):
    """This machine's side: that one's answers are given."""

    def setUp(self):
        self.tmp = os.path.realpath(tempfile.mkdtemp())
        self.addCleanup(shutil.rmtree, self.tmp, True)
        self.asked, self.answers, self.clock, self.alerts = [], [], [1800000000000], []
        self.typed_here, self.busy_here = [], False
        self.terminals = {"t1": {"state": "live", "labels": {"herdr.role": "coordinator"}}}
        now = lambda: self.clock[0]

        def run(argv, **kw):
            self.asked.append(json.loads(argv[-1] if argv[-1].startswith("{") else shlex.split(argv[-1])[-1]))  # (ssh: one line)
            self.argv = argv
            a = self.answers.pop(0) if self.answers else "typed"
            if isinstance(a, str):
                a = {"is": a}
            if isinstance(a, BaseException):
                raise a
            return done(0, "a login's greeting\n" + json.dumps({"id": self.asked[-1]["id"], **a})) if isinstance(a, dict) else a
        for p in (mock.patch.dict(os.environ, HC_TERMINAL_ID="t1", HERDR_TASK_REMOTE_BIN=""), mock.patch.object(far, "run", run),
                  mock.patch.object(far, "now", now), mock.patch.object(sent, "now", now), mock.patch.object(news, "now", now),
                  mock.patch.object(news, "news_send", self.news_send), mock.patch.object(overload, "now", now), mock.patch.object(overload, "name", lambda: "here"),
                  mock.patch.object(base, "hc_json", lambda verb, *a: {"state": "live", "labels": {"herdr.alert": self.label}}),
                  mock.patch.object(base, "run", self.set_label), mock.patch.object(base, "_hung", {}), mock.patch.object(far, "core_answers", lambda: True),
                  mock.patch.object(far, "hc_json", lambda verb, *a: {"core": {"id": "corea"}} if verb == "server" else self.terminals.get(a[0])),
                  mock.patch.object(sent, "STORE", self.tmp), mock.patch.object(sent, "UNSURE", os.path.join(self.tmp, "unsure.json")),
                  mock.patch.object(news, "STORE", self.tmp), mock.patch.object(news, "HELD", os.path.join(self.tmp, "held.json"))):
            p.start()
            self.addCleanup(p.stop)

    label = ""  # the scheduler's herdr.alert

    def set_label(self, argv, **k):
        self.label = argv[-1].split("=", 1)[1]
        return done()

    def round(self):
        self.clock[0] += 61000
        base._hung.clear()
        report, was = {}, self.label
        far.hand_on(report)
        if self.label != was:
            a = json.loads(self.label)
            self.alerts.append((a["title"], a["body"]))
        return report

    def listed(self, as_json=True):
        """What `herdr-task undelivered` prints."""
        with contextlib.redirect_stdout(io.StringIO()) as out, mock.patch.object(sys, "argv", ["herdr-task", "undelivered", *["--json"] * as_json]):
            cli.main()
        return json.loads(out.getvalue())["undelivered"] if as_json else out.getvalue()

    def told(self):
        """What the agent that sent it was told."""
        return self.typed_here

    def news_send(self, address, text, *a, **k):
        if self.busy_here:
            return False
        self.typed_here.append(text)
        return True

    def test_said_only_when_that_machine_confirms_it(self):
        self.answers = [base.TimedOut("no answer"), LINK_DOWN, {"is": "waiting", "why": "the person is writing to it"}, "typed"]
        self.assertEqual(far.hand("vm/t3", "hello"), "held")
        self.assertEqual(far.why("vm/t3"), "vm didn't answer in 40 s")
        self.round()
        self.assertEqual(far.why("vm/t3"), "vm can't be reached now")
        self.round()
        self.assertEqual(news.held_words("vm/t3"), "the person is writing to it; it goes by itself once it can")
        self.assertEqual(self.round(), {"held": [{"to": "vm/t3", "messages": 1}]})
        self.assertEqual(self.round(), {})
        self.assertEqual({(x["id"], x["to"], x["text"], x["how"]) for x in self.asked}, {(self.asked[0]["id"], "t3", "hello", "send")})
        self.assertEqual((len(self.asked), far._out()), (4, []))

    def test_it_is_written_down_before_anything_leaves(self):
        seen = []
        real = far._hand_over
        with mock.patch.object(far, "_hand_over", lambda x: seen.append([y["id"] for y in sent.open_sends()]) or real(x)):
            self.assertEqual(far.hand("vm/t3", "hello"), "sent")
        self.assertEqual(seen, [[self.asked[0]["id"]]])

    def test_nothing_leaves_that_could_not_be_written_down(self):
        with mock.patch.object(sent, "write_down", lambda *a: False), self.assertRaisesRegex(base.Fail, "wasn't sent"):
            far.hand("vm/t3", "hello")
        self.assertEqual(self.asked, [])

    def test_the_lines_for_one_agent_keep_their_order(self):
        self.answers = [LINK_DOWN]
        self.assertEqual([far.hand("vm/t3", "one"), far.hand("vm/t4", "other")], ["held", "sent"])
        self.answers = [LINK_DOWN]
        self.assertEqual(far.hand("vm/t3", "two"), "held")
        self.round()
        self.assertEqual([x["text"] for x in self.asked], ["one", "other", "one", "one", "two"])

    def test_a_machine_that_does_not_answer_is_asked_once_a_round(self):
        for text, to in (("one", "vm/t3"), ("two", "vm/t4"), ("three", "vm2/t1")):
            far.hand(to, text, later=True)
        self.answers = [base.TimedOut("no answer")]
        self.round()
        self.assertEqual([x["text"] for x in self.asked], ["one", "three"])

    def test_a_frozen_core_here_is_waited_for_once(self):
        for m in ("vm", "vm2", "vm3"):
            far.hand(m + "/t3", "one", later=True)
        self.answers = [base.TimedOut("no answer")]
        with mock.patch.object(far, "core_answers", lambda: False):
            self.round()
        self.assertEqual((len(self.asked), len(far._out())), (1, 3))

    def test_a_silent_machine_is_asked_less_and_less_often(self):
        """Each try keeps a round, or the person's command, waiting for 45 s."""
        self.answers = [base.TimedOut("no answer")] * 60
        far.hand("vm/t3", "one")
        self.assertEqual((far.hand("vm/t4", "two"), far.why("vm/t4"), len(self.asked)), ("held", "vm didn't answer in 40 s", 1))
        for n in range(60):
            self.round()
        self.assertTrue(12 <= len(self.asked) <= 20, len(self.asked))
        self.answers = []
        for n in range(5):
            self.round()
        self.assertEqual(far._out(), [])

    def test_an_agent_that_has_ended(self):
        self.answers = ["gone"]
        self.assertIsNone(far.hand("vm/t3", "hello"))
        self.assertEqual((far._out(), self.told()), ([], []))  # its sender hears it from the command
        self.answers = [LINK_DOWN, "gone"]
        far.hand("vm/t3", "<b>hello</b> there")
        self.assertEqual(self.round(), {"undelivered": [{"to": "vm/t3", "why": "was not delivered: that agent has ended"}]})
        self.assertEqual(self.told(), ['<herdr-news event="undelivered">Your message to vm/t3 was not delivered: that agent has ended. '
                                       "It began: hello there (all of it: herdr-task undelivered)</herdr-news>"])
        self.assertEqual(far._out(), [])

    def test_given_up_after_six_hours_and_its_sender_told(self):
        self.answers = [{"is": "waiting", "why": "the person is writing to it"}] * 2
        far.hand("vm/t3", "hello")
        self.clock[0] += far.KEEP_MS
        self.round()
        self.assertEqual((len(self.asked), far._out()), (2, []))
        self.assertIn("was not delivered: the person is writing to it, for 6 hours. It began: hello", self.told()[0])
        self.assertGreater(far.REMEMBER_MS, 4 * far.KEEP_MS)  # no id is forgotten there while someone may still hand it over

    def test_the_last_try_after_six_hours(self):
        """This machine slept: the line was typed long ago, or may have been. Never "not delivered", for its sender to say it again."""
        self.answers = [LINK_DOWN]
        far.hand("vm/t3", "one")
        self.clock[0] += far.KEEP_MS
        self.assertEqual(self.round(), {"held": [{"to": "vm/t3", "messages": 1}]})
        self.assertEqual((far._out(), self.told()), ([], []))
        self.answers = [LINK_DOWN] * 2
        far.hand("vm/t3", "two")
        self.clock[0] += far.KEEP_MS
        self.round()
        self.assertIn("Your message to vm/t3 may not have arrived: vm can't be reached now, for 6 hours. It began: two", self.told()[0])

    def test_a_sender_that_hc_cannot_name_now_is_told_later(self):
        self.answers = [LINK_DOWN] * 3
        far.hand("vm/t3", "hello")
        self.clock[0] += far.KEEP_MS
        with mock.patch.object(far, "hc_json", mock.Mock(side_effect=base.TimedOut("no answer"))):
            self.round()
        self.assertEqual((len(far._lost()), self.told()), (1, []))
        self.round()
        self.round()
        self.assertEqual((len(far._lost()), len(self.told())), (1, 1))

    def test_with_no_agent_to_tell_the_person_is(self):
        """Sent by a pass, from a window, or by a reviewer that ended after its findings: never dropped without a word."""
        for k in (None, {"state": "exited", "labels": {"herdr.task": "a#1"}}, {"state": "live", "labels": {}}):
            self.terminals["t1"] = k
            self.answers = [LINK_DOWN, "gone"]
            far.hand("vm/t3", "hello")
            self.round()
        self.assertEqual((far._out(), self.told()), ([], []))
        self.assertEqual(self.alerts, [("Not delivered", "1 message may not have reached another machine: herdr-task undelivered"),
                                       ("Not delivered", "2 messages may not have reached other machines: herdr-task undelivered"),
                                       ("Not delivered", "3 messages may not have reached other machines: herdr-task undelivered")])

    def test_the_alert_fits_a_phone_whatever_was_lost(self):
        with open(os.path.join(ROOT, "web", "shared", "alerts.ts")) as f:
            shown = int(re.search(r"WATCH_BODY = (\d+)", f.read()).group(1))  # service/push.ts cuts each alert's body to this
        self.terminals.clear()
        for n in range(120):
            far.hand("vm/t3", f"message {n} " + "with many words " * 20, later=True)
        self.answers = ["gone"] * 120
        self.round()
        (_, body), = self.alerts
        self.assertTrue(body.startswith("120 messages ") and body.endswith("herdr-task undelivered"))
        self.assertLessEqual(len(body), shown)
        self.assertEqual(len(far._lost()), 120)

    def test_telling_drops_nothing(self):
        """The agent that sent it, the person, the list itself: the line stays, word for word, and nobody is told twice."""
        text = "<b>first</b> line\nsecond " + "long " * 200
        for sender in ({"state": "live", "labels": {"herdr.task": "a#1"}}, None):
            self.terminals["t1"] = sender
            self.answers = [LINK_DOWN, "gone"]
            far.hand("vm/t3", text)
            for _ in range(3):
                self.round()
        self.assertEqual((len(self.told()), len(self.alerts)), (1, 1))
        for _ in range(2):
            self.assertEqual([(x["to"], x["text"], x["why"]) for x in self.listed()], [("vm/t3", text, "was not delivered: that agent has ended")] * 2)
        with mock.patch.object(sent, "core_since", lambda: 0):
            sent.settle()
        sent.done()
        self.assertEqual((len(self.listed()), len(self.asked)), (2, 4))

    def test_the_person_is_reminded_once_a_day_until_somebody_looked(self):
        """No window open, no phone, or another alert in its place a moment later: the first one may never have been seen."""
        self.terminals.clear()
        self.answers = [LINK_DOWN, "gone"]
        far.hand("vm/t3", "hello")
        for _ in range(3):
            self.round()
        self.assertEqual(len(self.alerts), 1)
        self.clock[0] += far.ALERT_AGAIN_MS
        self.round()
        self.round()
        self.assertEqual(len(self.alerts), 2)
        self.assertEqual(len(self.listed()), 1)
        self.assertEqual(self.label, "")  # the alert is over
        self.clock[0] += far.ALERT_AGAIN_MS
        self.round()
        self.assertEqual((len(self.alerts), len(self.listed())), (2, 1))

    def test_an_alert_that_could_not_be_set_comes_the_next_round(self):
        self.terminals.clear()
        self.answers = [LINK_DOWN, {"is": "typed", "doubt": True}, "gone"]
        far.hand("vm/t3", "hello")
        far.hand("vm/t4", "other")
        with mock.patch.object(overload, "alert_person", lambda *a: False):
            self.assertNotIn("undelivered", self.round())
        self.assertEqual(len(self.round()["undelivered"]), 2)
        self.assertEqual((len(self.alerts), len(self.listed()), len(self.asked)), (1, 2, 3))

    def test_listed_for_seven_days_and_never_dropped_while_still_tried(self):
        self.answers = [LINK_DOWN]
        far.hand("vm/t3", "old")
        self.clock[0] += far.KEEP_LOST_MS + far.KEEP_MS  # this machine slept: far older than the list keeps, and not tried since
        self.assertEqual((self.listed(), [x["text"] for x in far._out()]), ([], ["old"]))
        self.answers = [LINK_DOWN]
        self.round()
        gone_at = self.clock[0]
        self.assertEqual([x["text"] for x in self.listed()], ["old"])  # counted from when it was given up, not written
        far.hand("vm/t4", "still tried", later=True)
        self.clock[0] = gone_at + far.KEEP_LOST_MS
        self.assertEqual(len(self.listed()), 1)
        self.clock[0] += 1
        self.assertEqual((self.listed(), [x["text"] for x in sent.open_sends()]), ([], ["still tried"]))

    def test_the_list_in_words(self):
        self.assertEqual(self.listed(as_json=False), "Nothing undelivered to another machine in the last 7 days.\n")
        self.answers = [LINK_DOWN, "gone"]
        far.hand("vm/t3", "first line\nsecond\x1b[2J line")
        self.round()
        said = self.listed(as_json=False)
        self.assertRegex(said, r"(?m)^1 message not delivered to another machine, or maybe not \(kept 7 days\):$")
        self.assertRegex(said, r"(?m)^To vm/t3, from t1, 20\d\d-\d\d-\d\d \d\d:\d\d: was not delivered: that agent has ended$")
        self.assertIn("\n  first line\n  second[2J line\n", said)

    def test_only_the_person_may_read_the_words(self):
        old = os.umask(0o022)
        self.addCleanup(os.umask, old)
        far.hand("vm/t3", "a private word", later=True)
        news.hold("t2", "another")
        for name in ("unsure.json", "held.json"):
            self.assertEqual(os.stat(os.path.join(self.tmp, name)).st_mode & 0o777, 0o600, name)

    def test_an_agent_that_cannot_hear_it_now_hears_it_later_or_the_person_does(self):
        self.busy_here = True
        self.answers = [LINK_DOWN, "gone"]
        far.hand("vm/t3", "one")
        self.round()
        self.assertEqual((self.told(), self.alerts, len(self.listed())), ([], [], 1))  # (looked at by another: it is still to hear)
        self.busy_here, self.terminals["t1"]["status"] = False, "blocked"
        self.round()
        self.assertEqual(self.told(), [])
        self.terminals["t1"]["state"] = "exited"
        self.round()
        self.assertEqual((self.told(), len(self.alerts), len(self.listed())), ([], 1, 1))

    def test_ended_after_it_may_have_been_typed(self):
        self.answers = [LINK_DOWN, {"is": "gone", "open": True}]
        far.hand("vm/t3", "hello")
        self.round()
        self.assertIn("may not have arrived: that agent has ended", self.told()[0])

    def test_a_guess_there_is_told_too(self):
        self.answers = [{"is": "typed", "doubt": True}]
        self.assertEqual(far.hand("vm/t3", "hello"), "sent")
        self.round()
        self.assertIn("may not have arrived", self.told()[0])
        self.assertEqual(len(self.asked), 1)

    def test_taken_back(self):
        """pause.py: a stop is not said once it is over; one the agent never heard for certain needs no "go on"."""
        for answer, back in ((LINK_DOWN, False), ({"is": "waiting", "open": True}, False), ({"is": "waiting"}, True), (OLD, True)):
            self.answers = [answer]
            with mock.patch.object(cli, "install_on", return_value=False):
                far.hand("vm/t3", "stop")
            self.assertEqual(news.drop_held("vm/t3", "stop"), back)
            self.assertEqual(far._out(), [])
        self.answers = [LINK_DOWN, OLD]  # the first try may have typed it, whatever the second one says
        far.hand("vm/t3", "stop")
        with mock.patch.object(cli, "install_on", return_value=False):
            self.round()
        self.assertFalse(news.drop_held("vm/t3", "stop"))

    def test_the_words_of_a_killed_process_are_not_written_down_twice(self):
        """Killed after it handed them over and before it saved that it said them: the next one is about to say them again."""
        for answer in (LINK_DOWN, "typed"):
            self.asked.clear()
            self.answers = [answer]
            far.hand("vm/t3", "hello")
            with sent.notes() as items:
                for x in items:
                    x.update(by="another", pid=1 << 22)
            far.hand("vm/t3", "hello")
            sent.done()
            self.assertEqual(len({x["id"] for x in self.asked}), 1)
            self.assertEqual(sent.open_sends(), [])

    def test_the_same_words_said_again_on_purpose(self):
        self.answers = [LINK_DOWN]
        far.hand("vm/t3", "go on")
        sent.done()
        far.hand("vm/t3", "go on")
        self.assertEqual(len({x["id"] for x in self.asked}), 2)

    def test_lines_an_older_version_held(self):
        with open(news.HELD, "w") as f:
            json.dump({"vm/t3": [{"text": x, "how": "news", "at": self.clock[0]} for x in ("one", "two")]}, f)
        with mock.patch.object(news, "held_messages", mock.Mock(side_effect=news.held_messages)):
            far.adopt("vm/t3", [{"text": "one", "how": "news", "at": self.clock[0]}])  # a round that was killed here
            news.held_pass({})
        self.assertEqual([(x["text"], x["how"]) for x in self.asked], [("one", "news"), ("two", "news")])
        self.assertEqual(sent.open_sends(), [])

    def test_whose_message_it_is(self):
        far.hand("vm/t3", "hello")
        far.hand("vm/t3", "news", "news")
        self.assertEqual([x.get("from") for x in self.asked], [{"core": "corea", "terminal": "t1"}, None])

    def test_by_way_of_another_machine(self):
        far.hand("laptop>vm/t3", "hello", "news", hows=["herdr-core", "ssh"])
        self.assertEqual(self.argv[:7], ["hc", "exec", "--on", "laptop", "--timeout", "40", "--"])
        self.assertEqual(self.argv[7:13], ["ssh", "-o", "BatchMode=yes", "-o", "ConnectTimeout=5", "vm"])

    def test_labels_are_for_agents_here(self):
        with self.assertRaises(ValueError):
            sent.send("vm/t3", "hello", labels={"a": "b"})

    # ---- an old version there ------------------------------------------------------------------------------------------

    def test_an_old_version_there_gets_this_one_and_the_line(self):
        for old in (OLD, done(127, "", "sh: herdr-task: not found")):
            self.asked.clear()
            self.answers = [old]
            with mock.patch.object(cli, "install_on", return_value=True) as install:
                self.assertEqual(far.hand("vm/t3", "hello"), "sent")
            install.assert_called_once_with("vm")
            self.assertEqual(len({x["id"] for x in self.asked}), 1)

    def test_where_no_copy_may_go_the_line_waits_and_says_why(self):
        for install in (mock.Mock(return_value=False), mock.Mock(side_effect=base.Fail("copies wait"))):
            self.answers = [OLD]
            with mock.patch.object(cli, "install_on", install):
                self.assertEqual(far.hand("vm/t3", "hello"), "held")
            self.assertEqual(far.why("vm/t3"), "Skepr on vm is too old to take messages: update it there")
            self.assertEqual(self.round(), {"held": [{"to": "vm/t3", "messages": 1}]})

    def test_a_machine_behind_another_is_never_written_to(self):
        self.answers = [OLD]
        with mock.patch.object(cli, "install_on") as install:
            self.assertEqual(far.hand("laptop>vm/t3", "hello", "news"), "held")
        install.assert_not_called()

    def test_a_herdr_task_there_that_breaks(self):
        self.answers = [done(1, "", "Traceback\nOSError: disk full")]
        self.assertEqual(far.hand("vm/t3", "hello"), "held")
        self.assertEqual(far.why("vm/t3"), "herdr-task on vm didn't take it: OSError: disk full")

    # ---- the commands --------------------------------------------------------------------------------------------------

    def tell(self, **row):
        import argparse
        import contextlib
        import io
        from herdr_task import machines
        rows = [{"target": "vm/t3", "route": "vm", "how": ["herdr-core"], "address": "t3", "space": "sp1", "space_name": "shop", **row}]
        out = io.StringIO()
        with mock.patch.object(machines, "directory", lambda refresh=False: ({"graph": {}}, rows)), contextlib.redirect_stdout(out), \
                mock.patch.object(machines, "sandbox_blocks_hc", lambda: None), mock.patch.object(machines, "addon_off", lambda *a: False):
            machines.cmd_tell(argparse.Namespace(target="vm/t3", text="hello", json=False))
        return out.getvalue().strip()

    def test_tell_assistant(self):
        self.assertRegex(self.tell(), r"^Delivered to vm/t3 \(shop\)")
        self.assertRegex(self.asked[0]["text"], "^<herdr-assistant .*>hello</herdr-assistant>$")
        self.assertEqual(self.asked[0]["how"], "news")
        self.answers = [LINK_DOWN]
        self.assertRegex(self.tell(), r"^Not delivered yet, held for vm/t3 \(shop\): vm can't be reached now; it goes by itself once it can")
        self.answers = ["typed", "gone"]
        with self.assertRaisesRegex(base.Fail, "Not delivered to vm/t3: .*that agent has ended"):
            self.tell()

    def test_tell_assistant_past_its_own_limit(self):
        """It is written down and goes: called "not delivered", its sender would say it again."""
        import threading
        gate = threading.Event()
        with mock.patch.object(far, "_hand_over", lambda x: (gate.wait(20), {"is": "typed"})[1]), mock.patch.dict(os.environ, HERDR_TASK_TELL_WAIT="1"):
            self.assertRegex(self.tell(), "^Not delivered yet, held for vm/t3: .*don't send it again")
            gate.set()
            for t in threading.enumerate():
                if t is not threading.current_thread() and t.daemon:
                    t.join(5)

    def test_an_artifacts_words_within_the_windows_limit(self):
        """It stops a command after 30 s, and the person would write their note again."""
        import contextlib
        import io
        import threading
        gate, out = threading.Event(), io.StringIO()
        self.assertLess(cli.SAY_WAIT, 25)
        with mock.patch.object(far, "_hand_over", lambda x: (gate.wait(20), {"is": "typed"})[1]), mock.patch.object(cli, "SAY_WAIT", 0.5), \
                mock.patch.object(sys, "argv", ["herdr-task", "_say", "vm/t3", "hello"]), contextlib.redirect_stdout(out):
            self.assertEqual(cli.main(), 0)
            gate.set()
            for t in threading.enumerate():
                if t is not threading.current_thread() and t.daemon:
                    t.join(5)
        self.assertEqual(out.getvalue().strip(), "no answer from there yet; it goes by itself once it can")

    def test_an_artifacts_words(self):
        """herdr-artifact: a custom artifact's reply and a Mark up note."""
        import contextlib
        import io
        for answer, code, words in (("typed", 0, ""), (LINK_DOWN, 0, "vm can't be reached now; it goes by itself once it can"), ("gone", 1, "")):
            self.answers, out = [answer], io.StringIO()
            with mock.patch.object(sys, "argv", ["herdr-task", "_say", "vm/t3", f"hello {code} {words}"]), \
                    contextlib.redirect_stdout(out):
                self.assertEqual(cli.main(), code)
            self.assertEqual(out.getvalue().strip(), words)
            self.round()


class Receiver(hang.Base):
    """That machine's side, each handing over a process of its own (hang_world.py's core)."""

    ID = "0123456789abcdef01234567"

    def setUp(self):
        self.c = hang.Case(tempfile.mkdtemp(dir=self.top), self.repo)
        self.c.write(self.c.settings, {})
        self.c.other_machine()
        self.log = os.path.join(self.c.tmp, "t3.jsonl")
        with open(self.log, "w") as f:
            f.write('{"timestamp": "2020-01-01T00:00:00Z", "content": "long ago"}\n')
        self.c.vm.add("t3", {"herdr.resume": json.dumps({"log": self.log})}, log=self.log)

    def take(self, text="hello from there", id=None, **more):
        code, out = self.c.receive({"v": 1, "id": id or self.ID, "to": "t3", "text": text, "how": "news", **more})
        try:
            a = json.loads(out.strip().split("\n")[-1])
        except ValueError:
            return code, out
        self.assertEqual((code, a.pop("id")), (0, id or self.ID))
        return a

    def typed(self):
        return [text for _, text in self.c.vm.load()["sends"]]

    def later(self, ms, **more):
        d = self.c.vm.load()
        self.c.vm.change(clock=d["clock"] + ms / 1000, round=d["round"] + 1, **more)

    def stop(self, how):
        """The next hc send stops so."""
        self.c.vm.change(stop=None)
        n = self.c.vm.load()["n"]
        self.c.vm.change(stop={"at": n + 2, "how": how})  # (its hc get first)

    def test_an_id_it_knows_is_never_typed_again(self):
        self.assertEqual([self.take(), self.take()], [{"is": "typed"}] * 2)
        self.assertEqual(self.typed(), ["hello from there"])
        self.take(id="f" * 24)
        self.assertEqual(self.typed(), ["hello from there"] * 2)  # the same words said again on purpose

    def test_the_same_id_handed_over_by_many_at_once(self):
        got = hang.side_by_side(lambda _: self.take(), [None] * 8, hands=8)
        self.assertEqual(self.typed(), ["hello from there"])
        self.assertIn({"is": "typed"}, got)
        self.assertLessEqual({x["is"] for x in got}, {"typed", "waiting"})

    def test_ids_are_forgotten_by_age(self):
        other = lambda n: self.take(f"other {n}", id=f"{n:024x}")
        self.take()
        self.later(far.KEEP_MS)
        other(1)
        self.assertEqual(self.take(), {"is": "typed"})
        self.assertEqual(self.typed().count("hello from there"), 1)
        self.later(far.REMEMBER_MS + 1000)
        other(2)
        self.assertEqual(os.listdir(os.path.join(self.c.vm_tasks, ".taken")), [f"{2:024x}"])

    def test_killed_between_noting_it_and_typing_it(self):
        self.stop("killed before")
        self.assertEqual(self.take(), (9, ""))
        self.assertEqual(self.take(), {"is": "waiting", "why": "herdr-core there hasn't answered yet", "open": True})
        self.later(far.GRACE_MS)
        self.assertEqual(self.take(), {"is": "typed"})
        self.assertEqual(self.typed(), ["hello from there"])

    def test_killed_after_it_was_typed(self):
        self.stop("killed after")
        self.assertEqual(self.take(), (9, ""))
        self.later(far.GRACE_MS)
        self.assertEqual(self.take(), {"is": "typed"})
        self.assertEqual(self.typed(), ["hello from there"])

    def test_typed_while_hc_still_waited(self):
        """The core typed it, was slow to say so and then restarted: its log has the line from before hc was given up."""
        self.take(id="a" * 24)
        path = os.path.join(self.c.vm_tasks, ".taken", self.ID)
        at = self.c.vm.load()["clock"] * 1000
        with open(path, "w") as f:
            f.write("".join("\n" + json.dumps({"state": s, "at": t, "to": "t3"}) for s, t in (("typing", at - 1000), ("asked", at + 25000))))
        self.later(60000)
        self.c.vm.change(started=self.c.vm.load()["clock"] - 10)
        self.assertEqual(self.take(), {"is": "typed"})
        self.assertEqual(self.typed(), ["hello from there"])

    def test_killed_and_nothing_there_can_say(self):
        """The one instant left: neither its log nor its screen. It is not typed again, and the sender hears that it may be missing."""
        self.c.vm.add("t3")
        for how, typed in (("killed before", 0), ("killed after", 1)):
            id = how[-1] == "r" and "a" * 24 or "b" * 24
            self.stop(how)
            self.take(id=id)
            self.later(sent.SCREEN_MS + 1000)
            self.c.vm.add("t3")
            self.assertEqual([self.take(id=id), self.take(id=id)], [{"is": "typed", "doubt": True}] * 2)
            self.assertEqual(len(self.typed()), typed)

    def test_a_line_the_person_is_writing_over(self):
        d = self.c.vm.load()
        d["terminals"]["t3"]["labels"]["herdr.typing"] = str(int(d["clock"] * 1000))
        self.c.vm.save(d)
        self.assertEqual(self.take(), {"is": "waiting", "why": "the person is writing to it"})
        d["terminals"]["t3"].update(labels={}, status="blocked")
        self.c.vm.save(d)
        self.assertEqual(self.take(), {"is": "waiting", "why": "it waits on a question or a permission"})
        d["terminals"]["t3"]["status"] = "idle"
        self.c.vm.save(d)
        self.assertEqual((self.take(), self.typed()), ({"is": "typed"}, ["hello from there"]))

    def test_an_agent_that_has_ended(self):
        d = self.c.vm.load()
        d["terminals"]["t3"]["state"] = "exited"
        self.c.vm.save(d)
        self.assertEqual(self.take(), {"is": "gone"})
        with open(os.path.join(self.c.vm_tasks, ".taken", "a" * 24), "w") as f:
            f.write(json.dumps({"state": "typing", "at": d["clock"] * 1000}))
        self.assertEqual(self.take(id="a" * 24), {"is": "gone", "open": True})
        d["terminals"].clear()
        self.c.vm.save(d)
        self.assertEqual((self.take(), self.typed()), ({"is": "gone"}, []))

    def test_nothing_is_typed_that_cannot_be_noted(self):
        with open(os.path.join(self.c.vm_tasks, ".taken"), "w"):
            pass
        self.assertEqual(self.take()["is"], "waiting")
        self.assertEqual(self.typed(), [])

    def test_an_agents_words_come_marked_as_its_own(self):
        """As hc marks a message sent over the link: never like the person's. News is nobody's."""
        self.take(how="send", **{"from": {"core": "corea", "terminal": "t1"}})
        self.take(how="send", id="a" * 24, **{"from": {"core": "corex", "terminal": "t1"}})
        self.take(id="b" * 24, **{"from": {"core": "corea", "terminal": "t1"}})
        self.assertEqual(self.c.vm.load()["callers"], ["laptop/t1", "corex/t1", None])

    def test_what_is_no_line_is_refused(self):
        for more in ({"to": "vm2/t3"}, {"to": "--all"}, {"id": "../../x"}, {"text": ""}):
            code, out = self.c.receive({"v": 1, "id": self.ID, "to": "t3", "text": "x", "how": "news", **more})
            self.assertEqual(code, 1, out)
        self.assertEqual(self.typed(), [])


if __name__ == "__main__":
    unittest.main()
