import copy
import json
import os
import re
import unittest

from hp import schema
from projects.support import fixtures
from projects.support.fixtures import AMBER, SITE, INFRA, HOME, MACHINE

CORE = lambda: MACHINE


def load(name, default_machine=CORE):
    return schema.load_text(fixtures.project_text(name), default_machine)


def codes(res):
    return [(p.code, p.path) for p in res.problems]


def canon(space, machine=MACHINE):
    return "%s/%s" % (machine, space)


class StarTests(unittest.TestCase):
    def test_pj01_star_is_valid_and_defaults_are_filled(self):
        res = load("star")
        self.assertEqual(res.status, "ok")
        self.assertEqual(res.problems, [])
        proj = res.model.projects["apricot"]
        self.assertEqual(proj.title, "Apricot")
        self.assertEqual(proj.status, "active")
        self.assertEqual(proj.links, [])
        self.assertEqual(proj.icon, "⭐")
        self.assertEqual(proj.lead, canon(AMBER))
        self.assertEqual(proj.members, [canon(SITE), canon(INFRA)])
        self.assertEqual(res.model.home, [canon(HOME)])
        self.assertEqual(res.model.policy, {
            "member_to_home": "deny", "unknown_caller": "allow", "worker_as_space": True,
            "news_interval_s": 60, "news_min_gap_s": 120, "reply_window_s": 10800})
        self.assertEqual(res.model.names[canon(AMBER)], "Amber")

    def test_pj01_title_defaults_to_the_slug(self):
        res = load("no-home")
        self.assertEqual(res.model.projects["apricot"].title, "apricot")

    def test_pj12_names_are_hints_and_default_empty(self):
        self.assertEqual(load("no-home").model.names, {})


class LinkTests(unittest.TestCase):
    def test_pj02_tab_endpoint_splits_at_first_hash_and_keeps_note(self):
        res = load("links-tabs")
        self.assertEqual(res.problems, [])
        link1, link2 = res.model.projects["apricot"].links
        self.assertEqual((link1.src.kind, link1.src.space, link1.src.name),
                         ("tab", canon(INFRA), "Deployer"))
        self.assertEqual((link1.dst.kind, link1.dst.space, link1.dst.name),
                         ("space", canon(INFRA), None))
        self.assertEqual((link1.project, link1.index, link2.index), ("apricot", 1, 2))
        self.assertEqual(link2.note, "Deployer reports deploy results to the project lead")
        self.assertEqual(link1.note, "")

    def test_pj06_tab_name_is_trimmed_and_nfc_normalized(self):
        text = json.dumps({"version": 1, "machine": MACHINE, "projects": {"p": {
            "lead": AMBER, "members": [INFRA],
            "links": [{"from": "tab:%s#  Café #1 " % INFRA, "to": "space:" + AMBER}]}}})
        res = schema.load_text(text, CORE)
        self.assertEqual(res.problems, [])
        self.assertEqual(res.model.projects["p"].links[0].src.name, "Café #1")

    def test_pj03_paused_status_is_read(self):
        self.assertEqual(load("paused").model.projects["apricot"].status, "paused")

    def test_pj21_bidirectional_expands_into_two_directions(self):
        res = load("remote")
        self.assertEqual(res.problems, [])
        remote = canon("spc32c2f70bd86e38ed47ade35f4a253a9", "box-east")
        other = canon("spa31beb30eef6668a646e77d35b7a480b", "box-east")
        pairs = [(s.space, d.space) for _l, s, d in res.model.directed_links()]
        self.assertEqual(pairs, [(remote, other), (other, remote)])

    def test_pj20_cross_project_target_is_allowed(self):
        self.assertEqual(load("cross-project-link").problems, [])

    def test_pj15_link_from_outside_the_project(self):
        self.assertEqual(codes(load("link-from-outside")),
                         [("E-LINK-FROM", "projects.apricot.links[0].from")])


