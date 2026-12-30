"""mods/chat/ask-hook.sh, the PermissionRequest hook of Claude Code and Codex (SHEP-91): every ask waits for the chat's
card, whether or not a chat shows the agent right now (a person on the web or a phone still gets it), and the terminal
stays a way to answer. Runs the real script on a throwaway app home with a fake hc; never the real data/chat-asks."""
import home_guard  # noqa: F401  (first: every test on a throwaway home, never the real one)
import importlib.util
import json
import os
import shutil
import subprocess
import tempfile
import time
import unittest
from unittest import mock

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
HOOK = os.path.join(ROOT, "mods", "chat", "ask-hook.sh")
REQ = {"tool_name": "Bash", "tool_input": {"command": "touch made.txt"}, "cwd": "/tmp/x", "transcript_path": ""}
ALLOW = json.dumps({"hookSpecificOutput": {"hookEventName": "PermissionRequest", "decision": {"behavior": "allow"}}})

# hc get <t> --json: the terminal as the test's state file says (status, argv); each answer is kept in <state>.served
FAKE_HC = """#!/bin/sh
[ "$1" = get ] || exit 1
s=$(cat "$FAKE_HC_STATE")
printf '%s\\n' "$s" >> "$FAKE_HC_STATE.served"
printf '%s\\n' "$s"
"""


