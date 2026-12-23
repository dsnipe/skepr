"""hp sidebar plan --json prints `news`: the digests that wait for each tab lead (T-SB-14, docs/projects/sidebar-contract.md section 9)."""
import json
import os

from projects.integration.test_cli import CliCase
from projects.unit.test_sidebar_header import cases


class PlanNews(CliCase):
    def put_inbox(self, slug, text):
        folder = os.path.join(self.data, "state", "news", "lead-inbox")
        os.makedirs(folder, exist_ok=True)
        with open(os.path.join(folder, slug + ".json"), "w", encoding="utf-8") as f:
            f.write(text)

    def test_t_sb_14_every_golden_news_through_the_cli(self):
        for case, given, expected in cases():
            with self.subTest(case=case):
                self.put_projects(json.dumps(given["projects"]), raw=True)
                for slug, text in (given.get("inbox") or {}).items():
                    if text is not None and "/" not in slug:
                        self.put_inbox(slug, text)
                done = self.hp("sidebar", "plan", "--json", HP_MACHINE=expected["machine"])
                self.assertEqual(done.returncode, 0, done.stderr)
                self.assertEqual(json.loads(done.stdout)["news"], expected["news"])
                for slug in given.get("inbox") or {}:
                    path = os.path.join(self.data, "state", "news", "lead-inbox", slug + ".json")
                    if "/" not in slug and os.path.exists(path):
                        os.unlink(path)

    def test_t_sb_14_an_unusable_projects_file_and_an_unreadable_inbox_give_no_news(self):
        self.put_projects("{", raw=True)
        self.assertEqual(json.loads(self.hp("sidebar", "plan", "--json").stdout)["news"], {})
        self.put_projects(json.dumps({"version": 1, "machine": "m", "projects": {"shop": {"lead": "tab:s#T"}}}), raw=True)
        os.makedirs(os.path.join(self.data, "state", "news", "lead-inbox", "shop.json"))      # a folder where the file should be
        done = self.hp("sidebar", "plan", "--json")
        self.assertEqual((json.loads(done.stdout)["news"], done.returncode), ({}, 0), done.stderr)

    def test_t_sb_14_reading_the_inbox_writes_nothing(self):
        self.put_projects(json.dumps({"version": 1, "machine": "m", "projects": {"shop": {"lead": "tab:s#T"}}}), raw=True)
        text = '{"next":2,"digests":[{"id":1,"ts":"2026-11-22T10:00:00Z","text":"x"}]}'
        self.put_inbox("shop", text)
        folder = os.path.join(self.data, "state", "news", "lead-inbox")
        done = self.hp("sidebar", "plan", "--json")
        self.assertEqual(json.loads(done.stdout)["news"], {"shop": 1})
        with open(os.path.join(folder, "shop.json"), encoding="utf-8") as f:
            self.assertEqual(f.read(), text)
        self.assertEqual(os.listdir(folder), ["shop.json"])
