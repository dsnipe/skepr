"""A throwaway world for "herdr-task tell" (SF-201): a folder with a fake hc and herdr-app, a home, a projects.json and sessions in three
projects, in which the real herdr-task and the real hp run as processes. Nothing outside the folder is read or written, nothing is sent
to a real session: what "hc send" is given lands in sent.jsonl.

    world = World(folder); world.run("t3", "tell", "the Deployer", "…"); world.sent()

As a program it makes the world and prints its folder: a person or a trial with a real agent puts <folder>/bin first on PATH."""
import json
import os
import subprocess
import sys
import time

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
TASKS = os.path.join(ROOT, "mods", "tasks", "bin")
SITE, API, BLOG, NOTES = ("sp" + c * 32 for c in "abcd")
SPACES = {SITE: "shop-site", API: "shop-api", BLOG: "blog", NOTES: "notes"}
PROJECTS = {"version": 1, "machine": "mac-a", "names": SPACES, "projects": {
    "shop": {"title": "Shop", "lead": "tab:%s#Lead" % SITE, "members": [API]},
    "journal": {"title": "Journal", "lead": BLOG, "members": []}}}
# address: (space, tab, labels, conversation)
SESSIONS = {
    "t1": (SITE, "Assistant", {"herdr.role": "coordinator", "herdr.coordinator.space": SITE}, "conv-0001"),
    "t2": (SITE, "Lead", {}, "conv-0002"),
    "t3": (SITE, "Designer", {"herdr.own-role": "Designer", "herdr.own-role.about": "pages and pictures"}, "conv-0003"),
    "t4": (SITE, "Checkout notes", {}, "conv-0004"),
    "t11": (API, "Assistant", {"herdr.role": "coordinator", "herdr.coordinator.space": API}, "conv-0011"),
    "t12": (API, "Ship", {"herdr.own-role": "Deployer", "herdr.own-role.about": "releases to staging and production"}, "conv-0012"),
    "t21": (BLOG, "Assistant", {"herdr.role": "coordinator", "herdr.coordinator.space": BLOG}, "conv-0021"),
    "t22": (BLOG, "Designer", {"herdr.own-role": "Designer"}, "conv-0022"),
    "t23": (BLOG, "Editor", {"herdr.own-role": "Editor"}, "conv-0023"),
}

HC = r'''#!%(python)s
import json, os, sys
D = %(folder)r
W = json.load(open(os.path.join(D, "world.json")))
a = [x for x in sys.argv[1:] if x != "--json"]
T = W["terminals"]
def out(x):
    print(json.dumps(x)); sys.exit(0)
if a[:2] == ["server", "status"]:
    out({"core": {"id": "core-a", "name": "mac-a"}})
if a[:2] == ["machine", "ls"]:
    out({"machines": []})
if a[0] == "get":
    if a[1] in T: out(T[a[1]])
    sys.exit(3)
if a[0] == "ls":
    out({"terminals": [{"address": k, "state": t["state"], "cwd": t["cwd"], "where": t["labels"]["where"], "agent": "claude"} for k, t in T.items()], "machines": []})
if a[0] == "connect":
    ask = json.loads(sys.stdin.readline())
    out({"id": ask["id"], "result": {"terminals": list(T.values())}})
if a[0] == "send":
    if a[1] not in T: sys.exit(3)
    with open(os.path.join(D, "sent.jsonl"), "a") as f:
        f.write(json.dumps({"to": a[1], "text": a[2], "from": os.environ.get("HC_TERMINAL_ID")}) + "\n")
    sys.exit(0)
if a[0] == "label":
    for kv in a[2:]:
        k, _, v = kv.partition("="); T[a[1]]["labels"][k] = v
    json.dump(W, open(os.path.join(D, "world.json"), "w"))
sys.exit(0)
'''
# herdr-task refuses hc on a changed HOME (base.not_real). Here hc is a fake, and this makes sure of it before it lets it through, as
# test/list_world.py does: with any other hc on PATH nothing runs.
RUN = r'''#!%(python)s
import os, shutil, sys
D = %(folder)r
for name in ("hc", "herdr-app"):
    if os.path.realpath(shutil.which(name) or "") != os.path.realpath(os.path.join(D, "bin", name)):
        sys.exit("tell_world: " + name + " on PATH is not this world's fake one")
sys.path.insert(0, %(tasks)r)
from herdr_task import base, cli
base.not_real = lambda: None
sys.argv[0] = "herdr-task"
sys.exit(cli.main())
'''
APP = r'''#!%(python)s
import json, os, sys
W = json.load(open(os.path.join(%(folder)r, "world.json")))
if "ls" in sys.argv: print(json.dumps(W["app"]))
'''


