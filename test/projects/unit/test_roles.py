"""HP-21 (R3): the per-terminal role state (docs/projects/09a 5.5, HK-RR-*)."""
import json
import os
import tempfile
import time
import unittest

from hp import roles


class RoleStateTests(unittest.TestCase):
    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self._tmp.cleanup)
        self.dir = os.path.join(self._tmp.name, "roles")
        self.state = roles.RoleState(self.dir)

    def test_rr1_a_state_round_trips_and_a_missing_one_is_none(self):
        self.assertIsNone(self.state.get("t1"))
        self.state.put("t1", "f" * 16, "a1b2c3d4", "shop")
        self.assertEqual(self.state.get("t1"), {"key": "f" * 16, "sha": "a1b2c3d4", "project": "shop"})
        self.state.put("t2", "e" * 16, None, None)
        self.assertEqual(self.state.get("t2"), {"key": "e" * 16, "sha": None, "project": None})

    def test_rr13_a_retry_time_round_trips_and_a_bad_one_is_no_state(self):
        self.state.put("t1", "f" * 16, "a1b2c3d4", "shop", retry_after=1234.5)
        self.assertEqual(self.state.get("t1")["retry_after"], 1234.5)
        self.state.put("t2", "f" * 16, None, None)
        self.assertNotIn("retry_after", self.state.get("t2"))
        with open(os.path.join(self.dir, "t3.json"), "w") as f:
            f.write('{"key": "x", "sha": null, "project": null, "retry_after": "soon"}')
        self.assertIsNone(self.state.get("t3"))
        for bad in ("NaN", "Infinity", "-Infinity", "true"):
            with open(os.path.join(self.dir, "t3.json"), "w") as f:
                f.write('{"key": "x", "sha": null, "project": null, "retry_after": %s}' % bad)
            self.assertIsNone(self.state.get("t3"), bad)

    def test_rj21_a_state_with_the_old_pending_field_is_read_and_the_field_dropped(self):                 # T-RJ-21
        """An older version kept a judging the background finished as `pending` (HP-38, removed in M5.4): the field is ignored, whatever it holds, and a write leaves it out."""
        os.makedirs(self.dir)
        path = os.path.join(self.dir, "t1v.json")
        for pending in ({"key": "k", "status": "block", "block": "<hp-role/>", "kind": "lead", "at": 1.0}, {"key": 3}, "junk", None):
            with self.subTest(pending=pending):
                with open(path, "w", encoding="utf-8") as f:
                    json.dump({"key": "k", "sha": "abc", "project": "p", "pending": pending}, f)
                self.assertEqual(self.state.get("t1v"), {"key": "k", "sha": "abc", "project": "p"})
                self.state.put("t1v", "k2", "abc", "p")
                with open(path, encoding="utf-8") as f:
                    self.assertEqual(json.load(f), {"key": "k2", "sha": "abc", "project": "p"})

    def test_rr1_drop_removes_the_file_and_is_quiet_when_there_is_none(self):
        self.state.put("t1", "f" * 16, None, None)
        self.state.drop("t1")
        self.state.drop("t1")
        self.assertIsNone(self.state.get("t1"))

    def test_rr9_a_damaged_or_wrongly_shaped_file_is_no_state(self):
        os.makedirs(self.dir)
        for text in ("", "not json", "[]", '{"key": 1}', '{"key": "x", "sha": 5}', '{"key": "x", "sha": "a1b2c3d4"}'):
            with open(os.path.join(self.dir, "t1.json"), "w") as f:
                f.write(text)
            self.assertIsNone(self.state.get("t1"), text)

    def test_rr9_a_terminal_name_that_is_not_a_name_is_refused(self):
        for bad in ("", "../x", "a/b", ".hidden", None):
            with self.assertRaises(ValueError, msg=repr(bad)):
                self.state.put(bad, "f", None, None)

    def test_rr9_files_not_judged_for_two_weeks_are_pruned_on_the_next_write(self):
        self.state.put("old", "f" * 16, None, None)
        old = time.time() - roles.MAX_AGE_S - 60
        os.utime(os.path.join(self.dir, "old.json"), (old, old))
        self.state.put("new", "f" * 16, None, None)
        self.assertEqual(sorted(os.listdir(self.dir)), ["new.json"])

    def test_rr9_the_number_of_files_is_capped_and_the_oldest_go_first(self):
        old = roles.MAX_FILES
        roles.MAX_FILES = 5
        self.addCleanup(setattr, roles, "MAX_FILES", old)
        for i in range(8):
            self.state.put("t%d" % i, "f" * 16, None, None)
            stamp = time.time() - 1000 + i
            os.utime(os.path.join(self.dir, "t%d.json" % i), (stamp, stamp))
        self.state.put("t9", "f" * 16, None, None)
        names = sorted(os.listdir(self.dir))
        self.assertEqual(len(names), 5)
        self.assertIn("t9.json", names)
        self.assertNotIn("t0.json", names)

    def test_rr9_touch_keeps_a_live_terminal_from_aging_out_but_only_once_a_day(self):
        self.state.put("t1", "f" * 16, None, None)
        path = os.path.join(self.dir, "t1.json")
        recent = time.time() - 100
        os.utime(path, (recent, recent))
        self.state.touch("t1")
        self.assertAlmostEqual(os.path.getmtime(path), recent, delta=1)
        stale = time.time() - roles.TOUCH_AFTER_S - 100
        os.utime(path, (stale, stale))
        self.state.touch("t1")
        self.assertGreater(os.path.getmtime(path), time.time() - 60)

    def test_rr9_nothing_is_left_half_written(self):
        self.state.put("t1", "f" * 16, None, None)
        self.assertEqual([n for n in os.listdir(self.dir) if n.startswith(".tmp")], [])


