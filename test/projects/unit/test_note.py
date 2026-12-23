"""Which role block a terminal gets (docs/projects/09a 5.1.4): selection and values."""
import unittest

from hp import note, schema
from hp.actor import Actor
from projects.support import fixtures
from projects.support.fixtures import AMBER, SITE, INFRA, MACHINE


def model(name):
    return schema.load_text(fixtures.project_text(name), lambda: MACHINE).model


def actor(kind, space, role, project="apricot", tab=None):
    return Actor(kind, terminal="t1x", machine=MACHINE, space="%s/%s" % (MACHINE, space), tab=tab,
                 project=project, role=role)


class SelectTests(unittest.TestCase):
    def setUp(self):
        self.model = model("links-tabs")

    def test_hk_ss_4_lead_member_tab(self):
        self.assertEqual(note.select(actor("assistant", AMBER, "lead"), self.model), "lead")
        self.assertEqual(note.select(actor("assistant", SITE, "member"), self.model), "member")
        self.assertEqual(note.select(actor("tab", INFRA, "member", tab="Deployer"), self.model), "tab")

    def test_hk_ss_13_everyone_else_gets_nothing(self):
        for a in (actor("worker", INFRA, "member"), actor("person", INFRA, "none", project=None),
                  actor("unknown", INFRA, "unknown", project=None),
                  actor("assistant", INFRA, "none", project=None), actor("assistant", INFRA, "home", project=None),
                  actor("tab", SITE, "member", tab="Shell"),       # a tab without a link
                  actor("tab", AMBER, "lead", tab="Deployer")):    # no link names this space's tab
            self.assertIsNone(note.select(a, self.model), a)

    def test_hk_ss_13_a_low_confidence_or_ambiguous_actor_gets_nothing(self):
        a = actor("assistant", AMBER, "lead")
        a.confidence = "low"
        self.assertIsNone(note.select(a, self.model))
        b = actor("assistant", AMBER, "lead")
        b.ambiguous = True
        self.assertIsNone(note.select(b, self.model))

    def test_hk_ss_5_an_actor_whose_role_disagrees_with_the_file_gets_nothing(self):
        # the actor says "lead" but the file says this space is a member: better no role than two
        self.assertIsNone(note.select(actor("assistant", SITE, "lead"), self.model))


if __name__ == "__main__":
    unittest.main()
