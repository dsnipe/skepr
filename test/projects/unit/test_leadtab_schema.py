"""HP-17: the lead of a project can be a tab, `lead: "tab:<space>#<tab name>"` (docs/projects/09-spec.md PJ-32..PJ-35)."""
import json
import unittest

from hp import schema
from projects.support import fixtures
from projects.support.fixtures import AMBER, INFRA, MACHINE, SITE

REMOTE = "box-east/spc32c2f70bd86e38ed47ade35f4a253a9"


def load(name):
    return schema.load_text(fixtures.project_text(name), lambda: MACHINE)


def load_data(data):
    return schema.load_text(json.dumps(data), lambda: MACHINE)


def errors(result):
    return [(p.code, p.path) for p in result.problems if p.level == "error"]


def warnings(result):
    return [(p.code, p.path) for p in result.problems if p.level == "warning"]


class TabLeadParsingTests(unittest.TestCase):
    def test_pj32_a_tab_lead_gives_the_lead_space_and_the_tab_name(self):             # T-LT-01
        result = load("tab-lead")
        self.assertEqual((result.status, result.problems), ("ok", []))
        project = result.model.projects["apricot"]
        self.assertEqual(project.lead, "%s/%s" % (MACHINE, SITE))
        self.assertEqual(project.lead_tab, "Coordinator")
        self.assertEqual(project.members, ["%s/%s" % (MACHINE, INFRA), "%s/%s" % (MACHINE, AMBER)])

    def test_pj32_a_bare_lead_is_unchanged(self):                                      # T-LT-02
        project = load("star").model.projects["apricot"]
        self.assertEqual((project.lead, project.lead_tab), ("%s/%s" % (MACHINE, AMBER), None))

    def test_pj32_a_remote_lead_space_keeps_its_machine(self):                         # T-LT-03
        result = load("tab-lead-remote")
        self.assertEqual((result.status, result.problems), ("ok", []))
        project = result.model.projects["apricot"]
        self.assertEqual((project.lead, project.lead_tab), (REMOTE, "Coordinator"))

    def test_pj6_the_tab_name_is_trimmed_and_nfc(self):                                # T-LT-04
        decomposed = "Cafe" + chr(0x301)
        result = load_data({"version": 1, "projects": {"p": {"lead": "tab:%s#  %s " % (SITE, decomposed), "members": [INFRA]}}})
        self.assertEqual(result.model.projects["p"].lead_tab, "Caf" + chr(0xe9))

    def test_pj32_a_tab_name_may_contain_a_hash_and_a_colon(self):
        result = load_data({"version": 1, "projects": {"p": {"lead": "tab:%s#Lead #1: main" % SITE, "members": [INFRA]}}})
        self.assertEqual(result.model.projects["p"].lead_tab, "Lead #1: main")


