"""One session id, two logs: a folder moved and resumed from its new path leaves the old copy in the old projects
folder. Every lookup by session id takes the one the session file names, else the one written last."""
import home_guard  # noqa: F401  (first: a throwaway home)
import json
import os
import shutil
import sys
import tempfile
import unittest
from unittest import mock

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "mods", "tasks", "bin"))

from herdr_task import clis, sessions, tick  # noqa: E402

SID = "11111111-2222-3333-4444-555555555555"
OLD, NEW = 1_700_000_000, 1_700_009_000


class Base(unittest.TestCase):
    def setUp(self):
        self.root = tempfile.mkdtemp()
        self.addCleanup(lambda: shutil.rmtree(self.root))
        self.cfg = os.path.join(self.root, "home", ".claude")
        os.makedirs(os.path.join(self.cfg, "sessions"))
        for p in (mock.patch.object(sessions, "HOME", os.path.join(self.root, "home")),
                  mock.patch.object(sessions, "kids", lambda pid: []),
                  mock.patch.dict(os.environ, {"CLAUDE_CONFIG_DIR": ""})):
            p.start()
            self.addCleanup(p.stop)

    def log(self, folder, at, sid=SID):
        d = os.path.join(self.cfg, "projects", folder)
        os.makedirs(d, exist_ok=True)
        path = os.path.join(d, sid + ".jsonl")
        open(path, "w").close()
        os.utime(path, (at, at))
        return path

    def name_session(self, cwd=None):
        with open(os.path.join(self.cfg, "sessions", "4242.json"), "w") as f:
            json.dump({"pid": 4242, "sessionId": SID, **({"cwd": cwd} if cwd else {})}, f, separators=(",", ":"))

    def found(self):
        return sessions.session_of(4242)[1], sessions.log_by_session("claude", SID)


class Claude(Base):
    def test_one_log(self):
        only = self.log("-w-shop-site", OLD)
        self.name_session("/w/moved")
        self.assertEqual(self.found(), (only, only))

    def test_the_old_copy_sorts_first(self):
        self.log("-a-shop-site", OLD)
        live = self.log("-z-shop-site", NEW)
        self.name_session()
        self.assertEqual(self.found(), (live, live))

    def test_the_old_copy_sorts_last(self):
        live = self.log("-a-shop-site", NEW)
        self.log("-z-shop-site", OLD)
        self.name_session()
        self.assertEqual(self.found(), (live, live))

    def test_the_session_files_folder_wins(self):
        for named, other in (("-a-shop-site", "-z-shop-site"), ("-z-shop-site", "-a-shop-site")):
            live = self.log(named, OLD)
            self.log(other, NEW)    # a copy touched later: the session file still says where it runs
            self.name_session(named.replace("-", "/", 2))
            self.assertEqual(sessions.session_of(4242)[1], live, named)


class Retry(unittest.TestCase):
    """The retry pass keeps each Assistant's log beside its pid: a Claude Code one is looked for again."""

    def test_a_claude_log_is_looked_for_again(self):
        with mock.patch.object(tick, "session_of", lambda pid: (SID, "/p/projects/-z/live.jsonl")):
            self.assertEqual(tick.retry_log({"pid": 1, "log": "/p/projects/-a/old.jsonl"}, 1), "/p/projects/-z/live.jsonl")
        with mock.patch.object(tick, "session_of", lambda pid: (None, None)):
            self.assertEqual(tick.retry_log({"pid": 1, "log": "/p/projects/-a/old.jsonl"}, 1), "/p/projects/-a/old.jsonl")
            self.assertIsNone(tick.retry_log({"pid": 1, "log": "/p/projects/-a/old.jsonl"}, 2))

    def test_a_codex_rollout_is_kept(self):
        with mock.patch.object(tick, "session_of", lambda pid: self.fail("asked again (lsof on macOS)")):
            self.assertEqual(tick.retry_log({"pid": 1, "log": "/c/sessions/rollout-x.jsonl"}, 1), "/c/sessions/rollout-x.jsonl")


class Pi(unittest.TestCase):
    def test_the_log_written_last(self):
        with tempfile.TemporaryDirectory() as d, mock.patch.dict(os.environ, {"PI_CODING_AGENT_DIR": d}):
            paths = []
            for folder, at in (("a", NEW), ("z", OLD)):
                os.makedirs(os.path.join(d, "sessions", folder))
                paths.append(os.path.join(d, "sessions", folder, f"1_{SID}.jsonl"))
                open(paths[-1], "w").close()
                os.utime(paths[-1], (at, at))
            self.assertEqual(clis.pi_log(SID), paths[0])


if __name__ == "__main__":
    unittest.main()
