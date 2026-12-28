"""SF-210: a project's lead is one session (herdr_task/leads.py): the mark on its terminal and the file that remembers it. The one
agent in the tab the person picked becomes it; then it stays the lead wherever it sits, and nobody becomes one by sitting in that tab.
hc is faked (terminals are dicts), the files are a throwaway folder's."""
import home_guard  # noqa: F401
import fcntl
import json
import os
import unittest
from unittest import mock

from test_who import API, PROJECTS, SID, SITE, World

from herdr_task import base, comeback, leads, projects, who

OTHER = "ffffffff-1111-2222-3333-444455556666"
TAB = f"{SITE}#Lead"


def shop(lead=f"tab:{SITE}#Lead", **more):
    return {**PROJECTS, "projects": {"shop": {"title": "Shop", "lead": lead, "members": [API]}}, **more}


class Leads(World):
    def setUp(self):
        super().setUp()
        self.projects = shop()
        for mod, name, value in ((leads, "run", self.hc), (leads, "FILE", os.path.join(self.dir, ".leads.json")), (base, "hc_json", who.hc_json)):
            p = mock.patch.object(mod, name, value)
            p.start()
            self.addCleanup(p.stop)

    def hc(self, args, **k):
        if args[2] not in self.terms:
            return mock.Mock(returncode=1)
        return mock.Mock(returncode=0, stdout=json.dumps(self.terms[args[2]])) if args[1] == "get" else who.run(args, **k)

    def seen(self):
        return json.loads(json.dumps([k for k in self.terms.values() if k["state"] == "live"]))

    def look(self, every=None):
        """every: the terminals as the tick read them, when something changed since."""
        report = {}
        leads.lead_pass(report, self.seen() if every is None else every)
        return report

    def at(self, addr, tab="Lead", space=SITE, name="shop-site", session=SID, **labels):
        return self.term(addr, session=session, herdr_space=space, where=f"{name} / {tab}", **labels)

    def shell(self, addr):
        self.terms[addr].update(foreground={"name": "zsh", "argv": ["zsh"]}, status=None)

    def marked(self):
        return sorted(a for a, k in self.terms.items() if k["labels"].get(leads.MARK) == "shop")

    def who_leads(self):
        tabs = projects.lead_tabs(self.projects, every=True)
        return sorted(a for a, k in self.terms.items() if leads.is_lead(k, tabs))

    def move(self, addr, tab, name="shop-site"):
        self.terms[addr]["labels"]["where"] = f"{name} / {tab}"


class Picked(Leads):
    def test_an_old_file_gets_its_lead_with_nothing_to_do(self):
        self.at("t1")
        self.at("t2", tab="Notes", session=OTHER)
        self.assertEqual(self.who_leads(), ["t1"], "the old rule until then")
        self.assertEqual(self.look()["leads"], [{"project": "shop", "at": "t1"}])
        self.assertEqual(self.marked(), ["t1"])
        self.assertEqual(leads.read(), {"shop": {"lead": TAB, "at": "t1", "session": SID}})
        kept = os.stat(leads.FILE)
        self.assertEqual(self.look(), {})
        self.assertEqual(os.stat(leads.FILE), kept, "nothing changed: the file is left alone")

    def test_a_shell_the_assistant_and_a_worker_beside_it_do_not_count(self):
        self.at("t1", session=None)
        self.shell("t1")
        self.at("t2", herdr_role="coordinator", session=OTHER)
        self.at("t3", herdr_task="shop#4", session=OTHER)
        self.at("t4")
        self.assertNotIn("t2", self.who_leads())
        self.look()
        self.assertEqual((self.marked(), self.who_leads()), (["t4"], ["t4"]))

    def test_with_two_agents_nobody_guesses(self):
        self.at("t1")
        self.at("t2", session=OTHER)
        self.assertEqual(self.look(), {})
        self.assertEqual((self.marked(), leads.read(), self.who_leads()), ([], {}, ["t1", "t2"]))
        self.move("t2", "Notes")
        self.look()
        self.assertEqual(self.who_leads(), ["t1"])

    def test_one_still_on_its_way_back_after_a_reboot_counts(self):
        self.at("t1")
        self.shell("t1")
        self.terms["t1"]["pid"] = 900
        self.at("t2", session=OTHER)
        self.assertEqual(self.look(), {})
        self.assertEqual(self.marked(), [])

    def test_an_empty_tab_waits_for_its_agent(self):
        self.assertEqual(self.look(), {})
        self.at("t1")
        self.look()
        self.assertEqual(self.who_leads(), ["t1"])

    def test_another_choice_in_the_file(self):
        """Edited by hand, or by an hp of before: the one agent of the tab named now."""
        self.at("t1")
        self.at("t2", tab="Research", session=OTHER)
        self.look()
        self.projects = shop(f"tab:{SITE}#Research")
        self.look()
        self.assertEqual((self.marked(), self.who_leads()), (["t2"], ["t2"]))
        self.projects = shop(SITE)
        self.look()
        self.assertEqual((self.marked(), leads.read()), ([], {}))

    def test_a_file_that_cannot_be_read_changes_nothing(self):
        self.at("t1")
        self.look()
        kept, self.projects = leads.read(), None
        self.look()
        self.assertEqual((self.marked(), leads.read()), (["t1"], kept))

    def test_another_machines_lead_is_not_ours(self):
        self.projects = shop(f"tab:vm-demo/{SITE}#Lead")
        self.at("t1")
        self.look()
        self.assertEqual((self.marked(), self.who_leads()), ([], []))


