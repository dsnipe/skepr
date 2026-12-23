"""HP-18: `projects.<slug>.policy.news_nudge` (docs/projects/09b policy, NEWS-29)."""
import json
import unittest

from hp import schema
from projects.support.fixtures import INFRA, MACHINE, SITE


def load(policy=..., lead=None):
    project = {"lead": lead or "tab:%s#Coordinator" % SITE, "members": [INFRA]}
    if policy is not ...:
        project["policy"] = policy
    return schema.load_text(json.dumps({"version": 1, "machine": MACHINE, "projects": {"p": project}}), lambda: MACHINE)


def problems(result):
    return [(p.level, p.code, p.path) for p in result.problems]


class NewsNudgePolicy(unittest.TestCase):
    def test_news29_the_default_is_on(self):                                                  # T-NUDGE-30
        for policy in (..., {}):
            result = load(policy)
            self.assertEqual((result.status, result.problems, result.model.projects["p"].news_nudge), ("ok", [], True))

    def test_news29_a_boolean_is_accepted_both_ways(self):                                    # T-NUDGE-31
        for value in (True, False):
            result = load({"news_nudge": value})
            self.assertEqual((result.status, result.problems, result.model.projects["p"].news_nudge), ("ok", [], value))

    def test_news29_other_types_are_a_type_error_with_the_usual_message(self):               # T-NUDGE-32
        for value in ("false", 0, 1, None, [], {}):
            result = load({"news_nudge": value})
            self.assertEqual(problems(result), [("error", "E-TYPE", "projects.p.policy.news_nudge")], value)
            self.assertEqual(result.problems[0].message, "must be a boolean")
            self.assertIsNone(result.model, value)                                 # an invalid file has no model at all

    def test_news29_policy_must_be_an_object_and_unknown_keys_only_warn(self):               # T-NUDGE-33
        self.assertEqual(problems(load("off")), [("error", "E-TYPE", "projects.p.policy")])
        result = load({"news_nudge": False, "colour": 1})
        self.assertEqual((result.status, problems(result)), ("ok", [("warning", "W-UNKNOWN-FIELD", "projects.p.policy.colour")]))
        self.assertFalse(result.model.projects["p"].news_nudge)

    def test_news29_it_is_accepted_for_a_bare_space_lead_too_and_does_nothing_there(self):    # T-NUDGE-34
        result = load({"news_nudge": False}, lead=SITE)
        self.assertEqual((result.status, result.problems), ("ok", []))
        self.assertFalse(result.model.projects["p"].news_nudge)


if __name__ == "__main__":
    unittest.main()
