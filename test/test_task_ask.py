"""SF-61: herdr-task ask, the card a reply, question or review row opens, and what answers it. A real throwaway
store and git folder, herdr-task run as a process with a fake hc (test_herdr_task.AnswerAndReply's); the agent's
session log is a real JSONL as Claude Code and Codex write it."""
import home_guard  # noqa: F401  (first: every test on a throwaway home, never the real one)
import json
import os
import subprocess
import sys
import tempfile
import time
import unittest
from unittest import mock

import test_herdr_task as th

sys.path.insert(0, th.BIN)

NOW = int(time.time() * 1000)


def stamp(ms):
    return time.strftime("%Y-%m-%dT%H:%M:%S", time.gmtime(ms / 1000)) + f".{ms % 1000:03d}Z"


def said(text, at=NOW - 60_000):
    return {"type": "assistant", "timestamp": stamp(at), "message": {"content": [{"type": "text", "text": text}]}}


def thought(text, at=NOW - 60_000):
    return {"type": "assistant", "timestamp": stamp(at), "thinkingDisplay": "updates",
            "message": {"content": [{"type": "thinking", "thinking": text, "signature": "x"}]}}


def bash(command, at=NOW - 30_000):
    return {"type": "assistant", "timestamp": stamp(at), "message": {"content": [
        {"type": "tool_use", "name": "Bash", "id": "1", "input": {"command": command}}]}}


def person(text, at, **more):
    return {"type": "user", "timestamp": stamp(at), "message": {"content": text}, **more}


class Base(unittest.TestCase):
    setUp_base, agent, run_task, calls = th.AnswerAndReply.setUp, th.AnswerAndReply.agent, th.AnswerAndReply.run_task, th.AnswerAndReply.calls
    ask_card, clear = th.AnswerAndReply.ask, th.AnswerAndReply.clear

    def setUp(self):
        self.setUp_base()
        # hc ls lists only the task's terminals, as the label filter does: the Assistant (t9) is only looked up
        with open(os.path.join(self.tmp, "bin", "hc"), "w") as f:
            f.write(th.FAKE_HC.replace("/usr/bin/env python3", sys.executable).replace(
                '"terminals": terminals if "--label" in a else []',
                '"terminals": [t for t in terminals if "herdr.task=" + str((t.get("labels") or {}).get("herdr.task")) in a]'))
        self.log = os.path.join(self.tmp, "session.jsonl")
        self.path = os.path.join(self.store, os.path.realpath(self.folder).strip("/").replace("/", "-") + ".json")
        self.put(agents=[{"address": "t1", "at": 1, "log": self.log}], space="sp1")
        self.live(status="idle")

    def live(self, status="idle", status_ms=None):
        with open(os.path.join(self.tmp, "terminals.json"), "w") as f:
            json.dump([{"address": "t1", "state": "live", "parent": "t9", "status": {"state": status}, **({"status_ms": status_ms} if status_ms else {}), "agent": "claude",
                        "foreground": {"name": "claude"}, "labels": {"herdr.role": "worker", "herdr.task": self.key()}},
                       {"address": "t9", "state": "live", "name": "boss", "status": {"state": "idle"}, "labels": {}}], f)

    def key(self):
        return os.path.basename(self.path)[:-5] + "#1" if hasattr(self, "path") else ""

    def put(self, **more):
        with open(self.path) as f:
            d = json.load(f)
        d["tasks"][0].update(more)
        with open(self.path, "w") as f:
            json.dump(d, f)

    def stored(self):
        with open(self.path) as f:
            return json.load(f)["tasks"][0]

    def write(self, *lines):
        with open(self.log, "w") as f:
            f.write("".join(json.dumps(x) + "\n" for x in lines))

    def show(self):
        r = self.run_task("show", "1", "--json")
        self.assertEqual(r.returncode, 0, r.stderr)
        return json.loads(r.stdout)

    def wait(self):
        return self.show()["waits"][0]


class AMessageToTheAssistantShows(Base):
    ASK = "SF-1 used all its rounds. Can it have one more?\nSuggested answer: give it one more round"

    def test_claude_the_last_step_is_an_hc_send_to_the_parent(self):
        self.write(said("Asking my Assistant."), bash(f'hc send t9 "{self.ASK}"'))
        w = self.wait()
        self.assertEqual((w["kind"], w["text"], w["source"]), ("reply", self.ASK, "to the Assistant"))
        self.assertEqual(w["suggest"], "give it one more round")

    def test_a_send_by_the_parents_name_and_tell_assistant_to_its_space(self):
        for command in ('hc send boss "Which one?"', 'herdr-task tell-assistant sp1 "Which one?"', 'herdr-task tell "the Assistant" "Which one?"',
                        'herdr-task tell --persons-words "yes" "my assistant" "Which one?"'):
            self.write(bash(command))
            self.assertEqual(self.wait()["text"], "Which one?", command)

    def test_a_send_to_its_own_reviewer_or_elsewhere_is_no_question(self):
        for command in ('hc send x-review "look again"', 'herdr-task tell "the designer" "look again"', 'herdr-task tell "the Assistant of lab" "look again"'):
            self.write(said("Waiting for the review."), bash(command))
            self.assertEqual(self.wait()["text"], "Waiting for the review.", command)

    def test_an_answer_to_what_the_assistant_sent_is_to_the_assistant(self):
        for asker, shown in (("t9", "Which one?"), ("t5", "Waiting.")):
            with open(os.path.join(self.store, ".told.json"), "w") as f:
                json.dump({"0123456789ab": {"at": NOW, "to": ["t1"], "origin": {"at": asker}, "goal": {}}}, f)
            self.write(said("Waiting."), bash('herdr-task tell --answer 0123456789ab "Which one?"'))
            self.assertEqual(self.wait()["text"], shown)

    def test_its_words_after_the_send_come_first(self):
        self.write(bash('hc send t9 "Which one?"'), said("Sent. I wait.", NOW - 10_000))
        w = self.wait()
        self.assertEqual(w["text"], "Sent. I wait.")
        self.assertNotIn("source", w)

    def test_codex_exec_command_and_code_mode(self):
        for payload in ({"type": "function_call", "name": "exec_command", "arguments": json.dumps({"cmd": 'hc send t9 "Which one?"'})},
                        {"type": "custom_tool_call", "name": "exec", "input": 'const r = await tools.exec_command({cmd: "hc send t9 \\"Which one?\\""})'}):
            self.write({"type": "response_item", "timestamp": stamp(NOW - 5000), "payload": payload})
            w = self.wait()
            self.assertEqual((w["text"], w["source"]), ("Which one?", "to the Assistant"), payload)

    def test_a_message_logged_only_as_thinking(self):
        self.write(person("go", NOW - 90_000), thought("Which form should I change?"))
        self.assertEqual(self.wait()["text"], "Which form should I change?")

    def test_a_long_message_is_kept_short(self):
        self.write(bash('hc send t9 "' + "a" * 4000 + '"'))
        self.assertEqual(len(self.wait()["text"]), 1500)


