"""SF-186: who a session is, told to it in one line (herdr_task/who.py): the same role as the window (core/roles.cases.json, which
core/roles.test.js runs too), the start note's line, and the one message a running session gets when the person gives it a role,
changes it or takes it away. hc is faked (terminals are dicts), the files are a throwaway folder's; nothing is sent."""
import home_guard  # noqa: F401
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import unittest
from unittest import mock

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
BIN = os.path.join(ROOT, "mods", "tasks", "bin")
sys.path.insert(0, BIN)

from herdr_task import assistant_settings, news, projects, reactions, revive, settings, who  # noqa: E402

SITE, API, OFF = ("sp" + c * 32 for c in "abc")
PROJECTS = {"version": 1, "machine": "mac-a", "names": {SITE: "shop-site", API: "shop-api", OFF: "~"},
            "projects": {"shop": {"title": "Shop", "lead": SITE, "members": [API]}}}
SID = "0f0e0d0c-1111-2222-3333-444455556666"


class Shared(unittest.TestCase):
    """The window and herdr-task say the same."""

    def test_the_roles_and_the_names(self):
        with open(os.path.join(ROOT, "core", "roles.cases.json"), encoding="utf-8") as f:
            cases = json.load(f)
        for c in cases["roles"]:
            self.assertEqual(who.role_of({"labels": c["labels"], "template": c.get("template")}, c.get("lead", False)), c["role"], c["why"])
        for raw, want in cases["clean"]:
            self.assertEqual(who.clean(raw, who.MAX_ROLE), want)

    def test_the_labels_and_the_lengths(self):
        with open(os.path.join(ROOT, "core", "roles.js"), encoding="utf-8") as f:
            text = f.read()
        self.assertIn(f'OWN = "{who.OWN}", OWN_ABOUT = "{who.OWN_ABOUT}"', text)
        self.assertIn(f"MAX_ROLE = {who.MAX_ROLE}, MAX_ABOUT = {who.MAX_ABOUT}", text)


class World(unittest.TestCase):
    def setUp(self):
        self.dir = tempfile.mkdtemp()
        self.addCleanup(shutil.rmtree, self.dir, True)
        self.terms, self.sent, self.asked, self.projects, self.busy, self.off = {}, [], [], PROJECTS, False, False

        def hc_json(*args):
            self.asked.append(args)
            k = self.terms.get(args[1]) if args[0] == "get" else None
            return json.loads(json.dumps(k)) if k else None

        def label(addr, pairs):
            for kv in pairs:
                k, _, v = kv.partition("=")
                self.terms[addr]["labels"].pop(k, None)
                if v:
                    self.terms[addr]["labels"][k] = v

        def run(args, **_):
            self.assertEqual(args[:2], ["hc", "label"])
            label(args[2], args[3:])
            return subprocess.CompletedProcess(args, 0, "", "")

        def send(addr, text, labels=None, **_):
            if self.busy:
                return False
            self.sent.append((addr, text))
            label(addr, [f"{k}={v}" for k, v in labels.items()])
            return True
        for mod, name, value in ((who, "hc_json", hc_json), (assistant_settings, "hc_json", hc_json), (who, "run", run),
                                 (reactions, "run", run), (assistant_settings, "run", run), (who, "ROLES", os.path.join(self.dir, ".roles.json")),
                                 (settings, "SETTINGS", os.path.join(self.dir, "settings.json")), (projects, "read", lambda: self.projects),
                                 (who, "addon_off", lambda name: self.off), (news, "news_send", send), (revive, "task_of", lambda k: {"space": SITE})):
            p = mock.patch.object(mod, name, value)
            p.start()
            self.addCleanup(p.stop)

    def term(self, addr="t1", turn=3, session=SID, **labels):
        labels = {k.replace("_", "."): v for k, v in labels.items() if v}
        if session:
            labels["herdr.resume"] = json.dumps({"own": True, "session": session})
        self.terms[addr] = {"address": addr, "state": "live", "turn": turn, "cwd": "/w/shop", "status": {"app": "claude-code", "state": "idle"},
                            "foreground": {"name": "claude", "pid": 7}, "labels": labels}
        return self.terms[addr]

    def give(self, addr, role, about=""):
        labels = self.terms[addr]["labels"]
        for k, v in ((who.OWN, role), (who.OWN_ABOUT, about)):
            labels.pop(k, None)
            if v:
                labels[k] = v

    def tick(self):
        report, quiet = {}, {}
        who.who_pass(report, quiet, json.loads(json.dumps(list(self.terms.values()))))
        self.quiet = quiet
        return report


