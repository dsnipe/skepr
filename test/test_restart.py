"""mods/coordinator/restart.sh for another machine's agent: it runs there, over hc (SHEP-107)."""
import home_guard  # noqa: F401  (first: every test on a throwaway home, never the real one)
import json
import os
import re
import shutil
import subprocess
import tempfile
import time
import unittest

# SF-116: what a restarted Claude Code starts with, feeding the plan meters (restart.sh's `meter=`).
def meter():
    with open(SCRIPT) as f:
        return re.search(r"^meter='(.*)'$", f.read(), re.M).group(1)


def read(p):
    with open(p) as f:
        return f.read()


ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SCRIPT = os.path.join(ROOT, "mods", "coordinator", "restart.sh")

# A fake hc: logs each call (and what came on stdin); `exec` answers as the other machine would, `machine ls` says
# whether that machine is reachable.
FAKE_HC = r"""#!/usr/bin/env bash
log=$FAKE_DIR/calls
printf '%s\n' "$*" >>"$log"
case $1 in
  exec)
    cat >"$FAKE_DIR/stdin"
    printf '%s\n' "$@" >"$FAKE_DIR/exec-args"
    [ "$FAKE_STATE" = connected ] || exit 1
    echo t9 ;;
  machine) printf '{"machines":[{"name":"vmb","state":"%s"}]}\n' "$FAKE_STATE" ;;
  *) echo "the local core was used: $*" >&2; exit 9 ;;
esac
"""


class RemoteRestart(unittest.TestCase):
    def run_script(self, state, env=None):
        d = tempfile.mkdtemp()
        os.makedirs(os.path.join(d, "bin"))
        hc = os.path.join(d, "bin", "hc")
        with open(hc, "w") as f:
            f.write(FAKE_HC)
        os.chmod(hc, 0o755)
        e = {"PATH": f"{d}/bin:/usr/bin:/bin", "HOME": d, "FAKE_DIR": d, "FAKE_STATE": state, **(env or {})}
        r = subprocess.run(["bash", SCRIPT, "vmb/t2", json.dumps(["claude", "--model", "sonnet"])], env=e,
                           capture_output=True, text=True, timeout=30)
        return r, d

    def test_runs_on_its_machine(self):
        r, d = self.run_script("connected", {"HERDR_RESTART_CHAT": "pane1", "HERDR_RESTART_RESUME": "1"})
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertEqual(r.stdout.strip(), "vmb/t9")
        args = read(os.path.join(d, "exec-args")).split("\n")
        self.assertEqual(args[:3], ["exec", "--on", "vmb"])
        self.assertIn("HERDR_RESTART_CHAT=pane1", args)
        self.assertIn("HERDR_RESTART_RESUME=1", args)
        # the script itself goes over, with that machine's own address for the agent
        tail = args[args.index("--") + 1:]
        self.assertEqual(tail[:3], ["bash", "-s", "t2"])
        self.assertEqual(json.loads(tail[3]), ["claude", "--model", "sonnet"])
        self.assertEqual(read(os.path.join(d, "stdin")), read(SCRIPT))
        # nothing ran on this machine's core
        self.assertTrue(all(c.startswith("exec ") for c in read(os.path.join(d, "calls")).splitlines()))

    def test_no_env_without_a_chat(self):
        r, d = self.run_script("connected")
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertNotIn("--env", read(os.path.join(d, "exec-args")).split("\n"))

    def test_offline_says_so(self):
        r, _ = self.run_script("disconnected")
        self.assertEqual(r.returncode, 1)
        self.assertEqual(r.stderr.strip(), "vmb is offline. Try again once it's back.")
        self.assertEqual(r.stdout, "")