class Ask(Base):
    def ask_it(self, *args):
        r = self.run_task("ask", "1", "Which endpoint?", *args)
        self.assertEqual(r.returncode, 0, r.stderr)
        return r.stdout

    def test_it_waits_on_the_person_with_its_suggestion(self):
        self.write()
        self.assertIn("asked the person", self.ask_it("--suggest", "The second"))
        v = self.show()
        self.assertEqual((v["status"], v["needs"]), ("needs", "question"))
        (w,) = v["waits"]
        self.assertEqual((w["kind"], w["text"], w["suggest"]), ("question", "Which endpoint?", "The second"))
        self.assertEqual(self.stored()["ask"]["to"], "person")

    def test_the_suggestion_line_in_its_words_is_the_suggestion(self):
        r = self.run_task("ask", "1", "Which endpoint?\nRecommend: the second")
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertEqual(self.stored()["ask"]["suggest"], "the second")

    def test_to_the_assistant_it_is_working_for_ten_minutes(self):
        self.write()
        self.ask_it("--to", "assistant")
        v = self.show()
        self.assertEqual((v["status"], v["needs"], v["why"]), ("working", None, "Asked the Assistant"))
        self.put(ask=dict(self.stored()["ask"], at=NOW - 11 * 60_000))
        v = self.show()
        self.assertEqual((v["status"], v["needs"]), ("needs", "question"))
        self.assertEqual(v["waits"][0]["source"], "to the Assistant")

    def test_review_more_only_once_the_rounds_are_used_and_it_shows_what_the_last_found(self):
        self.write()
        r = self.run_task("ask", "1", "One more?", "--want", "review-more")
        self.assertNotEqual(r.returncode, 0)
        self.assertIn("still has review rounds", r.stderr + r.stdout)
        self.put(review_gate=True, review_out=NOW, reviews=[
            {"result": "report", "text": "one major: x", "at": NOW, "head": "abc"},
            {"result": "report", "text": "one major: the chip sends nothing", "at": NOW, "head": "def"}],
            settings_at_start=None)
        with open(os.path.join(self.tmp, "settings.json"), "w") as f:
            json.dump({"everywhere": {"tasks": {"review": True, "review_rounds": 2}}}, f)
        self.ask_it("--want", "review-more")
        w = self.wait()
        self.assertEqual((w["kind"], w["rounds"], w["findings"]),
                         ("review", {"used": 2, "of": 2}, "one major: the chip sends nothing"))
        text = self.run_task("show", "1").stdout
        self.assertIn("used 2 of 2 review rounds; last round: one major: the chip sends nothing", text)
        # out of rounds without any question: a review card too
        self.put(ask=None)
        w = self.wait()
        self.assertEqual((w["kind"], w["rounds"]["of"]), ("review", 2))

    def put_out_of_rounds(self):
        self.put(review_gate=True, review_out=NOW, reviews=[
            {"result": "report", "text": "one major: x", "at": NOW, "head": "abc"},
            {"result": "report", "text": "one major: y", "at": NOW, "head": "def"}], settings_at_start=None)
        with open(os.path.join(self.tmp, "settings.json"), "w") as f:
            json.dump({"everywhere": {"tasks": {"review": True, "review_rounds": 2}}}, f)

    def test_one_more_round_asked_of_the_assistant_waits_on_the_person_at_once(self):
        """SF-75: only the person can say yes to a round, so --to assistant never keeps it Working for ten minutes."""
        self.write()
        self.put_out_of_rounds()
        self.ask_it("--to", "assistant", "--want", "review-more", "--suggest", "Yes, one more")
        v = self.show()
        self.assertEqual((v["status"], v["needs"]), ("needs", "review"))
        (w,) = v["waits"]
        self.assertEqual((w["kind"], w["text"], w["suggest"], w["source"]), ("review", "Which endpoint?", "Yes, one more", "to the Assistant"))
        self.assertEqual(w["want"], "review-more")
        # the Assistant is still told (its news is as today)
        self.assertEqual(self.stored()["ask"]["to"], "assistant")

    def test_the_same_ask_without_want_is_still_working_and_review_more_clears_the_round(self):
        self.write()
        self.put_out_of_rounds()
        self.ask_it("--to", "assistant", "--want", "review-more")
        self.assertEqual(self.show()["needs"], "review")
        r = self.run_task("review-more", "1")
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertIsNone(self.stored().get("ask"))
        self.assertNotEqual(self.show()["needs"], "review")
        self.put(ask=None)
        self.ask_it("--to", "assistant")
        v = self.show()
        self.assertEqual((v["status"], v["why"]), ("working", "Asked the Assistant"))

    def test_a_yes_to_a_review_card_adds_the_round_itself_and_tells_the_worker(self):
        """SF-75: the panel's answer is herdr-task reply: a yes runs review-more, with no Assistant involved."""
        self.write()
        self.put_out_of_rounds()
        self.ask_it("--want", "review-more")
        r = self.run_task("reply", "1", "yes, one more round")
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertIn("may now use 3 review rounds", r.stdout)
        self.assertEqual(self.stored()["review_rounds_added"], 1)
        self.assertIsNone(self.stored().get("ask"))
        (sent,) = self.calls("send")
        self.assertIn("review round was added", sent[2])  # review-more's own message, not the person's words

    def test_any_other_answer_to_a_review_card_goes_as_typed_with_the_rule_and_adds_nothing(self):
        self.write()
        self.put_out_of_rounds()
        self.ask_it("--want", "review-more")
        r = self.run_task("reply", "1", "no, ready as it is")
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertNotIn("review_rounds_added", self.stored())
        (sent,) = self.calls("send")
        self.assertTrue(sent[2].startswith("no, ready as it is"))
        self.assertIn("ready still refuses a final commit nobody reviewed", sent[2])

    def test_round_answer_is_core_waits_js_roundAnswer(self):
        import re
        from herdr_task.answers import round_answer, WITHOUT_ROUND
        src = open(os.path.join(th.ROOT, "core", "waits.js")).read()
        table = re.search(r"ROUND_TABLE = (\[\[.*?\]\]);", open(os.path.join(th.ROOT, "core", "waits.test.js")).read(), re.S).group(1)
        for text, want in json.loads(table):
            self.assertEqual((text, round_answer(text)), (text, want))
        for text in ("Yes, ready as it is", "OK, no more rounds", "No, ready as it is", "Yes — ready as it is", "Yes: ready as it is", "OK (no more rounds)"):
            self.assertEqual(round_answer(text, text), "words")
        for chip in ("Yes, one more round - only the cache fix is left", "Yes, add one more round. It's a small fix."):
            self.assertEqual(round_answer(chip, chip), "round")
        self.assertEqual(round_answer("OK. no more rounds", "OK. no more rounds"), "words")
        both = "Yes, one more round: no Major left after it"
        self.assertEqual(round_answer(both, both), "round")
        self.assertIn(WITHOUT_ROUND, src)

    def test_a_yes_to_a_card_with_no_round_ask_is_words_only(self):
        self.write()
        self.put_out_of_rounds()
        self.ask_it()  # a plain question: needs review (out of rounds) but no want
        self.assertNotIn("want", self.wait())
        r = self.run_task("reply", "1", "yes")
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertNotIn("review_rounds_added", self.stored())
        self.assertEqual(self.calls("send"), [["send", "t1", "yes"]])
        # out of rounds with no ask (or after a "no" cleared it): the card holds what the worker last said, maybe a
        # question: a typed yes is words there, only the One more round button adds a round
        self.put(ask=None)
        self.assertNotIn("want", self.wait())
        self.assertEqual(self.run_task("reply", "1", "ok").returncode, 0)
        self.assertNotIn("review_rounds_added", self.stored())

    def test_the_chips_own_words_are_a_round_through_reply(self):
        self.write()
        self.put_out_of_rounds()
        self.ask_it("--want", "review-more", "--suggest", "Yes, add one more round (no new Majors expected)")
        r = self.run_task("reply", "1", "Yes, add one more round (no new Majors expected)")
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertEqual(self.stored()["review_rounds_added"], 1)

    def test_a_plain_question_reply_is_untouched(self):
        self.write()
        self.ask_it()
        r = self.run_task("reply", "1", "yes, the second")
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertEqual(self.calls("send"), [["send", "t1", "yes, the second"]])

    def test_an_answer_clears_it_and_a_notice_does_not(self):
        self.ask_it()
        at = self.stored()["ask"]["at"]
        self.write(person("<task-notification>done</task-notification>", at + 1000),
                   person("<herdr-github>a check failed</herdr-github>", at + 2000),
                   person("caveat", at + 2000, isMeta=True), person("earlier", at - 1000))
        self.assertEqual(self.show()["needs"], "question")
        self.write(person('<hc from="t9 boss">The second one</hc>', at + 3000))
        self.assertNotEqual(self.show()["needs"], "question")
        self.assertNotIn("ask", self.stored())

    def test_reply_clears_it(self):
        self.ask_it()
        r = self.run_task("reply", "1", "The second")
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertNotIn("ask", self.stored())

    def test_a_reviewer_asks_nothing(self):
        with open(os.path.join(self.tmp, "terminals.json"), "w") as f:
            json.dump([{"address": "t2", "state": "live", "labels": {"herdr.role": "reviewer"}}], f)
        r = self.run_task("ask", "1", "x", env={**self.env, "HC_TERMINAL_ID": "t2"})
        self.assertNotEqual(r.returncode, 0)
        self.assertNotIn("ask", self.stored())

    def test_review_more_from_the_window_or_the_service_and_never_its_own_agent(self):
        with open(os.path.join(self.tmp, "settings.json"), "w") as f:
            json.dump({"everywhere": {"tasks": {"review": True, "review_rounds": 1}}}, f)
        self.put(review_gate=True, review_out=NOW, reviews=[{"result": "report", "text": "x", "at": NOW, "head": "a"}],
                 ask={"text": "One more?", "to": "person", "want": "review-more", "at": NOW})
        r = self.run_task("review-more", "1", env={**self.env, "HC_TERMINAL_ID": "t1"})
        self.assertNotEqual(r.returncode, 0)
        self.assertIn("own agent", r.stderr + r.stdout)
        r = self.run_task("review-more", "1")  # no terminal: the person's window, the web service
        self.assertEqual(r.returncode, 0, r.stderr)
        t = self.stored()
        self.assertEqual((t["review_rounds_added"], t.get("review_out"), t.get("ask")), (1, None, None))


