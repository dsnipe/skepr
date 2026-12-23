"""HP-17: the sidebar plan with a tab lead (docs/projects/09b SB-9, docs/projects/sidebar-contract.md section 8)."""
import json
import unittest

from hp import sidebar
from projects.support import fixtures
from projects.support.fixtures import MACHINE, SITE

SPACE = "%s/%s" % (MACHINE, SITE)
STAR, WRENCH = "⭐", "🔧"


def text(lead, **extra):
    return json.dumps({"version": 1, "machine": MACHINE, "projects": {"p": dict({"lead": lead}, **extra)}})


class TabLeadPlanTests(unittest.TestCase):
    def test_sb9_a_tab_lead_row_carries_the_space_and_the_tab(self):                       # T-LT-150
        plan = sidebar.plan_text(fixtures.project_text("tab-lead"), "x")
        self.assertEqual(plan.status, "ok")
        row = plan.rows[0]
        self.assertEqual((row.slug, row.lead, row.tab, row.icon, row.name), ("apricot", SPACE, "Coordinator", STAR, "apricot-site"))

    def test_sb9_a_bare_lead_row_has_no_tab(self):
        row = sidebar.plan_text(fixtures.project_text("star"), "x").rows[0]
        self.assertIsNone(row.tab)

    def test_sb9_a_remote_tab_lead(self):
        row = sidebar.plan_text(fixtures.project_text("tab-lead-remote"), "x").rows[0]
        self.assertEqual((row.lead, row.tab), ("box-east/spc32c2f70bd86e38ed47ade35f4a253a9", "Coordinator"))

    def test_sb9_the_icon_of_a_tab_lead_project_is_read_as_before(self):
        row = sidebar.plan_text(text("tab:%s#Lead" % SITE, icon=WRENCH), "x").rows[0]
        self.assertEqual(row.icon, WRENCH)

    def test_sb9_a_tab_lead_that_cannot_be_read_is_skipped_never_an_error(self):           # T-LT-151
        for lead in ("tab:%s" % SITE, "tab:%s#  " % SITE, "tab:#x", "tab:", "tab:%s#" % SITE):
            self.assertEqual(sidebar.plan_text(text(lead), "x").rows, [], lead)
        self.assertEqual(sidebar.lead_icons(text("tab:%s" % SITE), "x"), {})

    def test_sb9_the_icon_map_puts_a_tab_leads_star_at_its_space(self):                    # T-LT-152
        self.assertEqual(sidebar.lead_icons(fixtures.project_text("tab-lead"), "x"), {SPACE: STAR})

    def test_sb9_the_tab_name_is_trimmed_and_nfc(self):
        row = sidebar.plan_text(text("tab:%s#  Cafe%s " % (SITE, chr(0x301))), "x").rows[0]
        self.assertEqual(row.tab, "Caf" + chr(0xe9))


if __name__ == "__main__":
    unittest.main()