class BlockTextTests(unittest.TestCase):
    def test_rr5_the_withdrawal_block_is_exactly_the_decided_text(self):
        self.assertEqual(roles.none_block("shop"),
                         '<hp-role project="shop" role="none">You are no longer in project shop; this replaces your earlier project role. '
                         'No project rules apply to you now.</hp-role>')

    def test_rr5_the_project_name_cannot_close_the_tag(self):
        text = roles.none_block('x"></hp-role><b>')
        self.assertEqual(text.count("</hp-role>"), 1)
        self.assertNotIn("<b>", text)

    def test_rr3_the_sha_of_a_block_is_read_from_its_header(self):
        self.assertEqual(roles.block_sha('<hp-role v="1" project="shop" role="lead" sha="a1b2c3d4">\nx\n</hp-role>'), "a1b2c3d4")
        self.assertIsNone(roles.block_sha(roles.none_block("shop")))
        self.assertIsNone(roles.block_sha("hello"))



class StateKeyTests(unittest.TestCase):
    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self._tmp.cleanup)
        self.projects = os.path.join(self._tmp.name, "projects.json")
        self.prompts = os.path.join(self._tmp.name, "prompts")
        os.makedirs(self.prompts)

    def write(self, path, text):
        with open(path, "w") as f:
            f.write(text)

    def test_rr2_the_key_covers_projects_json_and_every_prompt(self):
        self.write(self.projects, "{}")
        self.write(os.path.join(self.prompts, "lead.md"), "lead")
        base = roles.state_key(self.projects, self.prompts)
        self.assertEqual(len(base), 16)
        self.assertEqual(roles.state_key(self.projects, self.prompts), base)
        self.write(self.projects, "{} ")
        changed_file = roles.state_key(self.projects, self.prompts)
        self.assertNotEqual(changed_file, base)
        self.write(os.path.join(self.prompts, "lead.md"), "lead!")
        changed_prompt = roles.state_key(self.projects, self.prompts)
        self.assertNotEqual(changed_prompt, changed_file)
        self.write(os.path.join(self.prompts, "member.md"), "x")
        self.assertNotEqual(roles.state_key(self.projects, self.prompts), changed_prompt)

    def test_rr2_a_file_that_is_not_a_prompt_does_not_change_the_key(self):
        self.write(self.projects, "{}")
        base = roles.state_key(self.projects, self.prompts)
        self.write(os.path.join(self.prompts, "notes.txt"), "not a prompt")
        self.assertEqual(roles.state_key(self.projects, self.prompts), base)

    def test_rr2_without_projects_json_there_is_no_key_and_a_missing_prompts_folder_is_not_an_error(self):
        self.assertIsNone(roles.state_key(self.projects, self.prompts))
        self.write(self.projects, "{}")
        self.assertEqual(len(roles.state_key(self.projects, os.path.join(self._tmp.name, "no-prompts"))), 16)


if __name__ == "__main__":
    unittest.main()