class Stays(Leads):
    def setUp(self):
        super().setUp()
        self.at("t1")
        self.look()

    def test_moved_beside_the_assistant(self):
        self.at("t2", tab="Assistant", herdr_role="coordinator", session=OTHER)
        self.move("t1", "Assistant")
        self.at("t3", tab="Assistant", session=OTHER)
        self.look()
        self.assertEqual((self.marked(), self.who_leads()), (["t1"], ["t1"]))
        self.assertEqual(who.start_note("t2", self.terms["t2"]), "You are the Assistant of shop-site (project Shop; its lead: its own session in shop-site).")
        self.assertEqual(who.start_note("t1", self.terms["t1"], SID), "You are the Lead of project Shop, in shop-site.")

    def test_its_tab_renamed(self):
        self.move("t1", "Planning")
        self.look()
        self.assertEqual(self.who_leads(), ["t1"])

    def test_behind_a_chat(self):
        labels = self.terms["t1"]["labels"]
        labels.pop("herdr.space")
        labels["herdr.chat"] = "p1"
        self.move("t1", "Notes")
        self.look()
        self.assertEqual(self.who_leads(), ["t1"])

    def test_not_in_another_space(self):
        self.terms["t1"]["labels"].update({"herdr.space": API, "where": "shop-api / Lead"})
        self.assertEqual(self.who_leads(), [])

    def test_closed_for_good_the_project_has_no_lead(self):
        del self.terms["t1"]
        self.look()
        self.at("t2", session=OTHER)
        self.look()
        who.start_note("t2", self.terms["t2"], OTHER)
        self.assertEqual((self.marked(), self.who_leads()), ([], []))

    def test_cleared_or_another_agent_in_its_terminal(self):
        who.start_note("t1", self.terms["t1"], OTHER)
        self.assertEqual(leads.read()["shop"]["session"], OTHER)
        self.assertEqual(self.who_leads(), ["t1"])

    def test_resumed_in_another_tab(self):
        del self.terms["t1"]
        self.at("t2", tab="Assistant", session=None)
        self.assertEqual(who.start_note("t2", self.terms["t2"], SID), "You are the Lead of project Shop, in shop-site.")
        self.assertEqual((self.marked(), leads.read()["shop"]["at"]), (["t2"], "t2"))

    def test_resumed_with_no_hook(self):
        """The tick finds the conversation; the terminal it had is a shell now, and loses the mark."""
        self.shell("t1")
        self.at("t2", tab="Notes")
        self.look()
        self.assertEqual(self.who_leads(), ["t2"])

    def test_resumed_while_it_still_runs(self):
        self.at("t2", tab="Notes", session=None)
        who.start_note("t2", self.terms["t2"], SID)
        self.look()
        self.assertEqual(self.who_leads(), ["t1"])

    def test_resumed_in_another_space(self):
        del self.terms["t1"]
        self.at("t2", space=API, name="shop-api", session=None)
        who.start_note("t2", self.terms["t2"], SID)
        self.look()
        self.assertEqual(self.marked(), [])

    def test_its_space_closed_and_opened_again(self):
        """Another id under the same name: its conversation, resumed there, leads."""
        del self.terms["t1"]
        self.at("t2", space="sp" + "e" * 32, session=None)
        who.start_note("t2", self.terms["t2"], SID)
        self.assertEqual(self.who_leads(), ["t2"])

    def test_after_a_reboot(self):
        """The core keeps the labels and gives a shell; it is the lead that comes back, and nobody else meanwhile."""
        self.shell("t1")
        self.at("t2", session=OTHER)
        self.look()
        self.assertEqual(self.marked(), ["t1"])
        tabs = projects.lead_tabs(self.projects)
        self.assertTrue(leads.is_lead(self.terms["t1"], tabs))
        self.assertEqual([t["slug"] for t in tabs], ["shop"])
        with mock.patch.object(comeback.projects, "read", lambda: self.projects):
            self.assertEqual([comeback.leads()(self.terms[a], {}) for a in ("t1", "t2")], [True, False])

    def test_restarted_into_another_terminal(self):
        """restart.sh starts the new one with the mark, and the old one goes after."""
        self.at("t2", session=None, herdr_lead="shop", herdr_who_session=SID)
        self.look()
        self.assertIn("t2", self.marked())
        who.start_note("t2", self.terms["t2"], SID)
        del self.terms["t1"]
        self.look()
        self.assertEqual((self.marked(), leads.read()["shop"]["at"]), (["t2"], "t2"))

    def test_restarted_with_no_conversation_known(self):
        """A lead from before its conversation was kept on the terminal, or switched to another agent: only restart.sh says who is who."""
        self.at("t2", session=None, herdr_lead="shop", herdr_lead_from="t1")
        self.look()
        self.look()
        self.assertEqual(self.marked(), ["t1", "t2"])
        del self.terms["t1"]
        self.look()
        self.assertEqual((self.marked(), leads.read()["shop"]["at"]), (["t2"], "t2"))

    def test_the_tick_is_behind_a_restart(self):
        """The new agent's start note wrote its terminal after this tick read the terminals: the old one is still there."""
        every = self.seen()
        self.at("t2", session=None, herdr_lead="shop", herdr_lead_from="t1")
        who.start_note("t2", self.terms["t2"], OTHER)
        self.look(every)
        self.assertEqual(leads.read()["shop"]["at"], "t2")
        self.look()
        self.assertEqual((self.marked(), self.who_leads()), (["t2"], ["t2"]))

    def test_the_file_lost(self):
        os.unlink(leads.FILE)
        self.move("t1", "Notes")
        self.at("t2", session=OTHER)
        self.look()
        self.assertEqual((self.marked(), leads.read()["shop"]), (["t1"], {"lead": TAB, "at": "t1", "session": SID}))

    def test_a_stray_mark_goes(self):
        self.at("t2", tab="Notes", session=OTHER, herdr_lead="shop")
        self.at("t3", tab="Notes", session=OTHER, herdr_lead="gone")
        self.look()
        self.assertEqual([k["labels"].get(leads.MARK) for k in self.terms.values()], ["shop", None, None])

    def test_a_broken_file_is_none(self):
        for text in ("{", "[]", '{"shop": 3}'):
            with open(leads.FILE, "w") as f:
                f.write(text)
            self.assertEqual(leads.read(), {})


