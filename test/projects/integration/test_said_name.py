"""A project whose id does not read like its name is named by its name in every text a person or an agent reads (docs/projects/09 PC-1)."""
import json
import unittest

from projects.integration.test_rolerefresh import RefreshCase

# A name in Cyrillic, by code point (test_sources keeps the letters themselves out of the files): "shop" in Russian.
SHOP_RU = "".join(map(chr, (0x41C, 0x430, 0x433, 0x430, 0x437, 0x438, 0x43D)))


class SaidName(RefreshCase):
    def setUp(self):
        super().setUp()
        self.edit_projects(lambda d: d["projects"]["apricot"].update(title=SHOP_RU, notes_dir="~/no-such-notes"))

    def named(self, text):
        self.assertIn(SHOP_RU, text)
        self.assertNotIn("project apricot", text)
        self.assertNotIn('project "apricot"', text)

    def test_pc1_peers_and_allowed_name_the_project_by_its_name(self):                    # T-PC-97
        self.named(self.hp("peers", terminal="t1v").stdout)
        self.named(self.hp("allowed", "t1v", "t1cf", terminal="t1v").stdout)

    def test_pc1_doctor_names_the_project_by_its_name(self):                              # T-PC-98
        rows = json.loads(self.hp("doctor", "--json").stdout)
        text = json.dumps(rows, ensure_ascii=False)
        self.assertIn("notes folder", text)
        self.named(text)

    def test_pc1_a_withdrawn_role_still_has_the_name_after_the_project_is_gone(self):     # T-PC-99
        self.start()
        self.assertEqual(self.state()["said"], SHOP_RU)
        self.edit_projects(lambda d: (d["projects"].clear(), d.update(links=[])))
        text = self.added(self.prompt())
        self.assertIn('project="apricot" role="none"', text)
        self.assertIn("You are no longer in project %s;" % SHOP_RU, text)


if __name__ == "__main__":
    unittest.main()
