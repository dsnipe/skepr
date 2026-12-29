"""SHEP-50 / SF-50: a question card answered from the keyboard in the window's chat: 1-9 pick, Up/Down move a cursor,
Enter sends, Esc leaves the message box for the card. Only with the box empty (typing is never taken), and only for a
questions card (the folder-trust dialog and permissions take no keys). mods/chat/cards.js (the real AskCards) and
main.js's askCard()/askKey() are run in node with the window's toolkit stubbed."""
import home_guard  # noqa: F401  (first: every test on a throwaway home)
import json
import os
import re
import shutil
import subprocess
import tempfile
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
def read(*parts):
    with open(os.path.join(ROOT, *parts), encoding="utf-8") as f:
        return f.read()


CARDS = read("mods", "chat", "cards.js")
MAIN = read("mods", "chat", "main.js")
ASKS = os.path.join(ROOT, "mods", "chat", "core", "asks.js")
TURN = os.path.join(ROOT, "mods", "chat", "core", "turn.js")
MAIN_KEY = read("mods", "chat", "main-key.js")

ASK = re.search(r"\n  askCard\(\) \{\n.*?\n  \}\n", MAIN, re.S)
KEY = re.search(r"\n  askKey\(e, cx\) \{\n.*?\n  \}\n", MAIN, re.S)

HARNESS = r"""
%(cards)s
const calls = [];
const mk = (owner) => ({ reply: (ask, text) => calls.push({ reply: JSON.parse(text || "{}") }), toTerminal() {}, chatAbout() {} });
const focus = { focus() { calls.push({ focus: true }); } };
const cx = { stop_propagation() { calls.push({ stop: true }); }, notify() {} };
const key = (k, m = {}) => ({ key: k, modifiers: m });
const req = (qs) => ({ tool_name: "AskUserQuestion", tool_input: { questions: qs } });
const Q = (text, labels, extra = {}) => ({ question: text, header: text.slice(0, 5), options: labels.map((l) => ({ label: l, description: "" })), ...extra });
const cards = new AskCards(mk(), focus);
const run = %(scenario)s;
console.log(JSON.stringify(run({ AskCards, cards, words, key, req, Q, cx, calls, focus, mainSpent, at: (t) => { Date.now = () => t; }, askCard: %(askCard)s, askKey: %(askKey)s })));
"""


def node(scenario):
    src = CARDS
    src = re.sub(r'import \{ div \} from "gpui-kit";', "const div = () => ({});", src)
    src = re.sub(r'import \{ InputState \} from "gpui-base";', "const InputState = { new: () => { const b = { text: '', on_: {}, value: () => b.text, release() {}, on(k, f) { b.on_[k] = f; }, focus() { focus.on = false; b.on_.focus(); } }; return b; } };", src)
    src = src.replace('from "./core/asks.js"', 'from "%s"' % ASKS)
    src = src.replace("export class", "class").replace("export const", "const")
    src = "import { words, allow, deny, answer, answers, annotationsOf, chatAbout, dismiss, release } from '%s';\n" % ASKS + re.sub(r'import \{ allow.*?\n', "", src)
    # the main key's own module, on a made-up shared state and a macOS window
    main_key = re.sub(r'import \{[^}]*\} from "herdr";', "const kept = {}; const shared = (k) => kept[k]; const setShared = (k, v) => { kept[k] = v; }; const window = () => ({ platform: 'macos' });", MAIN_KEY)
    main_key = main_key.replace('from "./core/turn.js"', 'from "%s"' % TURN).replace("export ", "")
    src = main_key + re.sub(r'import \{[^}]*\} from "./main-key.js";', "", src)
    script = HARNESS % {"cards": src, "scenario": scenario, "askCard": "null", "askKey": "null"}
    with tempfile.TemporaryDirectory() as d:
        p = os.path.join(d, "t.mjs")
        with open(p, "w") as f:
            f.write(script)
        out = subprocess.run(["node", p], capture_output=True, text=True)
        if out.returncode:
            raise AssertionError(out.stderr)
    return json.loads(out.stdout)


