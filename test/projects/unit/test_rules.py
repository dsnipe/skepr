import json
import unittest

from hp import rules, schema
from hp.actor import endpoint_actor
from hp.resolve import Resolver
from projects.support import fixtures
from projects.support.fixtures import StubAdapter, AMBER, SITE, INFRA, HOME, HPSPACE, MACHINE


def canon(space, machine=MACHINE):
    return "%s/%s" % (machine, space)


def model(name="star", mutate=None):
    data = fixtures.project_data(name)
    if mutate:
        mutate(data)
    return schema.load_text(json.dumps(data), lambda: MACHINE).model


def actor(term, mdl, extra_terminals=None):
    return Resolver(StubAdapter(terminals=extra_terminals), lambda: MACHINE, mdl).resolve(term).actor


def space(space_id, mdl):
    return endpoint_actor(schema.Endpoint("space", canon(space_id)), mdl)


def tab(space_id, name, mdl):
    return endpoint_actor(schema.Endpoint("tab", canon(space_id), name), mdl)


def check(case, sender, recipient, mdl, allowed, rule, code=None, replies=None):
    d = rules.decide(mdl, sender, recipient, replies)
    case.assertEqual((d.allowed, d.rule, d.deny_code), (allowed, rule, code))
    return d


class StarTests(unittest.TestCase):
    def setUp(self):
        self.m = model("star")

    def test_alw01_member_and_lead_talk_both_ways(self):
        d = check(self, actor("t18h", self.m), actor("t1v", self.m), self.m, True, "builtin:member-lead")
        self.assertEqual(d.project, "apricot")
        check(self, actor("t1v", self.m), actor("t18h", self.m), self.m, True, "builtin:member-lead")

    def test_alw02_member_to_member_goes_through_the_lead(self):
        check(self, actor("t18h", self.m), actor("t1cf", self.m), self.m, False, "deny:e", "e")

    def test_alw08_tab_without_a_link_may_message_its_own_space_and_nothing_else(self):
        """Q-8 (2026-11-19) and SF-205: the tab's own space is open (its Assistant and its other tabs); anything else needs a link."""
        d = check(self, actor("t1bn", self.m), actor("t1cf", self.m), self.m, True, "own-space")
        self.assertEqual(d.project, "apricot")
        check(self, actor("t1bn", self.m), space(INFRA, self.m), self.m, True, "own-space")
        check(self, actor("t1bn", self.m), actor("t1v", self.m), self.m, False, "deny:a", "a")          # the lead
        check(self, actor("t1bn", self.m), actor("t18h", self.m), self.m, False, "deny:a", "a")         # a sibling member
        check(self, actor("t1bn", self.m), tab(INFRA, "MCP", self.m), self.m, True, "own-space")        # a tab of its space
        check(self, actor("t1bn", self.m), tab(SITE, "Shell", self.m), self.m, False, "deny:a", "a")    # a tab of another space
        check(self, actor("t1bn", self.m), space(HOME, self.m), self.m, False, "deny:a", "a")           # home, without a link

    def test_alw08_a_tab_outside_projects_may_message_its_own_assistant_too(self):
        m = model("star")
        outside = tab("sp" + "3" * 32, "Shell", m)
        check(self, outside, space("sp" + "3" * 32, m), m, True, "own-space")

    def test_alw08_a_tasks_worker_and_reviewer_stay_as_they_were(self):
        tabbed = actor("t1bn", self.m)
        worker = actor("t223", self.m, {"t223": fixtures.label_fixture("worker")})
        check(self, tabbed, worker, self.m, False, "deny:a", "a")
        labels = dict(fixtures.ref_labels("t19b"), **{"herdr.task": "shop#1", "herdr.role": "reviewer"})
        reviewer = actor("t19b", self.m, {"t19b": labels})
        check(self, tabbed, reviewer, self.m, False, "deny:a", "a")
        check(self, reviewer, tabbed, self.m, False, "deny:a", "a")
        check(self, reviewer, actor("t1cf", self.m), self.m, True, "own-space")

    def test_alw18_assistant_may_write_to_its_own_space(self):
        check(self, actor("t1cf", self.m), tab(INFRA, "Deployer", self.m), self.m, True, "own-space")
        check(self, actor("t1cf", self.m), space(INFRA, self.m), self.m, True, "own-space")

    def test_alw11_home_sees_everyone(self):
        home = actor("t5h", self.m, {"t5h": fixtures.label_fixture("home-assistant")})
        self.assertEqual(home.role, "home")
        for target in (actor("t18h", self.m), actor("t1v", self.m), actor("t229", self.m),
                       tab(INFRA, "Deployer", self.m)):
            check(self, home, target, self.m, True, "home")

    def test_alw13_member_to_home_is_denied_unless_policy_allows(self):
        home = space(HOME, self.m)
        check(self, actor("t18h", self.m), home, self.m, False, "deny:c", "c")
        m2 = model("member-to-home-allow")
        check(self, actor("t18h", m2), space(HOME, m2), m2, True, "to-home")

    def test_alw14_outside_projects(self):
        outside = actor("t229", self.m)
        self.assertEqual(outside.role, "none")
        other = space("sp" + "3" * 32, self.m)
        check(self, outside, other, self.m, True, "unassigned")
        check(self, outside, space(HOME, self.m), self.m, True, "unassigned")
        check(self, outside, actor("t1v", self.m), self.m, False, "deny:d", "d")

    def test_alw17_person_and_no_projects(self):
        person = actor(None, self.m)
        check(self, person, actor("t1v", self.m), self.m, True, "person")
        empty = model("empty-projects")
        check(self, actor("t18h", empty), actor("t1v", empty), empty, True, "no-projects")

    def test_alw15_unknown_sender_follows_the_policy(self):
        unknown = actor("t9z", self.m, {"t9z": fixtures.label_fixture("unknown")})
        self.assertEqual(unknown.kind, "unknown")
        check(self, unknown, actor("t1v", self.m), self.m, True, "unknown-caller")
        deny = model("unknown-deny")
        d = check(self, unknown, actor("t1v", deny), deny, False, "unknown-caller")
        self.assertIsNone(d.deny_code)

    def test_who19_nameless_tab_is_an_unknown_caller_never_deny_a(self):
        adapter = StubAdapter(fail={"herdr_app_ls", "hc_ls"})
        nameless = Resolver(adapter, lambda: MACHINE, self.m).resolve("t1bn").actor
        check(self, nameless, actor("t1cf", self.m), self.m, True, "unknown-caller")