class HomeAndMachineTests(unittest.TestCase):
    def test_pj10_home_only_is_valid(self):
        res = load("home-only")
        self.assertEqual(res.problems, [])
        self.assertEqual(res.model.home, [canon(HOME)])

    def test_pj10_home_may_be_absent_empty_or_name_unknown_spaces(self):
        for name in ("no-home", "empty-projects", "two-homes", "home-no-assistant"):
            with self.subTest(name):
                self.assertEqual(load(name).problems, [])
        self.assertEqual(load("no-home").model.home, [])
        self.assertEqual(len(load("two-homes").model.home), 2)

    def test_pj04_pj05_remote_refs_keep_their_machine_and_bare_ids_use_the_file_machine(self):
        res = load("remote")
        proj = res.model.projects["apricot"]
        self.assertEqual(proj.lead, canon(AMBER))
        self.assertEqual(proj.members, [canon("spc32c2f70bd86e38ed47ade35f4a253a9", "box-east")])

    def test_pj08_missing_machine_uses_default_and_hp_machine_style_override(self):
        text = fixtures.project_text("no-home").replace('"machine": "%s",' % MACHINE, "")
        self.assertNotIn('"machine"', text)
        self.assertEqual(schema.load_text(text, CORE).model.projects["apricot"].lead, canon(AMBER))
        res = schema.load_text(text, lambda: "box-east")
        self.assertEqual(res.model.projects["apricot"].lead, canon(AMBER, "box-east"))

    def test_pj08_default_machine_is_not_asked_when_the_file_names_one(self):
        def boom():
            raise AssertionError("must not be called")
        self.assertEqual(schema.load_text(fixtures.project_text("star"), boom).status, "ok")

    def test_pj23_all_real_ids_match_the_space_ref_pattern(self):
        ids = [s["id"] for s in fixtures.ref("herdr-app-ls.json")["spaces"]]
        ids += [s.split("/")[-1] for s in fixtures.ref("remote-box-east.json").get("space_ids", [])]
        self.assertTrue(ids)
        for sid in ids:
            with self.subTest(sid):
                self.assertTrue(re.match(schema.SPACE_REF_RE, sid), sid)
        self.assertEqual(codes(load("bad-ref"))[0][0], "E-SPACEREF")


class FileStateTests(unittest.TestCase):
    def test_pj08_empty_and_whitespace_files(self):
        for name in ("empty-file", "whitespace-only"):
            with self.subTest(name):
                res = load(name)
                self.assertEqual(res.status, "empty")
                self.assertEqual([p.code for p in res.problems], ["E-EMPTY"])

    def test_pj09_broken_json_reports_a_line_number(self):
        res = load("broken-syntax")
        self.assertEqual(res.status, "syntax")
        self.assertEqual(res.problems[0].code, "E-SYNTAX")
        self.assertIn("line 4", res.problems[0].message)

    def test_pj09_root_must_be_an_object(self):
        res = load("root-array")
        self.assertEqual([p.code for p in res.problems], ["E-SYNTAX"])

    def test_pj10_missing_zero_or_string_version(self):
        for name in ("no-version", "version-string", "version-zero"):
            with self.subTest(name):
                self.assertEqual([p.code for p in load(name).problems], ["E-VERSION"])

    def test_pj11_newer_version_is_unsupported_with_the_spec_message(self):
        res = load("v2")
        self.assertEqual(res.status, "unsupported")
        self.assertEqual(res.message, "projects.json is version 2, this herdr-projects understands 1. "
                                      "Update Shepherdr (shepherdr update)")
        self.assertIsNone(res.model)