class FreshSession(unittest.TestCase):
    """HERDR_RESTART_FRESH (the chat's "Start a new session here"): the argv as it is, and no handoff pointing at the
    old log, which is another agent's too."""

    def restart(self, labels, extra='', ls='{"terminals":[]}', profile=None, argv=("claude", "--model", "sonnet"), env=None):
        d = tempfile.mkdtemp()
        os.makedirs(os.path.join(d, "bin"))
        if profile:
            profile = os.path.join(d, profile)
            os.makedirs(os.path.join(d, "work-profile"))
            if os.path.isdir("/proc/self"):
                p = subprocess.Popen(["sleep", "30"], env={"CLAUDE_CONFIG_DIR": profile, "PATH": "/usr/bin:/bin", "HOME": d})
                self.addCleanup(p.wait)
                self.addCleanup(p.kill)
                pid = p.pid
                time.sleep(0.2)
            else:
                pid = 4242
                with open(os.path.join(d, "bin", "ps"), "w") as f:
                    f.write("#!/bin/sh\necho 'claude --continue HOME=/x CLAUDE_CONFIG_DIR=%s TERM=xterm'\n" % profile)
                os.chmod(os.path.join(d, "bin", "ps"), 0o755)
            extra += '"foreground":{"pid":%d},' % pid
            self.profile = profile
        os.makedirs(os.path.join(d, ".config", "herdr-core", "templates"))
        command = (env or {}).get("TEMPLATE_COMMAND")
        with open(os.path.join(d, ".config", "herdr-core", "templates", "assistant.md"), "w") as f:
            f.write("---\nname: assistant\n" + (f"command: {command}\n" if command else "") + "---\nYou are the Assistant.\n")
        hc = os.path.join(d, "bin", "hc")
        with open(hc, "w") as f:
            f.write(r"""#!/usr/bin/env bash
printf '%s\n' "$*" >>"$FAKE_DIR/calls"
case $1 in
  get) echo '{"address":"t2","cwd":"/tmp",""" + extra + r""""labels":""" + json.dumps(labels) + r"""}' ;;
  run) printf '%s\n' "$@" >"$FAKE_DIR/run-args"
       cat "$HOME"/.config/herdr-core/templates/herdr-handoff-*.md >"$FAKE_DIR/message" 2>/dev/null
       echo '{"address":"t9"}' ;;
  ls) echo '""" + ls + r"""' ;;
esac
""")
        os.chmod(hc, 0o755)
        e = {"PATH": f"{d}/bin:/usr/bin:/bin:/opt/homebrew/bin", "HOME": d, "HERDR_APP_HOME": d, "FAKE_DIR": d,
             "HERDR_RESTART_CHAT": "p7", "HERDR_RESTART_FRESH": "1", **(env or {})}
        r = subprocess.run(["bash", SCRIPT, "t2", *([json.dumps(list(argv))] if argv else [])], env=e,
                           capture_output=True, text=True, timeout=30)
        if profile and not os.path.isdir(profile):
            self.assertEqual(r.returncode, 1)
            calls = read(os.path.join(d, "calls"))
            self.assertNotIn("run ", calls)
            self.assertNotIn("kill ", calls)
            return r.stderr, ""
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertEqual(r.stdout.strip(), "t9")
        msg = os.path.join(d, "message")
        return read(os.path.join(d, "run-args")), (read(msg) if os.path.exists(msg) else "")

    def test_a_codex_brought_back_has_no_daemon(self):
        """SF-104: resumed or started afresh, a Codex never goes through its shared background server."""
        for env in ({}, {"HERDR_RESTART_RESUME": "1", "HERDR_RESTART_FRESH": ""}):
            args, _ = self.restart({}, argv=("codex", "resume", "abc"), env=env)
            self.assertIn("codex\nresume\nabc\n--no-daemon\n", args)
            args, _ = self.restart({}, argv=("codex", "--no-daemon"), env=env)
            self.assertEqual(args.count("--no-daemon"), 1)

    def test_a_codex_assistant_from_its_template_has_no_daemon(self):
        _, msg = self.restart({"herdr.role": "coordinator"}, argv=None, env={"TEMPLATE_COMMAND": "codex -m gpt-5"})
        self.assertIn("exec codex --no-daemon -m gpt-5\n", msg)

    def test_an_agent_starts_on_its_argv_with_no_message(self):
        args, msg = self.restart({})
        self.assertIn("claude\n--settings\n%s\n--model\nsonnet" % meter(), args)
        self.assertNotIn("herdr-handoff", args)
        self.assertEqual(msg, "")

    def test_a_tab_on_its_own_claude_profile_stays_on_it(self):
        args, _ = self.restart({}, profile="work-profile")
        self.assertIn("env\nCLAUDE_CONFIG_DIR=%s\nclaude\n--settings\n%s\n--model\nsonnet" % (self.profile, meter()), args)

    def test_a_profile_that_cannot_be_told_ends_nothing(self):
        err, _ = self.restart({}, profile="not-there")
        self.assertIn("which Claude profile", err)

    def test_it_starts_in_the_folder_the_agent_works_in(self):
        args, _ = self.restart({}, extra='"foreground":{"cwd":"/tmp/project"},')
        self.assertIn("--cwd\n/tmp/project\n", args)

    def test_an_assistant_still_hears_about_its_workers(self):
        _, msg = self.restart({"herdr.role": "coordinator"}, ls='{"terminals":[{"address":"t5","parent":"t2"}]}')
        self.assertIn("\n\nWorkers the previous coordinator started, still running: t5", msg)
        self.assertNotIn("taking over", msg)

    def test_an_assistant_gets_its_template_and_no_handoff(self):
        args, msg = self.restart({"herdr.role": "coordinator"})
        self.assertIn("herdr-handoff", args)
        self.assertIn("You are the Assistant.", msg)
        self.assertNotIn("taking over", msg)


