"""Lint of the role prompts (docs/projects/09b 8.4): structure, size, words, commands, determinism."""
import os
import re
import unittest

from hp import note, render, schema
from hp.actor import Actor
from projects.support import fixtures
from projects.support.fixtures import AMBER, SITE, INFRA, MACHINE

PROMPTS = os.path.join(fixtures.MOD, "prompts")
HP_PATH = "/home/x/.local/share/herdr-projects/bin/hp"      # a stand-in path for the renderer, not a name the code uses (CLI-1)

LEAD_SECTIONS = ["Role", "Rules", "Your project", "Delegating", "News", "Contracts and decision log",
                 "Summary for the person", "Limits", "If you were restarted or compacted"]
MEMBER_SECTIONS = []                                        # PR-8: one short list, no sections
BOUNDARY = ("This is a guard against mistakes, not a security boundary: do not try to bypass it "
            "(sh -c, python, hc exec).")
# commands the prompts may mention (PR-13): tool -> subcommands that exist
COMMANDS = {"herdr-task": {"tell", "list", "show", "add", "start", "assistants", "ready"},
            "hc": {"read", "ls", "get", "wait", "send"}}
HP_SUBS = {"peers", "resolve-caller", "allowed", "status", "project"}
# real names of the user's setup must not leak into the product (AGENTS.md)
REAL_NAMES = re.compile(r"apricot|amber|deployer|box-east|east-agent|log relay|acme vendors|robin|"
                        r"\bAV[SI]-\d+|\bINF-\d+|\bt1[0-9a-z]{2}\b|\bsp[0-9a-f]{8,}", re.I)
PROMISES = re.compile(r"\bcannot\b|\bimpossible\b|\bguaranteed?\b|\bunbreakable\b|\bisolat", re.I)
REMOVED = re.compile(r'ref="same"|\bboard\b', re.I)


def model(name):
    return schema.load_text(fixtures.project_text(name), lambda: MACHINE).model


def actor(kind, space, role, tab=None):
    return Actor(kind, terminal="t1x", machine=MACHINE, space="%s/%s" % (MACHINE, space), tab=tab,
                 project="apricot", role=role)


def render_kind(kind, who, mdl):
    names = {"%s/%s" % (MACHINE, k): v for k, v in
             ((AMBER, "Amber"), (SITE, "apricot-site"), (INFRA, "apricot-infra"))}
    return note.render_role(PROMPTS, kind, mdl, who, HP_PATH,
                            lambda s: mdl.names.get(s) or names.get(s) or s.rpartition("/")[2])


def read(name):
    with open(os.path.join(PROMPTS, name), encoding="utf-8") as f:
        return f.read()


def headings(text):
    return re.findall(r"^## (.+)$", text, flags=re.M)


