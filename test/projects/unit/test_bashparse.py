"""Command parsing for the PreToolUse hook (docs/projects/09a 5.2.1): T-PT-02, 03, 09, 10, 14."""
import unittest

from hp.bashparse import Send, find_sends

TELL = "tell-assistant"
HC = "hc-send"


def sends(command):
    return [(s.kind, s.target) for s in find_sends(command)]


class TellAssistantTests(unittest.TestCase):
    def test_pt01_a_plain_tell_assistant(self):
        found = find_sends('herdr-task tell-assistant apricot-infra "hello there"')
        self.assertEqual(found, [Send(TELL, "apricot-infra", "hello there")])

    def test_pt02_the_binary_is_matched_by_basename(self):
        for path in ("/Users/someone/.local/bin/herdr-task", "~/.local/bin/herdr-task", "$HOME/.local/bin/herdr-task",
                     '"$HOME/.local/bin/herdr-task"', "./bin/herdr-task", "'/opt/x y/herdr-task'"):
            with self.subTest(path=path):
                self.assertEqual(sends("%s tell-assistant t1cf hi" % path), [(TELL, "t1cf")])

    def test_pt02_options_before_the_target_are_skipped(self):
        self.assertEqual(sends("herdr-task tell-assistant --json t1cf hi"), [(TELL, "t1cf")])
        self.assertEqual(sends("herdr-task tell-assistant -- t1cf hi"), [(TELL, "t1cf")])

    def test_pt01_target_forms_arrive_unchanged(self):
        for target in ("t1cf", "space:spa4fa5", "#apricot-infra", "[#shop](space:vm-demo/sp1)", "vm-demo/sp1", "Amber"):
            with self.subTest(target=target):
                self.assertEqual(sends("herdr-task tell-assistant '%s' hi" % target), [(TELL, target)])

    def test_pt01_the_text_is_everything_after_the_target(self):
        self.assertEqual(find_sends("herdr-task tell-assistant t1 a b c")[0].text, "a b c")
        self.assertEqual(find_sends("herdr-task tell-assistant t1")[0].text, "")

    def test_pt01_a_tell_assistant_without_a_target_has_none(self):
        self.assertEqual(find_sends("herdr-task tell-assistant"), [Send(TELL, None, "")])
        self.assertEqual(find_sends("herdr-task tell-assistant --json"), [Send(TELL, None, "")])


class HcSendTests(unittest.TestCase):
    def test_pt03_a_plain_send(self):
        self.assertEqual(find_sends('hc send t1cf "do it"'), [Send(HC, "t1cf", "do it")])

    def test_pt03_flags_before_and_after_the_positionals(self):
        for command in ("hc send --force --json --if idle --wait --timeout 30 t1cf hi",
                        "hc send t1cf hi --force --json --if idle --wait --timeout 30",
                        "hc send --if idle t1cf hi", "hc send --if=idle --timeout=5 t1cf hi",
                        "hc send --timeout 30 --wait t1cf hi", "hc send --json t1cf hi"):
            with self.subTest(command=command):
                self.assertEqual(sends(command), [(HC, "t1cf")])

    def test_pt03_the_value_of_if_and_timeout_is_not_the_terminal(self):
        self.assertEqual(sends("hc send --if working --timeout 9 t7 hi"), [(HC, "t7")])

    def test_pt03_remote_addresses_and_terminal_names(self):
        self.assertEqual(sends("hc send box-east/t7 hi"), [(HC, "box-east/t7")])
        self.assertEqual(sends("hc send reviewer-1 hi"), [(HC, "reviewer-1")])

    def test_pt03_hc_send_has_no_on_so_such_a_command_is_not_a_send_we_understand(self):
        self.assertEqual(find_sends("hc send --on box-east t7 hi"), [Send(HC, None, "")])

    def test_pt03_hc_send_without_a_terminal(self):
        self.assertEqual(find_sends("hc send"), [Send(HC, None, "")])

    def test_pt03_the_hc_path_is_matched_by_basename_too(self):
        self.assertEqual(sends("/opt/homebrew/bin/hc send t1 hi"), [(HC, "t1")])