# A fake hc for an agent on this machine: `get` answers its record, `run` logs its arguments.
LOCAL_HC = r"""#!/usr/bin/env bash
printf '%s\n' "$*" >>"$FAKE_DIR/calls"
case $1 in
  get) echo '{"address":"t2","cwd":"/tmp","labels":{"herdr.chat":"vmb/p7","herdr.role":"coordinator"}}' ;;
  run) printf '%s\n' "$@" >"$FAKE_DIR/run-args"; echo '{"address":"t9"}' ;;
  ls) echo '{"terminals":[]}' ;;
esac
"""


class ChatLabel(unittest.TestCase):
    """The new agent's herdr.chat holds its pane as its own machine names it, never a window's "<machine>/<pane>"
    (GitHub #761: another machine's window then misses the pane and ends the agent)."""

    def restart(self, env):
        d = tempfile.mkdtemp()
        os.makedirs(os.path.join(d, "bin"))
        hc = os.path.join(d, "bin", "hc")
        with open(hc, "w") as f:
            f.write(LOCAL_HC)
        os.chmod(hc, 0o755)
        e = {"PATH": f"{d}/bin:/usr/bin:/bin", "HOME": d, "HERDR_APP_HOME": d, "FAKE_DIR": d, "HERDR_RESTART_RESUME": "1", **env}
        r = subprocess.run(["bash", SCRIPT, "t2", json.dumps(["claude", "--resume", "s1"])], env=e,
                           capture_output=True, text=True, timeout=30)
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertEqual(r.stdout.strip(), "t9")
        return read(os.path.join(d, "run-args")).split("\n")

    def test_window_name_from_the_chat(self):
        self.assertIn("herdr.chat=p7", self.restart({"HERDR_RESTART_CHAT": "vmb/p7"}))

    def test_window_name_from_its_label(self):
        args = self.restart({})
        self.assertIn("herdr.chat=p7", args)
        self.assertNotIn("herdr.chat=vmb/p7", args)


class HandoffLog(unittest.TestCase):
    """The session log the new agent is pointed to, when two projects folders hold one for that session."""

    def handoff(self, ages, cwd="/w/elsewhere"):
        d = tempfile.mkdtemp()
        os.makedirs(os.path.join(d, "bin"))
        os.makedirs(os.path.join(d, ".claude", "sessions"))
        with open(os.path.join(d, ".claude", "sessions", "4242.json"), "w") as f:
            json.dump({"pid": 4242, "sessionId": "s1", "cwd": cwd}, f)
        logs = []
        for folder, at in ages:
            os.makedirs(os.path.join(d, ".claude", "projects", folder))
            logs.append(os.path.join(d, ".claude", "projects", folder, "s1.jsonl"))
            open(logs[-1], "w").close()
            os.utime(logs[-1], (at, at))
        rec = json.dumps({"address": "t2", "cwd": "/tmp", "status": {"app": "claude-code"}, "foreground": {"pid": 4242},
                          "labels": {"herdr.chat": "p7", "herdr.role": "coordinator"}})
        hc = os.path.join(d, "bin", "hc")
        with open(hc, "w") as f:
            f.write(LOCAL_HC.replace(LOCAL_HC.split("\n")[3], f"  get) echo '{rec}' ;;"))
        os.chmod(hc, 0o755)
        path = f"{d}/bin:{os.path.dirname(shutil.which('jq'))}:/usr/bin:/bin"
        # no argv and no assistant template: the handoff is the words hc run gets
        r = subprocess.run(["bash", SCRIPT, "t2", ""], env={"PATH": path, "HOME": d, "HERDR_APP_HOME": d, "FAKE_DIR": d},
                           capture_output=True, text=True, timeout=30)
        self.assertEqual(r.returncode, 0, r.stderr)
        return read(os.path.join(d, "calls")), logs

    @unittest.skipUnless(shutil.which("jq"), "restart.sh reads the session with jq")
    def test_the_log_written_last(self):
        for ages in ((("-a-shop", 1000), ("-z-shop", 9000)), (("-a-shop", 9000), ("-z-shop", 1000))):
            calls, logs = self.handoff(ages)
            self.assertIn(f"session log is {logs[[a for _, a in ages].index(9000)]}:", calls)

    @unittest.skipUnless(shutil.which("jq"), "restart.sh reads the session with jq")
    def test_the_session_files_folder(self):
        calls, logs = self.handoff((("-a-shop", 9000), ("-w-shop", 1000)), cwd="/w/shop")
        self.assertIn(f"session log is {logs[1]}:", calls)


