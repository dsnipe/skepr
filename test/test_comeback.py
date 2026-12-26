"""SF-197: after a reboot the projects' leads and the person's own Claude Code sessions come back on their conversation, once,
and the leads' news loop runs again. An invented machine in memory: a fake herdr-core, a throwaway home for Claude Code's files;
no hc, no agent and no real process is touched."""
import home_guard  # noqa: F401
import json
import os
import shutil
import subprocess
import sys
import tempfile
import unittest
from unittest import mock

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "mods", "tasks", "bin"))

from herdr_task import comeback, leads, projects, revive, sessions  # noqa: E402

LEAD_SPACE = "sp" + "a" * 32
PROJECTS = {"version": 1, "machine": "mac-a", "names": {LEAD_SPACE: "shop-site"},
            "projects": {"shop": {"title": "Shop", "lead": f"tab:{LEAD_SPACE}#Lead", "members": []}}}


class World(unittest.TestCase):
    def setUp(self):
        self.dir = os.path.realpath(tempfile.mkdtemp())
        self.addCleanup(shutil.rmtree, self.dir, True)
        self.claude = os.path.join(self.dir, ".claude")
        self.app = os.path.join(self.dir, "shop-site")
        os.makedirs(os.path.join(self.claude, "sessions"))
        os.makedirs(self.app)
        self.terms, self.sent, self.screens, self.reads, self.labelled = {}, [], {}, [], []
        self.alive, self.started, self.clock, self.ran = set(), {}, 1_800_000_000_000, []
        self.settings, self.projects = {}, None
        self.refuse = False

        def hc(args, env=None, **_):
            self.ran.append(args[:2])
            out, code = "", 0
            if args[:2] == ["hc", "label"]:
                k, v = args[3].split("=", 1)
                self.labelled.append(args[2])
                self.terms[args[2]]["labels"][k] = v
            elif args[:2] == ["hc", "send"]:
                self.assertTrue(args[3].startswith(revive.CLEAN_ENV + " "), args[3])
                self.assertNotIn("HC_TERMINAL_ID", env or {})
                code = int(self.refuse)
                if not code:
                    self.sent.append((args[2], args[3][len(revive.CLEAN_ENV) + 1:]))
            elif args[:2] == ["hc", "read"]:
                self.reads.append(args[2])
                out = self.screens.get(args[2], "me@mac ~ % ")
            elif args[:2] == ["ps", "-wwE"]:
                out = "".join(f"{p} claude CLAUDE_CONFIG_DIR={d}\n" for p, d in self.config.items() if p in args[-1].split(","))
            else:
                raise AssertionError(f"ran {args}")
            return subprocess.CompletedProcess(args, code, out, "")

        def hc_json(*args):
            if args == ("ls",):
                return {"terminals": [{"address": a, "state": t["state"]} for a, t in self.terms.items()]}
            return json.loads(json.dumps(self.terms[args[1]]))
        self.config = {}
        self.tasks = {"dev#6": {"id": 6, "state": "running", "agents": []}}
        rows = lambda run: "".join(f"{p} 1 {s} x\n" for p, s in self.started.items())
        for at, name, value in (
                (revive, "run", hc), (revive, "hc_json", hc_json), (revive, "now", lambda: self.clock),
                (revive, "session_of", self.session_of), (revive, "task_of", lambda k: self.tasks.get(k["labels"].get("herdr.task"))),
                (comeback, "now", lambda: self.clock), (comeback, "claude_homes", lambda: [self.claude]),
                (comeback, "there", lambda pid: str(pid) in self.alive), (comeback, "kids", lambda pid: []),
                (comeback, "PROC", os.path.join(self.dir, "proc")), (comeback, "process_rows", rows), (comeback, "read_settings", lambda: self.settings),
                (projects, "read", lambda: self.projects), (projects, "here", lambda: self.projects is not None)):
            p = mock.patch.object(at, name, value)
            p.start()
            self.addCleanup(p.stop)

    # ---- the machine

    def session_of(self, pid):
        d = comeback.session_file(self.claude, pid)
        return (d["sessionId"], self.log(d["sessionId"])) if d else (None, None)

    def log(self, sid, folder=None, text=""):
        p = os.path.join(sessions.project_dir(folder or self.app, self.claude), sid + ".jsonl")
        if not os.path.exists(p):
            os.makedirs(os.path.dirname(p), exist_ok=True)
            with open(p, "w") as f:
                f.write(text)
        return p

    def shell(self, addr, pid, **more):
        self.terms[addr] = {"address": addr, "state": "live", "pid": pid, "keep": True, "cwd": self.app, "argv": ["zsh", "-l"],
                            "foreground": {"pid": pid, "name": "zsh", "argv": ["zsh", "-l"], "cwd": self.app}, "labels": {}, **more}
        return self.terms[addr]

    def claude_in(self, addr, sid, agent, *flags, cwd=None, log=True, home=None, **said):
        """Claude Code typed into the shell at addr."""
        home = home or self.claude
        os.makedirs(os.path.join(home, "sessions"), exist_ok=True)
        with open(os.path.join(home, "sessions", f"{agent}.json"), "w") as f:
            json.dump({"pid": agent, "sessionId": sid, "cwd": cwd or self.app, "kind": "interactive", "entrypoint": "cli",
                       "startedAt": self.clock, **said}, f)
        if log and home == self.claude:
            self.log(sid, cwd)
        self.alive.add(str(agent))
        t = self.terms[addr]
        t["foreground"] = {"pid": agent, "name": "2.1.358", "argv": ["claude", *flags], "cwd": cwd or self.app}
        return t

    def session(self, addr, sid, pid, *flags, where="shop-site / Research", **more):
        self.shell(addr, pid, labels={"where": where})
        return self.claude_in(addr, sid, pid + 1, *flags, **more)

    def quit(self, addr):
        t = self.terms[addr]
        self.alive.discard(str(t["foreground"]["pid"]))
        t["foreground"] = {"pid": t["pid"], "name": "zsh", "argv": ["zsh", "-l"], "cwd": self.app}

    def reboot(self):
        """Every process is gone; herdr-core opens each kept terminal again with a plain shell, its labels kept."""
        self.alive.clear()
        for a, t in self.terms.items():
            self.shell(a, t["pid"] + 5000, labels=t["labels"], name=t.get("name"))

    def tick(self, s=15):
        self.clock += s * 1000
        report = {}
        revive.revive_pass(report)
        return report

    def settle(self, n=3):
        for _ in range(n):
            self.tick()

    def rec(self, addr):
        return json.loads(self.terms[addr]["labels"].get("herdr.resume") or "{}")