CHAT_PRESS = r"""
import { spawnSync } from "node:child_process";
import { detach, settle } from "%(root)s/core/pending.js";
import { newsWords, askAct, askWaits, WORDS } from "%(root)s/core/chat-view.js";
const input = %(input)s;
const calls = [], sends = [], toasts = [];
const exec = async (cmd, args) => {
  if (cmd === "hc") return { code: 0, stdout: "", stderr: "" };
  calls.push(args);
  // --detach's own job process would not get the test's hc allowance: run the action itself
  const r = spawnSync(input.python, ["-c", input.code, input.bin, input.bin + "/herdr-task", ...args.filter((a) => a !== "--detach")], { encoding: "utf8" });
  return { code: r.status, stdout: r.stdout, stderr: r.stderr };
};
const appHome = () => "/app";
const personHc = async (args) => { sends.push(args); return { code: 0 }; };
const toast = (t) => toasts.push(t);
%(share)s
const obj = { %(method)s };
const e = input.event;
const act = askAct(newsWords(e, input.task), askWaits(e, input.task, new Map([[e.ref, e]])));
const row = { ref: e.ref, folder: input.folder, act, worker: "t1", suggest: newsWords(e, input.task).suggest };
let run = null, reloaded = null;
const chat = { askBusy: new Set(), machine: null, async loadSpaceTasks() { reloaded = this.askBusy.has(row.ref); } };
obj.askAction.call(chat, row, { notify() {}, spawn(f) { run = f; } });
await run({ notify() {} });
console.log(JSON.stringify({ act, calls, sends, toasts, reloaded }));
"""