class NoTab(unittest.TestCase):
    """GitHub #980: an Assistant the service started without the window (a web-only install, service/spaces.ts) has
    a space but no tab or chat. restart.sh quit at its first guard without a word, and the remote side dropped its
    stderr: all anyone saw was "It didn't restart". It restarts in the background under its space now, and a
    restart that can't says why, across machines too."""

    def restart(self, labels, env=None, argv=("claude", "--resume", "s1"), template="assistant"):
        d = tempfile.mkdtemp()
        os.makedirs(os.path.join(d, "bin"))
        hc = os.path.join(d, "bin", "hc")
        rec = json.dumps({"address": "t2", "cwd": "/tmp", "template": template, "labels": labels})
        with open(hc, "w") as f:
            f.write(LOCAL_HC.replace(LOCAL_HC.split("\n")[3], f"  get) echo '{rec}' ;;"))
        os.chmod(hc, 0o755)
        e = {"PATH": f"{d}/bin:/usr/bin:/bin", "HOME": d, "HERDR_APP_HOME": d, "FAKE_DIR": d, "HERDR_RESTART_RESUME": "1", **(env or {})}
        r = subprocess.run(["bash", SCRIPT, "t2", json.dumps(list(argv))], env=e, capture_output=True, text=True, timeout=30)
        p = os.path.join(d, "run-args")
        return r, (read(p).split("\n") if os.path.exists(p) else None)

    def test_a_space_alone_restarts_in_the_background(self):
        r, args = self.restart({"herdr.space": "sp1", "herdr.coordinator.space": "sp1", "herdr.role": "coordinator"})
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertEqual(r.stdout.strip(), "t9")
        self.assertIn("--keep", args)
        for label in ("herdr.space=sp1", "herdr.coordinator.space=sp1", "herdr.role=coordinator"):
            self.assertIn(label, args)
        self.assertFalse(any(a.startswith("herdr.tab=") for a in args), "no empty tab label")

    def test_a_role_the_person_gave_goes_on(self):
        """SF-186: the role is a label, and the new agent runs in a new terminal: in a tab, behind a chat, resumed or not."""
        own = {"herdr.own-role": "Shop designer", "herdr.own-role.about": "you own how the shop looks", "herdr.who.session": "s-1", "herdr.lead": "shop"}
        for where in ({"herdr.space": "sp1", "herdr.tab": "tb1"}, {"herdr.space": "sp1", "herdr.chat": "p7"}):
            for env in ({}, {"HERDR_RESTART_RESUME": ""}, {"HERDR_RESTART_RESUME": "", "HERDR_RESTART_FRESH": "1"}):
                r, args = self.restart({**where, **own}, env, template=None)
                self.assertEqual(r.returncode, 0, r.stderr)
                for k, v in own.items():
                    self.assertIn(f"{k}={v}", args)
                self.assertIn("herdr.lead.from=t2", args)
        _, args = self.restart({"herdr.space": "sp1", "herdr.tab": "tb1"}, template=None)
        self.assertFalse([a for a in args if "own-role" in a or "herdr.lead" in a])
        _, args = self.restart({"herdr.space": "sp1", "herdr.role": "coordinator", **own})
        self.assertFalse([a for a in args if "own-role" in a or "herdr.lead" in a], "an Assistant has its own")

    def test_nowhere_to_go_says_why(self):
        r, args = self.restart({"herdr.role": "coordinator"})
        self.assertEqual(r.returncode, 1)
        self.assertIn("t2 has no space, tab or chat to restart into.", r.stderr)
        self.assertIsNone(args)

    def test_the_other_machine_says_why(self):
        d = tempfile.mkdtemp()
        os.makedirs(os.path.join(d, "bin"))
        hc = os.path.join(d, "bin", "hc")
        with open(hc, "w") as f:
            f.write(FAKE_HC.replace("    echo t9 ;;", '    [ -n "$FAKE_WHY" ] && { echo "$FAKE_WHY" >&2; exit 1; }\n    echo t9 ;;'))
        os.chmod(hc, 0o755)
        e = {"PATH": f"{d}/bin:/usr/bin:/bin", "HOME": d, "FAKE_DIR": d, "FAKE_STATE": "connected",
             "FAKE_WHY": "t2 has no space, tab or chat to restart into."}
        r = subprocess.run(["bash", SCRIPT, "vmb/t2", "[]"], env=e, capture_output=True, text=True, timeout=30)
        self.assertEqual(r.returncode, 1)
        self.assertEqual(r.stderr.strip(), "It didn't restart on vmb: t2 has no space, tab or chat to restart into.")


