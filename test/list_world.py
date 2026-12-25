"""An invented machine for `herdr-task list --all`: task lists in git and plain folders, their agents in a fake hc
(both its commands and `hc connect`), and every program the run starts, counted. For test_list_calls.py."""
import json
import os
import subprocess
import sys
import time

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

HC = r'''#!%(python)s -S
import json, os, sys
world = json.load(open(%(world)r))
terminals = world["terminals"]
args = [a for a in sys.argv[1:] if a != "--json"]
def listed(labels, all_=False):
    return [t for t in terminals if (all_ or t["state"] == "live") and all(t["labels"].get(k) == v for k, v in labels.items())]
# as the real hc (0.1.23): get is the protocol's record; ls is less: no labels or foreground, the status as a word, and
# the program in front as its agent
def brief(t):
    out = {k: t[k] for k in ("address", "name", "parent", "cwd", "state", "template", "turn") if t.get(k) is not None}
    out["status"] = t["status"]["state"]
    out["agent"] = world["agents"][t["address"]]      # as hc names it, written down per terminal, never worked out here
    return out
if args[:1] == ["connect"]:
    if world.get("no_connect"):
        sys.exit(2)
    for line in sys.stdin:
        q = json.loads(line)
        print(json.dumps({"jsonrpc": "2.0", "id": q["id"], "result": {"terminals": listed({}, q["params"].get("all"))}}), flush=True)
elif args[:1] == ["ls"]:
    labels = dict(args[i + 1].split("=", 1) for i, a in enumerate(args) if a == "--label")
    found = listed(labels, "--all" in args)
    print(json.dumps({"terminals": [brief(t) for t in found]}))
elif args[:1] == ["get"]:
    t = next((t for t in terminals if t["address"] == args[1]), None)
    if not t:
        sys.exit(3)
    print(json.dumps(t))
elif args[:1] == ["read"]:
    print("")
else:
    sys.exit(1)
'''

# herdr-task itself, on this throwaway HOME (where it would refuse hc), with every program it starts written down.
SHIM = """import sys, runpy, json, subprocess
sys.dont_write_bytecode = True
sys.path.insert(0, sys.argv[1])
import herdr_task.base as base
base.not_real = lambda: None
log = sys.argv[2]
start = subprocess.Popen.__init__
def counted(self, args, *a, **k):
    with open(log, "a") as f:
        f.write(json.dumps([str(x) for x in args]) + "\\n")
    start(self, args, *a, **k)
subprocess.Popen.__init__ = counted
sys.argv = sys.argv[3:]
runpy.run_path(sys.argv[0], run_name="__main__")
"""


def terminal(address, task=None, role=None, status="working", parent=None, fg="claude", app="claude-code", argv=("zsh",),
             **more):
    labels = {}
    if task:
        labels["herdr.task"] = task
    if role:
        labels["herdr.role"] = role
    front = {"name": fg, "argv": more.pop("front", [fg]), "pid": 999999}
    return {"address": address, "name": f"n-{address}", "state": "live", "parent": parent, "labels": labels,
            "status": {"state": status, **({"app": app} if app else {})}, "turn": 1, "cwd": "/", "template": None,
            "foreground": front, "argv": list(argv), **more}