class World:
    def __init__(self, folder, sessions=None, projects=PROJECTS):
        self.dir, self.home = folder, os.path.join(folder, "home")
        self.store, self.bin = os.path.join(folder, "store"), os.path.join(folder, "bin")
        for d in (self.home, self.store, self.bin):
            os.makedirs(d, exist_ok=True)
        for name, text in (("hc", HC), ("herdr-app", APP), ("herdr-task", RUN)):
            p = os.path.join(self.bin, name)
            with open(p, "w") as f:
                f.write(text % {"python": sys.executable, "folder": folder, "tasks": TASKS})
            os.chmod(p, 0o755)
        self.projects(projects)
        self.sessions = dict(SESSIONS if sessions is None else sessions)
        self.status, self.logs, self.names, self.more = {}, {}, {}, {}
        self.save()

    def projects(self, d):
        p = os.path.join(self.home, ".config", "herdr-projects", "projects.json")
        os.makedirs(os.path.dirname(p), exist_ok=True)
        if d is None:
            if os.path.exists(p):
                os.remove(p)
            return
        with open(p, "w") as f:
            f.write(d if isinstance(d, str) else json.dumps(d))

    def save(self):
        terms, tabs = {}, {s: [] for s in SPACES}
        for a, (space, tab, labels, conv) in self.sessions.items():
            resume = {"own": True, "session": conv, **({"log": self.logs[a]} if a in self.logs else {})}
            terms[a] = {"address": a, "state": "live", "turn": 3, "cwd": "/w/" + SPACES[space], "status": {"app": "claude-code", "state": self.status.get(a, "idle")},
                        "foreground": {"name": "claude", "pid": 999999, "argv": ["claude"]}, "name": self.names.get(a, a),
                        "labels": {"herdr.space": space, "herdr.tab": "tb" + a, "where": "%s / %s" % (SPACES[space], tab),
                                   "herdr.resume": json.dumps(resume), **labels}, **self.more.get(a, {})}
            tabs[space].append({"id": "tb" + a, "name": tab, "terminals": [{"terminal": a, "app": "claude-code"}]})
        app = {"spaces": [{"id": s, "name": n, "folder": "/w/" + n, "tabs": tabs[s]} for s, n in SPACES.items()]}
        with open(os.path.join(self.dir, "world.json"), "w") as f:
            json.dump({"terminals": terms, "app": app}, f)
        assistants = [{"address": a, "space": s, "space_name": SPACES[s], "folder": "/w/" + SPACES[s]} for a, (s, _t, l, _c) in self.sessions.items()
                      if l.get("herdr.role") == "coordinator"]
        with open(os.path.join(self.store, ".reach.json"), "w") as f:
            json.dump({"at": int(time.time() * 1000), "graph": {"core": {"id": "core-a", "name": "mac-a"}, "links": [], "assistants": assistants,
                                                                "spaces": [{"id": s, "name": n} for s, n in SPACES.items()]}}, f)

    def env(self, terminal):
        env = {"HOME": self.home, "PATH": self.bin + ":/usr/bin:/bin", "HERDR_TASK_STORE": self.store, "PYTHONDONTWRITEBYTECODE": "1", "LANG": "en_US.UTF-8",
               "HERDR_TASK_SETTINGS": os.path.join(self.dir, "settings.json")}
        for k in ("PYTHONPYCACHEPREFIX", "TMPDIR"):
            if os.environ.get(k):
                env[k] = os.environ[k]
        return {**env, "HC_TERMINAL_ID": terminal} if terminal else env

    def run(self, terminal, *args):
        return subprocess.run([os.path.join(self.bin, "herdr-task"), *args], env=self.env(terminal), stdin=subprocess.DEVNULL, capture_output=True, text=True, timeout=60)

    def sent(self):
        try:
            with open(os.path.join(self.dir, "sent.jsonl")) as f:
                return [json.loads(x) for x in f]
        except OSError:
            return []

    def record(self):
        with open(os.path.join(self.store, ".told.json")) as f:
            return json.load(f)


if __name__ == "__main__":
    w = World(os.path.abspath(sys.argv[1]))
    print(w.dir)