class TabLeadValidationTests(unittest.TestCase):
    def test_pj34_a_tab_lead_without_a_hash_is_an_endpoint_error(self):                # T-LT-05
        result = load("tab-lead-no-hash")
        self.assertEqual(result.status, "invalid")
        self.assertEqual(errors(result), [("E-ENDPOINT", "projects.apricot.lead")])

    def test_pj34_an_empty_tab_name_is_an_endpoint_error(self):                        # T-LT-06
        result = load("tab-lead-empty-name")
        self.assertEqual(errors(result), [("E-ENDPOINT", "projects.apricot.lead")])
        self.assertIn("non-empty name", [p.message for p in result.problems if p.code == "E-ENDPOINT"][0])

    def test_pj34_a_bad_space_in_the_endpoint_is_a_spaceref_error(self):               # T-LT-07
        self.assertEqual(errors(load("tab-lead-bad-space")), [("E-SPACEREF", "projects.apricot.lead")])

    def test_pj34_the_lead_space_may_not_also_be_a_member(self):                       # T-LT-08
        result = load("tab-lead-space-also-member")
        self.assertEqual(errors(result), [("E-DUP-MEMBER", "projects.apricot.members[0]")])

    def test_pj34_a_space_is_lead_space_of_one_project_only(self):                     # T-LT-09
        result = load("tab-lead-two-projects")
        self.assertEqual(errors(result), [("E-DUP-MEMBER", "projects.other.lead")])

    def test_pj34_two_tab_leads_in_one_space_are_two_projects_in_one_space(self):
        result = load_data({"version": 1, "projects": {
            "a": {"lead": "tab:%s#One" % SITE, "members": [INFRA]},
            "b": {"lead": "tab:%s#Two" % SITE, "members": [AMBER]}}})
        self.assertEqual(errors(result), [("E-DUP-MEMBER", "projects.b.lead")])

    def test_pj34_a_lead_that_is_not_a_string_is_still_a_type_error(self):
        result = load_data({"version": 1, "projects": {"p": {"lead": ["tab:x#y"], "members": []}}})
        self.assertEqual(errors(result), [("E-TYPE", "projects.p.lead")])

    def test_pj34_a_lead_in_the_old_endpoint_form_is_not_accepted(self):
        result = load_data({"version": 1, "projects": {"p": {"lead": "space:%s" % SITE, "members": [INFRA]}}})
        self.assertEqual(errors(result), [("E-SPACEREF", "projects.p.lead")])

    def test_pj34_the_validator_reports_every_problem_in_one_pass(self):
        result = load_data({"version": 1, "projects": {
            "a": {"lead": "tab:%s" % SITE, "members": [INFRA, INFRA]},
            "b": {"lead": "tab:%s#" % AMBER, "members": []}}})
        self.assertEqual(sorted(c for c, _p in errors(result)), ["E-DUP-MEMBER", "E-ENDPOINT", "E-ENDPOINT"])

    def test_pj23_a_link_between_the_lead_tab_and_a_member_repeats_the_builtin_rule(self):   # T-LT-10
        result = load_data({"version": 1, "machine": MACHINE, "projects": {"p": {
            "lead": "tab:%s#Coordinator" % SITE, "members": [INFRA],
            "links": [{"from": "tab:%s#Coordinator" % SITE, "to": "space:%s" % INFRA},
                      {"from": "space:%s" % INFRA, "to": "tab:%s#Coordinator" % SITE}]}}})
        self.assertEqual(errors(result), [])
        self.assertEqual(warnings(result), [("W-LINK-REDUNDANT", "projects.p.links[0]"), ("W-LINK-REDUNDANT", "projects.p.links[1]")])

    def test_pj19_a_link_from_the_lead_tab_belongs_to_the_project(self):               # T-LT-11
        result = load("tab-lead-links")
        self.assertEqual(errors(result), [])
        self.assertEqual(warnings(result), [("W-LINK-REDUNDANT", "projects.apricot.links[1]")])   # the lead tab -> a member's space

    def test_pj14_the_status_of_a_tab_led_project_is_read_as_before(self):
        self.assertEqual(load("tab-lead-paused").model.projects["apricot"].status, "paused")


class RolesTests(unittest.TestCase):
    def setUp(self):
        self.model = load("tab-lead").model
        self.site = "%s/%s" % (MACHINE, SITE)

    def test_pj33_the_lead_space_is_an_implicit_member(self):                          # T-LT-12
        self.assertEqual(self.model.role_of(self.site), ("member", "apricot"))

    def test_who16_only_the_named_tab_of_the_lead_space_is_the_lead(self):             # T-LT-13
        self.assertEqual(self.model.role_of_tab(self.site, "Coordinator"), ("lead", "apricot"))
        self.assertEqual(self.model.role_of_tab(self.site, "  Coordinator "), ("lead", "apricot"))
        self.assertEqual(self.model.role_of_tab(self.site, "coordinator"), ("member", "apricot"))   # case-sensitive
        self.assertEqual(self.model.role_of_tab(self.site, "Other"), ("member", "apricot"))
        self.assertEqual(self.model.role_of_tab(self.site, None), ("member", "apricot"))

    def test_who16_the_same_tab_name_in_another_space_is_not_the_lead(self):
        infra = "%s/%s" % (MACHINE, INFRA)
        self.assertEqual(self.model.role_of_tab(infra, "Coordinator"), ("member", "apricot"))

    def test_who8_a_tab_of_a_bare_lead_space_is_not_the_lead(self):                     # T-LT-14
        star = load("star").model
        amber = "%s/%s" % (MACHINE, AMBER)
        self.assertEqual(star.role_of(amber), ("lead", "apricot"))                       # the space's Assistant
        self.assertEqual(star.role_of_tab(amber, "Coordinator"), ("member", "apricot"))


if __name__ == "__main__":
    unittest.main()
