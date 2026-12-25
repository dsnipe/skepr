import unittest

from hp import rules
from hp.engine import Engine
from hp.inbox import Inbox
from hp.resolve import Resolver
from projects.support import fixtures
from projects.support.fixtures import StubAdapter, MACHINE, AMBER, INFRA, SITE, HOME
from projects.unit.test_rules import model, actor, space, tab


def engine(name, inbox=None, adapter=None):
    m = model(name)
    adapter = adapter or StubAdapter()
    return Engine(adapter, m, Resolver(adapter, lambda: MACHINE, m), inbox), m


class PeersTests(unittest.TestCase):
    def names(self, plist):
        return [(p.space_name, p.address) for p in plist]

    def test_cli01_lead_sees_members_sorted(self):
        e, m = engine("star")
        got = e.peers(actor("t1v", m))
        self.assertEqual(self.names(got.peers), [("Amber", "t1w9"), ("Amber", "t9f"), ("apricot-infra", "t1cf"), ("apricot-site", "t18h")])
        self.assertEqual({p.rule for p in got.peers}, {"builtin:member-lead", "own-space"})
        self.assertEqual({p.project for p in got.peers}, {"apricot"})

    def test_cli01_lead_sees_link_tabs_that_are_alive(self):
        e, m = engine("bidirectional-tab")
        got = e.peers(actor("t1v", m))
        self.assertIn(("apricot-infra", "t1bn"), self.names(got.peers))
        self.assertIn("tab", [p.kind for p in got.peers])

    def test_cli02_member_sees_lead_and_links_but_no_foreign_name(self):
        e, m = engine("two-projects")
        got = e.peers(actor("t18h", m))
        self.assertEqual(self.names(got.peers), [("Amber", "t1v"), ("apricot-site", "t212"), ("apricot-site", "t21t")])
        blob = repr(got)
        self.assertNotIn("herdr-projects", blob)
        self.assertNotIn(fixtures.HPSPACE, blob)

    def test_cli02_deployer_sees_exactly_its_links(self):
        e, m = engine("links-tabs")
        got = e.peers(actor("t1bn", m))
        self.assertEqual(self.names(got.peers), [("Amber", "t1v"), ("apricot-infra", "t19b"), ("apricot-infra", "t1cf")])
        self.assertEqual([p.rule for p in got.peers], ["link:apricot#2", "own-space", "link:apricot#1"])

    def test_cli02_a_tab_without_links_sees_only_its_own_space(self):
        e, m = engine("star")
        got = e.peers(actor("t1bn", m))
        self.assertEqual([(p.address, p.rule) for p in got.peers], [("t19b", "own-space"), ("t1cf", "own-space")])

    def test_cli03_home_sees_every_assistant_and_unassigned_sees_unassigned_plus_home(self):
        e, m = engine("star", adapter=StubAdapter(terminals={"t5h": fixtures.label_fixture("home-assistant")}))
        home = e.resolver.resolve("t5h").actor
        self.assertEqual(sorted(p.address for p in e.peers(home).peers), ["t18h", "t1cf", "t1v", "t1y6"])
        outside = e.peers(actor("t229", m))
        self.assertEqual({p.address for p in outside.peers}, {"t1y6"})   # only home; Assistants of projects are denied

    def test_alw23_replies_block_lists_recent_senders_not_otherwise_allowed(self):
        import json, os, tempfile
        with tempfile.TemporaryDirectory() as d:
            with open(os.path.join(d, "t1v.jsonl"), "w") as f:
                f.write(json.dumps({"ts": "2026-11-19T11:00:00Z", "from_terminal": "t1bn", "from_space": "x",
                                    "to_terminal": "t1v"}) + "\n")
            e, m = engine("links-tabs", Inbox(d, "2026-11-19T12:00:00Z", 10800))
            got = e.peers(actor("t1v", m))
            self.assertNotIn("t1bn", [p.address for p in got.peers])
            self.assertEqual([(p.address, p.rule, p.kind) for p in got.replies], [("t1bn", "reply", "tab")])

    def test_cli10_peers_and_allowed_agree_for_every_pair(self):
        for name in ("star", "links-tabs", "two-projects", "bidirectional-tab"):
            e, m = engine(name)
            for term in ("t1v", "t18h", "t1cf", "t1bn", "t229"):
                me = actor(term, m)
                allowed = {p.address for p in e.peers(me).peers}
                expected = set()
                for a in e.adapter.assistants():
                    cand = actor(a["address"], m)
                    if cand.terminal != me.terminal and rules.decide(m, me, cand).allowed:
                        expected.add(cand.terminal)
                for tabterm in ("t1bn",):
                    cand = actor(tabterm, m)
                    if cand.terminal != me.terminal and rules.decide(m, me, cand).allowed and any(
                            d.kind == "tab" for _l, _s, d in m.directed_links()):
                        expected.add(tabterm)
                for tabterm in ("t9f", "t1w9", "t19b", "t1bn", "t212", "t21t"):       # the sessions of its own space (CLI-14)
                    cand = actor(tabterm, m)
                    if cand.terminal != me.terminal and cand.space == me.space and rules.decide(m, me, cand).allowed:
                        expected.add(tabterm)
                with self.subTest(name=name, me=term):
                    self.assertEqual(allowed, expected)


class DecideTests(unittest.TestCase):
    def test_decide_uses_the_inbox_for_replies(self):
        import json, os, tempfile
        with tempfile.TemporaryDirectory() as d:
            with open(os.path.join(d, "t1v.jsonl"), "w") as f:
                f.write(json.dumps({"ts": "2026-11-19T11:00:00Z", "from_terminal": "t1bn", "from_space": "x",
                                    "to_terminal": "t1v"}) + "\n")
            e, m = engine("links-tabs", Inbox(d, "2026-11-19T12:00:00Z", 10800))
            self.assertEqual(e.decide(actor("t1v", m), actor("t1bn", m)).rule, "reply")
            e2, m2 = engine("links-tabs")
            self.assertEqual(e2.decide(actor("t1v", m2), actor("t1bn", m2)).rule, "deny:e")

    def test_terminals_of_assistant_and_tab_endpoints(self):
        e, m = engine("links-tabs")
        self.assertEqual(e.resolver.terminals_of(space(INFRA, m)), ["t1cf"])
        self.assertEqual(e.resolver.terminals_of(tab(INFRA, "Deployer", m)), ["t1bn", "t1fr"])


if __name__ == "__main__":
    unittest.main()