class World:
    """Under `tmp`: repos and plain folders, their lists in tmp/tasks, a fake hc and git's real one."""

    def __init__(self, tmp, repos=4, plain=2):
        self.tmp = os.path.realpath(tmp)
        self.store = os.path.join(self.tmp, "tasks")
        self.log = os.path.join(self.tmp, "started")
        os.makedirs(self.store)
        os.makedirs(os.path.join(self.tmp, "bin"))
        os.makedirs(os.path.join(self.tmp, "home"))
        self.terminals, self.folders = [], []
        self.world = os.path.join(self.tmp, "world.json")
        hc = os.path.join(self.tmp, "bin", "hc")
        with open(hc, "w") as f:
            f.write(HC % {"python": sys.executable, "world": self.world})
        os.chmod(hc, 0o755)
        app = os.path.join(self.tmp, "bin", "herdr-app")      # never the person's window, whatever a list asks
        with open(app, "w") as f:
            f.write("#!/bin/sh\nexit 1\n")
        os.chmod(app, 0o755)
        ps = os.path.join(self.tmp, "bin", "ps")      # no process of these agents: nothing on this Mac is read
        with open(ps, "w") as f:
            f.write("#!/bin/sh\nexit 0\n")
        os.chmod(ps, 0o755)
        sysctl = os.path.join(self.tmp, "bin", "sysctl")      # a Mac with room, as macOS says it
        with open(sysctl, "w") as f:
            f.write("#!/bin/sh\nprintf '17179869184\\n90\\n'\n")
        os.chmod(sysctl, 0o755)
        for i in range(repos + plain):
            folder = os.path.join(self.tmp, f"shop-{i}" if i < repos else f"notes-{i}")
            os.makedirs(folder)
            if i < repos:
                subprocess.run(["git", "init", "-q", folder], check=True)
            self.folders.append(folder)
            self.write_list(i, folder)
        self.save()
        # this Mac's load, memory and disk never decide the answer
        with open(os.path.join(self.tmp, "settings.json"), "w") as f:
            json.dump({"version": 1, "everywhere": {"tasks": {"overload": 0, "max_running": 2},
                                                    "machine": {"start_memory": None, "start_load": None, "start_disk": None}}}, f)

    def write_list(self, i, folder):
        slug = folder.strip("/").replace("/", "-")
        old = int(time.time() * 1000) - 3600_000
        agent = lambda a: [{"address": a, "at": old, "agent": "claude"}]
        key = lambda n: f"{slug}#{n}"
        task = lambda n, state, **more: {"id": n, "title": f"Task {n} of shop {i}", "prompt": "Do it.", "state": state,
                                         "mode": "here", "agents": [], "created_at": old, **more}
        tasks = [task(1, "running", agents=agent(f"t{i}1"), progress={"text": "Half way", "done": 50, "left": 5, "at": old}),
                 task(2, "running", agents=agent(f"t{i}2")),
                 task(3, "ready", agents=agent(f"t{i}3"), ready_at=old, summary="Done it"),
                 task(4, "queued", after=[1], queued_at=old),
                 task(5, "todo"),
                 task(6, "running", agents=agent(f"t{i}9"), needs_since=old),
                 task(7, "done", done_at=old),
                 task(8, "running", agents=agent(f"t{i}8")),      # its agent died: the plain shell, hc still names it
                 task(9, "running", agents=agent(f"t{i}7")),      # claude kept as fish's child (#780)
                 task(10, "queued", queued_at=old)]
        self.terminals += [terminal(f"t{i}1", key(1), "worker"),
                           terminal(f"t{i}1r", key(1), "reviewer", parent=f"t{i}1"),
                           terminal(f"t{i}2", key(2), "worker", status="blocked"),
                           terminal(f"t{i}3", key(3), "worker", status="idle", fg="zsh", app=None),
                           terminal(f"t{i}8", key(8), "worker", fg="zsh"),
                           terminal(f"t{i}7", key(9), "worker", fg="fish", argv=("fish",),
                                    front=["fish", "-i", "-c", "claude; exec fish -i"])]
        with open(os.path.join(self.store, slug + ".json"), "w") as f:
            json.dump({"version": 1, "folder": folder, "kind": "repo", "name": os.path.basename(folder), "slug": slug,
                       "prefix": f"S{i}", "next": 11, "tasks": tasks}, f, indent=1)

    def save(self, **more):
        with open(self.world, "w") as f:
            # hc's `agent`: the app the agent reported, else the program its terminal was started with
            named = {t["address"]: t["status"].get("app") or t["argv"][0] for t in self.terminals}
            json.dump({"terminals": self.terminals, "agents": named, **more}, f)

    def env(self):
        home = os.path.join(self.tmp, "home")
        keep = {k: v for k, v in os.environ.items() if not k.startswith(("HC_", "HERDR_", "SKEPR_", "XDG_", "GIT_"))}
        return {**keep, "HOME": home, "HERDR_TASK_STORE": self.store, "HERDR_TASK_SETTINGS": os.path.join(self.tmp, "settings.json"),
                "PATH": os.path.join(self.tmp, "bin") + os.pathsep + keep.get("PATH", "")}

    def list_all(self, code=None, *more):
        """(what `list --all --json` printed, the programs it started). code: another tree's herdr-task."""
        bin_ = os.path.join(code or ROOT, "mods", "tasks", "bin")
        if os.path.exists(self.log):
            os.remove(self.log)
        r = subprocess.run([sys.executable, "-c", SHIM, bin_, self.log, os.path.join(bin_, "herdr-task"), "list", "--all",
                            "--json", *more], env=self.env(), stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                           universal_newlines=True, check=True, timeout=120)
        try:
            with open(self.log) as f:
                started = [json.loads(x) for x in f]
        except OSError:
            started = []
        return json.loads(r.stdout), started