class TheAssistantChatsButton(Base):
    """SF-82: the button on a worker's question in its Assistant's chat, pressed for real: askAction() as written in
    mods/chat/main.js with lib/review-round.js, against the real herdr-task on a throwaway store and a fake hc."""
    put_out_of_rounds = Ask.put_out_of_rounds

    def press(self, *ask_args, text):
        import re
        import shutil
        node = shutil.which("node") or os.path.join(home_guard.REAL, ".local", "bin", "node")
        if not os.path.exists(node):
            self.skipTest("node isn't here to run the chat's button")
        r = self.run_task("ask", "1", text, "--to", "assistant", *ask_args)
        self.assertEqual(r.returncode, 0, r.stderr)
        t = self.stored()
        ref = self.show()["ref"]
        want = t["ask"].get("want")
        with open(os.path.join(th.ROOT, "mods", "chat", "main.js"), encoding="utf-8") as f:
            method = re.search(r"\n  askAction\(row, cx\) \{\n.*?\n  \}\n", f.read(), re.S).group(0).strip()
        with open(os.path.join(th.ROOT, "lib", "review-round.js"), encoding="utf-8") as f:
            share = "".join(l for l in f if not l.startswith("import ")).replace("export async", "async")
        data = {"python": sys.executable, "bin": th.BIN, "folder": self.folder,
                "code": ("import os, sys, runpy; sys.dont_write_bytecode = True; sys.path.insert(0, sys.argv[1]);"
                         "os.environ.update(" + repr(dict(self.env, TMPDIR=self.tmp)) + "); os.environ.pop('HC_TERMINAL_ID', None);"
                         "import herdr_task.base as base; base.not_real = lambda: None;"
                         "sys.argv = sys.argv[2:]; runpy.run_path(sys.argv[0], run_name='__main__')"),
                "task": {"ask": t["ask"]},
                "event": {"ref": ref, "event": "ask", "at": t["ask"]["at"], **({"want": want} if want else {}),
                          "text": f"{ref} asks: {text} · Suggested answer: {t['ask']['suggest']}"}}
        path = os.path.join(self.tmp, "press.mjs")
        with open(path, "w") as f:
            f.write(CHAT_PRESS % {"root": th.ROOT, "input": json.dumps(data), "method": method, "share": share})
        out = subprocess.run([node, path], capture_output=True, text=True, timeout=120)
        self.assertEqual(out.returncode, 0, out.stderr)
        return json.loads(out.stdout)

    def test_one_more_round_adds_the_round_and_tells_the_worker_without_the_assistant(self):
        self.write()
        self.put_out_of_rounds()
        before = len(self.calls("send"))
        r = self.press("--want", "review-more", "--suggest", "Yes, one more", text="Out of rounds. One more?")
        self.assertEqual((r["act"], r["toasts"], r["sends"]), ("round", [], []))
        self.assertEqual(r["calls"][0][:2], ["--detach", "review-more"])  # the Tasks card's call, followed when it's slow
        self.assertTrue(r["reloaded"])  # the chat reads its tasks again before the button comes back: calm at once
        t = self.stored()
        self.assertEqual(t["review_rounds_added"], 1)  # 2 rounds were the setting: 3 now
        self.assertIsNone(t.get("ask"))  # nothing waits any more: the chat row is calm
        sent = self.calls("send")[before:]
        told = [c for c in sent if c[1] == "t1"]
        self.assertEqual(len(told), 1, sent)
        self.assertIn("One more review round was added", told[0][2])
        self.assertIn("3 in all", told[0][2])
        # the Assistant got the question when it was asked, and nothing since
        self.assertTrue(all("<herdr-ask" in c[2] for c in sent if c[1] == "t9"), sent)

    def test_a_plain_questions_button_sends_the_words_and_adds_no_round(self):
        self.write()
        r = self.press("--suggest", "The second", text="Which endpoint?")
        self.assertEqual((r["act"], r["toasts"], r["calls"]), ("suggest", [], []))
        self.assertEqual(r["sends"], [["send", "t1", "The second"]])
        self.assertNotIn("review_rounds_added", self.stored())


class WhatAnswersAQuestion(unittest.TestCase):
    def answered(self, *lines):
        from herdr_task import ask
        with tempfile.NamedTemporaryFile("w", suffix=".jsonl", delete=False) as f:
            f.write("".join(json.dumps(x) + chr(10) for x in lines))
        self.addCleanup(os.unlink, f.name)
        task = {"id": 1, "ask": {"text": "Which?", "at": NOW - 100_000}}
        with mock.patch.object(ask, "agent_log", lambda *a, **k: f.name):
            return ask.answered(task)

    def test_what_herdr_and_the_cli_write_answers_nothing(self):
        for text in ('<herdr-setting name="reactions" value="on" scope="all">Reactions are on. Carry on.</herdr-setting>',
                     '<herdr-news task="SF-2" event="ready">Ready</herdr-news>', '<hc from="person" reaction="👍" to="Which" />',
                     "<system-reminder>note</system-reminder>", "<task-notification>done</task-notification>",
                     "<command-name>/compact</command-name>", "[Request interrupted by user]",
                     "Your last turn was cut off by the model's provider. Carry on."):
            self.assertFalse(self.answered(person(text, NOW - 10_000)), text)
        self.assertFalse(self.answered(person("This session is being continued…", NOW - 10_000, isCompactSummary=True)))

    def test_the_person_and_the_assistant_answer(self):
        nl = chr(10)
        for text in ("The second", '<hc from="t9 Assistant">The second</hc>', '<hc from="person" reply-to="Which"/>' + nl + "The second",
                     '<herdr-setting name="x" value="on">On.</herdr-setting>' + nl + "The second",
                     '<herdr-assistant from="t9">The second</herdr-assistant>'):
            self.assertTrue(self.answered(person(text, NOW - 10_000)), text)
        self.assertFalse(self.answered(person("Earlier", NOW - 200_000)))

    def test_a_suggestion_keeps_its_own_marks(self):
        from herdr_task.ask import suggestion
        for text, want in (("Suggested answer: Yes, run `npm test`", "Yes, run `npm test`"), ("Suggested answer: keep __init__", "keep __init__"),
                           ("**Suggested answer:** Yes", "Yes"), ("**Suggested answer: Yes**", "Yes"), ('Recommend: "Merge it"', "Merge it"),
                           ("- Suggested answer: `rm a` then `rm b`", "`rm a` then `rm b`"),
                           ("* **Suggested answer:** Yes", "Yes"), ("* Recommend: use **v2**", "use **v2**"), ("Suggested answer: *.json only", "*.json only")):
            self.assertEqual(suggestion("Which?" + chr(10) + text), want, text)


