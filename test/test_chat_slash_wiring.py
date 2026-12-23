"""Every slash helper mods/chat/main.js calls (slash.<name>) is exported by mods/chat/slash.js, the window's wrapper
(SF-49: unknownSlash was in core/slash.js only, and every send to an agent threw)."""
import home_guard  # noqa: F401  (first: every test on a throwaway home, never the real one)
import os
import re
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
MAIN = open(os.path.join(ROOT, "mods", "chat", "main.js"), encoding="utf-8").read()
WRAP = open(os.path.join(ROOT, "mods", "chat", "slash.js"), encoding="utf-8").read()


class SlashWiring(unittest.TestCase):
    def test_every_slash_name_main_uses_is_exported_by_the_wrapper(self):
        used = set(re.findall(r"\bslash\.(\w+)\(", MAIN))
        self.assertIn("unknownSlash", used)
        exported = set(re.findall(r"export (?:async )?function (\w+)", WRAP))
        for m in re.finditer(r"export \{([^}]*)\} from", WRAP):
            exported |= {n.strip() for n in m.group(1).split(",") if n.strip()}
        self.assertEqual(sorted(used - exported), [])

    def test_a_dialog_found_by_the_watch_does_not_switch_over_a_card(self):
        i = MAIN.index("watchDialog(this.sendIo(cx)")
        line = MAIN[i:i + 200]
        for guard in ("this.asks.length", "openCard(this.addr)"):
            self.assertIn(guard, line)
        # a skill's own question may well report "blocked": that status must not stop the switch
        self.assertNotIn("blocked", line)


if __name__ == "__main__":
    unittest.main()