class OwnSessions(World):
    def test_a_session_typed_into_a_shell_comes_back_quiet_with_its_flags_once(self):
        self.session("t1", "S1", 100, "--model", "opus", "--resume", "S0", "--allowedTools", "Read", "Grep", "--", "look around")
        self.tick()
        self.assertEqual(self.sent, [])
        self.reboot()
        report = self.tick()
        self.assertEqual(report["revived"], [{"terminal": "t1", "how": "resume", "session": "S1", "whose": "own"}])
        self.assertEqual(self.sent, [("t1", f"cd {self.app} && claude --model opus --allowedTools Read Grep --resume S1")])
        self.settle(20)
        self.assertEqual(len(self.sent), 1)

    def test_a_working_one_is_not_told_to_carry_on(self):
        self.session("t1", "S1", 100)["status"] = {"state": "working"}
        self.tick()
        self.reboot()
        self.tick()
        self.assertEqual(self.sent, [("t1", f"cd {self.app} && claude --resume S1")])

    def test_one_the_person_quit_stays_closed_after_a_reboot(self):
        self.session("t1", "S1", 100)
        self.tick()
        self.quit("t1")
        self.settle(12)
        self.assertEqual(self.rec("t1")["why"], "quit")
        self.reboot()
        self.settle()
        self.assertEqual((self.sent, self.reads), ([], []))

    def test_quit_and_something_else_in_front_is_quit_too(self):
        self.session("t1", "S1", 100)
        self.tick()
        self.quit("t1")
        self.terms["t1"]["foreground"] = {"pid": 140, "name": "vim", "argv": ["vim", "notes"], "cwd": self.app}
        self.settle(12)
        self.reboot()
        self.settle()
        self.assertEqual(self.sent, [])

    def test_gone_as_the_machine_went_down_is_not_quit(self):
        """A shutdown ends the agent first: a tick may still see its bare shell for a moment."""
        self.session("t1", "S1", 100)
        self.tick()
        self.quit("t1")
        self.tick()
        self.reboot()
        self.tick()
        self.assertEqual(len(self.sent), 1)

    def test_an_exit_said_just_before_the_reboot_is_quit(self):
        self.session("t1", "S1", 100)
        with open(self.log("S1"), "a") as f:
            for text in ("fix the cart", "<command-name>/exit</command-name>", "<local-command-stdout>Bye!</local-command-stdout>"):
                f.write(json.dumps({"type": "user", "message": {"role": "user", "content": text}}) + "\n")
        self.tick()
        self.quit("t1")
        self.tick()
        self.reboot()
        self.settle()
        self.assertEqual(self.sent, [])

    def test_suspended_is_not_quit(self):
        self.session("t1", "S1", 100)
        self.tick()
        self.terms["t1"]["foreground"] = {"pid": 100, "name": "zsh", "argv": ["zsh", "-l"], "cwd": self.app}  # ctrl+z: 101 lives on
        self.settle(12)
        self.reboot()
        self.tick()
        self.assertEqual(len(self.sent), 1)

    def test_a_new_conversation_in_the_same_shell_is_the_one_that_comes_back(self):
        self.session("t1", "S1", 100)
        self.tick()
        self.quit("t1")
        self.settle(12)
        self.claude_in("t1", "S2", 160)
        self.tick()
        self.reboot()
        self.tick()
        self.assertEqual(self.sent, [("t1", f"cd {self.app} && claude --resume S2")])

    def test_codex_is_left_to_herdr_core(self):
        self.shell("t1", 100)["foreground"] = {"pid": 101, "name": "codex", "argv": ["codex"], "cwd": self.app}
        self.tick()
        self.assertEqual(self.terms["t1"]["labels"], {})
        self.reboot()
        self.settle()
        self.assertEqual(self.sent, [])

    def test_open_elsewhere_is_not_opened_twice(self):
        self.session("t1", "S1", 100)
        self.session("t2", "S1", 300)
        self.tick()
        self.reboot()
        self.settle()
        self.assertEqual(len(self.sent), 1, "two terminals had it: one opens it")
        # and one that a Claude Code outside Herdr has open by now
        self.sent.clear()
        self.session("t3", "S3", 500)
        self.tick()
        self.reboot()
        self.claude_in("t9", "S3", 900) if "t9" in self.terms else self.outside("S3", 900)
        self.settle()
        self.assertNotIn("t3", [a for a, _ in self.sent])

    def outside(self, sid, pid):
        with open(os.path.join(self.claude, "sessions", f"{pid}.json"), "w") as f:
            json.dump({"pid": pid, "sessionId": sid, "startedAt": self.clock}, f)
        self.alive.add(str(pid))

    def test_a_file_left_by_the_old_process_is_not_an_open_conversation(self):
        """Its pid is another program's after the reboot, started later than the file says."""
        import time
        self.session("t1", "S1", 100)
        self.tick()
        self.reboot()
        self.alive.add("101")
        self.started["101"] = time.strftime("%a %b %d %H:%M:%S %Y", time.localtime(self.clock / 1000 + 300))
        self.tick()
        self.assertEqual(len(self.sent), 1)

    def test_a_lost_conversation_leaves_the_shell(self):
        self.session("t1", "S1", 100)
        self.tick()
        os.unlink(self.log("S1"))
        self.reboot()
        self.settle()
        self.assertEqual((self.sent, self.rec("t1")["why"]), ([], "lost"))

    def test_print_mode_and_helpers_are_nobodys_session(self):
        self.session("t1", "S1", 100, "-p", kind="print")
        self.session("t2", "S2", 200)["labels"]["herdr.role"] = "helper"
        self.session("t3", "S3", 300)["keep"] = False
        self.tick()
        self.assertEqual([self.rec(t) for t in ("t1", "t2", "t3")], [{}, {}, {}])

    def test_a_config_folder_of_its_own(self):
        home = os.path.join(self.dir, "work-profile")
        self.session("t1", "S1", 100, home=home)
        p = os.path.join(sessions.project_dir(self.app, home), "S1.jsonl")
        os.makedirs(os.path.dirname(p))
        open(p, "w").close()
        self.config["101"] = home
        self.tick()
        self.ran.clear()
        self.tick()
        self.assertEqual(self.ran, [], "asked once, then kept")
        self.reboot()
        self.tick()
        self.assertEqual(self.sent, [("t1", f"cd {self.app} && CLAUDE_CONFIG_DIR={home} claude --resume S1")])

    def test_a_config_folder_read_as_linux_shows_it(self):
        for pid, words in (("101", "HOME=/h\0CLAUDE_CONFIG_DIR=/h/work-profile\0"), ("201", "HOME=/h\0")):
            os.makedirs(os.path.join(comeback.PROC, pid))
            with open(os.path.join(comeback.PROC, pid, "environ"), "w") as f:
                f.write(words)
        self.assertEqual(comeback.config_dirs(["101", "201", "301"]), {"101": "/h/work-profile"})
        self.assertEqual(self.ran, [])

    def test_off_in_settings(self):
        self.session("t1", "S1", 100)
        self.session("t2", "S2", 200, where="shop-site / Lead")
        self.projects = PROJECTS
        self.settings = {"everywhere": {"agents": {"comeback": False}}}
        self.tick()
        self.reboot()
        self.settle()
        self.assertEqual([a for a, _ in self.sent], ["t2"], "a lead comes back whatever it says")
        self.settings = {}
        self.settle()
        self.assertEqual(len(self.sent), 1, "turned on again: not days later")

    def test_a_quiet_machine_starts_no_program(self):
        for n in range(6):
            self.session(f"t{n}", f"S{n}", 100 * (n + 1))
        self.shell("t9", 900)
        self.tick()
        self.ran.clear()
        self.settle()
        self.assertEqual(self.ran, [])


