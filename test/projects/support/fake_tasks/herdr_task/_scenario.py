"""What the stand-in modules share: the scenario file, the call log and the shape of a call that goes wrong (fake_tool.py's way for hc)."""
import json
import os
import time


class Fail(Exception):
    """herdr_task.base.Fail: a refusal with its reason."""


def scenario():
    path = os.environ.get("HP_FAKE_SCENARIO")
    if not path or not os.path.exists(path):
        return {}
    with open(path, encoding="utf-8") as f:
        return json.load(f)


def reference(name):
    here = os.path.dirname(os.path.abspath(__file__))
    with open(os.path.join(here, *[".."] * 3, "fixtures", "reference", name), encoding="utf-8") as f:
        return json.load(f)


def record(line):
    """One line per call in HP_FAKE_CALLS, as the fake tools write theirs (a newline in an argument is a backslash and n)."""
    calls = os.environ.get("HP_FAKE_CALLS")
    if calls:
        with open(calls, "a", encoding="utf-8") as f:
            f.write(line.replace("\n", "\\n") + "\n")


def call(line, answer):
    """A call whose command line (as the old fake printed it: `herdr-task assistants`) is `line`: recorded, delayed by the scenario's
    "delays", turned into what the scenario's "commands" says (exit != 0: a refusal; "stdout": that JSON; mode garbage: text that is no
    answer; mode hang: a minute of waiting), else `answer(data)` of the scenario's "data"."""
    record(line)
    scenario_ = scenario()
    time.sleep(scenario_.get("delays", {}).get(line, 0))
    cmd = scenario_.get("commands", {}).get(line)
    if cmd:
        if cmd.get("mode") == "hang":
            time.sleep(60)
        if cmd.get("mode") == "garbage":
            return "this is not json {{{"
        if cmd.get("exit", 0) != 0:
            raise Fail((cmd.get("stderr") or cmd.get("stdout") or "failed").strip())
        if "stdout" in cmd:
            return json.loads(cmd["stdout"])
    return answer(scenario_.get("data", {}))
