"""`hp route` (09-spec 3.9, CLI-32) and rule 8's "answer" (ALW-8): the way a message may go, and the straight answer to one that was passed on."""
import datetime
import unittest

from hp import route, rules, told
from hp.engine import Engine
from hp.inbox import Inbox
from hp.resolve import Resolver
from projects.support.fixtures import AMBER, COORD, INFRA, MACHINE, SITE, StubAdapter
from projects.unit.test_rules import actor, model, space, tab

NOW = datetime.datetime(2026, 12, 25, 12, 0, tzinfo=datetime.timezone.utc)


class Way(unittest.TestCase):
    def setUp(self):
        self.m = model("star")
        self.adapter = StubAdapter()
        self.resolver = Resolver(self.adapter, lambda: MACHINE, self.m)
        self.engine = Engine(self.adapter, self.m, self.resolver, Inbox("/nonexistent", NOW, 10800))

    def way(self, sender, recipient):
        return route.answer(self.engine, sender, recipient, "projects.json")

    def test_t_rt_01_straight_when_the_rules_allow_it(self):
        a = self.way(actor("t18h", self.m), actor("t1v", self.m))
        self.assertEqual((a["allowed"], a["rule"], [x["terminal"] for x in a["way"]]), (True, "builtin:member-lead", ["t1v"]))

    def test_t_rt_02_member_to_member_goes_through_the_lead(self):
        a = self.way(actor("t18h", self.m), actor("t1cf", self.m))
        self.assertEqual((a["allowed"], a["rule"], [x["terminal"] for x in a["way"]]), (True, "through", ["t1v", "t1cf"]))
        self.assertTrue(a["way"][0]["lead"])

    def test_t_rt_03_a_tab_goes_through_its_assistant_the_lead_and_the_other_assistant(self):
        a = self.way(actor("t1bn", self.m), tab(SITE, "Shell", self.m))
        self.assertEqual([x["kind"] for x in a["way"]], ["assistant", "assistant", "assistant", "tab"])
        self.assertEqual([x["space"].split("/")[1] for x in a["way"]], [INFRA, AMBER, SITE, SITE])

    def test_t_rt_04_every_step_is_allowed_by_itself(self):
        a = [actor("t1bn", self.m)] + route.plan(self.engine, actor("t1bn", self.m), tab(SITE, "Shell", self.m))[0]
        for x, y in zip(a, a[1:]):
            self.assertTrue(rules.decide(self.m, x, y).allowed)

    def test_t_rt_06_a_right_to_reply_is_not_for_others_words(self):
        self.adapter.told = lambda: [{"at": NOW.timestamp() * 1000 - 60000, "to": ["t1cf"], "origin": {"at": "t18h"}, "goal": {"at": "t1cf"}}]
        me, to = actor("t1cf", self.m), actor("t18h", self.m)
        self.assertEqual(self.way(me, to)["rule"], "answer")
        relay = Engine(self.adapter, self.m, self.resolver, None)   # what --relay does
        self.assertEqual(route.answer(relay, me, to, "p")["rule"], "through")

    def test_t_rt_07_a_lead_that_is_the_persons_own_session_is_a_step_wherever_it_sits(self):
        m = model("tab-lead")
        p = m.projects["apricot"]
        for bound, seat in ((False, "Coordinator"), (True, "AP Site Assistant")):
            with self.subTest(bound=bound):
                p.bound, p.lead_at = bound, COORD if bound else None
                r = Resolver(self.adapter, lambda: MACHINE, m)
                r.lead_terminals = lambda project, seat=seat: [(seat, COORD)]
                e = Engine(self.adapter, m, r, None)
                a = route.answer(e, actor("t1cf", m), space(AMBER, m), "projects.json")
                self.assertEqual((a["rule"], [x["kind"] for x in a["way"]]), ("through", ["tab", "assistant"]))
                step = a["way"][0]
                self.assertEqual((step["terminal"], step["tab"], step["lead"], step["words"]),
                                 (COORD, seat, True, "the project's lead (the person's own session in apricot-site)"))
                r.lead_terminals = lambda project: []
                self.assertEqual(route.answer(e, actor("t1cf", m), space(AMBER, m), "p")["missing"], ["the project's lead (the person's own session in apricot-site)"])

    def test_t_rt_05_another_project_has_no_way(self):
        two = model("two-projects")
        e = Engine(self.adapter, two, Resolver(self.adapter, lambda: MACHINE, two), None)
        slugs = sorted(two.projects)
        one, other = (two.projects[s] for s in slugs[:2])
        mine, theirs = (space((p.members or [p.lead])[0].split("/")[1], two) for p in (one, other))
        a = route.answer(e, mine, theirs, "projects.json")
        self.assertFalse(a["allowed"])
        self.assertIn("links", a["hint"])


class Answer(unittest.TestCase):
    """The recipient's words were passed on to the sender: it may answer straight."""

    def setUp(self):
        self.m = model("star")
        ms = NOW.timestamp() * 1000
        self.entry = {"at": ms - 60000, "to": ["t1v", "t1cf"], "origin": {"at": "t18h"}, "goal": {"at": "t1cf"}}

    def test_t_alw_30_the_record_says_whose_words_came(self):
        for change, origins, receiver, want in (({}, ["t18h"], "t1cf", True), ({}, ["t18h"], "t1v", True), ({}, ["t18h"], "t99", False), ({}, ["t99"], "t1cf", False),
                                                ({"at": self.entry["at"] - 10800000}, ["t18h"], "t1cf", False), ({"at": self.entry["at"] + 120000}, ["t18h"], "t1cf", False),
                                                ({"to": ["t1v"]}, ["t18h"], "t1cf", True), ({"origin": None}, ["t18h"], "t1cf", False)):
            with self.subTest(change=change, receiver=receiver):
                self.assertEqual(told.brought([{**self.entry, **change}], origins, receiver, NOW, 10800), want)

    def test_t_alw_31_it_opens_that_one_way_and_nothing_else(self):
        there, back = actor("t18h", self.m), actor("t1cf", self.m)
        yes = lambda s, r: (s.terminal, r.terminal) == ("t1cf", "t18h")
        self.assertEqual(rules.decide(self.m, back, there, None, yes).rule, "answer")
        self.assertEqual(rules.decide(self.m, there, back, None, yes).rule, "deny:e")

    def test_t_alw_31_the_engine_reads_it_from_the_record(self):
        adapter = StubAdapter()
        adapter.told = lambda: [self.entry]
        e = Engine(adapter, self.m, Resolver(adapter, lambda: MACHINE, self.m), Inbox("/nonexistent", NOW, 10800))
        self.assertEqual(e.decide(actor("t1cf", self.m), actor("t18h", self.m)).rule, "answer")
        self.assertFalse(e.decide(actor("t18h", self.m), actor("t1cf", self.m)).allowed)


if __name__ == "__main__":
    unittest.main()