class TheShell(World):
    """What is in the new shell: nothing is typed beside a program or a person's words."""

    def lost(self, screen="me@mac ~ % "):
        self.session("t1", "S1", 100)
        self.tick()
        self.reboot()
        self.screens["t1"] = screen

    def test_a_half_typed_command_is_left_alone_for_good(self):
        self.lost("me@mac ~ % git sta")
        self.tick()
        self.screens["t1"] = "me@mac ~ % "
        self.settle()
        self.assertEqual((self.sent, self.rec("t1")["why"]), ([], "in use"))

    def test_a_program_in_front(self):
        self.lost()
        self.terms["t1"]["foreground"] = {"pid": 5150, "name": "npm", "argv": ["npm", "run", "dev"], "cwd": self.app}
        self.settle(30)
        self.assertEqual((self.sent, self.reads), ([], []))
        self.settle(4 * 60)
        self.assertEqual((self.sent, self.rec("t1")["why"]), ([], "in use"))

    def test_a_program_the_person_ran_and_ended(self):
        self.lost()
        shell = self.terms["t1"]["foreground"]
        self.terms["t1"]["foreground"] = {"pid": 5150, "name": "npm", "argv": ["npm", "test"], "cwd": self.app}
        self.settle(4)
        self.terms["t1"]["foreground"] = shell
        self.screens["t1"] = "Last login: today\nme@mac ~ % npm test\n12 passed\nme@mac ~ % "
        self.settle()
        self.assertEqual((self.sent, self.rec("t1")["why"]), ([], "in use"))

    def test_the_words_of_a_start_up_are_not_the_persons(self):
        """A busy machine just after a reboot: the shell's start-up prints for minutes, the shell itself in front."""
        for said in (["==> Downloading shop-tools"] * 9, ["45% used", "90% used", "100%"], ["Updating plugins", "nvm: v22 > v24", "$ setup"],
                     ["Update now? [Y/n]", "Skipped"]):
            with self.subTest(said):
                self.terms.clear()
                self.sent.clear()
                self.lost("")
                for n in range(len(said)):
                    self.screens["t1"] = "\n".join(said[:n + 1])
                    self.tick()
                    self.assertEqual(self.sent, [])
                self.screens["t1"] += "\nme@mac shop-site % "
                self.tick()
                self.assertEqual(len(self.sent), 1)

    def test_a_shell_script_in_front(self):
        self.lost()
        self.terms["t1"]["foreground"] = {"pid": 5150, "name": "bash", "argv": ["bash", "build.sh"], "cwd": self.app}
        self.settle(4)
        self.assertEqual(self.sent, [])

    def test_a_slow_start_is_waited_for(self):
        self.lost("")
        shell = self.terms["t1"]["foreground"]
        for n, name in enumerate(("brew", "git", "node")):     # its own start-up programs, on a busy machine
            self.terms["t1"]["foreground"] = {"pid": 5200 + n, "name": name, "argv": [name], "cwd": self.app}
            self.settle(2)
        self.terms["t1"]["foreground"] = shell
        self.settle(2)
        self.assertEqual(self.sent, [])
        self.screens["t1"] = "Last login: today\nme@mac ~ % "
        self.tick()
        self.assertEqual(len(self.sent), 1)

    def test_nothing_is_typed_at_a_prompt_not_known(self):
        """What stands there may be a command half typed: rm -rf, then the line of ours."""
        self.lost("|shop-site| on main")
        self.settle(4 * 60 + 5)
        self.assertEqual((self.sent, self.rec("t1")["why"]), ([], "in use"))

    def test_the_old_screen_put_back_is_not_typing(self):
        """herdr-core's restore_screen = true shows it above the new shell, with the line that started this very session."""
        old = "me@mac ~ % claude --model opus\nHello\n-- the program above ended; this is a new shell --\n"
        self.lost(old)
        self.settle()
        self.assertEqual((self.sent, "ended" in self.rec("t1")), ([], False), "its new shell shows no prompt yet")
        self.screens["t1"] = old + "me@mac ~ % "
        self.tick()
        self.assertEqual(len(self.sent), 1)

    def test_the_old_screen_put_back_and_the_shell_used(self):
        self.lost("me@mac ~ % claude\n-- the program above ended; this is a new shell --\nme@mac ~ % ls\nnotes\nme@mac ~ % ")
        self.settle()
        self.assertEqual((self.sent, self.rec("t1")["why"]), ([], "in use"))

    def test_the_rest_of_a_command_is_waited_for(self):
        for more in ("quote> ", "dquote> second line", "> ", "cmdsubst quote>"):
            with self.subTest(more):
                self.terms.clear()
                self.lost(f"me@mac ~ % git commit -m 'one\n{more}")
                self.settle()
                self.assertEqual(self.sent, [])

    def test_a_shell_the_person_used(self):
        app = "/home/me/shop-site"
        for prompt, before in (("me@mac ~ %", ["me@mac ~ % ls", "notes"]), ("me@mac shop-site %", ["me@mac ~ % cd shop-site"]),
                               ("me@vm:~/shop-site$", ["me@vm:~$ cd shop-site"]), ("❯", ["~", "❯ make it?"]),
                               ("➜  shop-site", ["➜  api git:(main) ls"]), ("➜  shop-site", ["➜  shop-site ls"])):
            self.assertTrue(comeback.used(prompt, before, app), prompt)
        for prompt, before in (("me@mac ~ %", []), ("me@mac ~ %", ["Last login: today", "me@mac ~ %"]), ("❯", ["~/shop-site main"]),
                               ("[shop] $", ["[shop] ~/shop-site", "==> Downloading"]), ("me@mac ~ %", ["me@mac"]), ("➜  shop-site", ["➜  Updating plugins", "➜  api git:(main) ✗"]),
                               ("$", ["$ tsc"]), (">", ["> shop-site@1.0.0 build"])):
            self.assertFalse(comeback.used(prompt, before, app), prompt)

    def test_the_person_opened_it_first(self):
        self.lost()
        self.claude_in("t1", "S1", 5160, "--resume", "S1")
        self.settle()
        self.assertEqual((self.sent, self.rec("t1")["pid"]), ([], 5100))

    def test_hc_refuses_and_a_later_tick_tries_again(self):
        self.lost()
        self.refuse = True
        self.assertEqual(self.tick()["revive_failed"][0]["terminal"], "t1")
        self.refuse = False
        self.tick()
        self.assertEqual(len(self.sent), 1)

    def test_prompts(self):
        word = lambda line: comeback.prompt_word(line, "/home/me/shop-site")
        arrow = chr(0xE0B0)
        for line in ("$", "bash-3.2$ ", "me@mac shop-site % ", "root@vm:~# ", "~/shop-site main ❯", "❯                      12:04:11",
                     "➜  shop-site git:(main) ✗", "➜  shop-site git:(main)", "➜  ~", "➜  shop-site", "~/a > ", "╰─                12:04", "~/shop-site 45% ❯",
                     "❯                      45% 12:04", "me@mac ~/shop-site>", "shop-site>",
                     f" me@mac {arrow} ~/shop-site {arrow} main {arrow}"):
            self.assertEqual(word(line), "empty", line)
        for line in (f" me@mac {arrow} ~/shop-site {arrow} git sta", "╰─ ls", "$ ls", "me@mac shop-site % git commit -m 'a > b", "❯ echo hi >", "➜  shop-site git:(main) ✗ git sta", "➜  shop-site vim"):
            self.assertEqual(word(line), "typed", line)
        for line in ("Password:", "Would you like to update? [Y/n]", "Ignore insecure directories and continue [y] or abort [n]?"):
            self.assertEqual(word(line), "asks", line)
        for line in ("|shop-site| on main", "45% used", "Fetching (100%)", "12.5%"):
            self.assertIsNone(word(line), line)