@unittest.skipUnless(shutil.which("jq"), "the hook watches the terminal with jq")
class AskHook(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.mkdtemp(prefix="ask-hook-")
        self.app = os.path.join(self.tmp, "app")
        self.bin = os.path.join(self.tmp, "bin")
        os.makedirs(self.bin)
        with open(os.path.join(self.bin, "hc"), "w") as f:
            f.write(FAKE_HC)
        os.chmod(os.path.join(self.bin, "hc"), 0o755)
        self.state = os.path.join(self.tmp, "state.json")
        self.term({"state": "live", "status": "working", "argv": ["claude"]})
        self.asks = os.path.join(self.app, "data", "chat-asks")

    def tearDown(self):
        shutil.rmtree(self.tmp, ignore_errors=True)

    def term(self, t):
        with open(self.state + ".tmp", "w") as f:
            json.dump(t, f)
        os.replace(self.state + ".tmp", self.state)

    def served(self):
        """What the hook has read of the terminal, a line a look: it looks once each pass of its wait."""
        try:
            with open(self.state + ".served") as f:
                return f.read().splitlines()
        except FileNotFoundError:
            return []

    def start(self, req=None, **env):
        e = {"PATH": f"{self.bin}:{os.environ['PATH']}", "HOME": self.tmp, "HERDR_APP_HOME": self.app,
             "HC_TERMINAL_ID": "t9", "FAKE_HC_STATE": self.state, **env}
        p = subprocess.Popen(["sh", HOOK], stdin=subprocess.PIPE, stdout=subprocess.PIPE, env=e)
        p.stdin.write(json.dumps(req or REQ).encode())
        p.stdin.close()
        return p

    @staticmethod
    def out(p, timeout=120):
        try:
            p.wait(timeout=timeout)
        except subprocess.TimeoutExpired:
            p.kill()      # not left running, holding the output open
            raise
        with p.stdout:
            return p.stdout.read()

    def waiting(self, timeout=60):
        end = time.time() + timeout
        while time.time() < end:
            d = os.path.join(self.asks, "req")
            got = [n for n in os.listdir(d) if n.endswith(".json")] if os.path.isdir(d) else []
            if got:
                return got[0][:-5]
            time.sleep(0.05)
        return None

    def test_a_question_waits_far_longer_than_30_minutes_and_says_when_it_stops(self):
        """SF-36 T6: the wait is HERDR_ASK_WAIT seconds (8 hours by default), not 30 minutes; at its end the card closes with
        why, and the terminal is where it waits. The script says the default; a short wait is run for real."""
        with open(HOOK) as f:
            text = f.read()
        self.assertIn('limit="${HERDR_ASK_WAIT:-28800}"', text)
        self.assertNotIn("6000 ]; do", text)
        self.assertIn('-lt 6000 ]; then sleep 0.3;', text)   # its looks are counted below, so the pause between them is read
        p = self.start(HERDR_ASK_WAIT="2")
        ask = self.waiting()
        self.assertIsNotNone(ask)
        self.assertEqual(self.out(p), b"")
        # 2 s of looks 0.3 s apart (a second more by date's whole seconds), and the look at its start: load only makes fewer
        self.assertLessEqual(len(self.served()), 12)
        with open(os.path.join(self.asks, "end", ask)) as f:
            self.assertEqual(f.read().strip(), "No answer here in 2 seconds; it waits in the terminal")
        self.assertFalse(os.path.exists(os.path.join(self.asks, "req", ask + ".json")))

    def test_asks_the_chat_with_no_chat_showing_the_agent(self):
        # no data/chat-asks/open/<terminal>: before SHEP-91 it left this to the terminal at once
        p = self.start()
        ask = self.waiting()
        self.assertIsNotNone(ask, "the request waits for a card")
        self.assertTrue(ask.startswith("t9."))
        with open(os.path.join(self.asks, "ans", ask + ".json"), "w") as f:
            f.write(ALLOW)
        out = self.out(p)
        self.assertEqual(json.loads(out), json.loads(ALLOW))
        self.assertFalse(os.path.exists(os.path.join(self.asks, "req", ask + ".json")), "the card closes")

    def test_answered_in_the_terminal_closes_the_card(self):
        p = self.start()
        ask = self.waiting()
        self.term({"state": "live", "status": "blocked", "argv": ["claude"]})
        end = time.time() + 60
        while time.time() < end and not any("blocked" in s for s in self.served()):
            time.sleep(0.05)   # until the hook has seen it, however slowly it looks
        self.term({"state": "live", "status": "working", "argv": ["claude"]})
        out = self.out(p)
        self.assertEqual(out, b"", "no decision from the hook: the terminal's answer stands")
        with open(os.path.join(self.asks, "end", ask)) as f:
            self.assertEqual(f.read().strip(), "Answered in the terminal")

    def test_answer_in_terminal_from_the_card(self):
        p = self.start()
        ask = self.waiting()
        open(os.path.join(self.asks, "ans", ask + ".json"), "w").close()
        out = self.out(p)
        self.assertEqual(out, b"")

    def test_a_task_workers_codex_hands_it_over_through_its_own_hook(self):
        # Codex runs ~/.codex/hooks.json's copy beside the worker's `herdr-task _allow` and waits for both: this copy
        # steps aside, and the one _allow runs (HERDR_ASK_CHAINED) asks the card
        # its real argv (#866: the hook is inside a -c value, never a word of its own, and both put up a card)
        sys_path = os.path.join(ROOT, "mods", "tasks", "bin")
        code = f"import sys; sys.path.insert(0, {sys_path!r}); from herdr_task.launch import own_argv; import json; print(json.dumps(own_argv(['codex', 'go'])))"
        argv = json.loads(subprocess.run(["python3", "-c", code], capture_output=True, text=True, check=True).stdout)
        self.assertNotIn("_allow", argv)
        self.term({"state": "live", "status": "working", "argv": ["sh", "-c", "x", *argv]})
        out = self.out(self.start())
        self.assertEqual(out, b"")
        self.assertIsNone(self.waiting(0.2))
        p = self.start(HERDR_ASK_CHAINED="1")
        self.assertIsNotNone(self.waiting())
        p.kill()
        p.wait()
        p.stdout.close()

    def test_a_task_workers_claude_hands_it_over_through_its_own_hook(self):
        # SHEP-139: a Claude worker gets `herdr-task _allow` in its --settings (own_argv), so a machine without this hook in
        # ~/.claude/settings.json still asks on the card; where both run, this copy steps aside for the chained one
        sys_path = os.path.join(ROOT, "mods", "tasks", "bin")
        code = f"import sys; sys.path.insert(0, {sys_path!r}); from herdr_task.launch import own_argv; import json; print(json.dumps(own_argv(['claude', 'go'])))"
        argv = json.loads(subprocess.run(["python3", "-c", code], capture_output=True, text=True, check=True).stdout)
        self.term({"state": "live", "status": "working", "argv": ["sh", "-c", "x", *argv]})
        self.assertEqual(self.out(self.start()), b"")
        self.assertIsNone(self.waiting(0.2))
        p = self.start(HERDR_ASK_CHAINED="1")
        self.assertIsNotNone(self.waiting())
        p.kill()
        p.wait()
        p.stdout.close()

    def test_a_brief_that_names_the_hook_is_no_worker_hook(self):
        # only the --settings that follows the flag counts, not any argument that mentions it
        self.term({"state": "live", "status": "working", "argv": ["claude", "fix ` _allow --command ` in launch.py"]})
        p = self.start()
        self.assertIsNotNone(self.waiting())
        p.kill()
        p.wait()
        p.stdout.close()

    def test_without_hc_only_while_a_chat_shows_it(self):
        # no hc or jq: it can't tell the terminal answered, so only a fresh flag brings the card
        env = {"PATH": "/usr/bin:/bin" if not os.path.exists("/usr/bin/hc") else "/bin"}
        shutil.rmtree(self.bin)
        out = self.out(self.start(**env))
        self.assertEqual(out, b"")
        self.assertIsNone(self.waiting(0.2))

    # #1078 #1137 #1141 #1145 #1146: Codex shows nothing while its hook waits (only "Running hook", the task Working),
    # so a card no window or web page picked up (seen/<id>) goes back to Codex's own prompt in seconds, not 30 minutes.
    CODEX_REQ = {**REQ, "turn_id": "turn-1", "session_id": "s-1"}

    def test_codex_ask_nobody_shows_goes_back_to_its_terminal_fast(self):
        p = self.start(req=self.CODEX_REQ, HERDR_ASK_SEEN_WAIT="1")
        ask = self.waiting()
        self.assertIsNotNone(ask, "it still asks the chat first")
        self.assertEqual(self.out(p), b"", "no decision: Codex asks in its terminal")
        # seen waits 1 s: three looks and the one at its start. The default 20 s would be 67, however loaded the machine
        self.assertLessEqual(len(self.served()), 6)
        with open(os.path.join(self.asks, "end", ask)) as f:
            self.assertIn("so it went back to Codex", f.read())
        self.assertFalse(os.path.exists(os.path.join(self.asks, "req", ask + ".json")), "its card closes")

    def test_codex_ask_a_card_shows_waits_for_its_answer(self):
        p = self.start(req=self.CODEX_REQ, HERDR_ASK_SEEN_WAIT="1")
        ask = self.waiting()
        os.makedirs(os.path.join(self.asks, "seen"), exist_ok=True)
        open(os.path.join(self.asks, "seen", ask), "w").close()
        time.sleep(2)
        self.assertIsNone(p.poll(), "a card shows it: still waiting for the person")
        with open(os.path.join(self.asks, "ans", ask + ".json"), "w") as f:
            f.write(ALLOW)
        self.assertEqual(json.loads(self.out(p)), json.loads(ALLOW))
        self.assertFalse(os.path.exists(os.path.join(self.asks, "seen", ask)), "its mark goes with it")

    # SF-289: Codex runs its PermissionRequest hooks before its own reviewer ("Approve for me", approvals_reviewer
    # auto_review), which gets the request only once the hook gave no decision. The lines are as Codex 0.180.0 writes them.
    def rollout(self, *lines, end="\n"):
        fd, path = tempfile.mkstemp(suffix=".jsonl", dir=self.tmp)   # its own: a test makes several before it runs them
        with os.fdopen(fd, "w") as f:
            f.write("\n".join(x if isinstance(x, str) else json.dumps(x, separators=(",", ":")) for x in lines) + end)
        return {**self.CODEX_REQ, "transcript_path": path}

    @staticmethod
    def turn(reviewer, turn="turn-1", policy="on-request"):
        return {"type": "turn_context", "payload": {"turn_id": turn, "approval_policy": policy, **({"approvals_reviewer": reviewer} if reviewer else {})}}

    @staticmethod
    def switched(reviewer, policy="on-request"):
        return {"type": "event_msg", "payload": {"type": "thread_settings_applied", "thread_settings": {
            "approval_policy": policy, "approvals_reviewer": reviewer}}}

    CALL = {"type": "response_item", "payload": {"type": "function_call", "name": "exec_command", "arguments": "{}"}}

    def left_to_codex(self, req, **env):
        """The hook says nothing at once and leaves no trace of a card: no request, no end line."""
        self.assertEqual(self.out(self.start(req=req, **env), timeout=30), b"")
        for d in ("req", "end", "seen"):
            at = os.path.join(self.asks, d)
            self.assertEqual(os.listdir(at) if os.path.isdir(at) else [], [], d)

    def cards(self, req, why):
        p = self.start(req=req)
        try:
            self.assertIsNotNone(self.waiting(20), why)
        finally:
            p.kill()
            p.wait()
            p.stdout.close()
            shutil.rmtree(self.asks, ignore_errors=True)

    def test_approve_for_me_leaves_the_request_to_codexs_reviewer(self):
        for lines in ([self.turn("auto_review"), self.switched("auto_review"), self.CALL],
                      [self.turn("user", "turn-0"), self.CALL, self.switched("auto_review"), self.turn("auto_review"), self.CALL],
                      [self.turn("auto_review", policy={"granular": {"sandbox_approval": True}}), self.CALL],
                      [self.turn("guardian_subagent"), self.CALL],
                      # long after its turn began: further back than one read of the log's end
                      [self.turn("auto_review"), *[{"type": "response_item", "payload": {"type": "message", "text": "x" * 300_000}}] * 5]):
            self.left_to_codex(self.rollout(*lines))
        # a task worker's own hook hands it over the same way
        self.left_to_codex(self.rollout(self.turn("auto_review")), HERDR_ASK_CHAINED="1")

    def test_a_card_whenever_codexs_reviewer_may_not_decide(self):
        on = self.turn("auto_review")
        for why, req in {
            "off": self.rollout(self.turn("user"), self.CALL),
            "an older Codex, which doesn't say": self.rollout(self.turn(None), self.CALL),
            "switched off while it runs": self.rollout(on, self.CALL, self.switched("user"), self.CALL),
            "switched on while it runs: from the next turn only": self.rollout(self.turn("user"), self.switched("auto_review")),
            "on only in an earlier turn": self.rollout(self.turn("auto_review", "turn-0"), self.CALL),
            "a newer turn than the one asking": self.rollout(on, self.turn("auto_review", "turn-2")),
            "a policy the reviewer has no part in": self.rollout(self.turn("auto_review", policy="untrusted")),
            "a policy it doesn't know": self.rollout(self.turn("auto_review", policy="new")),
            "a reviewer it doesn't know": self.rollout(self.turn("somebody")),
            "a half-written switch": self.rollout(on, '{"type":"event_msg","payload":{"type":"thread_settings_applied","thr', end=""),
            "words in a message that look like it": self.rollout(self.turn("user"), {"type": "response_item", "payload": {"text": json.dumps(on)}}),
            "no log": {**self.CODEX_REQ, "transcript_path": os.path.join(self.tmp, "none.jsonl")},
            "no path": {**self.CODEX_REQ, "transcript_path": None},
            "an app's tool: each app can have a reviewer of its own": {**self.rollout(on), "tool_name": "mcp__codex_apps__mail__send"},
        }.items():
            with self.subTest(why):
                self.cards(req, why)

    def test_what_the_person_always_decides_stays_a_card(self):
        # accepting, merging, answering for the person, secrets, another agent's keys: never Codex's reviewer's to decide
        on = self.rollout(self.turn("auto_review"))
        spec = importlib.util.spec_from_file_location("codex_review", os.path.join(os.path.dirname(HOOK), "codex-review.py"))
        review = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(review)

        def decides(command, tool="Bash", key="command"):
            return review.decides({**on, "tool_name": tool, "tool_input": {key: command}})
        for c in ("herdr-task accept SHOP-2", "/x/bin/herdr-task merge SHOP-2 --folder /tmp/shop", "herdr-task --on vm-demo done SHOP-2",
                  "herdr-task answer SHOP-2 --ask t1.1.2 --allow", "herdr-task reply SHOP-2 'Yes' --persons-words", "herdr-task review-more SHOP-2",
                  "cd /tmp/shop && herdr-task accept SHOP-2", "'/x/herdr-task' \"accept\" SHOP-2", "herdr-task \\\n  accept SHOP-2", "python3 -m herdr_task accept SHOP-2",
                  "herdr-secret run API_KEY -- ./deploy", "herdr-secret env API_KEY --file .env", "hc keys t7 enter", "hc keys vm-demo/t7 down enter",
                  "herdr-task plan SHOP-2 --confirm", "herdr-task --folder /tmp/shop plan SHOP-2 --keep", "herdr-task feedback SHOP-2 \\\n --file",
                  "herdr-task machines find --go", "gh pr merge 12 --squash",
                  # a task that then merges by itself, and shortened flags (argparse takes them)
                  "herdr-task edit SHOP-2 --set merge='on its own'", "herdr-task add 'Fix a; then b' --set brief.merge=x", "herdr-task edit SHOP-2 --se review.rounds=9",
                  "herdr-task auto add 'Weekly' --every 'mon 9:00'", "herdr-task feedback SHOP-2 --fi", "herdr-task feedback 'x' --key k --no", "herdr-task tell deployer 'Go' --persons 'yes'",
                  "herdr-task start SHOP-2 --argv '[\"claude\"]'", "herdr-task add 'Fix a' --flags='--x'",
                  # words, keys and clicks can answer another agent's dialog, whichever tool brings them
                  "hc send t7 yes --force", "hc --json send t7 1", "/x/bin/hc connect", "hc attach t7", "hc interrupt t7", "herdr-core send t7 yes", "hc exec --on vm-demo hc send t7 yes",
                  "herdr-app do tasks:accept", "herdr-artifact note shop-1 'Fine'", ["herdr-task", "accept", "SHOP-2"],
                  "gh api graphql -f query='mutation { mergePullRequest(input: {}) { clientMutationId } }'", "herdr-task config --prefix AB", "herdr-task some-new-verb", "herdr-task acc'ep't SHOP-2",
                  "herdr-task show SHOP-2 && herdr-task accept SHOP-2", "gh api -X PUT repos/demo/shop/pulls/12/merge", "herdr-secret rm API_KEY", "gh -R demo/shop pr merge 12", ["bash", "-lc", "herdr-task accept SHOP-2"]):
            self.assertFalse(decides(c), c)
        self.assertFalse(decides("herdr-task accept SHOP-2\n", "write_stdin", "chars"), "typed into a shell it keeps open")
        for c in ("npm install", "herdr-task show SHOP-2", "herdr-task status SHOP-2 'Waiting to merge'", "herdr-secret list", "hc read t7", "herdr-task feedback 'The list hangs' --details 'x'", "herdr-task --on vm-demo list --all",
                  "herdr-task add 'Fix the menu' --folder /tmp/shop --after 3", "herdr-task start SHOP-2 --space sp1", "/x/bin/herdr-task ready SHOP-2 --summary 'Merges cleanly'",
                  "herdr-task tell deployer 'Done'", "hc run --bg 'npm test'", "hc read t7", "hc wait t7 --timeout 60", "hc exec --on vm-demo ls",
                  "herdr-app status", "herdr-artifact publish out --title 'Report'", "cat ~/.config/herdr-app/mods/chat/main.js", "sed -n 1,20p mods/tasks/bin/herdr_task/cli.py", "herdr-secret ask API_KEY --why 'deploy'",
                  "herdr-artifact publish /tmp/p --title 'How to accept a task'", "gh pr view 12", "git merge main"):
            self.assertTrue(decides(c), c)
        self.assertTrue(decides("+ run herdr-task accept SHOP-2", "apply_patch"), "a file that only says so")
        self.assertFalse(decides("", "mcp__github__merge_pull_request"))
        self.assertTrue(decides("", "mcp__github__get_pull_request"))

    ACCEPT = {"command": "herdr-task accept SHOP-2"}

    def test_the_persons_own_decision_never_falls_to_codexs_reviewer(self):
        # no decision from the hook means the reviewer decides in such a turn: an unread card waits on, and one sent back
        # to the terminal or left to its end is refused
        for turn in ([self.turn("auto_review")], [self.turn("auto_review"), self.switched("user")]):
            p = self.start(req={**self.rollout(*turn), "tool_input": self.ACCEPT}, HERDR_ASK_SEEN_WAIT="1")
            ask = self.waiting()
            self.assertIsNotNone(ask)
            time.sleep(3)
            self.assertIsNone(p.poll(), "unread: it still waits for the person")
            with open(os.path.join(self.asks, "req", ask + ".json")) as f:
                text = f.read()
            self.assertIn('"skepr_person":', text)   # what lib/inbox.js and the chat's close look for: never sent back by itself
            self.assertEqual(json.loads(text)["tool_input"], self.ACCEPT)
            open(os.path.join(self.asks, "ans", ask + ".json"), "w").close()   # "Answer in terminal"
            self.assertEqual(json.loads(self.out(p))["hookSpecificOutput"]["decision"]["behavior"], "deny")
        p = self.start(req={**self.rollout(self.turn("auto_review")), "tool_input": self.ACCEPT}, HERDR_ASK_WAIT="1")
        self.assertEqual(json.loads(self.out(p))["hookSpecificOutput"]["decision"]["behavior"], "deny")
        # its terminal read as blocked for a moment (another prompt there) is no answer to this card
        p = self.start(req={**self.rollout(self.turn("auto_review")), "tool_input": self.ACCEPT})
        ask = self.waiting()
        for state in ("blocked", "working"):
            n = len(self.served())
            self.term({"state": "live", "status": state, "argv": ["codex"]})
            end = time.time() + 30
            while time.time() < end and len(self.served()) < n + 3:
                time.sleep(0.05)
        self.assertIsNone(p.poll())
        open(os.path.join(self.asks, "ans", ask + ".json"), "w").close()
        self.assertEqual(json.loads(self.out(p))["hookSpecificOutput"]["decision"]["behavior"], "deny")
        # the person's own answer goes through as it is
        p = self.start(req={**self.rollout(self.turn("auto_review")), "tool_input": self.ACCEPT})
        with open(os.path.join(self.asks, "ans", self.waiting() + ".json"), "w") as f:
            f.write(ALLOW)
        self.assertEqual(json.loads(self.out(p)), json.loads(ALLOW))

    def test_with_the_setting_off_an_accept_goes_back_to_the_terminal_as_before(self):
        p = self.start(req={**self.rollout(self.turn("user")), "tool_input": self.ACCEPT}, HERDR_ASK_SEEN_WAIT="1")
        self.assertEqual(self.out(p), b"")

    def test_without_its_helper_a_card(self):
        # a copy of the hook alone (an old sync): it can't tell, so the person is asked
        alone = os.path.join(self.tmp, "ask-hook.sh")
        shutil.copy(HOOK, alone)
        with mock.patch(__name__ + ".HOOK", alone):
            self.cards(self.rollout(self.turn("auto_review")), "no helper")

    def test_claude_ask_nobody_shows_keeps_waiting(self):
        # Claude shows its own prompt meanwhile: its card stays for a person who opens the chat later
        p = self.start(HERDR_ASK_SEEN_WAIT="1")
        self.assertIsNotNone(self.waiting())
        time.sleep(2)
        self.assertIsNone(p.poll())
        p.kill()
        p.wait()
        p.stdout.close()


if __name__ == "__main__":
    unittest.main()
