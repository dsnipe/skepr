"""A project whose id does not read like its name is named by its name in every text a person or an agent reads (docs/projects/09 PC-1).

The id stays where it is data: JSON output, the tag attributes of the blocks, projects.json paths, `--id` and `project=` of `hp resolve`."""
import json
import re
import unittest

from projects.integration.test_rolerefresh import RefreshCase
from projects.support.fixtures import AMBER, COORD, INFRA, SITE

# A name in Cyrillic, by code point (test_sources keeps the letters themselves out of the files): "shop" in Russian.
SHOP_RU = "".join(map(chr, (0x41C, 0x430, 0x433, 0x430, 0x437, 0x438, 0x43D)))
MADE = "project-2"                                  # the id `hp project new` makes for the second name without Latin letters
DATA_USES = (r'project="project-2"', r"projects\.project-2\b", r"project=project-2 role=",
             r"(?s)Changes to projects\.json:.*?(?=\nNothing written|\Z)")        # a diff of the file


class SaidName(RefreshCase):
    def setUp(self):
        super().setUp()

        def rename(data):
            project = data["projects"].pop("apricot")
            project.update(title=SHOP_RU, notes_dir="~/no-such-notes")
            data["projects"][MADE] = project

        self.edit_projects(rename)
        self.seen = []

    def read(self, done):
        """A command's human output, without the places that are data."""
        text = done.stdout + done.stderr
        if done.stdout.startswith('{"hookSpecificOutput"'):
            text = json.loads(done.stdout)["hookSpecificOutput"]["additionalContext"] + done.stderr
        self.seen.append(text)
        for use in DATA_USES:
            text = re.sub(use, "", text)
        self.assertNotIn(MADE, text, done.args)
        return text

    def test_pc1_no_command_or_hook_shows_the_made_id(self):                              # T-PC-97
        for args in (("status",), ("status", SHOP_RU), ("peers",), ("allowed", "t1v", "t1cf"), ("allowed", "t1v", "t229"),
                     ("route", "t1v", "t229"), ("doctor",), ("enforcement",), ("sidebar", "plan"), ("validate",),
                     ("news", "--once"), ("project", "list"), ("project", "show", SHOP_RU),
                     ("project", "rename", SHOP_RU, "Store"), ("project", "pause", SHOP_RU), ("project", "set", SHOP_RU, "color", "teal"),
                     ("project", "delete", SHOP_RU)):
            self.read(self.hp(*args, terminal="t1v"))
        lead = self.read(self.hp("project", "lead", SHOP_RU, "--space", "Amber", terminal="t1v"))
        self.assertIn(SHOP_RU, lead)
        blocks = [self.read(self.hook(terminal=terminal)) for terminal in ("t1v", "t1cf", "t229", "tb1")]
        self.assertGreaterEqual(len([b for b in blocks if "<hp-role" in b]), 2)        # the lead's block and a member's
        self.assertIn(SHOP_RU, "".join(self.seen))

    def test_pc1_the_write_answers_do_not_show_it_either(self):                           # T-PC-98
        for args in (("pause", SHOP_RU), ("resume", SHOP_RU), ("set", SHOP_RU, "color", "teal"), ("remove", SHOP_RU, "apricot-infra"),
                     ("add", SHOP_RU, "apricot-infra"), ("undo",), ("delete", SHOP_RU)):
            done = self.hp("project", *args, "--yes")
            self.assertEqual(done.returncode, 0, (args, done.stdout, done.stderr))
            self.read(done)

    def test_pc1_nor_does_making_a_project(self):                                        # T-PC-100
        mine, stock = ("".join(map(chr, codes)) for codes in ((0x41C, 0x43E, 0x439), (0x421, 0x43A, 0x43B, 0x430, 0x434)))
        answers = []
        for args in (("remove", SHOP_RU, "apricot-infra"), ("new", mine, "--space", "apricot-infra"),   # takes the id "project"
                     ("remove", SHOP_RU, "apricot-site"), ("new", stock, "--space", "apricot-site")):     # takes "project-3"
            done = self.hp("project", *args, "--yes")
            self.assertEqual(done.returncode, 0, (args, done.stdout, done.stderr))
            answers.append(self.read(done))
        self.assertIn("project-3", json.loads(self.hp("project", "list", "--json").stdout)["projects"].__repr__())
        for args in (("project", "list"), ("project", "show", stock), ("status", stock)):
            answers.append(self.read(self.hp(*args, terminal="t1v")))
        self.assertNotIn("project-3", "".join(answers))

    def test_pc1_a_withdrawn_role_still_has_the_name_after_the_project_is_gone(self):     # T-PC-99
        self.start()
        self.assertEqual(self.state()["said"], SHOP_RU)
        self.edit_projects(lambda d: (d["projects"].clear(), d.update(links=[])))
        text = self.added(self.prompt())
        self.assertIn('project="%s" role="none"' % MADE, text)
        self.assertIn("You are no longer in project %s;" % SHOP_RU, text)


if __name__ == "__main__":
    unittest.main()
