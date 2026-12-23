#!/usr/bin/env python3
"""Executable fake of hc / herdr-app, driven by fixtures.

Installed under two names (symlinks). Shepherdr's own herdr-task is not run by hp any more (M5.5): its answers (the Assistants, the task
lists, `tell`) come from the stand-in package test/projects/support/fake_tasks/herdr_task, from the same scenario. Behavior can be
changed with a JSON scenario file named in HP_FAKE_SCENARIO:
  {"data": {"hc_ls": {...}, "herdr_app_ls": {...}},
   "terminals": {"t5h": {"labels": {...}}},
   "commands": {"herdr-app ls": {"exit": 1, "stderr": "window closed"},
                "hc get t1v": {"mode": "garbage" | "hang"}},
   "delays": {"hc ls": 1.0}}   (seconds slept before answering; a path instead: it answers once that file exists)
Every call is appended to the file named in HP_FAKE_CALLS (one line per call, a newline inside an argument
is written as a backslash and n).
`hc run` only records the call: `hc ls --label K=V` then lists one live terminal for a label an earlier `hc run`
carried (so a started loop "exists"); no real process is ever started.

`respond(argv, env, timeout)` is the whole fake: it takes the command line and the environment as arguments and returns the
exit code and the two outputs, so test/projects/support/inproc.py can call it inside the test process (it reads no global state: hp
calls the fakes from threads). Run as a program, this file is a thin wrapper around it.
"""
import io
import json
import os
import subprocess
import sys
import time
import traceback

HERE = os.path.dirname(os.path.abspath(__file__))
REF = os.path.join(os.path.dirname(os.path.dirname(HERE)), "fixtures", "reference")


def ref(name):
    with open(os.path.join(REF, name), encoding="utf-8") as f:
        return json.load(f)


def _answer(argv, env, wait, out, err):
    """One call: prints to `out` / `err` and returns the exit code. `wait(seconds)` is how the fake takes its time."""
    tool = os.path.basename(argv[0])
    args = [a for a in argv[1:] if a != "--json"]
    line = " ".join([tool] + args).replace("\n", "\\n")
    calls = env.get("HP_FAKE_CALLS")
    if calls:
        with open(calls, "a", encoding="utf-8") as f:
            f.write(line + "\n")
    scenario = {}
    if env.get("HP_FAKE_SCENARIO"):
        with open(env["HP_FAKE_SCENARIO"], encoding="utf-8") as f:
            scenario = json.load(f)
    delay = scenario.get("delays", {}).get(line, 0)
    if isinstance(delay, str):
        while not os.path.exists(delay):
            wait(0.05)
    else:
        wait(delay)
    cmd = scenario.get("commands", {}).get(line)
    if cmd:
        if cmd.get("mode") == "hang":
            wait(60)
        if cmd.get("mode") == "garbage":
            print("this is not json {{{", file=out)
            return 0
        if "stdout" in cmd:
            print(cmd["stdout"], file=out)
        if cmd.get("stderr"):
            print(cmd["stderr"], file=err)
        return cmd.get("exit", 0)
    data = scenario.get("data", {})
    if line.startswith("hc get "):
        address = args[1]
        term = scenario.get("terminals", {}).get(address)
        if term is None:
            known = ref("terminal-labels.json")["terminals"]
            if address in known:
                term = {"labels": known[address]["labels"]}
        if term is None:
            print(json.dumps({"error": {"kind": "not_found", "message": "no terminal %r" % address}}), file=out)
            return 1
        print(json.dumps({"address": address, "state": "live", **term}), file=out)
        return 0
    if line.startswith("hc ls --label "):
        label = args[2]
        started = False
        if calls and os.path.exists(calls):
            with open(calls, encoding="utf-8") as f:
                started = any(l.startswith("hc run ") and label in l.split() for l in f.read().splitlines())
        lines = []
        if calls and os.path.exists(calls):
            with open(calls, encoding="utf-8") as f:
                lines = f.read().splitlines()
        leftover = scenario.get("leftover")      # a kept terminal that holds only a shell, until it is killed
        terms = [leftover] if leftover and "hc kill %s" % leftover["address"] not in lines else []
        if started:
            terms.append({"address": "t9x", "agent": "python3", "name": "herdr-projects-news", "state": "live", "turn": 0})
        print(json.dumps({"hidden_finished": 0, "machines": [], "terminals": terms}), file=out)
        return 0
    if line.startswith("hc kill "):
        print(json.dumps({"address": args[1], "state": "finished"}), file=out)
        return 0
    if line.startswith("hc run "):
        print(json.dumps({"address": "t9x", "agent": "python3", "name": "herdr-projects-news", "state": "live", "turn": 0}), file=out)
        return 0
    if line == "hc ls":
        print(json.dumps(data.get("hc_ls", ref("hc-ls.json"))), file=out)
        return 0
    if line == "hc server status":
        print(json.dumps(data.get("hc_server_status", ref("hc-server-status.json"))), file=out)
        return 0
    if line == "herdr-app ls":
        print(json.dumps(data.get("herdr_app_ls", ref("herdr-app-ls.json"))), file=out)
        return 0
    print("fake %s: unsupported call: %s" % (tool, line), file=err)
    return 2


def respond(argv, env, timeout=None):
    """The fake's answer to `argv` (the tool's path first) under `env`: a CompletedProcess with text outputs. A call whose
    delays add up to `timeout` seconds or more waits that long and raises TimeoutExpired, as subprocess.run does."""
    out, err = io.StringIO(), io.StringIO()
    left = [timeout]

    def wait(seconds):
        if left[0] is not None and seconds >= left[0]:
            time.sleep(max(left[0], 0))
            raise subprocess.TimeoutExpired(argv, timeout)
        time.sleep(seconds)
        if left[0] is not None:
            left[0] -= seconds

    try:
        code = _answer(argv, env, wait, out, err)
    except subprocess.TimeoutExpired:
        raise
    except Exception:          # the program would die with a traceback and exit 1
        err.write(traceback.format_exc())
        code = 1
    return subprocess.CompletedProcess(argv, code, out.getvalue(), err.getvalue())


def main():
    done = respond(sys.argv, os.environ)
    sys.stdout.write(done.stdout)
    sys.stderr.write(done.stderr)
    return done.returncode


if __name__ == "__main__":
    sys.exit(main())
