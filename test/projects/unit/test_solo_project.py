"""HP-17 addendum (E5): a project of one space needs no lead (docs/projects/09-spec.md PJ-37, PJ-38)."""
import json
import unittest

from hp import rules, schema
from hp.actor import Actor
from projects.support import fixtures
from projects.support.fixtures import AMBER, INFRA, MACHINE, SITE


def load(name):
    return schema.load_text(fixtures.project_text(name), lambda: MACHINE)


def load_data(data):
    return schema.load_text(json.dumps(data), lambda: MACHINE)


def errors(result):
    return [(p.code, p.path) for p in result.problems if p.level == "error"]


def warnings(result):
    return [(p.code, p.path) for p in result.problems if p.level == "warning"]


def canon(space):
    return "%s/%s" % (MACHINE, space)


class OptionalLeadTests(unittest.TestCase):
    def test_pj37_one_space_and_no_lead_is_valid(self):                                       # T-LT-170
        result = load("no-lead")
        self.assertEqual((result.status, result.problems), ("ok", []))
        project = result.model.projects["apricot"]
        self.assertEqual((project.lead, project.lead_tab, project.members), (None, None, [canon(SITE)]))

    def test_pj40_a_lead_less_project_is_valid_at_any_size(self):                               # T-LL-1
        for name, spaces in (("no-lead", 1), ("no-lead-two-spaces", 2), ("no-lead-three-spaces", 3), ("no-lead-paused", 2)):
            result = load(name)
            self.assertEqual((result.status, result.problems), ("ok", []), name)
            project = result.model.projects["apricot"]
            self.assertEqual((project.lead, project.lead_tab, len(project.members)), (None, None, spaces), name)
        self.assertNotIn("E-NO-LEAD", schema.CODES)            # withdrawn 2026-11-22 (Q-30), never renumbered

    def test_pj40_a_lead_less_project_may_carry_a_link(self):                                  # T-LL-2
        result = load("no-lead-with-link")
        self.assertEqual((result.status, result.problems), ("ok", []))
        self.assertEqual(len(result.model.projects["apricot"].links), 1)

    def test_pj40_every_space_of_a_lead_less_project_is_outside_every_project(self):           # T-LL-3
        model = load("leadless-and-led").model
        for space in (SITE, INFRA):
            self.assertEqual(model.role_of(canon(space)), ("none", None))
            self.assertEqual(model.leadless_project_of(canon(space)), "group")
        self.assertIsNone(model.leadless_project_of(canon(AMBER)))
        self.assertEqual(model.role_of(canon(AMBER)), ("lead", "led"))

    def test_pj37_no_spaces_at_all_is_valid_with_the_old_warning(self):
        result = load("no-lead-no-members")
        self.assertEqual((result.status, warnings(result)), ("ok", [("W-NO-MEMBERS", "projects.apricot.members")]))

    def test_pj37_one_space_with_a_lead_stays_valid(self):                                     # T-LT-172
        result = load("one-space-with-lead")
        self.assertEqual((result.status, warnings(result)), ("ok", [("W-NO-MEMBERS", "projects.apricot.members")]))
        self.assertEqual(result.model.projects["apricot"].lead, canon(SITE))

    def test_pj37_a_lead_and_one_member_is_still_two_spaces_and_valid(self):
        data = fixtures.project_data("no-lead")
        data["projects"]["apricot"]["lead"] = INFRA
        self.assertEqual(load_data(data).problems, [])

    def test_pj37_the_same_member_listed_twice_is_one_space_and_a_duplicate_error_only(self):
        data = fixtures.project_data("no-lead")
        data["projects"]["apricot"]["members"] = [SITE, SITE]
        self.assertEqual(errors(load_data(data)), [("E-DUP-MEMBER", "projects.apricot.members[1]")])

    def test_pj37_a_lead_that_is_null_or_wrong_is_still_a_type_error_not_a_missing_lead(self):
        for value in (None, 5, []):
            data = fixtures.project_data("no-lead")
            data["projects"]["apricot"]["lead"] = value
            self.assertEqual(errors(load_data(data)), [("E-TYPE", "projects.apricot.lead")], repr(value))

    def test_pj37_a_tab_lead_in_a_one_space_project_is_fine(self):
        data = {"version": 1, "projects": {"p": {"lead": "tab:%s#Lead" % SITE}}}
        self.assertEqual(errors(load_data(data)), [])

    def test_pj37_the_lone_space_still_has_one_role_only(self):                                # T-LT-173
        data = fixtures.project_data("no-lead")
        data["home"] = [SITE]
        self.assertEqual(errors(load_data(data)), [("E-DUP-MEMBER", "home[0]")])
        data = fixtures.project_data("solo-and-star")
        data["projects"]["apricot"]["members"].append(INFRA)
        self.assertEqual(errors(load_data(data)), [("E-DUP-MEMBER", "projects.apricot.members[1]")])

    def test_pj37_existing_projects_with_a_lead_are_untouched(self):
        for name in ("star", "tab-lead", "links-tabs", "two-projects", "paused", "remote"):
            self.assertEqual([p for p in load(name).problems if p.level == "error"], [], name)

    def test_pj38_the_lone_space_is_outside_every_project(self):                               # T-LT-174
        model = load("solo-and-star").model
        self.assertEqual(model.role_of(canon(INFRA)), ("none", None))
        self.assertEqual(model.role_of_tab(canon(INFRA), "Deployer"), ("none", None))
        self.assertEqual(model.leadless_project_of(canon(INFRA)), "solo")
        self.assertIsNone(model.leadless_project_of(canon(SITE)))
        self.assertEqual(model.role_of(canon(AMBER)), ("lead", "apricot"))
        self.assertEqual(model.role_of(canon(SITE)), ("member", "apricot"))

    def test_pj38_a_lone_space_decides_like_a_space_outside_any_project(self):                 # T-LT-175
        model = load("solo-and-star").model
        solo = Actor("assistant", terminal="t1cf", machine=MACHINE, space=canon(INFRA), role="none")
        member = Actor("assistant", terminal="t18h", machine=MACHINE, space=canon(SITE), project="apricot", role="member")
        lead = Actor("assistant", terminal="t1v", machine=MACHINE, space=canon(AMBER), project="apricot", role="lead")
        outsider = Actor("assistant", terminal="t229", machine=MACHINE, space=canon(fixtures.HPSPACE), role="none")
        self.assertEqual(rules.decide(model, solo, outsider).rule, "unassigned")
        self.assertEqual(rules.decide(model, outsider, solo).rule, "unassigned")
        self.assertEqual(rules.decide(model, solo, member).rule, "deny:d")
        self.assertEqual(rules.decide(model, member, solo).rule, "deny:b")
        self.assertEqual(rules.decide(model, lead, solo).rule, "deny:b")

    def test_pj38_a_project_of_one_space_alone_in_the_file_allows_everything_like_no_projects_for_it(self):
        model = load("no-lead").model
        solo = Actor("assistant", terminal="t18h", machine=MACHINE, space=canon(SITE), role="none")
        other = Actor("assistant", terminal="t1cf", machine=MACHINE, space=canon(INFRA), role="none")
        self.assertTrue(rules.decide(model, solo, other).allowed)


if __name__ == "__main__":
    unittest.main()