class Leads(World):
    def setUp(self):
        super().setUp()
        self.projects = PROJECTS

    def lead(self, addr="t1", sid="L1", pid=100, **more):
        return self.session(addr, sid, pid, "--model", "opus", where="shop-site / Lead", **more)

    def test_a_tab_lead_comes_back(self):
        self.lead()
        self.tick()
        self.reboot()
        report = self.tick()
        self.assertEqual(report["revived"], [{"terminal": "t1", "how": "resume", "session": "L1", "whose": "lead"}])
        self.assertEqual(self.sent, [("t1", f"cd {self.app} && claude --model opus --resume L1")])

    def test_a_lead_that_is_the_assistant_starts_once(self):
        t = self.lead()
        t["labels"]["herdr.role"] = "coordinator"
        self.tick()
        self.reboot()
        self.settle()
        self.assertEqual(len(self.sent), 1)

    def test_a_lead_the_person_ended_stays_ended(self):
        self.lead()
        self.tick()
        self.quit("t1")
        self.settle(12)
        self.reboot()
        self.settle()
        self.assertEqual(self.sent, [])

    def test_a_lead_whose_conversation_is_gone_starts_a_new_one_told_so(self):
        self.lead()
        self.tick()
        os.unlink(self.log("L1"))
        self.reboot()
        self.settle()
        self.assertEqual(len(self.sent), 1)
        self.assertIn("claude --model opus -- '<restart>Your earlier session is gone", self.sent[0][1])

    def test_projects_json_damaged_at_the_reboot(self):
        """Its record says it is a lead: nothing is decided for good while the file can't be read."""
        self.lead()
        self.tick()
        self.reboot()
        self.projects, self.settings = None, {"everywhere": {"agents": {"comeback": False}}}
        os.rename(self.log("L1"), self.log("L1") + ".away")
        with mock.patch.object(projects, "here", lambda: True):
            self.settle()
            self.settings = {}
            self.settle()
            self.assertEqual((self.sent, "ended" in self.rec("t1")), ([], False))
        self.projects = PROJECTS
        self.settle()
        self.assertEqual(len(self.sent), 1)

    def test_projects_json_damaged_and_the_conversation_there(self):
        self.lead()
        self.tick()
        self.reboot()
        self.projects = None
        with mock.patch.object(projects, "here", lambda: True):
            self.settle()
        self.assertEqual(self.sent, [("t1", f"cd {self.app} && claude --model opus --resume L1")])

    def test_without_the_add_on_a_lead_is_a_session_as_any(self):
        self.lead()
        self.tick()
        self.reboot()
        self.projects, self.settings = None, {"everywhere": {"agents": {"comeback": False}}}
        self.settle()
        self.assertEqual((self.sent, self.rec("t1")["why"]), ([], "off"))

    def test_a_busy_shell_is_left(self):
        self.lead()
        self.tick()
        self.reboot()
        self.terms["t1"]["foreground"] = {"pid": 5150, "name": "htop", "argv": ["htop"], "cwd": self.app}
        self.settle(30)
        self.assertEqual(self.sent, [])

    def test_which_tab_is_the_lead(self):
        tabs = projects.lead_tabs(PROJECTS)
        at = lambda **labels: leads.is_lead({"labels": labels}, tabs, {})
        self.assertTrue(at(where="shop-site / Lead"))
        self.assertTrue(at(**{"where": "renamed / Lead", "herdr.space": LEAD_SPACE}))
        self.assertFalse(at(where="shop-site / Research"))
        self.assertFalse(at(where="other / Lead"))
        self.assertFalse(at(**{"where": "shop-site / Lead", "herdr.space": "sp" + "b" * 32}))
        self.assertFalse(at())
        paused = json.loads(json.dumps(PROJECTS))
        paused["projects"]["shop"]["status"] = "paused"
        self.assertEqual(projects.lead_tabs(paused), [])
        away = json.loads(json.dumps(PROJECTS))
        away["projects"]["shop"]["lead"] = f"tab:box-east/{LEAD_SPACE}#Lead"
        self.assertEqual(projects.lead_tabs(away), [])

    def test_a_few_at_a_time_assistants_and_leads_first(self):
        for n in range(6):
            self.session(f"own{n}", f"O{n}", 1000 + 10 * n)
        self.session("lead", "L1", 2000, where="shop-site / Lead")
        for n in range(3):
            self.session(f"asst{n}", f"A{n}", 3000 + 10 * n)["labels"]["herdr.role"] = "coordinator"
        self.tick()
        self.reboot()
        self.tick()
        self.assertEqual([a for a, _ in self.sent], ["asst0", "asst1", "asst2", "lead"])
        self.settle()
        self.assertEqual(len(self.sent), 4, "none is up yet")
        for n, (a, _) in enumerate(list(self.sent)):
            self.claude_in(a, self.rec(a)["session"], 9000 + n)
        self.tick()
        self.assertEqual(len(self.sent), 8, "those are up: the next four")
        self.settle(13)  # one that never comes up holds the others for three minutes, not for good
        self.assertEqual(sorted(a for a, _ in self.sent[4:]), [f"own{n}" for n in range(6)])