class Chosen(Leads):
    """What hp project lead does once projects.json is written."""

    def test_a_session_beside_another(self):
        self.at("t1")
        self.at("t2", session=OTHER)
        leads.choose(self.projects, "shop", "t2")
        self.assertEqual(self.who_leads(), ["t2"])
        leads.choose(self.projects, "shop", "t1")  # the same tab, so the same words in projects.json
        self.assertEqual((self.marked(), self.who_leads(), leads.read()["shop"]["session"]), (["t1"], ["t1"], SID))

    def test_the_tab_again_after_the_lead_closed(self):
        self.at("t1")
        self.look()
        del self.terms["t1"]
        self.at("t2", session=OTHER)
        self.look()
        self.assertEqual(self.who_leads(), [])
        leads.choose(self.projects, "shop")
        self.look()
        self.assertEqual(self.who_leads(), ["t2"])

    def test_the_tab_picked_while_the_lead_sits_elsewhere(self):
        self.at("t1")
        self.look()
        self.move("t1", "Notes")
        self.at("t2", session=OTHER)
        leads.choose(self.projects, "shop")
        self.look()
        self.assertEqual(self.marked(), ["t2"])

    def test_chosen_while_a_tick_runs(self):
        """The tick read the terminals before the person picked: the pick stands."""
        self.at("t1")
        self.at("t2", tab="Notes", session=OTHER)
        self.look()
        every = self.seen()
        self.projects = shop(f"tab:{SITE}#Notes")
        leads.choose(self.projects, "shop", "t2")
        self.look(every)
        self.assertEqual((self.marked(), leads.read()["shop"]["at"]), (["t2"], "t2"))
        every = self.seen()
        self.projects = shop(None)
        leads.choose(self.projects, "shop")
        self.look(every)
        self.assertEqual((self.marked(), leads.read()), ([], {}))

    def test_the_tab_it_sits_in_picked_while_a_tick_runs(self):
        self.at("t1")
        self.look()
        self.move("t1", "Notes")
        every = self.seen()
        self.projects = shop(f"tab:{SITE}#Notes")
        leads.choose(self.projects, "shop")
        self.look(every)
        self.assertEqual((self.marked(), self.who_leads()), (["t1"], ["t1"]))

    def test_a_tick_waits_for_the_choice(self):
        """hp project holds the file from before it writes projects.json until the choice is noted."""
        self.at("t1")
        self.look()
        release = leads.hold()
        with open(leads.FILE + ".lock", "a") as other, self.assertRaises(BlockingIOError):
            fcntl.flock(other, fcntl.LOCK_EX | fcntl.LOCK_NB)
        leads.choose(self.projects, "shop", "t1")
        release()
        with open(leads.FILE + ".lock", "a") as other:
            fcntl.flock(other, fcntl.LOCK_EX | fcntl.LOCK_NB)
            with self.assertRaises(base.Fail):
                leads.hold(wait=0.1)
        leads.hold(wait=0.1)()
        self.assertEqual(leads._held, {})

    def test_another_picked_while_the_lead_restarts(self):
        """restart.sh had read the mark already; the new terminal starts with it, and is not the lead."""
        self.at("t1")
        self.at("t3", tab="Notes", session=OTHER)
        self.look()
        self.projects = shop(f"tab:{SITE}#Notes")
        leads.choose(self.projects, "shop", "t3")
        self.at("t2", session=None, herdr_lead="shop", herdr_lead_from="t1")
        who.start_note("t2", self.terms["t2"], SID)
        self.look()
        self.assertEqual((self.marked(), leads.read()["shop"]["at"]), (["t3"], "t3"))

    def test_a_reopened_space_seen_before_the_choice_was_noted(self):
        """hp could not note it: the lead beside the Assistant stays, not whoever sits in the tab it was picked in."""
        self.at("t1")
        self.look()
        new = "sp" + "e" * 32
        self.projects = shop(f"tab:{new}#Lead", names={new: "shop-site"})
        self.terms["t1"]["labels"]["herdr.space"] = new
        self.move("t1", "Assistant")
        self.at("t9", space=new, session=OTHER)
        self.look()
        self.assertEqual((self.marked(), self.who_leads(), leads.read()["shop"]["lead"]), (["t1"], ["t1"], f"{new}#Lead"))
        leads.choose(self.projects, "shop", follow=TAB)
        self.look()
        self.assertEqual(self.who_leads(), ["t1"])

    def test_no_lead(self):
        self.at("t1")
        self.look()
        self.projects = shop(None)
        leads.choose(self.projects, "shop")
        self.assertEqual((self.marked(), leads.read()), ([], {}))

    def test_who_cannot(self):
        self.at("t2", herdr_role="coordinator")
        self.at("t3", herdr_task="shop#4")
        for addr in ("t2", "t3", "t404"):
            with self.assertRaises(base.Fail):
                leads.choose(self.projects, "shop", addr)
        self.assertEqual(self.marked(), [])

    def test_the_choice_reads_otherwise_now(self):
        """hp project repair: the space's new id. The session stays, and one that is gone stays gone."""
        self.at("t1")
        self.look()
        new = "sp" + "e" * 32
        self.projects = shop(f"tab:{new}#Lead", names={new: "shop-site"})
        leads.choose(self.projects, "shop", follow=TAB)
        self.assertEqual(leads.read()["shop"]["lead"], f"{new}#Lead")
        del self.terms["t1"]
        self.at("t2", space=new, session=OTHER)
        self.look()
        self.assertEqual(self.who_leads(), [])