class ChainTests(unittest.TestCase):
    def test_pt09_every_simple_command_of_a_chain_is_found(self):
        command = "cd /tmp && herdr-task tell-assistant A hi; hc send t2 hi || echo no | cat & hc send t3 x\nherdr-task tell-assistant B y"
        self.assertEqual(sends(command), [(TELL, "A"), (HC, "t2"), (HC, "t3"), (TELL, "B")])

    def test_pt09_separators_inside_quotes_do_not_split(self):
        found = find_sends('hc send t1 "a && hc send t2 b; c | d"')
        self.assertEqual(found, [Send(HC, "t1", "a && hc send t2 b; c | d")])
        self.assertEqual(sends("echo 'hc send t1 hi'"), [])

    def test_pt09_environment_and_wrapper_prefixes(self):
        for command in ("FOO=1 BAR='a b' herdr-task tell-assistant t1 hi", "env FOO=1 herdr-task tell-assistant t1 hi",
                        "env -i FOO=1 herdr-task tell-assistant t1 hi", "env -u HOME herdr-task tell-assistant t1 hi",
                        "command herdr-task tell-assistant t1 hi", "exec herdr-task tell-assistant t1 hi",
                        "exec -a name herdr-task tell-assistant t1 hi", "nohup herdr-task tell-assistant t1 hi",
                        "time herdr-task tell-assistant t1 hi", "time -p herdr-task tell-assistant t1 hi",
                        "nohup env X=1 time herdr-task tell-assistant t1 hi", "! herdr-task tell-assistant t1 hi"):
            with self.subTest(command=command):
                self.assertEqual(sends(command), [(TELL, "t1")])

    def test_pt09_subshells_substitutions_and_blocks(self):
        for command in ("(herdr-task tell-assistant t1 hi)", "x=$(herdr-task tell-assistant t1 hi)",
                        "echo `herdr-task tell-assistant t1 hi`", "{ herdr-task tell-assistant t1 hi; }",
                        "if true; then herdr-task tell-assistant t1 hi; fi",
                        "for i in 1 2; do herdr-task tell-assistant t1 hi; done",
                        "true && ( cd x; herdr-task tell-assistant t1 hi )"):
            with self.subTest(command=command):
                self.assertEqual(sends(command), [(TELL, "t1")])

    def test_pt09_redirections_are_not_part_of_the_command(self):
        for command in ("herdr-task tell-assistant t1 hi > /dev/null 2>&1", "herdr-task tell-assistant t1 hi &>/dev/null",
                        "herdr-task tell-assistant t1 hi 2>/dev/null >> log", "hc send t1 hi < in.txt",
                        "> out.txt herdr-task tell-assistant t1 hi"):
            with self.subTest(command=command):
                self.assertEqual([(s.target, s.text) for s in find_sends(command)], [("t1", "hi")])

    def test_pt09_a_trailing_comment_is_ignored(self):
        self.assertEqual([(s.target, s.text) for s in find_sends("hc send t1 hi # then hc send t2 x")], [("t1", "hi")])

    def test_pt09_quoting_and_escapes(self):
        self.assertEqual(find_sends(r"hc send t1 it\'s\ fine")[0].text, "it's fine")
        self.assertEqual(find_sends('hc send t1 "say \\"hi\\""')[0].text, 'say "hi"')
        self.assertEqual(find_sends("hc \\\nsend t1 hi")[0].target, "t1")          # line continuation

    def test_pt09_an_unterminated_quote_is_not_a_command_bash_would_run(self):
        self.assertEqual(find_sends('hc send t1 "oops'), [])

    def test_pt09_ansi_c_quotes_may_hold_an_escaped_apostrophe(self):
        self.assertEqual(find_sends("hc send t7 $'it\\'s fine'"), [Send(HC, "t7", "it's fine")])
        self.assertEqual(sends("hc send t7 $'a\\\\' && hc send t8 x"), [(HC, "t7"), (HC, "t8")])

    def test_pt09_a_here_document_body_is_not_read_as_commands(self):
        """An apostrophe in a body must not hide the sends around it; a line that looks like a send is text."""
        self.assertEqual(sends("hc send t7 x\ncat <<EOF\nit's a note\nEOF"), [(HC, "t7")])
        self.assertEqual(sends("cat <<EOF\nit's\nEOF\nherdr-task tell-assistant sp1 hi"), [(TELL, "sp1")])
        self.assertEqual(sends("cat <<EOF\nhc send t9 not a command\nEOF"), [])
        self.assertEqual(sends("cat <<-'END' | cat\n\thc send t9 x\n\tEND\nhc send t1 y"), [(HC, "t1")])
        self.assertEqual(sends('cat <<"EOF"\n"unclosed\nEOF\nhc send t1 y'), [(HC, "t1")])
        self.assertEqual(sends("cat <<A <<B\nhc send t8 x\nA\nhc send t9 y\nB\nhc send t1 z"), [(HC, "t1")])

    def test_pt09_a_here_string_is_only_a_redirection(self):
        self.assertEqual(sends("cat <<< 'x' && hc send t1 y"), [(HC, "t1")])

    def test_pt09_herdr_task_accepts_on_before_the_subcommand(self):
        self.assertEqual(sends('herdr-task --on vm tell-assistant sp1 "hi"'), [(TELL, "sp1")])


class NotASendTests(unittest.TestCase):
    def test_pt14_other_commands_are_not_sends(self):
        for command in ("herdr-task list", "herdr-task assistants", "herdr-task assistants --json", "hc read t1cf",
                        "hc ls", "hc get t1", "hc kill t1", "hc keys t1 enter", "hc exec --on box ls", "ls -la",
                        "echo herdr-task tell-assistant t1 hi", "grep 'hc send' notes.md", "git commit -m 'hc send t1 x'",
                        "command -v hc", "herdr-task", "hc", "", "   ", "FOO=1"):
            with self.subTest(command=command):
                self.assertEqual(find_sends(command), [])

    def test_pt10_known_bypass_sh_c_is_not_looked_into(self):
        """KNOWN-BYPASS (HK-PT-8, docs/projects/09a): the parsing is not recursive in v1; a change is a deliberate decision."""
        for command in ("sh -c 'herdr-task tell-assistant apricot-infra hi'", 'bash -c "hc send t1cf hi"',
                        "zsh -c 'hc send t1cf hi'", "eval 'hc send t1cf hi'", "python3 -c 'import os'",
                        "CMD='hc send t1cf hi'; $CMD", "hc exec -- hc send t1cf hi", "xargs -I{} hc send t1cf {} < list"):
            with self.subTest(command=command):
                self.assertEqual(find_sends(command), [])

    def test_a_non_string_command_is_not_a_send(self):
        self.assertEqual(find_sends(None), [])
        self.assertEqual(find_sends(["hc", "send"]), [])


if __name__ == "__main__":
    unittest.main()