class CodexTwice(World):
    """herdr-core brings a Codex back by itself: an Assistant's or a task's is never typed in beside it."""

    def setUp(self):
        super().setUp()
        self.rollout = os.path.join(self.dir, "rollout.jsonl")
        open(self.rollout, "w").close()
        p = mock.patch.object(revive, "session_of", lambda pid: ("C1", self.rollout))
        p.start()
        self.addCleanup(p.stop)
        self.shell("t1", 100, labels={"herdr.role": "coordinator"})
        self.codex(101)
        self.tick()
        self.reboot()

    def codex(self, pid):
        self.terms["t1"]["foreground"] = {"pid": pid, "name": "codex", "argv": ["codex", "--no-daemon"], "cwd": self.app}

    def test_the_core_brings_it_back(self):
        self.settle(3)
        self.codex(5101)
        self.settle(12)
        self.assertEqual(self.sent, [])

    def test_one_only_just_being_launched_is_no_lost_one(self):
        self.shell("t7", 700, labels={"herdr.task": "dev#6", "herdr.agent": "codex"}, argv=["sh", "-c", "x", "codex"])
        self.tick()
        self.assertEqual(self.rec("t7"), {})

    def test_the_core_did_not(self):
        self.settle(12)
        self.assertEqual(len(self.sent), 1)
        self.assertIn("codex resume --no-daemon C1", self.sent[0][1])
        self.assertNotIn("wait", self.rec("t1"))


