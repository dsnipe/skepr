"""HP-17: the decision table, the resolver and the peers of a project whose lead is a tab (ALW-5, ALW-6, WHO-16, CLI-24)."""
import unittest

from hp import rules, schema
from hp.actor import Actor, endpoint_actor
from hp.engine import Engine
from hp.resolve import Resolver
from projects.support import fixtures
from projects.support.fixtures import AMBER, COORD, COORD2, INFRA, MACHINE, SITE, StubAdapter


def load(name):
    return schema.load_text(fixtures.project_text(name), lambda: MACHINE).model


def canon(space):
    return "%s/%s" % (MACHINE, space)


def assistant(space, terminal, role, project="apricot"):
    return Actor("assistant", terminal=terminal, machine=MACHINE, space=canon(space), project=project, role=role)


def tab(space, terminal, name, role, project="apricot"):
    return Actor("tab", terminal=terminal, machine=MACHINE, space=canon(space), tab=name, project=project, role=role)


class DecisionTests(unittest.TestCase):
    def setUp(self):
        self.model = load("tab-lead")
        self.lead = tab(SITE, COORD, "Coordinator", "lead")
        self.site = assistant(SITE, "t18h", "member")          # the lead space's Assistant: an implicit member (PJ-33)
        self.infra = assistant(INFRA, "t1cf", "member")
        self.amber = assistant(AMBER, "t1v", "member")

    def decide(self, sender, recipient, model=None):
        return rules.decide(model or self.model, sender, recipient)

    def test_alw5_a_member_may_message_the_lead_tab_and_the_lead_tab_a_member(self):         # T-LT-20
        for member in (self.infra, self.amber):
            there, back = self.decide(member, self.lead), self.decide(self.lead, member)
            self.assertEqual((there.allowed, there.rule, there.project), (True, "builtin:member-lead", "apricot"))
            self.assertEqual((back.allowed, back.rule), (True, "builtin:member-lead"))

    def test_alw5_the_lead_spaces_assistant_and_the_lead_tab_talk_both_ways(self):            # T-LT-21
        self.assertEqual(self.decide(self.site, self.lead).rule, "own-space")
        self.assertTrue(self.decide(self.lead, self.site).allowed)

    def test_alw5_members_still_talk_to_each_other_only_through_the_lead(self):               # T-LT-22
        for a, b in ((self.infra, self.amber), (self.infra, self.site), (self.site, self.amber)):
            d = self.decide(a, b)
            self.assertEqual((d.allowed, d.rule), (False, "deny:e"), (a.space, b.space))

    def test_alw5_the_lead_tab_may_not_message_an_outsider_and_an_outsider_not_the_tab(self):  # T-LT-23
        other = assistant(fixtures.HPSPACE, "t229", "none", project=None)
        d = self.decide(self.lead, other)
        self.assertEqual((d.allowed, d.rule), (False, "deny:b"))
        d = self.decide(other, self.lead)
        self.assertEqual((d.allowed, d.rule), (False, "deny:d"))

    def test_alw5_a_member_of_another_project_may_not_message_the_lead_tab(self):             # T-LT-24
        data = fixtures.project_data("tab-lead")
        data["projects"]["second"] = {"lead": fixtures.HPSPACE, "members": []}
        model = schema.load_text(__import__("json").dumps(data), lambda: MACHINE).model
        for outsider in (assistant(fixtures.HPSPACE, "t229", "lead", project="second"),):
            d = self.decide(outsider, self.lead, model)
            self.assertEqual((d.allowed, d.rule), (False, "deny:b"))
            back = self.decide(self.lead, outsider, model)
            self.assertEqual((back.allowed, back.rule), (False, "deny:b"))

    def test_alw5_another_tab_of_the_lead_space_is_not_the_lead_and_needs_a_link(self):       # T-LT-25
        plain = tab(SITE, "t212", "Notes", "member")
        d = self.decide(plain, self.infra)
        self.assertEqual((d.allowed, d.rule), (False, "deny:a"))
        self.assertTrue(self.decide(plain, self.site).allowed)                                   # Q-8: a tab may message its own Assistant
        self.assertFalse(self.decide(self.infra, plain).allowed)

    def test_alw5_a_deployer_tab_reaches_the_lead_tab_only_by_a_link(self):                   # T-LT-26
        deployer = tab(INFRA, "t1bn", "Deployer", "member")
        self.assertEqual(self.decide(deployer, self.lead).rule, "deny:a")
        linked = load("tab-lead-links")
        d = self.decide(deployer, self.lead, linked)
        self.assertEqual((d.allowed, d.rule), (True, "link:apricot#1"))

    def test_alw5_a_refusal_to_a_lead_tab_sender_names_the_lead_rule_not_the_tab_rule(self):  # T-LT-27
        d = self.decide(self.lead, tab(INFRA, "t1bn", "Deployer", "member"))
        self.assertEqual((d.allowed, d.rule, d.deny_code), (False, "deny:e", "e"))

    def test_alw5_a_worker_of_a_member_reaches_the_lead_tab_like_its_space(self):             # T-LT-28
        worker = Actor("worker", terminal="t9", machine=MACHINE, space=canon(INFRA), project="apricot", role="member")
        self.assertEqual(self.decide(worker, self.lead).rule, "builtin:member-lead")

    def test_alw5_the_bare_lead_table_is_unchanged(self):                                      # T-LT-29
        star = load("star")
        lead = assistant(AMBER, "t1v", "lead")
        site = assistant(SITE, "t18h", "member")
        self.assertEqual(rules.decide(star, site, lead).rule, "builtin:member-lead")
        self.assertEqual(rules.decide(star, lead, site).rule, "builtin:member-lead")
        self.assertEqual(rules.decide(star, tab(INFRA, "t1bn", "Deployer", "member"), lead).rule, "deny:a")