class Line(World):
    def line(self, k):
        return who.start_note(k["address"], k)

    def test_the_words(self):
        """The research's four, and what else a session can be."""
        site, api = {"herdr_space": SITE}, {"herdr_space": API}
        named = self.term(**site, where="shop-site / Checkout notes")
        self.assertEqual(self.line(named), 'You are the session "Checkout notes" in shop-site (project Shop; its lead: the Assistant of shop-site).')
        k = self.term(**api, where="shop-api / Deploys")
        self.give("t1", "Deployer", "you put shop-site and shop-api on staging and live")
        self.assertEqual(self.line(k), "You are the Deployer in shop-api (project Shop; its lead: the Assistant of shop-site): "
                                       "you put shop-site and shop-api on staging and live.")
        k = self.term(herdr_task="shop#4", herdr_task_space=SITE)
        k["labels"] = {"herdr.task": "shop#4", "herdr.task.space": SITE}
        k["name"] = "shop-4-card-form"
        self.assertEqual(self.line(k), "You are a Worker in shop-site (project Shop), on SHOP-4.")
        k = self.term()
        k["labels"], k["name"] = {"herdr.task": "shop#4", "herdr.role": "reviewer"}, "shop-4-review"
        self.assertEqual(self.line(k), "You are a Reviewer in shop-site (project Shop), on SHOP-4.")
        k["labels"]["herdr.role"] = "helper"
        self.assertEqual(self.line(k), "You are a helper in shop-site (project Shop), on SHOP-4.")
        self.assertEqual(self.line(self.term(**site, herdr_role="coordinator")), "You are the Assistant of shop-site, the lead of project Shop.")
        self.assertEqual(self.line(self.term(**api, herdr_role="coordinator")),
                         "You are the Assistant of shop-api (project Shop; its lead: the Assistant of shop-site).")

    def test_a_tab_that_leads(self):
        self.projects = {**PROJECTS, "projects": {"shop": {"title": "Shop", "lead": f"tab:{SITE}#Lead", "members": [API]}}}
        k = self.term(herdr_space=SITE, where="shop-site / Lead")
        self.give("t1", "Designer")
        self.assertEqual(self.line(k), "You are the Lead of project Shop, in shop-site.")
        self.assertEqual(self.terms["t1"]["labels"][who.LABEL], "-")
        self.assertEqual(self.line(self.term(herdr_space=API, where="shop-api / Notes")),
                         'You are the session "Notes" in shop-api (project Shop; its lead: the tab "Lead" in shop-site).')
        self.assertEqual(self.line(self.term(herdr_space=SITE, herdr_role="coordinator")),
                         'You are the Assistant of shop-site (project Shop; its lead: the tab "Lead" in shop-site).')

    def test_behind_a_chat(self):
        """A session in Chat view has no herdr.space: `where` says it. Two spaces of one name: neither."""
        chat = {"herdr_chat": "p1"}
        place = "in shop-api (project Shop; its lead: the Assistant of shop-site)"
        self.assertEqual(self.line(self.term(**chat, where="shop-api / Notes")), f'You are the session "Notes" {place}.')
        k = self.term(**chat, where="shop-api / Notes")
        self.give("t1", "Deployer")
        self.assertEqual(self.line(k), f"You are the Deployer {place}.")
        twice = {**PROJECTS["names"], OFF: "shop-api", f"vm-demo/{'sp' + 'd' * 32}": "shop-site"}
        self.projects = {**PROJECTS, "names": twice}
        self.assertEqual(self.line(self.term(**chat, where="shop-api / Notes")), 'You are the session "Notes" in shop-api.')
        self.assertIn("(project Shop;", self.line(self.term(**chat, where="shop-site / Notes")))  # the other is on another machine
        for space, name, shown in ((SITE, "shop-site", "shop-site"), (OFF, "~", "Home")):
            self.projects = {**PROJECTS, "projects": {"shop": {"title": "Shop", "lead": f"tab:{space}#Lead", "members": []}}}
            for labels in (chat, {"herdr_space": space}):
                k = self.term(**labels, where=f"{name} / Lead")
                self.give("t1", "Designer")
                self.assertEqual(self.line(k), f"You are the Lead of project Shop, in {shown}.")

    def test_what_is_not_known_is_left_out(self):
        self.projects = None
        self.assertEqual(self.line(self.term(herdr_space=SITE, where="shop-site / Claude Code")), "You are a session in shop-site.")
        self.assertEqual(self.line(self.term(herdr_space=SITE, where="shop-site / tb1f")), "You are a session in shop-site.")
        self.assertEqual(self.line(self.term()), "")
        k = self.term()
        self.give("t1", "Designer")
        self.assertEqual(self.line(k), "You are the Designer.")
        self.assertEqual(self.line(self.term(herdr_role="coordinator")), "You are the Assistant.")

    def test_a_home_space_is_home_and_a_name_stays_in_its_place(self):
        self.projects = PROJECTS
        self.assertEqual(self.line(self.term(herdr_space=OFF, where="~ / Notes")), 'You are the session "Notes" in Home.')
        self.assertEqual(self.line(self.term(herdr_space=SITE, where='shop-site / a "b" <c> / d')),
                         "You are the session \"a 'b' c / d\" in shop-site (project Shop; its lead: the Assistant of shop-site).")

    def test_every_start_note_begins_with_it(self):
        self.term(herdr_space=SITE, where="shop-site / Notes", session=None)
        self.assertRegex(assistant_settings.session_note("t1"), r'^You are the session "Notes" in shop-site \(.*\)\.\nOther sessions: [^\n]+\nReactions ')
        self.term(herdr_space=SITE, herdr_role="coordinator", session=None)
        self.assertRegex(assistant_settings.session_note("t1"), r"^You are the Assistant of shop-site, the lead of project Shop\.\nOther sessions: [^\n]+\nYour settings")
        with mock.patch.object(who, "start_note", side_effect=OSError):
            self.assertRegex(assistant_settings.session_note("t1"), r"^Other sessions: [^\n]+\nYour settings")
        self.assertEqual(assistant_settings.session_note("t404"), "")