class NewsLoop(unittest.TestCase):
    def setUp(self):
        self.dir = tempfile.mkdtemp()
        self.addCleanup(shutil.rmtree, self.dir, True)
        self.beat, self.file, self.hp = (os.path.join(self.dir, n) for n in ("heartbeat", "projects.json", "hp"))
        open(self.hp, "w").close()
        self.write(json.dumps(PROJECTS))
        self.ran, self.off = [], False

        def run(args, timeout=None):
            self.ran.append(args[1:])
            return subprocess.CompletedProcess(args, 0, "news loop: started\n", "")
        for name, value in (("run", run), ("hp_path", lambda: self.hp), ("projects_file", lambda: self.file), ("BEAT", self.beat),
                            ("LOOKED", os.path.join(self.dir, "looked.json")), ("addon_off", lambda n: self.off), ("not_real", lambda: None)):
            p = mock.patch.object(projects, name, value)
            p.start()
            self.addCleanup(p.stop)

    def write(self, text):
        with open(self.file, "w") as f:
            f.write(text)

    def beats(self, pid, age=5):
        with open(self.beat, "w") as f:
            json.dump({"ts": "2026-12-25T10:00:00Z", "pid": pid}, f)
        at = projects.now() / 1000 - age
        os.utime(self.beat, (at, at))

    def look(self):
        report = {}
        projects.loop_pass(report)
        return report

    def dead_pid(self):
        p = subprocess.Popen([sys.executable, "-c", ""])
        p.wait()
        return p.pid

    def test_a_running_loop_is_left(self):
        self.beats(os.getpid())
        self.look()
        self.assertEqual(self.ran, [])

    def test_a_dead_pid(self):
        self.beats(self.dead_pid())
        self.assertEqual(self.look(), {"news_loop": "started"})
        self.assertEqual(self.ran, [[self.hp, "news", "--ensure"]])
        self.look()
        self.assertEqual(len(self.ran), 1, "at most once a minute")

    def test_a_reused_pid(self):
        self.beats(os.getpid(), age=600)
        self.look()
        self.assertEqual(len(self.ran), 1)

    def test_no_heartbeat_at_all(self):
        self.look()
        self.assertEqual(len(self.ran), 1)

    def test_nothing_to_deliver_starts_nothing(self):
        for text in ("", "{", "[]", '{"version": 1}', '{"version": 2, "projects": {"shop": {"lead": "sp1"}}}',
                     json.dumps({"version": 1, "projects": {"solo": {"title": "Solo", "members": []}}}),
                     json.dumps({"version": 1, "projects": {"shop": {"lead": "sp1", "status": "paused"}, "x": 5}})):
            self.write(text)
            self.assertEqual(self.look(), {}, text)
        os.unlink(self.file)
        self.look()
        self.write(json.dumps(PROJECTS))
        self.off = True
        self.look()
        with mock.patch.object(projects, "hp_path", lambda: None):
            self.off = False
            self.look()
        self.assertEqual(self.ran, [])


if __name__ == "__main__":
    unittest.main()