class LeftForTheScheduler(Base):
    """A read-only store (a sandbox): ask and status leave a file in .herdr/, taken onto the task by the scheduler."""

    def setUp(self):
        super().setUp()
        wt = os.path.join(self.tmp, "wt")
        subprocess.run(["git", "init", "-q", wt], check=True)
        self.put(mode="worktree", worktree=wt)
        self.wt = wt
        self.write()

    def readonly(self, on):
        os.chmod(self.store, 0o555 if on else 0o755)
        self.addCleanup(os.chmod, self.store, 0o755)

    def take(self):
        from herdr_task import ask
        with open(self.path) as f:
            d = json.load(f)
        changed = ask.take_left(d["tasks"][0], self.folder)
        with open(self.path, "w") as f:
            json.dump(d, f)
        ask.drop_left(d["tasks"][0], self.folder)
        return changed

    def test_ask_and_status_are_left_and_taken(self):
        self.readonly(True)
        r = self.run_task("ask", "1", "Which endpoint?", "--suggest", "The second")
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertIn("left for Herdr: it shows within seconds", r.stdout)
        r = self.run_task("status", "1", "Needs a go", "--done", "40", "--left", "10m")
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertEqual(sorted(os.listdir(os.path.join(self.wt, ".herdr"))), [".gitignore", "ask.json", "status.json"])
        # ignored by itself too, where the repo's info/exclude couldn't be written
        self.assertEqual(subprocess.run(["git", "-C", self.wt, "status", "--porcelain"], capture_output=True, text=True).stdout, "")
        self.readonly(False)
        self.assertTrue(self.take())
        t = self.stored()
        self.assertEqual((t["ask"]["text"], t["ask"]["suggest"], t["progress"]["text"], t["progress"]["done"]),
                         ("Which endpoint?", "The second", "Needs a go", 40))
        self.assertEqual(os.listdir(os.path.join(self.wt, ".herdr")), [".gitignore"])
        self.assertFalse(self.take())

    def test_a_link_or_another_tasks_file_is_never_read(self):
        os.makedirs(os.path.join(self.wt, ".herdr"))
        secret = os.path.join(self.tmp, "secret.json")
        with open(secret, "w") as f:
            json.dump({"task": 1, "text": "hidden", "at": NOW}, f)
        os.symlink(secret, os.path.join(self.wt, ".herdr", "ask.json"))
        self.assertFalse(self.take())
        self.assertTrue(os.path.exists(secret))
        with open(os.path.join(self.wt, ".herdr", "ask.json"), "w") as f:
            json.dump({"task": 7, "text": "not mine", "at": NOW}, f)
        self.assertFalse(self.take())
        self.assertNotIn("ask", self.stored())

    def test_a_linked_herdr_folder_is_neither_read_nor_emptied(self):
        outside = os.path.join(self.tmp, "outside")
        os.makedirs(outside)
        for name in ("ask.json", "status.json"):
            with open(os.path.join(outside, name), "w") as f:
                json.dump({"task": 1, "text": "hidden", "at": NOW}, f)
        os.symlink(outside, os.path.join(self.wt, ".herdr"))
        self.assertFalse(self.take())
        self.assertEqual(sorted(os.listdir(outside)), ["ask.json", "status.json"])

    def test_a_crafted_file_is_dropped_and_raises_nothing(self):
        os.makedirs(os.path.join(self.wt, ".herdr"))
        with open(os.path.join(self.wt, ".herdr", "ask.json"), "w") as f:
            f.write("[" * 32000)
        with open(os.path.join(self.wt, ".herdr", "status.json"), "w") as f:
            # a half of a surrogate pair, and a time left no clock holds
            json.dump({"task": 1, "text": chr(0xD800) + " working", "at": NOW, "left": 10 ** 400}, f)
        self.assertTrue(self.take())
        # a NUL or an ESC never reaches the news hc send carries
        with open(os.path.join(self.wt, ".herdr", "ask.json"), "w") as f:
            json.dump({"task": 1, "text": "a" + chr(0) + chr(27) + "b" + chr(10) + "c", "suggest": "y" + chr(0), "at": NOW}, f)
        self.assertTrue(self.take())
        self.assertEqual((self.stored()["ask"]["text"], self.stored()["ask"]["suggest"]), ("ab" + chr(10) + "c", "y"))
        self.assertEqual(os.listdir(os.path.join(self.wt, ".herdr")), [])
        self.assertNotIn("left", self.stored()["progress"])

    def test_the_worktrees_git_never_sees_herdr(self):
        from herdr_task import ask
        ask.exclude(self.wt)
        ask.exclude(self.wt)
        os.makedirs(os.path.join(self.wt, ".herdr"))
        open(os.path.join(self.wt, ".herdr", "ask.json"), "w").close()
        out = subprocess.run(["git", "-C", self.wt, "status", "--porcelain"], capture_output=True, text=True).stdout
        self.assertEqual(out, "")
        with open(os.path.join(self.wt, ".git", "info", "exclude")) as f:
            self.assertEqual(f.read().split("\n").count(".herdr/"), 1)