class NegativeTests(unittest.TestCase):
    def test_pj12_types_and_required_fields_are_all_reported_in_one_pass(self):
        res = load("bad-types")
        self.assertEqual(res.status, "invalid")
        self.assertEqual(sorted(codes(res)), sorted([
            ("E-TYPE", "machine"), ("E-TYPE", "home"), ("E-TYPE", "names"),
            ("E-TYPE", "projects.apricot.title"), ("E-TYPE", "projects.apricot.members"),
            ("E-TYPE", "projects.apricot.links")]))
        self.assertEqual(codes(load("no-lead")), [])           # one space needs no lead since HP-17 (E5, PJ-37); two do too since Q-30
        self.assertIsNone(res.model)

    def test_pj13_slug_spaceref_endpoint(self):
        self.assertEqual(codes(load("bad-slug")), [("E-SLUG", "projects.Bad Slug")])
        self.assertEqual(codes(load("bad-ref")), [
            ("E-SPACEREF", "projects.apricot.lead"), ("E-SPACEREF", "projects.apricot.members[0]")])
        self.assertEqual(codes(load("bad-endpoint")), [("E-ENDPOINT", "projects.apricot.links[0].from")])
        self.assertEqual(codes(load("empty-tab-name")), [("E-ENDPOINT", "projects.apricot.links[0].from")])

    def test_pj14_duplicate_roles(self):
        self.assertEqual(codes(load("dup-member-two-projects")),
                         [("E-DUP-MEMBER", "projects.other.members[0]")])
        self.assertEqual(codes(load("lead-also-member")), [("E-DUP-MEMBER", "projects.apricot.members[0]")])
        self.assertEqual(codes(load("home-also-member")), [("E-DUP-MEMBER", "home[0]")])

    def test_pj16_enums_and_ranges(self):
        self.assertEqual(sorted(codes(load("bad-enums"))), sorted([
            ("E-ENUM", "projects.apricot.status"), ("E-ENUM", "policy.member_to_home"),
            ("E-ENUM", "policy.unknown_caller")]))
        self.assertEqual(sorted(codes(load("bad-range"))), sorted([
            ("E-RANGE", "policy.news_interval_s"), ("E-RANGE", "policy.news_min_gap_s"),
            ("E-RANGE", "policy.reply_window_s")]))

    def test_pj24_every_problem_has_level_code_path_and_message(self):
        for name in ("bad-types", "bad-ref", "bad-enums", "unknown-fields", "link-redundant"):
            for p in load(name).problems:
                self.assertIn(p.level, ("error", "warning"))
                self.assertTrue(p.code and p.path and p.message, p)

    def test_pj28_errors_mean_no_model(self):
        self.assertIsNone(load("bad-slug").model)


class WarningTests(unittest.TestCase):
    def test_pj17_unknown_fields_warn_and_do_not_block(self):
        res = load("unknown-fields")
        self.assertEqual(res.status, "ok")
        self.assertEqual(sorted(codes(res)), sorted([
            ("W-UNKNOWN-FIELD", "flavor"), ("W-UNKNOWN-FIELD", "projects.apricot.shade"),
            ("W-UNKNOWN-FIELD", "projects.apricot.links[0].weight"),
            ("W-UNKNOWN-FIELD", "policy.sparkle")]))
        self.assertTrue(all(p.level == "warning" for p in res.problems))

    def test_pj23_redundant_links(self):
        res = load("link-redundant")
        self.assertEqual(res.status, "ok")
        self.assertEqual(codes(res), [
            ("W-LINK-REDUNDANT", "projects.apricot.links[1]"),   # duplicate of [0]
            ("W-LINK-REDUNDANT", "projects.apricot.links[2]"),   # from == to
            ("W-LINK-REDUNDANT", "projects.apricot.links[3]")])  # repeats builtin member-lead

    def test_pj23_no_members(self):
        self.assertEqual(codes(load("no-members")), [("W-NO-MEMBERS", "projects.apricot.members")])

    def test_pj25_all_problems_in_one_pass_even_mixed(self):
        data = fixtures.project_data("bad-enums")
        data["projects"]["apricot"]["lead"] = "nope"
        res = schema.load_text(json.dumps(data), CORE)
        self.assertEqual(len(res.problems), 4)


class SpecExampleTests(unittest.TestCase):
    def test_pj31_spec_examples_match_the_fixture_files_and_are_valid(self):
        with open(os.path.join(fixtures.DOCS, "09-spec.md"), encoding="utf-8") as f:
            spec = f.read()
        section = spec.split("### 2.6 Examples")[1].split("\n## 3.")[0]
        blocks = re.findall(r"```json\n(.*?)```", section, re.S)
        names = ["star", "links-tabs", "paused", "home-only", "tab-lead", "remote"]
        self.assertEqual(len(blocks), len(names))
        for name, block in zip(names, blocks):
            with self.subTest(name):
                self.assertEqual(json.loads(block), fixtures.project_data(name))
                self.assertEqual(load(name).problems, [])

    def test_pj22_every_error_code_of_the_table_is_implemented(self):
        for code in ("E-EMPTY", "E-SYNTAX", "E-VERSION", "E-TYPE", "E-REQUIRED", "E-SLUG", "E-SPACEREF",
                     "E-ENDPOINT", "E-DUP-MEMBER", "E-LINK-FROM", "E-ENUM", "E-RANGE", "W-UNKNOWN-FIELD",
                     "W-LINK-REDUNDANT", "W-NO-MEMBERS", "W-NAME-MISMATCH", "E-PATH", "W-NOTES-DIR"):
            self.assertIn(code, schema.CODES)


if __name__ == "__main__":
    unittest.main()
