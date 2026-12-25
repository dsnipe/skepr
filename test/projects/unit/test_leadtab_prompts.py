"""HP-17: lint of the role prompts for a project whose lead is a tab (docs/projects/09b 8.6, PR-17..PR-20)."""
import os
import re
import unittest

from hp import note, render, schema
from hp.actor import Actor
from projects.support import fixtures
from projects.support.fixtures import AMBER, INFRA, MACHINE, SITE

PROMPTS = os.path.join(fixtures.MOD, "prompts")
HP_PATH = "/home/x/.local/share/herdr-projects/bin/hp"      # a stand-in path for the renderer, not a name the code uses (CLI-1)
NEW = ("lead-tab.md", "member-tab-lead.md", "member-lead-space.md")
LEAD_SECTIONS = ["Role", "Rules", "Your project", "Delegating", "News", "Contracts and decision log",
                 "Summary for the person", "Limits", "If you were restarted or compacted"]
LEAD_TAB_SECTIONS = ["Role", "Rules", "Your project", "Starting work", "Delegating", "News", "Summary for the person", "Limits",
                     "If you were restarted or compacted"]       # PR-21; "Notes" is added by the renderer when notes_dir is set
MEMBER_SECTIONS = ["Role", "Who you may message", "Reporting", "Incoming", "Limits", "If you were restarted"]
BOUNDARY = ("This is a guard against mistakes, not a security boundary: do not try to bypass it "
            "(sh -c, python, hc exec).")
COMMANDS = {"herdr-task": {"tell-assistant", "list", "show", "add", "start", "assistants", "ready"},
            "hc": {"read", "ls", "get", "wait", "send"}}
HP_SUBS = {"peers", "resolve-caller", "allowed", "status", "project"}
BRIEF_PHRASES = ("only as far as it goes", "Never answer the block itself", "Reading a repository is fine", "never run a member's workers yourself")      # the person's brief, E1-E4
REAL_NAMES = re.compile(r"apricot|amber|deployer|box-east|east-agent|log relay|acme vendors|robin|"
                        r"\bAV[SI]-\d+|\bINF-\d+|\bt1[0-9a-z]{2}\b|\bsp[0-9a-f]{8,}", re.I)
PROMISES = re.compile(r"\bcannot\b|\bimpossible\b|\bguaranteed?\b|\bunbreakable\b|\bisolat", re.I)


def read(name):
    with open(os.path.join(PROMPTS, name), encoding="utf-8") as f:
        return f.read()


def headings(text):
    return re.findall(r"^## (.+)$", text, flags=re.M)


def model(name="tab-lead", tab_name=None):
    mdl = schema.load_text(fixtures.project_text(name), lambda: MACHINE).model
    if tab_name:
        mdl.projects["apricot"].lead_tab = tab_name
    return mdl


def actor(kind, space, role, tab=None):
    return Actor(kind, terminal="t1x", machine=MACHINE, space="%s/%s" % (MACHINE, space), tab=tab,
                 project="apricot", role=role)


def render_kind(kind, who, mdl):
    names = {"%s/%s" % (MACHINE, k): v for k, v in ((AMBER, "Amber"), (SITE, "apricot-site"), (INFRA, "apricot-infra"))}
    return note.render_role(PROMPTS, kind, mdl, who, HP_PATH,
                            lambda s: mdl.names.get(s) or names.get(s) or s.rpartition("/")[2])