def work(at, kb=400):
    """What an agent at work writes: tool calls and their results, about kb KB."""
    out = []
    for i in range(kb // 4):
        out.append({"type": "assistant", "timestamp": stamp(at + i), "message": {"content": [
            {"type": "tool_use", "name": "Bash", "id": str(i), "input": {"command": "x" * 2000}}]}})
        out.append({"type": "user", "timestamp": stamp(at + i), "message": {"content": [
            {"type": "tool_result", "tool_use_id": str(i), "content": "y" * 2000}]}})
    return out


class AQuestionGoesOnceItIsAnswered(Base):
    """SF-80: the answer is found however much the worker wrote since, and a worker back at work waits on nobody."""

    def setUp(self):
        super().setUp()
        self.write()
        r = self.run_task("ask", "1", "Which endpoint?", "--suggest", "The second")
        self.assertEqual(r.returncode, 0, r.stderr)
        self.at = self.stored()["ask"]["at"]

    def working(self, since):
        self.live(status="working", status_ms=since)

    def test_an_answer_the_worker_has_buried_under_its_work(self):
        self.write(person("The second", self.at + 1000), *work(self.at + 2000))
        self.assertGreater(os.path.getsize(self.log), 262144)
        self.show()
        self.assertIsNone(self.stored().get("ask"))

    def test_work_alone_is_no_answer(self):
        self.write(person("go", self.at - 90_000), *work(self.at + 2000))
        self.assertEqual(self.wait()["kind"], "question")
        self.assertIsNotNone(self.stored().get("ask"))

    def test_the_schedulers_look_clears_it_too(self):
        from herdr_task import ask
        self.write(person("The second", self.at + 1000), *work(self.at + 2000, 2000))
        self.assertTrue(ask.answered(self.stored()))

    def test_a_stale_look_after_the_answer_brings_no_question_back(self):
        # the first look comes late, and its agent's status still reads as before the answer
        for status, since in (("idle", None), ("working", self.at - 5000), ("working", self.at + 5000)):
            self.put(ask={"text": "Which endpoint?", "to": "person", "at": self.at})
            self.write(person("The second", self.at + 1000), *work(self.at + 2000))
            self.live(status=status, status_ms=since)
            self.assertNotEqual(self.show()["needs"], "question", (status, since))
            self.assertIsNone(self.stored().get("ask"), (status, since))

    def test_a_request_for_one_more_round_stays_while_it_works(self):
        self.put_out_of_rounds()
        self.put(ask={"text": "One more?", "to": "person", "at": self.at, "want": "review-more"})
        self.working(self.at + 5000)
        self.assertEqual(self.show()["needs"], "review")
        r = self.run_task("reply", "1", "yes, one more round")
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertEqual(self.stored()["review_rounds_added"], 1)

    put_out_of_rounds = Ask.put_out_of_rounds

    def test_woken_and_quiet_again_it_is_the_same_wait_told_once(self):
        from herdr_task import automations, news, output

        def look(status, since):
            live = [{"address": "t1", "status": {"state": status}, "status_ms": since, "labels": {"herdr.role": "worker"}}]
            sent = []
            with mock.patch.object(news, "NEWS", os.path.join(self.tmp, "news.json")), \
                 mock.patch.object(news, "store_files", lambda folder: [self.path]), \
                 mock.patch.object(news, "locate", lambda folder: {"folder": folder, "path": self.path, "slug": "x"}), \
                 mock.patch.object(news, "Store", lambda loc, write: self.Listed(self.path, self.folder)), \
                 mock.patch.object(news, "live_agents", lambda key: live), \
                 mock.patch.object(news, "detail", lambda k: k), \
                 mock.patch.object(news, "agent_running", lambda k: True), \
                 mock.patch.object(output, "agent_running", lambda k: True), \
                 mock.patch.object(output, "subagents", lambda key: []), \
                 mock.patch.object(news, "news_line", lambda s, t, v, event, words=None: sent.append(event) or event), \
                 mock.patch.object(news, "coordinator_in", lambda space: None), \
                 mock.patch.object(news, "held_pass", lambda report: None), \
                 mock.patch.object(news, "news_read", lambda quiet: None):
                news.news_pass({})
            with open(os.path.join(self.tmp, "news.json")) as f:
                self.queued = [x["event"] for x in json.load(f)["outbox"]]
            with mock.patch.object(automations, "live_agents", lambda key: live), \
                 mock.patch.object(automations, "agent_running", lambda k: True):
                self.needs = automations.task_facts(self.Listed(self.path, self.folder), self.stored())["needs"]
            return sent, self.stored()

        look("working", self.at - 5000)  # the first look only notes how things are
        with open(os.path.join(self.tmp, "news.json"), "w") as f:
            json.dump({"seen": {"x": {"_init": True, "1": {"status": "working"}}}}, f)
        sent, t = look("idle", 0)
        self.assertIn("needs-you", sent)
        since = t["needs_since"]
        sent, t = look("working", self.at + 5000)
        self.assertEqual((sent, t.get("needs_since")), ([], since))
        self.assertEqual(self.queued, ["needs-you"])  # not sent yet, and not dropped by the wake
        self.assertEqual(self.needs, "question")  # automations hear one needs-you, not one per wake
        time.sleep(0.01)
        sent, t = look("idle", 0)
        self.assertEqual((sent, t.get("needs_since")), ([], since))

    class Listed:
        """A task list on disk as news_pass reads it, without herdr-task's lock and settings."""
        slug, write = "x", True

        def __init__(self, path, folder):
            self.path, self.loc, self.dirty, self.prefix = path, {"folder": folder}, False, "T"
            with open(path) as f:
                self.data = json.load(f)

        @property
        def here(self):
            return self.data["tasks"]

        def __enter__(self):
            return self

        def __exit__(self, *exc):
            with open(self.path, "w") as f:
                json.dump(self.data, f)

        def key(self, t):
            return "x#1"

        def ref(self, t):
            return "T-1"

        def max_running(self):
            return 3

        def find(self, n):
            return self.data["tasks"][0]

    def test_a_message_since_ready_is_found_under_the_work_after_it(self):
        from herdr_task import agents
        self.write(person("one more thing", self.at + 1000), *work(self.at + 2000))
        task = {"ready_at": self.at, "agents": [{"address": "t1", "log": self.log}]}
        self.assertTrue(agents.prompted(task, {"address": "t1"}))
        self.write(person("before ready", self.at - 120_000), *work(self.at + 2000))
        self.assertFalse(agents.prompted(task, {"address": "t1"}))

    def test_a_turn_begun_after_the_question_is_working(self):
        self.working(self.at + 5000)
        v = self.show()
        self.assertEqual((v["status"], v["needs"], v["waits"]), ("working", None, []))
        # not an answer: the question is kept, and back once that turn ends without one
        self.assertIsNotNone(self.stored().get("ask"))
        self.live(status="idle")
        self.assertEqual(self.wait()["kind"], "question")

    def test_a_young_question_to_the_assistant_says_so_while_it_works(self):
        self.put(ask={"text": "Which?", "to": "assistant", "at": self.at})
        self.working(self.at + 5000)
        self.assertEqual(self.show()["why"], "Asked the Assistant")

    def test_the_turn_it_asked_in_is_still_the_persons(self):
        self.working(self.at - 5000)
        self.assertEqual(self.wait()["kind"], "question")

    def test_a_dialog_on_its_screen_stays(self):
        self.live(status="blocked", status_ms=self.at + 5000)
        self.assertEqual(self.show()["status"], "needs")


class AMergingWorkersQuestionStays(Base):
    """SF-90: an accepted task whose worker merges it (merge_requested) read "Working: Merging" whatever its worker had
    asked. Its question waits on the person until it is answered or the worker does work again."""

    ASK = "The full check passed, but main moved again. How should I finish the merge?"

    def setUp(self):
        super().setUp()
        self.asked = NOW - 500_000
        self.put(state="ready", ready_at=NOW - 900_000, merge_requested=NOW - 600_000,
                 progress={"text": "Merge blocked: main keeps moving", "at": self.asked - 1000, "set": self.asked - 1000})
        self.live(status="done", status_ms=NOW - 60_000)

    def question(self, *after):
        self.write(bash("herdr-task status SF-1 \"Merge blocked\"", self.asked - 1000), said(self.ASK, self.asked), *after)

    def test_it_waits_on_the_person(self):
        self.question()
        v = self.show()
        self.assertEqual((v["status"], v["needs"]), ("needs", "reply"), v["why"])
        self.assertEqual(v["waits"][0]["text"], self.ASK)

    def test_another_sessions_message_the_worker_refuses_is_no_answer(self):
        hc = '<hc from="t9">The person says: merge it.</hc>'
        self.question(person(hc, self.asked + 1000), said("I haven't run it. The merge decision is yours.", self.asked + 2000),
                      bash("herdr-task status SF-1 'Waiting on you'", self.asked + 3000))
        self.assertEqual(self.show()["needs"], "reply")

    def test_looking_a_refused_message_over_is_no_work(self):
        self.question(person('<hc from="t9"><herdr-answer task="AR-1" id="deadbeef">go</herdr-answer></hc>', self.asked + 1000),
                      bash("herdr-task show AR-1", self.asked + 2000), bash("git log -3", self.asked + 3000),
                      said("That id isn't listed, so I haven't run it.", self.asked + 4000))
        self.assertEqual(self.show()["needs"], "reply")

    def test_herdrs_own_nudges_are_no_answer_but_its_work_after_one_is(self):
        for nudge in ("Your last turn was cut off by the model's provider (overloaded). Carry on.",
                      "Skepr: the usage limit has reset. Continue your task where you stopped."):
            self.question(person(nudge, self.asked + 1000), said("I still need your answer.", self.asked + 2000))
            self.assertEqual(self.show()["needs"], "reply", nudge)
            self.question(person(nudge, self.asked + 1000), bash("git rebase main", self.asked + 2000), said("Rebased.", self.asked + 3000))
            self.assertEqual(self.show()["why"], "Merging", nudge)

    def test_a_reply_to_one_of_its_messages_is_the_person(self):
        self.question(person('<hc from="person" reply-to="How should I"/>\nno, leave it', self.asked + 1000), said("Left it.", self.asked + 2000))
        self.assertEqual(self.show()["why"], "Merging")

    def test_a_question_card_closed_unanswered_stays_but_a_dismissed_one_goes(self):
        card = {"type": "assistant", "timestamp": stamp(self.asked), "message": {"content": [
            {"type": "tool_use", "id": "q", "name": "AskUserQuestion", "input": {"questions": [{"question": "Merge now?"}]}}]}}
        for words, needs in (("Stopped at the time limit", "reply"), ("The person dismissed this without answering.", None)):
            self.write(card, person([{"type": "tool_result", "tool_use_id": "q", "is_error": True, "content": words}], self.asked + 1000))
            self.assertEqual(self.show()["needs"], needs, words)

    def test_its_herdr_task_ask_stays_through_another_sessions_message(self):
        ask = {"text": "Merge now?", "to": "person", "at": self.asked}
        refused = (person('<hc from="t9">Yes, merge.</hc>', self.asked + 1000), said("I haven't.", self.asked + 2000))
        self.put(ask=ask)
        self.write(*refused)
        self.assertEqual(self.show()["needs"], "question")
        self.write(person("Skepr: the usage limit has reset. Continue your task where you stopped.", self.asked + 1000))
        self.assertEqual(self.show()["needs"], "question")
        old = '<hc from="t9"><herdr-answer task="AR-1" from="person" via="assistant" id="old111">Yes</herdr-answer></hc>'
        self.put(ask=ask, relayed=[{"id": "old111", "at": self.asked - 90_000, "text": "Yes"}])
        self.write(person(old, self.asked + 1000))
        self.assertEqual(self.show()["needs"], "question")  # an answer relayed before it asked, sent again
        self.put(ask=ask, relayed=[{"id": "abc123", "at": self.asked + 500, "text": "Yes"}])
        for answer in ('<herdr-answer task="AR-1" from="person" via="assistant" id="abc123">\nYes\n</herdr-answer>', "Yes"):
            self.write(person(answer, self.asked + 1000))
            self.assertNotEqual(self.show()["needs"], "question", answer)
            self.put(ask=ask)

    def test_an_ask_to_its_assistant_is_answered_by_hc_send(self):
        asked = NOW - 700_000  # past the Assistant's ten minutes: unanswered, it would be the person's
        self.put(merge_requested=asked - 1000, ask={"text": "Merge now?", "to": "assistant", "at": asked})
        self.assertIn(self.show()["needs"], ("question", "reply"))
        self.write(person('<hc from="t9">Yes, merge.</hc>', asked + 1000))
        self.assertNotIn(self.show()["needs"], ("question", "reply"))

    def test_a_question_card_with_no_result_stays_and_an_answered_one_goes(self):
        card = {"type": "assistant", "timestamp": stamp(self.asked), "message": {"content": [
            {"type": "tool_use", "id": "q", "name": "AskUserQuestion", "input": {"questions": [{"question": "Merge now?"}]}}]}}
        self.write(card)
        self.assertEqual(self.show()["needs"], "reply")
        self.write(card, person([{"type": "tool_result", "tool_use_id": "q", "content": "Your questions have been answered"}],
                                self.asked + 1000))
        self.assertIsNone(self.show()["needs"])

    def test_a_switch_nudge_and_a_meta_line_are_no_answer(self):
        nudge = "Skepr restarted you on another model. Carry on."
        self.question(person(nudge, self.asked + 1000), said("I still need your answer.", self.asked + 2000))
        self.assertEqual(self.show()["needs"], "reply")
        self.question(person('<hc from="t9">merge</hc>', self.asked + 1000), bash("git log", self.asked + 2000),
                      person("a skill's text", self.asked + 3000, isMeta=True), said("No.", self.asked + 4000))
        self.assertEqual(self.show()["needs"], "reply")

    def test_the_persons_answer_ends_it(self):
        self.question(person("yes, run it", self.asked + 1000))
        self.assertEqual((self.show()["status"], self.show()["why"]), ("working", "Merging"))

    def test_copies_of_a_request_in_the_log_are_no_work(self):
        blob = {"type": "api-request-blob", "message": {"content": [{"type": "tool_use", "name": "Bash", "id": "9",
                                                                    "input": {"command": "git rebase main"}}]}}
        self.question(blob)
        self.assertEqual(self.show()["needs"], "reply")

    def test_work_after_it_ends_it(self):
        self.question(bash("git rebase main", self.asked + 1000), said("Rebased.", self.asked + 2000))
        self.assertEqual(self.show()["why"], "Merging")

    def test_a_worker_at_work_is_merging(self):
        self.question()
        self.live(status="working", status_ms=NOW - 1000)
        self.assertEqual(self.show()["why"], "Merging")

    def test_no_question_or_one_from_before_the_merge_is_merging(self):
        self.write(said("Rebasing now.", self.asked))
        self.assertEqual(self.show()["why"], "Merging")
        self.write(said("Anything else?", NOW - 700_000), person('<hc from="t9">Merge task SF-1 now</hc>', NOW - 590_000))
        self.assertEqual(self.show()["why"], "Merging")

    def test_the_panel_is_told(self):
        from herdr_task import news, output
        self.question()
        live = [{"address": "t1", "status": {"state": "done"}, "status_ms": NOW - 60_000, "labels": {"herdr.role": "worker"}}]
        with mock.patch.object(output, "agent_running", lambda k: True), mock.patch.object(output, "subagents", lambda key: []):
            v = output.view(AQuestionGoesOnceItIsAnswered.Listed(self.path, self.folder), self.stored(), live, hide=False)
        self.assertEqual((v["status"], v["needs"]), ("needs", "reply"))


class AReplyFromTheAssistantIsThePersons(Base):
    """SF-90: the space's Assistant relays the person's words with a mark only herdr-task reply writes, kept on the task
    so the worker can check it; anyone else's reply goes as before."""

    def setUp(self):
        super().setUp()
        self.write()

    def assistant(self, labels, me="t9"):
        with open(os.path.join(self.tmp, "terminals.json")) as f:
            rows = json.load(f)
        next(r for r in rows if r["address"] == "t9")["labels"] = labels
        with open(os.path.join(self.tmp, "terminals.json"), "w") as f:
            json.dump(rows, f)
        self.env["HC_TERMINAL_ID"] = me

    def reply(self, text="Use the second", *more, flag=("--persons-words",)):
        more = (*more, *flag)
        r = self.run_task("reply", "1", text, *more)
        self.assertEqual(r.returncode, 0, r.stderr)
        return self.calls("send")[-1][2]

    def test_the_spaces_assistant_marks_it_and_show_lists_it(self):
        self.assistant({"herdr.role": "coordinator", "herdr.coordinator.space": "sp1"})
        sent = self.reply()
        got = self.stored()["relayed"][-1]
        self.assertEqual(sent, f'<herdr-answer task="AR-1" from="person" via="assistant" id="{got["id"]}">\nUse the second\n</herdr-answer>')
        out = self.run_task("show", "1").stdout
        self.assertIn(got["id"], out)
        self.assertIn("Use the second", out)

    def test_show_says_the_merge_was_asked(self):
        # SF-204: what a worker checks a "Merge task" message against, tagged as another session's or not
        line = "merge: asked with herdr-task"
        self.assertNotIn(line, self.run_task("show", "1").stdout)
        self.put(state="ready", merge_requested=NOW)
        self.assertIn(line, self.run_task("show", "1").stdout)
        self.put(state="done")
        self.assertNotIn(line, self.run_task("show", "1").stdout)
        # an Accept taken back: reopened, the merge is no longer asked
        self.put(state="ready", merge_requested=NOW, started=True)
        r = self.run_task("reopen", "1")
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertNotIn(line, self.run_task("show", "1").stdout)

    def test_the_assistants_own_answer_goes_unmarked(self):
        # Autopilot has it answer workers' questions itself: that is no go-ahead of the person's.
        self.assistant({"herdr.role": "coordinator", "herdr.coordinator.space": "sp1"})
        self.assertEqual(self.reply(flag=()), "Use the second")
        self.assertIsNone(self.stored().get("relayed"))

    def test_nobody_else_marks(self):
        for labels in ({"herdr.role": "coordinator", "herdr.coordinator.space": "sp2"}, {"herdr.task": "x#2"},
                       {"herdr.role": "coordinator", "herdr.coordinator.space": "sp1", "herdr.task": "x#1"}, {}):
            self.put(space="sp1")
            self.assistant(labels)
            self.assertEqual(self.reply(), "Use the second", labels)
        self.env.pop("HC_TERMINAL_ID")  # another machine's Assistant (--on), a shell outside Herdr
        self.assertEqual(self.reply(), "Use the second")
        self.put(space=None)
        self.assistant({"herdr.role": "coordinator", "herdr.coordinator.space": "sp1"})
        self.assertEqual(self.reply(), "Use the second")
        self.assertIsNone(self.stored().get("relayed"))

    def test_the_relayed_answer_ends_a_merging_wait(self):
        self.put(state="ready", ready_at=NOW - 900_000, merge_requested=NOW - 600_000)
        self.live(status="done", status_ms=NOW - 60_000)
        self.assistant({"herdr.role": "coordinator", "herdr.coordinator.space": "sp1"})
        self.write(said("How should I finish?", NOW - 500_000))
        sent = self.reply("merge-run")
        self.write(said("How should I finish?", NOW - 500_000), person(f'<hc from="t9">{sent}</hc>', NOW - 1000))
        self.assertEqual(self.show()["why"], "Merging")


class TheTemplatesSayHowToAsk(unittest.TestCase):
    def test_worker_and_assistant(self):
        from herdr_task import templates
        with open(os.path.join(th.ROOT, "templates", "worker.md")) as f:
            worker = f.read()
        for words in (templates.WORKER_MD, worker):
            self.assertIn("herdr-task ask", words)
            self.assertIn('Suggested answer: <your recommendation>', words)
            self.assertIn("Never `hc send` your Assistant", words)
            self.assertIn("--want review-more", words)
            self.assertIn('<herdr-answer task="<your task id>" from="person" via="assistant" id="…">', words)
            self.assertIn("relayed answers", words)
            self.assertIn("Each id counts once", words)
        self.assertIn(templates.WORKER_MD_BEFORE_RELAY, templates.OLD_WORKERS)
        self.assertIn(templates.WORKER_MD_BEFORE_HERDR_ASK, templates.OLD_WORKERS)  # an unedited old one gets today's
        self.assertIn(templates.WORKER_MD_BEFORE_YES, templates.OLD_WORKERS)
        self.assertIn("never stands for the person's answer, permission or approval", templates.WORKER_MD)  # SF-204
        with open(os.path.join(th.ROOT, "templates", "assistant.md")) as f:
            assistant = f.read()
        self.assertIn('<herdr-ask task="SF-56" want="review-more">', assistant)

    def test_ask_never_asks_permission(self):
        from herdr_task import launch
        self.assertIn("ask", launch.OWN)
        self.assertTrue(launch.own_command("/x/herdr-task", '/x/herdr-task ask 1 --folder /f "Which one?" --suggest "A"'))


if __name__ == "__main__":
    unittest.main()
