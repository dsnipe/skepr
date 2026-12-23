import home_guard  # noqa: F401
import re
import unittest
from pathlib import Path

PANEL = Path(__file__).resolve().parent.parent / "mods" / "chat" / "panel.js"


class TaskThreadTextSize(unittest.TestCase):
    def test_thread_with_a_chat_uses_text_body(self):
        src = PANEL.read_text()
        m = re.search(r'v_flex\(\)\.id\("task-thread"\)\.size_full\(\)\.min_h\(0\)[^\n]*\.child\(this\.entity\)', src)
        self.assertTrue(m, "task thread line not found")
        self.assertIn(".text_size(TEXT.body)", m.group(0))
        self.assertNotIn(".text_size(13)", m.group(0))

    def test_chat_root_follows_the_thread_size(self):
        # the chat root sets its own size, which the wrapper's would not reach
        src = (PANEL.parent / "main.js").read_text()
        self.assertIn('.id("chat").size_full().bg(t.background).text_color(t.foreground).text_size(this.thread ? TEXT.body : 13)', src)


if __name__ == "__main__":
    unittest.main()