class ResolverTests(unittest.TestCase):
    def resolver(self, adapter=None, name="tab-lead"):
        model = load(name)
        adapter = adapter or StubAdapter(terminals=fixtures.lead_tab_terminals())
        return Resolver(adapter, lambda: MACHINE, model)

    def test_who16_the_lead_tab_terminal_is_a_tab_with_role_lead(self):                        # T-LT-30
        actor = self.resolver().resolve(COORD).actor
        self.assertEqual((actor.kind, actor.role, actor.project, actor.tab), ("tab", "lead", "apricot", "Coordinator"))
        self.assertEqual((actor.source, actor.confidence, actor.space), ("labels", "high", canon(SITE)))

    def test_who16_the_assistant_of_the_lead_space_is_a_member(self):                          # T-LT-31
        actor = self.resolver().resolve("t18h").actor
        self.assertEqual((actor.kind, actor.role, actor.project), ("assistant", "member", "apricot"))

    def test_who16_every_terminal_of_the_lead_tab_is_the_lead(self):                           # T-LT-32
        adapter = StubAdapter(terminals=fixtures.lead_tab_terminals(), app_ls=fixtures.app_ls_fixture("lead-tab-two-terminals"))
        resolver = self.resolver(adapter)
        self.assertEqual([resolver.resolve(t).actor.role for t in (COORD, COORD2)], ["lead", "lead"])

    def test_who16_another_tab_of_the_lead_space_is_not_the_lead(self):                        # T-LT-33
        notes = {"labels": {"herdr.space": SITE, "herdr.tab": "tb330c2d8bdfa4c5669d48c5fae9964419"}}   # "AP Site - Design Skill"
        adapter = StubAdapter(terminals={"t212": notes})
        actor = self.resolver(adapter).resolve("t212").actor
        self.assertEqual((actor.kind, actor.role), ("tab", "member"))

    def test_who16_without_herdr_app_the_tab_name_comes_from_hc_ls_with_medium_confidence(self):   # T-LT-34
        adapter = StubAdapter(terminals=fixtures.lead_tab_terminals(), fail=("herdr_app_ls",))
        actor = self.resolver(adapter).resolve(COORD).actor
        self.assertEqual((actor.kind, actor.role, actor.source, actor.confidence), ("tab", "lead", "hc-ls", "medium"))

    def test_who16_a_missing_tab_name_leaves_the_terminal_unidentified_not_the_lead(self):     # T-LT-35
        adapter = StubAdapter(terminals=fixtures.lead_tab_terminals(), fail=("herdr_app_ls", "hc_ls"))
        actor = self.resolver(adapter).resolve(COORD).actor
        self.assertEqual((actor.kind, actor.confidence, actor.role), ("tab", "low", "member"))
        self.assertTrue(actor.unidentified)

    def test_who16_a_tab_endpoint_is_judged_like_the_terminal(self):                           # T-LT-36
        actor = endpoint_actor(schema.Endpoint("tab", canon(SITE), "Coordinator"), load("tab-lead"))
        self.assertEqual((actor.kind, actor.role, actor.project), ("tab", "lead", "apricot"))
        space = endpoint_actor(schema.Endpoint("space", canon(SITE)), load("tab-lead"))
        self.assertEqual((space.kind, space.role), ("assistant", "member"))


