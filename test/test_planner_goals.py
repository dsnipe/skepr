"""SF-62: goals. A task's goal (a theme of work) as herdr-task keeps it, and the planner link keeping it in step with
the planner's groups (itsaplan: initiatives), both ways. The harness is test_planner's: herdr-task as a process of its
own on a throwaway home, store and settings, a fake itsaplan and stand-ins for security and hc."""
import home_guard  # noqa: F401  (first: every test on a throwaway home, never the real one)
import unittest

import test_planner



class Goals(unittest.TestCase):
    # test_planner's harness, without collecting its tests here a second time
    setUp, make_repo, run_cli, json, sync, add, tasks, task, set, delegated = (
        getattr(test_planner.Link, n) for n in ("setUp", "make_repo", "run_cli", "json", "sync", "add", "tasks", "task", "set", "delegated"))

    def show(self, ref):
        return self.run_cli("show", ref, folder=self.repo).stdout

    def edit(self, ref, *more):
        self.run_cli("edit", ref, *more, folder=self.repo)

    def initiatives(self):
        return [i for i in self.server.initiatives.get("MKT", [])]

    def title_of(self, issue):
        return (issue.get("initiative") or {}).get("title")

    def linked(self, title="Add a cart", goal=None):
        ref = self.add(title, None, *(["--goal", goal] if goal else []))
        self.run_cli("plan", ref, folder=self.repo)
        self.sync()
        p = self.task(ref)["planner"]
        return ref, self.server.issues[p["issue"]]

    # ---- herdr-task ----------------------------------------------------------------------------
    def test_a_goal_is_added_changed_and_cleared_and_shown(self):
        ref = self.add("Local thing", None, "--goal", "  Chat \n  improvements ")
        self.assertEqual(self.task(ref)["goal"], "Chat improvements")
        self.assertIn("goal: Chat improvements", self.show(ref))
        self.assertIn("[Chat improvements]", self.run_cli("list", folder=self.repo).stdout)
        self.edit(ref, "--goal", "Tasks rework")
        self.assertEqual(self.task(ref)["goal"], "Tasks rework")
        self.edit(ref, "--title", "Same goal")  # an edit that says nothing about the goal keeps it
        self.assertEqual(self.task(ref)["goal"], "Tasks rework")
        self.edit(ref, "--goal", "")
        self.assertNotIn("goal", self.task(ref))
        self.assertNotIn("goal:", self.show(ref))

    # ---- the link -------------------------------------------------------------------------------
    def test_a_delegation_brings_the_initiatives_title(self):
        chat = self.server.initiative("MKT", "Chat improvements", None, 0, 0)
        i = self.server.issue()
        self.server.set_initiative(i, chat)
        self.server.delegate(i)
        self.sync()
        ref = next(iter(self.tasks()))
        self.assertEqual(self.task(ref)["goal"], "Chat improvements")
        self.sync()
        self.assertEqual(len(self.initiatives()), 1, "the link never made another")
        self.assertEqual(self.title_of(i), "Chat improvements")

    def test_add_to_plan_sets_the_initiative_and_makes_a_missing_one_once(self):
        ref, issue = self.linked(goal="Plan section")
        self.assertEqual(self.title_of(issue), "Plan section")
        self.assertEqual([(i["title"], i["status"]) for i in self.initiatives()], [("Plan section", "active")])
        self.assertIn("log: Created the goal “Plan section” in the plan (MKT).", self.show(ref))
        ref2, issue2 = self.linked("Another", goal="plan  section")  # the same name, another case: not made again
        self.assertEqual(issue2["initiativeId"], issue["initiativeId"])
        self.assertEqual(len(self.initiatives()), 1)
        self.sync()
        self.assertEqual(self.show(ref).count("Created the goal"), 1)
        self.assertNotIn("Created the goal", self.show(ref2))

    def test_an_existing_initiative_is_reused(self):
        chat = self.server.initiative("MKT", "Chat improvements", None, 0, 0, status="planned")
        ref, issue = self.linked(goal="Chat improvements")
        self.assertEqual(issue["initiativeId"], chat["id"])
        self.assertEqual(len(self.initiatives()), 1)
        self.assertNotIn("Created the goal", self.show(ref))

    def test_a_goal_changed_here_reaches_the_issue_after_the_start_too(self):
        ref, issue = self.linked()
        self.assertIsNone(issue.get("initiativeId"))
        self.set(ref, state="running")
        self.edit(ref, "--goal", "Tasks rework")
        self.sync()
        self.assertEqual(self.title_of(issue), "Tasks rework")
        self.edit(ref, "--goal", "")
        self.sync()
        self.assertIsNone(issue["initiativeId"])

    def test_a_goal_changed_in_the_planner_reaches_the_task(self):
        ref, issue = self.linked(goal="Tasks rework")
        other = self.server.initiative("MKT", "Plan section", None, 0, 0)
        self.set(ref, state="running")
        self.server.set_initiative(issue, other)
        self.sync()
        self.assertEqual(self.task(ref)["goal"], "Plan section")
        self.server.set_initiative(issue, None)
        self.sync()
        self.assertNotIn("goal", self.task(ref))
        self.sync()
        self.assertIsNone(issue["initiativeId"], "nothing was pushed back")

    def test_the_latest_change_wins_as_the_outbox_orders_them(self):
        ref, issue = self.linked(goal="Tasks rework")
        other = self.server.initiative("MKT", "Plan section", None, 0, 0)
        self.server.down = True
        self.edit(ref, "--goal", "Chat improvements")
        self.sync()  # it waits in the outbox
        self.server.down = False
        self.server.set_initiative(issue, other)  # changed there while this waited: what waits is sent after it
        self.sync()
        self.sync()
        self.assertEqual((self.title_of(issue), self.task(ref)["goal"]), ("Chat improvements", "Chat improvements"))

    def test_the_planner_view_has_the_goals_and_each_issues_initiative(self):
        chat = self.server.initiative("MKT", "Chat improvements", "2026-12-31", 1, 3, priority="high")
        self.server.initiative("MKT", "Old thing", None, 1, 1, status="canceled")
        i = self.server.issue()
        self.server.set_initiative(i, chat)
        self.server.delegate(i)
        self.sync()
        view = self.json("planner", "view")
        [goal] = view["goals"]
        self.assertEqual((goal["title"], goal["done"], goal["total"], goal["priority"], goal["target"], goal["status"]),
                         ("Chat improvements", 1, 3, "high", "2026-12-31", "active"))
        self.assertEqual(goal["url"], f"{self.server.url}/acme/MKT/initiatives/{chat['id']}")
        [info] = view["issues"].values()
        self.assertEqual(info["goal"], "Chat improvements")

    def test_initiatives_off_leave_the_goal_here_and_everything_else_working(self):
        self.server.no_initiatives = True
        ref, issue = self.linked(goal="Chat improvements")
        for _ in range(7):
            self.sync()
        self.assertEqual(self.task(ref)["goal"], "Chat improvements", "a planner without initiatives never clears it")
        self.set(ref, state="running")
        self.sync()
        self.assertEqual(self.server.column(issue), "In Progress")
        self.assertEqual(self.json("planner", "status")["outbox"], 0)


if __name__ == "__main__":
    unittest.main()