class TwoProjectsTests(unittest.TestCase):
    def setUp(self):
        self.m = model("two-projects")

    def test_alw03_member_to_another_project_is_denied(self):
        check(self, actor("t18h", self.m), actor("t229", self.m), self.m, False, "deny:b", "b")

    def test_alw04_lead_to_another_lead_is_denied(self):
        check(self, actor("t1v", self.m), actor("t229", self.m), self.m, False, "deny:b", "b")

    def test_alw14_unassigned_to_project_is_denied_with_code_d(self):
        mdl = model("star")
        check(self, actor("t229", mdl), actor("t1v", mdl), mdl, False, "deny:d", "d")

    def test_pj20_cross_project_link_opens_the_exception(self):
        m = model("cross-project-link")
        d = check(self, actor("t18h", m), actor("t229", m), m, True, "link:apricot#1")
        self.assertEqual(d.project, "apricot")


class LinkTests(unittest.TestCase):
    def setUp(self):
        self.m = model("links-tabs")

    def test_alw05_deployer_to_infra_assistant(self):
        check(self, actor("t1bn", self.m), actor("t1cf", self.m), self.m, True, "link:apricot#1")

    def test_alw06_deployer_to_lead(self):
        check(self, actor("t1bn", self.m), actor("t1v", self.m), self.m, True, "link:apricot#2")

    def test_alw07_deployer_to_a_foreign_assistant(self):
        check(self, actor("t1bn", self.m), actor("t229", self.m), self.m, False, "deny:a", "a")

    def test_the_other_tab_of_the_same_space_gets_only_its_own_space(self):
        other = tab(INFRA, "MCP", self.m)
        check(self, other, actor("t1cf", self.m), self.m, True, "own-space")
        check(self, other, actor("t1v", self.m), self.m, False, "deny:a", "a")      # no link names this tab
        check(self, other, tab(INFRA, "Deployer", self.m), self.m, True, "own-space")

    def test_alw09_lead_to_deployer_has_no_rule_without_bidirectional_or_reply(self):
        check(self, actor("t1v", self.m), actor("t1bn", self.m), self.m, False, "deny:e", "e")

    def test_alw10_bidirectional_allows_the_reverse_direction(self):
        m = model("bidirectional-tab")
        check(self, actor("t1v", m), actor("t1bn", m), m, True, "link:apricot#1")
        check(self, actor("t1bn", m), actor("t1v", m), m, True, "link:apricot#1")

    def test_pj21_remote_bidirectional_link(self):
        m = model("remote")
        a = space("spc32c2f70bd86e38ed47ade35f4a253a9", m)
        a.space = canon("spc32c2f70bd86e38ed47ade35f4a253a9", "box-east")
        b = space("spa31beb30eef6668a646e77d35b7a480b", m)
        b.space = canon("spa31beb30eef6668a646e77d35b7a480b", "box-east")
        check(self, a, b, m, True, "link:apricot#1")
        check(self, b, a, m, True, "link:apricot#1")