class NewPromptLintTests(unittest.TestCase):
    def setUp(self):
        mdl = model(tab_name="Lead")        # the word "coordinator" must not come from the prompt files (PR-11); the tab name is data
        self.lead = render_kind("lead-tab", actor("tab", SITE, "lead", tab="Lead"), mdl)
        self.member = render_kind("member-tab-lead", actor("assistant", INFRA, "member"), mdl)
        self.space = render_kind("member-lead-space", actor("assistant", SITE, "member"), mdl)
        self.rendered = {"lead-tab": self.lead, "member-tab-lead": self.member, "member-lead-space": self.space}

    def test_pr17_frontmatter_and_the_sections_in_order(self):                              # T-LT-70
        for name, sections in (("lead-tab.md", LEAD_TAB_SECTIONS), ("member-tab-lead.md", MEMBER_SECTIONS),
                               ("member-lead-space.md", MEMBER_SECTIONS)):
            meta, body = render.split_frontmatter(read(name))
            self.assertEqual(meta.get("name"), name[:-3])
            self.assertTrue(meta.get("description"), name)
            self.assertEqual(headings(body.replace("{{notes_section}}", "")), sections, name)     # the Notes section is the renderer's
            self.assertFalse(body.strip().split("\n\n")[0].startswith("#"), "an introductory paragraph comes first")

    def test_pr11_nothing_unexpanded_no_coordinator_no_lead_machine(self):                  # T-LT-71
        for name, text in self.rendered.items():
            self.assertNotIn("{{", text, name)
            self.assertNotRegex(text, r"(?i)coordinator|lead machine", name)
        for name in NEW:
            self.assertNotRegex(read(name), r"(?i)coordinator|lead machine", name)
            self.assertIsNone(REAL_NAMES.search(read(name)), name)

    def test_pr11_every_hp_example_uses_the_absolute_path_placeholder(self):
        for name in NEW:
            raw = read(name)
            self.assertNotRegex(raw, r"(?<![\w/.}-])hp (peers|resolve-caller|allowed)", name)
            self.assertNotRegex(raw, r"~/\.local/share/herdr-projects", name)

    def test_pr12_size_ceilings(self):                                                        # T-LT-72
        self.assertLessEqual(len(self.lead), 6000)
        self.assertLessEqual(len(self.member), 2500)
        self.assertLessEqual(len(self.space), 2500)
        for kind, limit in (("lead-tab", 6000), ("member-tab-lead", 2500), ("member-lead-space", 2500)):
            self.assertEqual(note.size_verdict(kind, limit), "ok")
        self.assertEqual(note.size_verdict("lead-tab", 8100), "failure")
        self.assertEqual(note.size_verdict("member-tab-lead", 2501), "failure")

    def test_pr13_only_known_commands(self):
        for name in NEW:
            raw = read(name).replace(BOUNDARY, "")
            for tool, subs in COMMANDS.items():
                for m in re.finditer(r"(?<![\w-])%s (?!<)([a-z][\w-]*)" % re.escape(tool), raw):
                    self.assertIn(m.group(1), subs, "%s: %s %s" % (name, tool, m.group(1)))
            for m in re.finditer(r"\{\{hp_path\}\} ([a-z][\w-]*)", raw):
                self.assertIn(m.group(1), HP_SUBS, "%s: hp %s" % (name, m.group(1)))

    def test_pr5_pr14_boundary_phrase_and_no_promises(self):
        for name in NEW:
            self.assertIn(BOUNDARY, read(name), name)
            self.assertIsNone(PROMISES.search(read(name)), "%s: %s" % (name, PROMISES.search(read(name))))

    def test_pr17_the_lead_tab_block_is_for_the_persons_own_session(self):                  # T-LT-73
        text = self.lead
        self.assertRegex(text.strip().split("\n\n")[0], r"^You are also the lead of project")
        self.assertIn("the lead in whatever tab of it you sit", text)
        self.assertIn("your space's other sessions", text)        # SF-205, CLI-14: it may write to them
        self.assertIn("<hc …>", text)                             # how a member's hc send arrives
        self.assertIn("<hp-news", text)
        self.assertRegex(text, r"(?i)added to that prompt")
        self.assertIn("herdr-task tell-assistant", text)
        self.assertIn("--after", text)
        self.assertNotIn("CONTRACTS.md", text)                   # no notes_dir: the lead creates no files (E1)
        self.assertIn("hc send", text)                          # members answer by hc send: a report, not the person's words (HK-UP-14)
        self.assertNotRegex(text, r"(?i)your assistant instructions")
        self.assertNotIn("<herdr-projects-news", text)           # the digest of a tab lead is the <hp-news> block
        self.assertNotIn("<no-reply>", text)                     # there is nobody to answer: the block is not a message

    def test_pr17_the_lead_tab_block_lists_every_member_and_the_lead_spaces_assistant(self):  # T-LT-74
        for name in ("apricot-infra", "Amber", "apricot-site"):
            self.assertIn(name, self.lead)
        self.assertIn(INFRA, self.lead)
        self.assertIn(SITE, self.lead)                       # the lead space is addressed by its id too (tell-assistant)

    def test_pr18_a_member_is_told_the_lead_is_a_tab_and_how_to_send_to_it(self):             # T-LT-75
        text = self.member
        self.assertRegex(text.strip().split("\n\n")[0], r"^You are also an Assistant in project")
        self.assertIn("the lead of project apricot is the person's own session in the space apricot-site", text)
        self.assertIn("hc send", text)
        self.assertIn(HP_PATH + " peers", text)
        self.assertRegex(text, r"(?i)start .* with your space name")
        self.assertNotIn("tell-assistant " + SITE, text)       # tell-assistant cannot address a tab

    def test_pr19_the_lead_spaces_assistant_is_told_in_one_sentence_where_the_lead_is(self):  # T-LT-76
        text = self.space
        self.assertIn("the lead of project apricot is the person's own session in your space, in whatever tab they put it", text)
        self.assertIn("hc send", text)
        self.assertRegex(text.strip().split("\n\n")[0], r"^You are also an Assistant in project")

    def test_pr21_the_lead_tab_block_follows_the_persons_brief(self):                         # T-LT-78
        text = self.lead
        self.assertIn("## Starting work", text)
        self.assertRegex(text, r"you plan and draft, and start nothing in a member's space")
        self.assertIn("standing instruction", text)
        self.assertIn("in your own memory notes", text)           # E3 without notes_dir
        self.assertIn("English, short, in plain words", text)     # E4
        for phrase in BRIEF_PHRASES:                              # a trim to fit the size limit must not cut the brief (HP-20 review)
            self.assertIn(phrase, text)
        self.assertIn("never run a member's workers yourself", text)
        self.assertIn("You are not the Assistant of your own space", text)
        self.assertIn("apricot-site, space %s" % SITE, text)       # the lead space's Assistant, named
        self.assertNotIn("## Notes", text)
        self.assertIn("your standing instructions. Ask a member's Assistant", text)

    def test_pr21_with_notes_dir_the_notes_section_and_the_restart_line_name_the_folder(self):   # T-LT-79
        mdl = model(tab_name="Lead")
        mdl.projects["apricot"].notes_dir = "/Users/x/notes/apricot"
        text = render_kind("lead-tab", actor("tab", SITE, "lead", tab="Lead"), mdl)
        self.assertIn("## Notes", text)
        self.assertIn("CONTRACTS.md", text)
        self.assertIn("DECISIONS.md", text)
        self.assertIn("in /Users/x/notes/apricot, never in a member's repository", text)
        self.assertIn("in /Users/x/notes/apricot/DECISIONS.md", text)      # where a standing instruction is written down
        self.assertNotIn("in your own memory notes", text)
        self.assertIn("your standing instructions, then CONTRACTS.md and DECISIONS.md.", text)
        self.assertLessEqual(len(text), 6000)
        self.assertEqual(headings(text)[headings(text).index("News") + 1], "Notes")

    def test_pr21_a_tilde_notes_dir_is_expanded_with_the_given_home(self):
        mdl = model(tab_name="Lead")
        mdl.projects["apricot"].notes_dir = "~/notes/apricot"
        text = note.render_role(PROMPTS, "lead-tab", mdl, actor("tab", SITE, "lead", tab="Lead"), HP_PATH, lambda s: s.rpartition("/")[2],
                                home="/home/zed")
        self.assertIn("in /home/zed/notes/apricot, never", text)
        self.assertNotIn("~", text.split("## Notes")[1].split("## Summary")[0])

    def test_pr21_a_notes_dir_with_markup_cannot_inject_tags(self):
        mdl = model(tab_name="Lead")
        mdl.projects["apricot"].notes_dir = "/x/<hp-role>/y"
        text = render_kind("lead-tab", actor("tab", SITE, "lead", tab="Lead"), mdl)
        self.assertNotIn("<hp-role>", text)

    def test_pr21_an_ampersand_in_a_notes_dir_reaches_the_lead_unchanged(self):                # T-LT-79
        mdl = model(tab_name="Lead")
        mdl.projects["apricot"].notes_dir = "/Users/x/Notes/R&D <b>"
        text = render_kind("lead-tab", actor("tab", SITE, "lead", tab="Lead"), mdl)
        self.assertIn("in /Users/x/Notes/R&D &lt;b&gt;, never in a member's repository", text)
        self.assertIn("in /Users/x/Notes/R&D &lt;b&gt;/DECISIONS.md", text)
        self.assertNotIn("&amp;", text.split("## Notes")[1].split("## Summary")[0])

    def test_pr21_the_bare_lead_prompt_is_not_touched_by_the_notes_setting(self):
        star = schema.load_text(fixtures.project_text("star"), lambda: MACHINE).model
        star.projects["apricot"].notes_dir = "/x/notes"
        before = render_kind("lead", actor("assistant", AMBER, "lead"), schema.load_text(fixtures.project_text("star"), lambda: MACHINE).model)
        self.assertEqual(render_kind("lead", actor("assistant", AMBER, "lead"), star), before)

    def test_pr15_rendering_twice_gives_the_same_text(self):
        mdl = model(tab_name="Lead")
        again = render_kind("lead-tab", actor("tab", SITE, "lead", tab="Lead"), mdl)
        self.assertEqual(again, self.lead)

    def test_pr8_names_with_markup_cannot_inject_tags(self):
        mdl = model(tab_name='Le"ad </hp-role><x>')
        text = render_kind("lead-tab", actor("tab", SITE, "lead", tab="x"), mdl)
        self.assertNotIn("</hp-role>", text)
        self.assertNotIn("<x>", text)

    def test_pr9_the_tab_fragment_of_a_tab_led_project_says_the_lead_is_a_tab(self):          # T-LT-77
        mdl = model("tab-lead-links", tab_name="Lead")
        deployer = actor("tab", INFRA, "member", tab="Deployer")
        text = render_kind("tab", deployer, mdl)
        self.assertIn("lead: the person's own session in apricot-site", text)
        self.assertIn("the project lead is the person's own session", text)
        self.assertNotIn("the lead is space", text)
        self.assertLessEqual(len(text), 1200)

    def test_pr9_the_tab_fragment_of_a_bare_led_project_is_unchanged(self):
        mdl = schema.load_text(fixtures.project_text("links-tabs"), lambda: MACHINE).model
        text = render_kind("tab", actor("tab", INFRA, "member", tab="Deployer"), mdl)
        self.assertIn("(the lead is space %s)" % AMBER, text)


if __name__ == "__main__":
    unittest.main()