class Bash32(unittest.TestCase):
    """macOS's /bin/bash is 3.2, without bash 4's mapfile and readarray (GitHub #736): restart.sh still restarts."""

    def restart(self, env):
        d = tempfile.mkdtemp()
        os.makedirs(os.path.join(d, "bin"))
        hc = os.path.join(d, "bin", "hc")
        with open(hc, "w") as f:
            f.write(LOCAL_HC)
        os.chmod(hc, 0o755)
        # BASH_ENV runs before the script: it takes bash 4's builtins away, as on bash 3.2.
        old = os.path.join(d, "bash32")
        with open(old, "w") as f:
            f.write("enable -n mapfile readarray\n")
        e = {"PATH": f"{d}/bin:/usr/bin:/bin", "HOME": d, "HERDR_APP_HOME": d, "FAKE_DIR": d, "BASH_ENV": old, **env}
        r = subprocess.run(["bash", SCRIPT, "t2", json.dumps(["claude", "--model", "a b"])], env=e,
                           capture_output=True, text=True, timeout=30)
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertEqual(r.stdout.strip(), "t9")
        return r, read(os.path.join(d, "run-args")).split("\n")

    def test_resume(self):
        r, args = self.restart({"HERDR_RESTART_RESUME": "1"})
        self.assertNotIn("command not found", r.stderr)
        self.assertEqual(args[args.index("herdr-clean") + 1:][:5], ["claude", "--settings", meter(), "--model", "a b"])

    def test_handoff(self):
        r, args = self.restart({})
        self.assertNotIn("command not found", r.stderr)
        self.assertIn("herdr.agent=claude", args)


class Detach(unittest.TestCase):
    """lib/coordinator.js's script() runs the helper scripts detached, also where there is no setsid (macOS, #736)."""

    def detach(self, with_setsid):
        src = read(os.path.join(ROOT, "lib", "coordinator.js"))
        m = re.search(r"^export const DETACH = '(.*)';$", src, re.M)
        self.assertIsNotNone(m, "lib/coordinator.js exports DETACH, the shell line script() runs")
        d = tempfile.mkdtemp()
        os.makedirs(os.path.join(d, "bin"))
        for tool in ["bash", "nohup", "sleep"] + (["setsid"] if with_setsid else []):
            os.symlink(shutil.which(tool), os.path.join(d, "bin", tool))
        sh = os.path.join(d, "helper.sh")
        with open(sh, "w") as f:
            f.write('while [ ! -e "$GATE" ]; do sleep 0.05; done; printf "%s\\n" "$@" >"$OUT"\n')   # goes on until the gate is there
        out = os.path.join(d, "out")
        gate = os.path.join(d, "gate")
        self.addCleanup(lambda: open(gate, "w").close())      # ends the helper when the test fails before it does
        # returning at all shows it didn't wait for the script, which can't end before the gate
        r = subprocess.run(["bash", "-c", m.group(1), sh, "t2", "a b"], env={"PATH": f"{d}/bin", "HOME": d, "OUT": out, "GATE": gate},
                           capture_output=True, text=True, timeout=30)
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertFalse(os.path.exists(out), "it returns at once, the script running on")
        open(gate, "w").close()
        for _ in range(50):
            if os.path.exists(out) and read(out).endswith("\n"):
                break
            time.sleep(0.1)
        self.assertEqual(read(out), "t2\na b\n")

    def test_with_setsid(self):
        self.detach(True)

    def test_without_setsid(self):
        self.detach(False)


if __name__ == "__main__":
    unittest.main()