class Told(World):
    def test_given_changed_and_taken_away_once_each(self):
        self.term(herdr_space=SITE, where="shop-site / Gift cards")
        self.assertEqual(self.tick(), {})
        end = r" Nothing to answer: carry on with what you were doing; if nothing, reply only <hc no-reply/>\.</herdr-setting>$"
        place = "in shop-site (project Shop; its lead: the Assistant of shop-site)"
        for role, about, value, words in (
                ("Designer", "you own how the shop looks", "Designer", f"The person gave you a role. You are the Designer {place}: you own how the shop looks."),
                ("Designer", "", "Designer", f"What your role is for changed. You are the Designer {place}."),
                ("Tester", "", "Tester", f"The person changed your role: you are no longer the Designer. You are the Tester {place}."),
                ("", "", "none", f'The person took your role (Tester) away: do your work without it. You are the session "Gift cards" {place}.')):
            self.give("t1", role, about)
            self.assertEqual([r["now"] for r in self.tick()["roles"]], [role or None])
            self.assertRegex(self.sent[-1][1], f'^<herdr-setting name="role" value="{value}" scope="session">{re.escape(words)}{end}')
            n = len(self.sent)
            self.assertEqual(self.tick(), {})
            self.assertEqual(len(self.sent), n)
        self.assertEqual(len(self.sent), 4)

    def test_nothing_changed_asks_nothing(self):
        self.term()
        self.give("t1", "Designer")
        self.tick()
        self.asked.clear()
        self.tick()
        self.assertEqual(self.asked, [])

    def test_the_person_is_writing_it_waits(self):
        self.term()
        self.give("t1", "Designer")
        self.busy = True
        self.assertEqual(self.tick(), {})
        self.busy = False
        self.assertEqual(len(self.tick()["roles"]), 1)

    def test_a_session_that_just_started_hears_it_from_its_hook(self):
        self.term(turn=0)
        self.give("t1", "Designer")
        self.assertEqual(self.tick(), {})
        assistant_settings.session_note("t1")
        self.terms["t1"]["turn"] = 1
        self.assertEqual(self.tick(), {})
        self.assertEqual(self.sent, [])

    def test_who_is_left_alone(self):
        """Skepr's own roles, the project's lead, a shell, another program, a session that ended, and all with the chat off."""
        self.projects = {**PROJECTS, "projects": {"shop": {"title": "Shop", "lead": f"tab:{SITE}#Lead", "members": []}}}
        self.term("t1", herdr_role="coordinator")
        self.term("t2", herdr_task="shop#4")
        self.term("t3", herdr_role="reviewer")
        self.term("t4", herdr_space=SITE, where="shop-site / Lead")
        self.term("t5")["foreground"] = {"name": "zsh", "argv": ["zsh"]}
        self.term("t6")["status"] = {"app": "vim"}
        self.term("t7")["state"] = "exited"
        for a in self.terms:
            self.give(a, "Designer")
        self.tick()
        self.term("t8")
        self.give("t8", "Designer")
        self.off = True
        self.tick()
        self.assertEqual(self.sent, [])

    def test_a_read_chat_stays_read(self):
        self.term(herdr_chat_read="3")
        self.give("t1", "Designer")
        self.tick()
        self.assertEqual(list(self.quiet), ["t1"])


