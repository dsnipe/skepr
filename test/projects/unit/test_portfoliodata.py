"""hp.portfolio.collect on stand-in Herdr objects (docs/projects/09-spec.md CLI-32): shared folders, other machines, closed spaces."""
import unittest
from datetime import datetime, timezone
from types import SimpleNamespace

from hp import portfolio
from hp.adapter import ExternalError

NOW = datetime(2026, 11, 19, 12, 0, 0, tzinfo=timezone.utc)
M = "m1"


def listing(**folders):
    return {f: {"tasks": [{"ref": r, "status": s, "title": "T " + r, "ready_at": int((NOW.timestamp() - 3600) * 1000)} for r, s in rows]}
            for f, rows in folders.items()}


class Ctx:
    def __init__(self, folders, local=M):
        self.now, self._local, self.calls = NOW, local, []
        self.adapter = SimpleNamespace(task_list_folder=self.task_list_folder)
        self.folders = folders

    def task_list_folder(self, folder):
        self.calls.append(folder)
        if folder not in self.folders:
            raise ExternalError("not answered")
        return self.folders[folder]

    def local_machine(self):
        if self._local is None:
            raise ExternalError("no core")
        return self._local


class Resolver:
    def __init__(self, folders_of, spaces=None, broken=False):
        self._folders, self._spaces, self.broken = folders_of, spaces or [], broken

    def folders_of(self, space):
        return self._folders.get(space, [])

    def spaces(self):
        if self.broken:
            raise ExternalError("no window")
        return [(s, s.rpartition("/")[2], (self._folders.get(s) or [""])[0]) for s in self._spaces]


def project(slug, lead, members):
    return SimpleNamespace(slug=slug, title=slug.title(), status="active", lead=lead, lead_tab=None, members=members)


def collect(ctx, resolver, projects, closed=None):
    model = SimpleNamespace(projects={p.slug: p for p in projects})
    return portfolio.collect(ctx, model, resolver, sorted(model.projects), lambda s: s.rpartition("/")[2], closed)


class Shared(unittest.TestCase):
    def test_cli32_two_spaces_of_one_folder_count_its_tasks_once(self):                          # T-PF-32
        ctx = Ctx(listing(**{"/f": [("A-1", "ready"), ("A-2", "working")]}))
        resolver = Resolver({M + "/s1": ["/f"], M + "/s2": ["/f"]})
        data = collect(ctx, resolver, [project("p", M + "/s1", [M + "/s2"])])
        p = data["projects"][0]
        self.assertEqual(p["counts"], {"needs_you": 0, "ready": 1, "working": 1, "done_week": 0})
        self.assertEqual([w["ref"] for w in p["waiting"]], ["A-1"])
        self.assertEqual(ctx.calls, ["/f"])
        second = p["spaces"][1]
        self.assertEqual(second["state"], "ok")
        self.assertIn("counted with another space", second["reason"])

    def test_cli32_a_loose_space_that_shares_a_projects_folder_adds_nothing(self):               # T-PF-33
        ctx = Ctx(listing(**{"/f": [("A-1", "ready")]}))
        resolver = Resolver({M + "/s1": ["/f"], M + "/loose": ["/f"]}, spaces=[M + "/s1", M + "/loose"])
        data = collect(ctx, resolver, [project("p", None, [M + "/s1"])])
        self.assertEqual(data["totals"]["ready"], 1)
        self.assertEqual([s["name"] for s in data["loose"]["spaces"]], ["loose"])
        self.assertEqual(data["loose"]["counts"]["ready"], 0)

    def test_cli32_two_loose_spaces_of_one_folder_count_it_once(self):                           # T-PF-34
        ctx = Ctx(listing(**{"/f": [("A-1", "ready")]}))
        resolver = Resolver({M + "/a": ["/f"], M + "/b": ["/f"]}, spaces=[M + "/a", M + "/b"])
        data = collect(ctx, resolver, [])
        self.assertEqual(data["totals"]["ready"], 1)
        self.assertEqual(len(data["loose"]["waiting"]), 1)


class Others(unittest.TestCase):
    def test_cli32_a_space_of_another_machine_is_away_and_asks_nothing(self):                    # T-PF-35
        ctx = Ctx(listing())
        data = collect(ctx, Resolver({}), [project("p", None, ["m2/s9"])])
        space = data["projects"][0]["spaces"][0]
        self.assertEqual((space["state"], space["reason"]), ("away", "another machine"))
        self.assertEqual(ctx.calls, [])
        self.assertEqual(data["projects"][0]["unknown_spaces"], 1)

    def test_cli32_a_closed_space_says_so_and_asks_nothing(self):                                # T-PF-36
        ctx = Ctx(listing())
        closed = {M + "/s1": ("closed", None, "gone"), M + "/s2": ("reopened", "New name", None)}
        data = collect(ctx, Resolver({}), [project("p", None, [M + "/s1", M + "/s2"])], closed)
        states = [(s["state"], s["reopened_as"], s["reason"]) for s in data["projects"][0]["spaces"]]
        self.assertEqual(states, [("closed", None, "gone"), ("reopened", "New name", None)])
        self.assertEqual(ctx.calls, [])

    def test_cli32_without_a_list_of_spaces_there_is_no_loose_row_and_without_a_name_all_unknown(self):    # T-PF-37
        data = collect(Ctx(listing()), Resolver({}, broken=True), [])
        self.assertIsNone(data["loose"])
        data = collect(Ctx(listing(), local=None), Resolver({M + "/s1": ["/f"]}), [project("p", None, [M + "/s1"])])
        self.assertIsNone(data["loose"])
        self.assertEqual(data["projects"][0]["spaces"][0]["reason"], "not answered")


if __name__ == "__main__":
    unittest.main()