class Keys(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        if shutil.which("node") is None:
            raise unittest.SkipTest("no node")

    def test_digit_then_enter_sends_one_question(self):
        r = node("""({ cards, words, req, Q, key, cx, calls }) => {
          const ask = { id: "a", req: req([Q("Which?", ["A", "B", "C"])]) }; ask.words = words(ask.req);
          cards.key(ask, key("2"), cx, true); const mid = calls.filter((c) => c.reply).length;
          cards.key(ask, key("enter"), cx, true);
          return { mid, replies: calls.filter((c) => c.reply).map((c) => c.reply.hookSpecificOutput.decision.updatedInput.answers) };
        }""")
        self.assertEqual(r["mid"], 0)
        self.assertEqual(r["replies"], [{"Which?": "B"}])

    def test_arrows_move_and_enter_picks_then_sends(self):
        r = node("""({ cards, words, req, Q, key, cx, calls }) => {
          const ask = { id: "a", req: req([Q("Which?", ["A", "B", "C"])]) }; ask.words = words(ask.req);
          for (const k of ["enter", "down", "down", "up", "enter"]) cards.key(ask, key(k), cx, true);
          return calls.filter((c) => c.reply).map((c) => c.reply.hookSpecificOutput.decision.updatedInput.answers);
        }""")
        # the first Enter only brings the cursor up (on A); down, down, up lands on B; Enter picks and sends
        self.assertEqual(r, [{"Which?": "B"}])

    def test_a_stray_enter_answers_nothing(self):
        r = node("""({ cards, words, req, Q, key, cx, calls }) => {
          const ask = { id: "a", req: req([Q("Which?", ["A", "B"])]) }; ask.words = words(ask.req);
          cards.key(ask, key("enter"), cx, true);
          return calls.filter((c) => c.reply).length;
        }""")
        self.assertEqual(r, 0)

    def test_several_questions_go_on_and_enter_submits_at_the_end(self):
        r = node("""({ cards, words, req, Q, key, cx, calls }) => {
          const ask = { id: "a", req: req([Q("First?", ["A", "B"]), Q("Second?", ["C", "D"])]) }; ask.words = words(ask.req);
          cards.key(ask, key("1"), cx, true); cards.key(ask, key("2"), cx, true);
          const step = cards.state(ask).step; const early = calls.filter((c) => c.reply).length;
          cards.key(ask, key("enter"), cx, true);
          return { step, early, replies: calls.filter((c) => c.reply).map((c) => c.reply.hookSpecificOutput.decision.updatedInput.answers) };
        }""")
        self.assertEqual(r["step"], 2)
        self.assertEqual(r["early"], 0)
        self.assertEqual(r["replies"], [{"First?": "A", "Second?": "D"}])

    def test_esc_from_the_box_leaves_it_for_the_card_and_a_second_dismisses(self):
        r = node("""({ cards, words, req, Q, key, cx, calls }) => {
          const ask = { id: "a", req: req([Q("Which?", ["A", "B"])]) }; ask.words = words(ask.req);
          cards.key(ask, key("escape"), cx, true);
          const first = { keyed: cards.keyed?.id, focus: calls.some((c) => c.focus), replies: calls.filter((c) => c.reply).length };
          cards.key(ask, key("escape"), cx, false);
          return { first, replies: calls.filter((c) => c.reply).length };
        }""")
        self.assertEqual(r["first"], {"keyed": "a", "focus": True, "replies": 0})
        self.assertEqual(r["replies"], 1)

    def test_modifier_keys_are_left_alone(self):
        r = node("""({ cards, words, req, Q, key, cx, calls }) => {
          const ask = { id: "a", req: req([Q("Which?", ["A", "B"])]) }; ask.words = words(ask.req);
          return [cards.key(ask, key("1", { platform: true }), cx, true), cards.key(ask, key("enter", { control: true }), cx, true), calls.length];
        }""")
        self.assertEqual(r, [False, False, 0])

    def test_a_permission_card_takes_no_keys_from_the_box(self):
        r = node("""({ cards, words, key, cx, calls }) => {
          const ask = { id: "p", req: { tool_name: "Bash", tool_input: { command: "ls" } } }; ask.words = words(ask.req);
          return [cards.key(ask, key("1"), cx, true), cards.key(ask, key("enter"), cx, true), cards.key(ask, key("escape"), cx, true), calls.length];
        }""")
        self.assertEqual(r, [False, False, False, 0])

    def test_from_the_box_only_the_keys_the_box_does_not_use(self):
        # Tab fills in the box's suggested message, Left and Right move its caret: never taken from it
        r = node("""({ cards, words, req, Q, key, cx, calls }) => {
          const ask = { id: "a", req: req([Q("First?", ["A", "B"]), Q("Second?", ["C", "D"])]) }; ask.words = words(ask.req);
          return [cards.key(ask, key("tab"), cx, true), cards.key(ask, key("left"), cx, true), cards.key(ask, key("right"), cx, true), calls.length,
            cards.key(ask, key("right"), cx, false)];
        }""")
        self.assertEqual(r, [False, False, False, 0, True])

    def test_multi_select_picks_then_enter_sends(self):
        r = node("""({ cards, words, req, Q, key, cx, calls }) => {
          const ask = { id: "m", req: req([Q("Which?", ["A", "B", "C"], { multiSelect: true })]) }; ask.words = words(ask.req);
          cards.key(ask, key("1"), cx, true); cards.key(ask, key("3"), cx, true); cards.key(ask, key("enter"), cx, true);
          return calls.filter((c) => c.reply).map((c) => c.reply.hookSpecificOutput.decision.updatedInput.answers);
        }""")
        self.assertEqual(r, [{"Which?": "A, C"}])


class MainKey(unittest.TestCase):
    """SF-269: Cmd+Enter presses the main button of the card that holds the keyboard."""

    @classmethod
    def setUpClass(cls):
        if shutil.which("node") is None:
            raise unittest.SkipTest("no node")

    # a permission card gone to at 10 s; whole: whether all of it was on screen
    CARD = """const cmd = (more = {}) => ({ ...key("enter", { platform: true }), ...more });
          const said = () => calls.filter((c) => c.reply).length;
          const mk = (id, command = "ls") => { const a = { id, req: { tool_name: "Bash", tool_input: { command } } }; a.words = words(a.req); return a; };
          let whole = true; cards.host.whole = () => whole;
          const go = (a, t) => { at(t); cards.pressed(a); cards.strips(a); };
          """

    def test_it_allows_a_permission_seen_whole_and_only_from_the_card(self):
        r = node("({ cards, words, key, cx, calls, at }) => { " + self.CARD + """
          const a = mk("a"); go(a, 10000); at(12000);
          const box = [cards.key(a, cmd(), cx, true), said()];
          whole = false; cards.key(a, cmd(), cx); const unread = said();
          whole = true; at(13000); cards.key(a, key("enter"), cx); const plain = said();
          cards.key(a, cmd(), cx);
          return { box, unread, plain, said: said(), how: calls.find((c) => c.reply).reply.hookSpecificOutput.decision.behavior };
        }""")
        self.assertEqual(r, {"box": [False, 0], "unread": 0, "plain": 0, "said": 1, "how": "allow"})

    def test_a_card_just_come_or_a_held_key_answers_nothing(self):
        r = node("({ cards, words, key, cx, calls, at }) => { " + self.CARD + """
          const a = mk("a"), b = mk("b", "rm -r build"); go(a, 10000);
          at(10100); cards.key(a, cmd(), cx); const soon = said();
          for (let t = 11000; t < 13000; t += 40) { at(t); cards.key(a, cmd(t > 11000 ? { is_held: true } : {}), cx); }
          const once = said();
          go(b, 13020);
          for (let t = 13040; t < 16000; t += 40) { at(t); cards.strips(b); cards.key(b, cmd(), cx); }
          return { soon, once, held: said() };
        }""")
        self.assertEqual(r, {"soon": 0, "once": 1, "held": 1})

    def test_the_message_box_is_not_sent_by_a_key_still_held(self):
        r = node("({ cards, words, key, cx, calls, at, mainSpent }) => { " + self.CARD + """
          const a = mk("a"); go(a, 10000); at(12000);
          const before = mainSpent(); cards.key(a, cmd(), cx);
          const held = []; for (let t = 12040; t < 14000; t += 40) { at(t); held.push(mainSpent()); }
          at(15000);
          return { before, held: held.every(Boolean), later: mainSpent() };
        }""")
        self.assertEqual(r, {"before": False, "held": True, "later": False})

    def test_a_request_too_long_to_show_is_never_allowed_by_it(self):
        r = node("({ cards, words, key, cx, calls, at }) => { " + self.CARD + """
          const a = mk("a", "x".repeat(5000)); go(a, 10000); at(12000); cards.key(a, cmd(), cx);
          return said();
        }""")
        self.assertEqual(r, 0)

    def test_questions_are_sent_once_answered(self):
        r = node("""({ cards, words, req, Q, key, cx, calls, at }) => {
          const a = { id: "q", req: req([Q("Which?", ["A", "B"])]) }; a.words = words(a.req);
          const cmd = key("enter", { platform: true }), said = () => calls.filter((c) => c.reply).length;
          at(10000); cards.pressed(a); cards.strips(a); at(11000); cards.key(a, cmd, cx); const empty = said();
          at(12000); cards.key(a, key("2"), cx); at(12500); cards.key(a, cmd, cx);
          return { empty, said: said(), answers: calls.find((c) => c.reply).reply.hookSpecificOutput.decision.updatedInput.answers };
        }""")
        self.assertEqual(r, {"empty": 0, "said": 1, "answers": {"Which?": "B"}})

    def test_an_answer_of_your_own_is_sent_from_its_box(self):
        out = node("""({ cards, words, key, req, Q, cx, calls, focus, at }) => {
  focus.is_focused = () => focus.on; focus.focus = () => { focus.on = true; };
  cx.timer = { after: (_ms, f) => f(cx) };
  at(1e6);
  const ask = { id: "a", words: words(req([Q("Scope?", ["Green", "Blue"])])), req: req([Q("Scope?", ["Green", "Blue"])]) };
  cards.pressed(ask); cards.openOther(ask, 0, cx);
  const b = cards.states.get("a").boxes[0], hint = () => cards.strips(ask).find((s) => s.key === "submit").ctls[0].hint;
  const out = { lit: cards.lit(ask), holds: cards.holdsKeys(), hint: hint() };
  const sent = () => calls.filter((c) => c.reply).length;
  at(1e6 + 2000); b.on_.submit({ secondary: true }, cx); out.empty = sent();
  b.text = "Red";
  at(1e6 + 4000); b.on_.submit({}, cx); out.plain = sent();
  at(1e6 + 6000); b.on_.submit({ secondary: true }, cx);
  out.sent = calls.filter((c) => c.reply).map((c) => JSON.stringify(c.reply).includes("Red"));
  return out;
}""")
        self.assertEqual(out, {"lit": True, "holds": True, "hint": "⌘⏎", "empty": 0, "plain": 0, "sent": [True]})

    def test_a_long_request_still_folded_says_to_unfold_it(self):
        out = node("""({ cards, words, focus }) => {
  focus.is_focused = () => true;
  const r = { tool_name: "Bash", tool_input: { command: Array.from({ length: 30 }, (_, i) => "echo " + i).join("\\n") } };
  const ask = { id: "p", words: words(r), req: r };
  cards.pressed(ask);
  const note = () => cards.strips(ask).find((s) => s.key === "actions").note;
  const folded = note(); cards.open.add("p");
  return [folded, note()];
}""")
        self.assertEqual(out, ["Show all and read to the end, then ⌘⏎", "Read to the end, then ⌘⏎"])

    def test_a_card_that_went_leaves_its_keys_to_no_other(self):
        r = node("({ cards, words, key, cx, calls, at }) => { " + self.CARD + """
          go(mk("a"), 10000); cards.keep(["b"]);
          return cards.keyed;
        }""")
        self.assertIsNone(r)


class FromTheBox(unittest.TestCase):
    """main.js askCard()/askKey(): the box's own words and attachments are never taken."""

    @classmethod
    def setUpClass(cls):
        if ASK is None or KEY is None or shutil.which("node") is None:
            raise unittest.SkipTest("askCard/askKey not found or no node")

    def script(self, state, key="1"):
        return "const o = { " + ASK.group(0).strip() + ",\n" + KEY.group(0).strip() + " };\n" + """
const st = %s;
const seen = [];
const mkOwner = (n) => ({ key: (ask, e, cx, fromBox) => { seen.push([n, ask.id, fromBox]); return true; } });
const self = { asks: st.asks.map((a) => ({ ...a })), cards: mkOwner("own"), codexCards: mkOwner("codex"), workerCards: mkOwner("worker"),
  codexAsk: st.codex ?? null, wasks: st.wasks ?? [], box: { value: () => st.box }, files: st.files ?? [], call: null, quote: st.quote ?? null,
  askCard: o.askCard };
console.log(JSON.stringify({ took: o.askKey.call(self, { key: %s }, {}), seen }));
""" % (json.dumps(state), json.dumps(key))

    def run_script(self, script):
        with tempfile.TemporaryDirectory() as d:
            p = os.path.join(d, "k.mjs")
            with open(p, "w") as f:
                f.write(script)
            out = subprocess.run(["node", p], capture_output=True, text=True, check=True).stdout
        return json.loads(out)

    def run_key(self, state):
        return self.run_script(self.script(state))

    Q = {"words": {"kind": "questions"}}

    def test_empty_box_one_question_card_takes_the_key(self):
        r = self.run_key({"box": "", "asks": [{"id": "a", **self.Q}]})
        self.assertEqual(r, {"took": True, "seen": [["own", "a", True]]})

    def test_words_in_the_box_are_never_taken(self):
        self.assertEqual(self.run_key({"box": "hel", "asks": [{"id": "a", **self.Q}]}), {"took": False, "seen": []})

    def test_an_attachment_counts_as_typing(self):
        self.assertEqual(self.run_key({"box": "", "files": [{}], "asks": [{"id": "a", **self.Q}]}), {"took": False, "seen": []})

    def test_a_permission_card_is_not_asked(self):
        self.assertEqual(self.run_key({"box": "", "asks": [{"id": "p", "words": {"kind": "permission"}}]}), {"took": False, "seen": []})

    def test_two_question_cards_wait_for_a_press(self):
        r = self.run_key({"box": "", "asks": [{"id": "a", **self.Q}, {"id": "b", **self.Q}]})
        self.assertEqual(r, {"took": False, "seen": []})

    def test_esc_clears_a_quoted_reply_before_it_leaves_the_box(self):
        script = self.script({"box": "", "quote": {"text": "hi"}, "asks": [{"id": "a", **self.Q}]}, "escape")
        self.assertEqual(self.run_script(script), {"took": False, "seen": []})

    def test_codex_question_card_takes_it(self):
        r = self.run_key({"box": "", "asks": [], "codex": {"id": "cq", **self.Q}})
        self.assertEqual(r, {"took": True, "seen": [["codex", "cq", True]]})


if __name__ == "__main__":
    unittest.main()