class Resumed(World):
    def test_a_conversation_resumed_elsewhere_brings_its_role(self):
        self.term("t1")
        self.give("t1", "Designer", "you own how the shop looks")
        self.tick()
        self.term("t2", session=None, turn=0)
        note = assistant_settings.session_note("t2", SID)
        self.assertTrue(note.startswith("You are the Designer: you own how the shop looks.\n"), note[:80])
        self.assertEqual(self.terms["t2"]["labels"][who.OWN], "Designer")
        # another conversation doesn't; one with a role of its own keeps it; a task's agent has Skepr's
        self.term("t3", session=None)
        assistant_settings.session_note("t3", "ffffffff-0000")
        self.term("t4", session=None)
        self.give("t4", "Tester")
        assistant_settings.session_note("t4", SID)
        self.term("t5", session=None, herdr_task="shop#4")
        assistant_settings.session_note("t5", SID)
        self.assertEqual([self.terms[a]["labels"].get(who.OWN) for a in ("t3", "t4", "t5")], [None, "Tester", None])

    def test_a_role_taken_away_stays_away(self):
        self.term("t1")
        self.give("t1", "Designer")
        self.tick()
        self.give("t1", "")
        assistant_settings.session_note("t1", SID)  # resumed in place before the next look
        self.assertNotIn(who.OWN, self.terms["t1"]["labels"])
        self.tick()
        self.term("t2", session=None)
        assistant_settings.session_note("t2", SID)
        self.assertNotIn(who.OWN, self.terms["t2"]["labels"])

    def test_a_codex_conversation_too(self):
        """It has no herdr.resume record: its hook's session id is on its terminal."""
        self.term("t1", session=None)["status"] = {"app": "codex"}
        assistant_settings.session_note("t1", SID)
        self.give("t1", "Designer")
        self.assertEqual(len(self.tick()["roles"]), 1)
        self.term("t2", session=None)
        self.assertTrue(assistant_settings.session_note("t2", SID).startswith("You are the Designer."))

    def test_taken_away_and_restarted_at_once(self):
        """Before the tick looked: the terminal that takes over has the conversation's label (restart.sh), and no role."""
        self.term("t1")
        self.give("t1", "Designer")
        self.tick()
        self.term("t2", session=None, herdr_who_session=SID)
        assistant_settings.session_note("t2", SID)
        self.assertNotIn(who.OWN, self.terms["t2"]["labels"])

    def test_open_in_two_tabs_and_taken_away_in_one(self):
        self.term("t1")
        self.give("t1", "Designer")
        self.tick()
        self.term("t2", session=None)
        assistant_settings.session_note("t2", SID)
        self.tick()
        kept = os.stat(who.ROLES)
        self.tick()
        self.assertEqual(os.stat(who.ROLES), kept, "the file is left alone")
        self.assertEqual(who.read_roles()[SID]["at"], "t1")
        self.give("t2", "")
        self.tick()
        assistant_settings.session_note("t2", SID)  # its context was compacted
        self.assertNotIn(who.OWN, self.terms["t2"]["labels"])
        self.assertEqual(self.terms["t1"]["labels"][who.OWN], "Designer")

    def test_the_file_is_kept_short_and_a_broken_one_is_none(self):
        with open(who.ROLES, "w") as f:
            json.dump({f"s{i}": {"role": "Tester", "at": "t9", "seen": i} for i in range(300)}, f)
        self.term("t1")
        self.give("t1", "Designer")
        self.tick()
        kept = who.read_roles()
        self.assertEqual((len(kept), SID in kept, "s0" in kept), (who.KEEP, True, False))
        for text in ("{", "[]", "3"):
            with open(who.ROLES, "w") as f:
                f.write(text)
            self.assertEqual(who.read_roles(), {})

    def test_the_hooks_session_id(self):
        """From the hook's stdin; nothing there, or something else, is no session, and it never hangs."""
        code = f"import sys; sys.path.insert(0, {BIN!r}); from herdr_task.who import hook_session; print(hook_session())"
        ask = lambda **k: subprocess.run([sys.executable, "-c", code], capture_output=True, text=True, timeout=30, **k).stdout.strip()
        self.assertEqual(ask(input=json.dumps({"session_id": SID, "source": "resume"})), SID)
        for text in ("", "{", "[]", json.dumps({"session_id": "a b; c"})):
            self.assertEqual(ask(input=text), "None")
        r, w = os.pipe()  # open, and nobody writes
        try:
            self.assertEqual(ask(stdin=r), "None")
        finally:
            os.close(r)
            os.close(w)


if __name__ == "__main__":
    unittest.main()
