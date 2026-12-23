"""The portfolio recipe and the ages (docs/projects/09-spec.md CLI-32): pure functions, no Herdr."""
import unittest

from hp import portfolio, portfoliorecipe

COUNTS = {"needs_you": 0, "ready": 0, "working": 0, "done_week": 0}


def waiting(n, status="ready", age=3600, title="A task"):
    return [{"ref": "AB-%d" % i, "status": status, "title": title, "age_s": age, "space": "site", "machine": "m"} for i in range(1, n + 1)]


def project(slug, waits=(), unknown=0, **counts):
    return {"slug": slug, "title": slug.title(), "status": "active", "priority": None, "counts": dict(COUNTS, **counts),
            "oldest_wait_s": max([w["age_s"] for w in waits if w["age_s"] is not None] or [None]) if waits else None,
            "waiting": list(waits), "unknown_spaces": unknown,
            "spaces": [{"space": "m/sp1", "name": "site", "state": "ok" if not unknown else "unknown", "reason": None if not unknown else "timed out"}]}


def data(projects, loose=None):
    keys = ("needs_you", "ready", "working", "done_week")
    parts = projects + ([loose] if loose else [])
    return {"generated_at": "2026-11-19T12:00:00Z", "machine": "m", "projects": projects, "loose": loose,
            "totals": {k: sum(p["counts"][k] for p in parts) for k in keys}}


class Ages(unittest.TestCase):
    def test_cli32_ages_in_short_words(self):                                                     # T-PF-20
        words = [portfolio.age_words(s) for s in (None, 5, 59, 60, 3599, 3600, 86399, 86400, 3 * 86400)]
        self.assertEqual(words, ["age unknown", "just now", "just now", "1 min", "59 min", "1 h", "23 h", "1 d", "3 d"])

    def test_cli32_task_times_are_milliseconds_and_older_seconds_are_taken_as_they_are(self):      # T-PF-21
        self.assertEqual(portfolio._seconds(1763500077000), 1763500077.0)
        self.assertEqual(portfolio._seconds(1763500077), 1763500077.0)
        self.assertIsNone(portfolio._seconds(None))
        self.assertIsNone(portfolio._seconds(0))
        self.assertIsNone(portfolio._seconds(True))
        self.assertIsNone(portfolio._seconds("12"))

    def test_cli32_a_task_that_counts_nowhere_is_left_out(self):                                  # T-PF-22
        for status in ("todo", "queued", "scheduled", "merging", None):
            self.assertIsNone(portfolio.reduce_task({"status": status, "ref": "X-1"}))
        self.assertIsNone(portfolio.reduce_task("junk"))
        row = portfolio.reduce_task({"status": "ready", "ref": "X-1", "title": "T", "ready_at": 1763500077000})
        self.assertEqual((row["status"], row["since"], row["done_at"]), ("ready", 1763500077.0, None))

    def test_cli32_a_needs_task_takes_the_time_herdr_found_or_its_first_look(self):                # T-PF-23
        base = {"status": "needs", "ref": "X-1", "title": "T"}
        self.assertEqual(portfolio.reduce_task(dict(base, attention_at=2000000000000, progress={"paused_at": 1900000000000}))["since"], 2000000000.0)
        self.assertEqual(portfolio.reduce_task(dict(base, progress={"paused_at": 1900000000000}))["since"], 1900000000.0)
        self.assertIsNone(portfolio.reduce_task(base)["since"])
        self.assertIsNone(portfolio.reduce_task(dict(base, progress="x"))["since"])


class Blocks(unittest.TestCase):
    def test_cli32_only_blocks_of_the_recipe_format_and_a_row_per_project(self):                  # T-PF-24
        d = data([project("a", waiting(2), ready=2), project("b")], loose=dict(project("x", waiting(1, "needs", None), needs_you=1), spaces=[]))
        recipe = portfoliorecipe.recipe(d)
        self.assertEqual(recipe["recipe"], 1)
        known = {"heading", "text", "list", "table", "chart", "stats", "callout", "divider", "details"}
        self.assertLessEqual({b["type"] for b in recipe["blocks"]}, known)
        table = next(b for b in recipe["blocks"] if b["type"] == "table")
        self.assertEqual(len(table["rows"]), 2)           # the loose row has no spaces: left out
        for row in table["rows"]:
            self.assertEqual(len(row), len(table["columns"]))
        d["loose"]["spaces"] = [{"space": "m/sp9", "name": "Home", "state": "ok", "reason": None}]
        table = next(b for b in portfoliorecipe.recipe(d)["blocks"] if b["type"] == "table")
        self.assertEqual([r[0] for r in table["rows"]], ["A", "B", "No project"])

    def test_cli32_a_long_list_is_cut_with_how_many_more(self):                                    # T-PF-25
        d = data([project("a", waiting(11), ready=11)])
        text = [b for b in portfoliorecipe.recipe(d)["blocks"] if b["type"] == "text"][-1]["md"]
        self.assertEqual(text.count("- `AB-"), portfoliorecipe.MAX_LISTED)
        self.assertIn("- and 3 more", text)

    def test_cli32_titles_cannot_break_the_markdown_or_the_table(self):                           # T-PF-26
        d = data([project("a", waiting(1, title="a *b* _c_ `d` | e\nf"), ready=1)])
        recipe = portfoliorecipe.recipe(d)
        md = [b for b in recipe["blocks"] if b["type"] == "text"][-1]["md"]
        self.assertIn("a \\*b\\* \\_c\\_ 'd' / e f", md)
        self.assertNotIn("\n\n\n", md)

    def test_cli32_nothing_waiting_says_so_and_unread_spaces_are_named(self):                    # T-PF-27
        recipe = portfoliorecipe.recipe(data([project("a", unknown=1)]))
        callouts = [(b["tone"], b["title"]) for b in recipe["blocks"] if b["type"] == "callout"]
        self.assertEqual(callouts, [("good", "Nothing waits on you"), ("warn", "Not read")])
        self.assertNotIn("heading", [b["type"] for b in recipe["blocks"]])

    def test_cli32_no_projects_and_no_spaces_is_still_a_recipe(self):                             # T-PF-28
        recipe = portfoliorecipe.recipe(data([]))
        self.assertEqual([b["type"] for b in recipe["blocks"]], ["text", "stats", "callout"])

    def test_cli32_the_oldest_wait_of_all_projects_is_in_the_stats(self):                         # T-PF-29
        d = data([project("a", waiting(1, age=7200), ready=1), project("b", waiting(1, age=86400 * 2), ready=1)])
        stats = next(b for b in portfoliorecipe.recipe(d)["blocks"] if b["type"] == "stats")
        self.assertEqual({i["label"]: i["value"] for i in stats["items"]}["Oldest wait"], "2 d")

    def test_cli32_the_recipe_is_the_same_for_the_same_data(self):                                # T-PF-30
        d = data([project("a", waiting(2), ready=2)])
        self.assertEqual(portfoliorecipe.recipe(d), portfoliorecipe.recipe(d))


if __name__ == "__main__":
    unittest.main()