class ReplyTests(unittest.TestCase):
    def test_alw23_reply_lets_lead_answer_a_tab_that_wrote(self):
        m = model("links-tabs")
        lead, deployer = actor("t1v", m), actor("t1bn", m)
        asked = []

        def replies(sender, recipient):
            asked.append((sender.terminal, recipient.terminal))
            return True
        check(self, lead, deployer, m, True, "reply", replies=replies)
        self.assertEqual(asked, [("t1v", "t1bn")])
        check(self, lead, deployer, m, False, "deny:e", "e", replies=lambda s, r: False)

    def test_alw23_member_may_answer_home_that_wrote(self):
        m = model("star")
        home = space(HOME, m)
        member = actor("t18h", m)
        check(self, member, home, m, True, "reply", replies=lambda s, r: True)
        check(self, member, home, m, False, "deny:c", "c", replies=lambda s, r: False)

    def test_alw24_reply_checks_the_reverse_direction_by_rules_1_to_7_only(self):
        m = model("star")
        # Deployer has no link to the lead, so even a recent message from it gives no reply right.
        check(self, actor("t1v", m), actor("t1bn", m), m, False, "deny:e", "e", replies=lambda s, r: True)

    def test_alw24_no_journal_means_deny_but_bidirectional_still_works(self):
        m = model("bidirectional-tab")
        check(self, actor("t1v", m), actor("t1bn", m), m, True, "link:apricot#1", replies=lambda s, r: False)


class WorkerTests(unittest.TestCase):
    def test_alw25_worker_has_the_rights_of_its_space_when_policy_says_so(self):
        m = model("star")
        worker = actor("t223", m, {"t223": fixtures.label_fixture("worker")})
        self.assertEqual(worker.kind, "worker")
        check(self, worker, actor("t1v", m), m, True, "builtin:member-lead")
        check(self, worker, actor("t1cf", m), m, True, "own-space")

    def test_alw25_worker_without_space_rights_is_a_known_actor_without_rights(self):
        m = model("worker-not-space")
        worker = actor("t223", m, {"t223": fixtures.label_fixture("worker")})
        check(self, worker, actor("t1v", m), m, False, "deny:a", "a")
        check(self, worker, actor("t1cf", m), m, False, "deny:a", "a")


class HomeOptionalTests(unittest.TestCase):
    def test_alw26_every_row_is_defined_with_zero_one_or_two_homes_or_none_running(self):
        for name in ("star", "no-home", "empty-projects", "two-homes", "home-no-assistant"):
            m = model(name)
            if not m.projects:
                continue
            with self.subTest(name):
                d1 = rules.decide(m, actor("t18h", m), actor("t1v", m))
                self.assertEqual(d1.rule, "builtin:member-lead")
                d2 = rules.decide(m, actor("t18h", m), actor("t1cf", m))
                self.assertEqual(d2.rule, "deny:e")
                d3 = rules.decide(m, actor("t229", m), actor("t18h", m))
                self.assertEqual(d3.rule, "deny:d")
                d4 = rules.decide(m, actor("t229", m), space("sp" + "3" * 32, m))
                self.assertEqual(d4.rule, "unassigned")
                self.assertEqual(rules.decide(m, actor("t1cf", m), tab(INFRA, "Deployer", m)).rule, "own-space")


class TraceTests(unittest.TestCase):
    def test_alw19_trace_lists_the_rules_checked_in_order_until_the_decision(self):
        m = model("star")
        d = rules.decide(m, actor("t18h", m), actor("t1v", m))
        self.assertEqual([n for n, _name, _hit in d.trace], [1, 2, 3, 3, 4, 5, 6])   # the second 3 is unknown-target
        self.assertEqual([hit for _n, _name, hit in d.trace], [False] * 6 + [True])
        deny = rules.decide(m, actor("t18h", m), actor("t1cf", m))
        self.assertEqual(deny.trace[-1][0], 11)


if __name__ == "__main__":
    unittest.main()