class PeersTests(unittest.TestCase):
    def engine(self, name="tab-lead", **adapter_args):
        model = load(name)
        adapter = StubAdapter(terminals=fixtures.lead_tab_terminals(), **adapter_args)
        resolver = Resolver(adapter, lambda: MACHINE, model)
        return Engine(adapter, model, resolver, None), resolver

    def listing(self, found):
        return [(p.address, p.kind, p.role, p.rule) for p in found.peers]

    def test_cli24_the_lead_tab_sees_the_members_assistants_with_the_lead_space_among_them(self):   # T-LT-40
        engine, resolver = self.engine()
        me = resolver.resolve(COORD).actor
        found = engine.peers(me)
        self.assertEqual(self.listing(found), [("t1v", "assistant", "member", "builtin:member-lead"),        # sorted by space name
                                               ("t1cf", "assistant", "member", "builtin:member-lead"),
                                               ("t18h", "assistant", "member", "builtin:member-lead"),
                                               ("t212", "tab", "member", "own-space")])                            # its own tab

    def test_cli24_a_member_sees_the_lead_tab_by_its_terminal_address(self):                    # T-LT-41
        engine, resolver = self.engine()
        found = engine.peers(resolver.resolve("t1cf").actor)
        self.assertEqual(self.listing(found), [("t19b", "tab", "member", "own-space"), ("t1bn", "tab", "member", "own-space"),   # its own tabs
                                               (COORD, "tab", "lead", "builtin:member-lead")])
        self.assertEqual((found.peers[-1].tab, found.peers[-1].space_name, found.peers[-1].project),
                         ("Coordinator", "apricot-site", "apricot"))

    def test_cli24_the_lead_spaces_assistant_sees_its_own_tabs_and_the_lead_tab(self):           # T-LT-42
        engine, resolver = self.engine()
        found = engine.peers(resolver.resolve("t18h").actor)
        self.assertEqual(self.listing(found), [("t212", "tab", "member", "own-space"), (COORD, "tab", "lead", "own-space")])

    def test_cli24_every_agent_terminal_of_the_lead_tab_is_listed(self):                        # T-LT-43
        engine, resolver = self.engine(app_ls=fixtures.app_ls_fixture("lead-tab-two-terminals"))
        found = engine.peers(resolver.resolve("t1cf").actor)
        self.assertEqual([p.address for p in found.peers if p.role == "lead"], [COORD, COORD2])

    def test_cli24_a_lead_tab_that_does_not_exist_is_simply_not_listed(self):                   # T-LT-44
        engine, resolver = self.engine(app_ls=fixtures.app_ls_fixture("lead-tab-missing"))
        self.assertEqual([p for p in engine.peers(resolver.resolve("t1cf").actor).peers if p.role == "lead"], [])

    def test_cli24_a_shell_in_the_lead_tab_is_not_a_peer(self):                                 # T-LT-45
        app = fixtures.app_ls_fixture("lead-tab-two-terminals")
        for space in app["spaces"]:
            for t in space["tabs"]:
                for term in t["terminals"]:
                    if term["terminal"] == COORD2:
                        term["app"] = None
        engine, resolver = self.engine(app_ls=app)
        self.assertEqual([p.address for p in engine.peers(resolver.resolve("t1cf").actor).peers if p.role == "lead"], [COORD])

    def test_cli24_a_member_does_not_see_a_foreign_projects_lead_tab(self):                     # T-LT-46
        engine, resolver = self.engine()
        outsider = resolver.resolve("t229").actor          # not in any project in this file
        self.assertNotIn(COORD, [p.address for p in engine.peers(outsider).peers])


if __name__ == "__main__":
    unittest.main()