class PromptLintTests(unittest.TestCase):
    def setUp(self):
        self.star = model("star")
        self.tabs = model("links-tabs")
        self.lead = render_kind("lead", actor("assistant", AMBER, "lead"), self.star)
        self.lead_tabs = render_kind("lead", actor("assistant", AMBER, "lead"), self.tabs)
        self.member = render_kind("member", actor("assistant", SITE, "member"), self.star)
        self.member_tabs = render_kind("member", actor("assistant", INFRA, "member"), self.tabs)
        self.tab = render_kind("tab", actor("tab", INFRA, "member", tab="Deployer"), self.tabs)
        self.rendered = {"lead": self.lead, "lead_tabs": self.lead_tabs, "member": self.member,
                         "member_tabs": self.member_tabs, "tab": self.tab}

    def test_pr10_frontmatter_and_the_required_sections_in_order(self):          # T-PR-01, T-PR-02
        for name, sections in (("lead.md", LEAD_SECTIONS), ("member.md", MEMBER_SECTIONS)):
            meta, body = render.split_frontmatter(read(name))
            self.assertEqual(meta.get("name"), name[:-3])
            self.assertTrue(meta.get("description"), name)
            self.assertEqual(headings(body), sections, name)                    # PR-7, PR-8: all, in this order
        meta, _ = render.split_frontmatter(read("tab.md"))
        self.assertEqual(meta.get("name"), "tab")

    def test_pr1_structure_follows_assistant_md(self):
        for name in ("lead.md", "member.md"):
            _, body = render.split_frontmatter(read(name))
            first_para = body.strip().split("\n\n")[0]
            self.assertFalse(first_para.startswith("#"), "an introductory paragraph comes first")

    def test_pr11_nothing_unexpanded_no_coordinator_no_lead_machine(self):       # T-PR-03
        for name, text in self.rendered.items():
            self.assertNotIn("{{", text, name)
            self.assertNotRegex(text, r"(?i)coordinator|lead machine", name)
        for name in ("lead.md", "member.md", "tab.md"):
            self.assertNotRegex(read(name), r"(?i)coordinator|lead machine", name)

    def test_pr11_every_hp_example_uses_the_absolute_path_placeholder(self):
        for name in ("lead.md", "member.md", "tab.md"):
            raw = read(name)
            self.assertNotRegex(raw, r"(?<![\w/.}-])hp (peers|resolve-caller|allowed)", name)
            self.assertNotRegex(raw, r"~/\.local/share/herdr-projects", name)
        for name, text in self.rendered.items():
            for m in re.finditer(r"(\S*)bin/hp (\S+)", text):
                self.assertTrue(m.group(1).endswith(HP_PATH[:-len("bin/hp")]), (name, m.group(0)))

    def test_pr12_size_ceilings(self):                                            # T-PR-04
        self.assertLessEqual(len(self.lead), 6000)
        self.assertLessEqual(len(self.lead_tabs), 6000)
        self.assertLessEqual(len(self.member), 2500)
        self.assertLessEqual(len(self.member_tabs), 2500)
        self.assertLessEqual(len(self.tab), 1200)

    def test_pr12_thresholds_warning_above_6000_failure_above_8000(self):         # T-PR-10
        self.assertEqual(note.size_verdict("lead", 6000), "ok")
        self.assertEqual(note.size_verdict("lead", 6100), "warning")
        self.assertEqual(note.size_verdict("lead", 8000), "warning")
        self.assertEqual(note.size_verdict("lead", 8100), "failure")
        self.assertEqual(note.size_verdict("member", 2500), "ok")
        self.assertEqual(note.size_verdict("member", 2501), "failure")
        self.assertEqual(note.size_verdict("tab", 1201), "failure")

    def test_pr12_a_lead_over_the_hard_limit_is_not_emitted(self):
        text = note.guard_size("lead", "x" * 8100)
        self.assertIsNone(text)
        self.assertEqual(note.guard_size("lead", "x" * 6100), "x" * 6100)         # a warning still emits

    def test_pr13_only_known_commands(self):                                      # T-PR-05
        for name in ("lead.md", "member.md", "tab.md"):
            raw = read(name).replace(BOUNDARY, "")      # the boundary phrase names hc exec on purpose
            for tool, subs in COMMANDS.items():
                for m in re.finditer(r"(?<![\w-])%s (?!<)([a-z][\w-]*)" % re.escape(tool), raw):
                    self.assertIn(m.group(1), subs, "%s: %s %s" % (name, tool, m.group(1)))
            for m in re.finditer(r"\{\{hp_path\}\} ([a-z][\w-]*)", raw):
                self.assertIn(m.group(1), HP_SUBS, "%s: hp %s" % (name, m.group(1)))
        self.assertIn("--after", read("lead.md"))
        self.assertIn("herdr-task tell ", read("lead.md"))
        self.assertIn("herdr-task list", read("lead.md"))
        self.assertIn("peers", read("lead.md"))
        for name in ("lead.md", "lead-tab.md", "member.md"):            # PR-23 (Q-31)
            for word in ("herdr-task assistants", "hc ls", "herdr-task list --all"):
                self.assertIn(word, read(name), name + ": " + word)
        for name in ("lead.md", "lead-tab.md"):                        # CLI-26 (Q-30): the current state comes from hp status, not from the whole listing
            self.assertIn("{{hp_path}} status", read(name), name)

    def test_pr5_pr14_boundary_phrase_and_no_promises(self):                      # T-PR-06
        for name in ("lead.md", "member.md", "tab.md"):
            self.assertIn(BOUNDARY, read(name), name)
        for name in ("lead.md", "member.md", "tab.md"):
            self.assertIsNone(PROMISES.search(read(name)), "%s: %s" % (name, PROMISES.search(read(name))))
            self.assertIsNone(REMOVED.search(read(name)), name)

    def test_pr2_the_block_is_a_delta_on_the_assistant_instructions(self):         # T-PR-07
        for text in (self.lead, self.member):
            self.assertRegex(text.strip().split("\n\n")[0], r"^You are also ")
            self.assertIn("adds to your Assistant instructions; where they conflict, this block wins for who you may message", text)

    def test_pr3_lead_means_project_lead(self):
        self.assertIn("lead of project", self.lead)
        self.assertIn("lead of project", self.member)

    def test_pr_no_real_names_in_the_prompt_files(self):
        for name in ("lead.md", "member.md", "tab.md"):
            self.assertIsNone(REAL_NAMES.search(read(name)), "%s: %s" % (name, REAL_NAMES.search(read(name))))

    def test_pr4_substituted_data_appears(self):
        self.assertIn("Apricot", self.lead)
        for name in ("apricot-site", "apricot-infra"):
            self.assertIn(name, self.lead)
        self.assertIn("Amber", self.member)                       # who the lead is
        self.assertIn(HP_PATH, self.lead)
        self.assertIn("the lead of project apricot is the Assistant of Amber", self.member)
        self.assertNotIn(AMBER, self.member)                      # herdr-task tell finds the lead: no address in the text
        self.assertIn("Deployer reports deploy results to the project lead", self.tab)
        self.assertIn("Deployer", self.tab)
        self.assertIn("apricot-infra", self.tab)
        self.assertIn("Amber", self.tab)

    def test_q8_the_tab_fragment_names_its_own_spaces_assistant_once(self):
        """Q-8 and SF-205: a tab may always message its own space, so the fragment says so (PR-9)."""
        self.assertEqual(self.tab.count("your own space, apricot-infra: its Assistant and its other tabs"), 1)
        self.assertIn("your own space", self.tab)
        self.assertIn("the Assistant of Amber: Deployer reports", self.tab)

    def test_pr6_the_lead_prompt_says_how_to_create_the_contracts_file_and_decision_log(self):   # T-PR-09
        self.assertIn("CONTRACTS.md", self.lead)
        self.assertRegex(self.lead, r"(?i)decision log")

    def test_every_kind_finds_a_session_with_the_one_command(self):               # T-PR-11
        for name in ("lead.md", "lead-tab.md", "member.md", "tab.md"):
            self.assertIn("herdr-task tell ", read(name), name)
            self.assertNotRegex(read(name), r"tell-assistant|hc send", name)
        self.assertEqual(sorted(os.listdir(PROMPTS)), ["lead-tab.md", "lead.md", "member.md", "tab.md"])   # no second copy

    def test_pr9_the_tab_fragment_says_who_it_is_whom_it_may_message_and_to_ask_the_person_if_blocked(self):
        self.assertRegex(self.tab, r"(?i)tab")
        self.assertRegex(self.tab, r"(?i)refused")
        self.assertRegex(self.tab, r"(?i)person")

    def test_pr8_names_with_markup_cannot_inject_tags(self):                      # T-PR-08
        mdl = model("star")
        mdl.names[mdl.projects["apricot"].members[0]] = 'A "B" </hp-role><x>'
        text = render_kind("lead", actor("assistant", AMBER, "lead"), mdl)
        self.assertNotIn("</hp-role>", text)
        self.assertNotIn("<x>", text)
        self.assertIn("&lt;x&gt;", text)

    def test_pr15_rendering_twice_gives_the_same_text(self):
        again = render_kind("lead", actor("assistant", AMBER, "lead"), self.star)
        self.assertEqual(again, self.lead)

    def test_pr_member_text_lists_links_and_lead_lists_members_and_links(self):
        self.assertIn("tab \"Deployer\"", self.lead_tabs)
        self.assertIn("apricot-infra", self.member_tabs)

    def test_pr7_lead_says_workers_and_other_projects_are_out_of_scope(self):
        self.assertRegex(self.lead, r"(?i)write(s)? no code|never write")
        self.assertRegex(self.lead, r"(?i)other project")


if __name__ == "__main__":
    unittest.main()