class Restored(Leads):
    """What hp project undo does once projects.json has its words back (SF-244): the session that led before the change."""

    def setUp(self):
        super().setUp()
        real = base.hc_json
        self.down = False

        def hc_json(*args):
            if args == ("ls",):
                return None if self.down else {"terminals": [{"address": a, "state": k["state"]} for a, k in self.terms.items()]}
            return real(*args)
        p = mock.patch.object(base, "hc_json", hc_json)
        p.start()
        self.addCleanup(p.stop)
        self.at("t1")
        self.look()
        self.entry = leads.read()["shop"]

    def delete(self):
        """The project goes, and the tick forgets its lead."""
        there, self.projects = self.projects, {**PROJECTS, "projects": {}}
        self.look()
        self.assertEqual((self.marked(), leads.read()), ([], {}))
        self.projects = there

    def test_after_a_delete(self):
        self.delete()
        self.assertEqual(leads.again(self.projects, "shop", self.entry)["address"], "t1")
        self.assertEqual((self.marked(), leads.read()), ([], {}), "again only looks")
        self.assertEqual(leads.restore(self.projects, {"shop": self.entry}), {"shop": "t1"})
        self.assertEqual((self.marked(), leads.read(), self.who_leads()), (["t1"], {"shop": self.entry}, ["t1"]))
        self.assertEqual(self.look(), {})

    def test_its_conversation_is_open_in_another_terminal_now(self):
        self.delete()
        self.terms["t1"]["state"] = "ended"
        self.at("t5", tab="Notes")
        self.at("t6", session=OTHER)  # in its old tab, and not it
        self.assertEqual(leads.restore(self.projects, {"shop": self.entry}), {"shop": "t5"})
        self.look()
        self.assertEqual((self.marked(), leads.read()["shop"]["at"]), (["t5"], "t5"))

    def test_closed_nobody_takes_its_place(self):
        self.delete()
        del self.terms["t1"]
        self.at("t2", session=OTHER)
        self.assertIsNone(leads.again(self.projects, "shop", self.entry))
        self.assertEqual(leads.restore(self.projects, {"shop": self.entry}), {"shop": None})
        self.look()
        self.assertEqual((self.marked(), self.who_leads(), leads.read()), ([], [], {"shop": self.entry}))
        self.at("t3")  # its conversation resumed
        self.look()
        self.assertEqual(self.who_leads(), ["t3"])

    def test_another_one_led_meanwhile(self):
        self.at("t2", tab="Notes", session=OTHER)
        leads.choose(shop(f"tab:{SITE}#Notes"), "shop", "t2")
        self.assertEqual(self.marked(), ["t2"])
        leads.restore(self.projects, {"shop": self.entry})
        self.assertEqual((self.marked(), leads.read()), (["t1"], {"shop": self.entry}))

    def test_one_that_leads_another_project_or_sits_in_another_space_does_not_count(self):
        self.delete()
        self.terms["t1"]["labels"][leads.MARK] = "blog"
        self.assertIsNone(leads.again(self.projects, "shop", self.entry))
        self.terms["t1"]["labels"].pop(leads.MARK)
        self.terms["t1"]["labels"].update({"herdr.space": API, "where": "shop-api / Lead"})
        self.assertIsNone(leads.again(self.projects, "shop", self.entry))

    def test_hc_that_does_not_answer_is_not_a_closed_session(self):
        self.delete()
        del self.terms["t1"]
        self.down = True
        with self.assertRaises(base.Fail):
            leads.again(self.projects, "shop", self.entry)
        with self.assertRaises(base.Fail):
            leads.restore(self.projects, {"shop": self.entry})
        self.assertEqual(leads.read(), {})

    def test_a_mark_that_cannot_be_set_changes_nothing(self):
        self.delete()
        with mock.patch.object(leads, "label", lambda address, slug: False), self.assertRaises(base.Fail):
            leads.restore(self.projects, {"shop": self.entry})
        self.assertEqual((self.marked(), leads.read()), ([], {}))


if __name__ == "__main__":
    unittest.main()
