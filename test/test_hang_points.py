"""SF-138: a pass stopped at any one of its outside calls, then run again, ends as if nothing had happened: nothing done twice,
nothing lost, no silence read as "none" or "gone".

Not picked cases: each scenario is run once healthy, its hc calls are counted, and then it is run again once for every call and
every way that call can fail (WAYS), each time in a scratch store against a stand-in core (hang_world.py) and followed by healthy
rounds. What was typed, started and ended, and the task lists themselves, must come out the same.
"""
import home_guard  # noqa: F401  (first: every test on a throwaway home, never the real one)
import argparse
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import time
import traceback
import unittest
from unittest import mock

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "mods", "tasks", "bin"))
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

import herdr_task.cli  # noqa: F401  (every module, so that the child can move their paths)
import herdr_task.autopilot  # noqa: F401
import herdr_task.home  # noqa: F401
import herdr_task.base as base
import herdr_task.settings as settings
import herdr_task.store as store
from hang_world import World, WRITES

#: How a call can fail -> the calls it is tried at (None: every one).
WAYS = {"frozen": None, "restarted": WRITES, "frozen and killed": WRITES, "draft": {"send"}, "draft, then frozen": {"send"}, "killed before": WRITES,
        "killed after": None, "busy": {"list"}, "half a worktree": {"worktree"}, "half a worktree, killed": {"worktree"}}
FAR_WAYS = {**WAYS, "link broke, done": {"far exec"}, "link broke, lost": {"far exec"}, "link broke, done, then down": {"far exec"},
            "link broke, lost, then down": {"far exec"}, "no answer, done": {"far exec"}, "too old": {"far exec"},
            "link down": {"far exec", "far get", "far label"}}
LONGER = ("draft, then frozen", "link down", "link broke", "no answer")  # their cause lasts into the next rounds: two more to get over it
OWN = {"list", "worktree"}  # no hc calls: stopped at only in their own ways
# What the person ran and may run again, when it isn't cut short but fails (in the queue: test_a_queued_start_that_fails).
COMMAND_WAYS = {**WAYS, "refused": {"run", "worktree"}}
AFTER = 3        # healthy rounds after the last one of the scenario
T0 = 1800000000  # the stand-in clock's start (s)


def modules():
    return [m for n, m in list(sys.modules.items()) if n.startswith("herdr_task") and m]


class Case:
    """One run of a scenario: a scratch store, a repo and a world of its own."""

    def __init__(self, tmp, repo):
        self.tmp, self.folder = tmp, os.path.join(tmp, "app")
        shutil.copytree(repo, self.folder)
        self.tasks = os.path.join(tmp, "tasks")
        os.makedirs(self.tasks)
        self.settings = os.path.join(tmp, "settings.json")
        self.world = World(os.path.join(tmp, "world.json"))
        self.errors = []

    def other_machine(self):
        """vm: its own store, core and clock, and a herdr-task that takes what this machine hands over."""
        self.vm_tasks = os.path.join(self.tmp, "vm", "tasks")
        os.makedirs(self.vm_tasks)
        self.vm = self.world.there = World(os.path.join(self.tmp, "vm", "world.json"))
        self.vm.change(core="corevm", machines=[{"name": "laptop", "id": "corea"}])
        self.world.receive = self.receive
        return self.vm

    def receive(self, ask):
        """herdr-task _take on vm, in a process of its own: (exit code, output)."""
        r, w = os.pipe()
        sys.stdout.flush()
        pid = os.fork()
        if pid == 0:
            code = 1
            try:
                os.close(r)
                os.dup2(w, 1)
                sys.stdout = open(1, "w", closefd=False)
                base._hung.clear()
                self.move_in(self.vm.load()["clock"], self.vm_tasks, self.vm)
                sys.argv = ["herdr-task", "_take", json.dumps(ask)]
                code = herdr_task.cli.main() or 0
                sys.modules["herdr_task.sent"].done()
                sys.stdout.flush()
            except BaseException:
                traceback.print_exc()
            finally:
                os._exit(code)
        os.close(w)
        with os.fdopen(r) as f:
            out = f.read()
        return os.waitpid(pid, 0)[1] >> 8, out

    def write(self, name, value):
        with open(name if os.path.isabs(name) else os.path.join(self.tasks, name), "w") as f:
            json.dump(value, f)

    def list(self, tasks, **more):
        slug = store.slug_of(self.folder)
        self.write(slug + ".json", {"version": 1, "folder": self.folder, "kind": "repo", "name": "app", "slug": slug, "prefix": "APP",
                                    "project_id": "x", "next": 1 + max([t["id"] for t in tasks], default=0), "tasks": tasks, **more})
        return slug

    def data(self, name=None):
        with open(os.path.join(self.tasks, name or store.slug_of(self.folder) + ".json")) as f:
            return json.load(f)

    def child(self, step, patch):
        """step() in a process of its own, as each tick is one; killed there, it is just gone."""
        for world in self.worlds():
            d = world.load()
            world.change(round=d["round"] + 1, clock=d["clock"] + 60)
            if d.get("draft") and d["clock"] * 1000 > int(d["terminals"][d["draft"]]["labels"]["herdr.typing"]):
                d = world.load()  # its person finished it, a round later
                d["terminals"][d["draft"]]["labels"].pop("herdr.typing")
                world.save({**d, "draft": None})
        d = self.world.load()
        sys.stdout.flush()
        pid = os.fork()
        if pid == 0:
            code = 1
            try:
                self.move_in(d["clock"], self.tasks, self.world)
                patch()
                out = open(os.path.join(self.tmp, "out"), "a")
                os.dup2(out.fileno(), 1)
                os.dup2(out.fileno(), 2)
                try:
                    step(self)
                    code = 0
                    # what a pass typed is saved by now: a note of it that is still there would swallow the same words said again
                    sent = sys.modules.get("herdr_task.sent")
                    left = [x["text"][:80] for x in (sent.open_sends() if sent else []) if x["state"] == "went" and x["pid"] == os.getpid()]
                    if left and step in (tick, scheduler):
                        print('"notes_error":', left)
                except base.Fail as e:
                    print("Fail:", e)
                    code = 3
                except BaseException:
                    traceback.print_exc()
                    code = 4
                if "herdr_task.sent" in sys.modules:
                    sys.modules["herdr_task.sent"].done()  # as at its exit
                sys.stdout.flush()
            finally:
                os._exit(code)
        code = os.waitpid(pid, 0)[1] >> 8
        if code == 4:
            self.errors.append("\n".join(x for x in self.said().split("\n") if x.startswith("  File") or x[:1].strip())[-1200:])
        d = self.world.load()
        healthy = all(w.load()["stop"] is None for w in self.worlds())
        broken = re.search(r'"\w+_error": .*', self.said())
        if broken and healthy:
            self.errors.append(broken.group(0)[:3000])
        if d.get("busy"):
            self.world.change(busy=False)
        for world in reversed(self.worlds()):  # what waited in this one may need that one awake
            d = world.load()
            if d["frozen"]:
                world.wake(restarted=(d["stop"] or {}).get("how") == "restarted")
        return code

    def worlds(self):
        return [w for w in (self.world, self.world.there) if w]

    def said(self):
        try:
            with open(os.path.join(self.tmp, "out")) as f:
                return f.read()
        except OSError:
            return ""

    def move_in(self, clock, here, world):
        """This process works on this store, clock and core."""
        was = base.STORE.rstrip("/")
        for m in modules():
            for k, v in list(vars(m).items()):
                if isinstance(v, str) and k.isupper():
                    if v == settings.SETTINGS_WAS:
                        setattr(m, k, self.settings)
                    elif v == was or v.startswith(was + "/"):
                        setattr(m, k, here + v[len(was):])
        os.environ.update(HERDR_TASK_STORE=here, HERDR_TASK_SETTINGS=self.settings, HC_TERMINAL_ID="")
        time.time = lambda: clock
        import herdr_task.activity
        herdr_task.activity.awake = lambda: clock  # the stand-in machine never sleeps: its awake clock moves with it
        time.sleep = lambda s: None
        sent = sys.modules.get("herdr_task.sent")
        if sent:
            sent.ME, sent.NOTE_AFTER = str(os.getpid()), 1
        subprocess.Popen = world.popen(subprocess.Popen)
        take_lock = store.Store.take_lock

        def take(s):
            if not s.best_effort and s.wait != store.LONG_WAIT and world.busy():
                s.lock.close()
                s.lock = None
                raise store.Busy("The task list is busy.")
            take_lock(s)
        store.Store.take_lock = take
        base.not_real = lambda: None
        base.kill_tree = lambda pid: None

    def outcome(self):
        d = self.world.load()
        lists = {}
        for n in sorted(os.listdir(self.tasks)):
            if n.endswith(".json") and not n.startswith("."):
                lists["app"] = plain(self.whole(n), self.tmp)
        # line by line: whether two lines went in one message or two is no difference
        sends = d["sends"] + [["vm/" + to, text] for to, text in (self.vm.load()["sends"] if self.world.there else [])]
        typed = sorted([to, line] for to, text in sends for line in re.sub(r"\w{3} \d\d:\d\d", "DAY", text).split("\n") if line)
        return {"typed": plain(typed, self.tmp), "started": plain(sorted((r for r in d["runs"] if r[0]), key=str), self.tmp),  # not the scheduler
                "ended": sorted(d["kills"]),
                "labels": {a: {k: plain(v, self.tmp) for k, v in t["labels"].items() if k != "herdr.start"}
                           for a, t in d["terminals"].items() if t["labels"]}, "lists": lists, "worktrees": self.worktrees(),
                "still to be handed over": [x["text"] for x in self.notes() if x["state"] == "out"]}

    def whole(self, n):
        """A list with its archived tasks (SF-172), whichever of its two files each is in."""
        d = self.data(n)
        if d.get("archive"):
            d["tasks"] = sorted(d["tasks"] + self.data(n + ".archive")["tasks"], key=lambda t: t["id"])
            del d["archive"]
        return d

    def notes(self):
        try:
            return self.data(".unsure.json")
        except OSError:
            return []

    def worktrees(self):
        """The repo's branches and worktrees, and what each lacks of its commit."""
        git = lambda at, *a: subprocess.run(["git", "-C", at, *a], stdout=subprocess.PIPE, universal_newlines=True).stdout
        paths = [x[9:] for x in git(self.folder, "worktree", "list", "--porcelain").split("\n") if x.startswith("worktree ")]
        return plain({"branches": git(self.folder, "branch", "--format=%(refname:short)").split(),
                      "worktrees": {os.path.basename(p): git(p, "status", "--short", "--untracked-files=no") for p in paths}}, self.tmp)


# What may differ after a stop: words on why a run waited, that it did, and when a round last looked at something.
MAY_DIFFER = re.compile(r"/lists/app/(automations/\d+/runs/\d+/queued|tasks/\d+/(queued_from|gh_checked|pr_looked|alive)):")


def plain(v, tmp, key=None):
    """v without what may differ between two good runs: times, and this case's own folder."""
    if isinstance(v, dict):
        return {k: plain(x, tmp, k) for k, x in v.items()}
    if isinstance(v, list):
        return [plain(x, tmp) for x in v]
    if isinstance(v, (int, float)) and not isinstance(v, bool) and v > 10 ** 9:
        return "T"
    if isinstance(v, str):
        return re.sub(r"\b1[6-9]\d{11}\b|\b[0-9a-f]{40}\b", "T", v.replace(tmp, "TMP").replace(store.slug_of(tmp + "/app"), "app"))
    return v


def differences(a, b, path=""):
    if isinstance(a, dict) and isinstance(b, dict):
        out = []
        for k in sorted(set(a) | set(b), key=str):
            if k not in a or k not in b:
                out.append(f"{path}/{k}: {'only healthy' if k in a else 'only after the stop'}: {str(a.get(k, b.get(k)))[:200]}")
            else:
                out += differences(a[k], b[k], f"{path}/{k}")
        return out
    if a != b and isinstance(a, list) and isinstance(b, list) and path.count("/") <= 1:
        gone, extra = list(a), []
        for x in b:
            gone.remove(x) if x in gone else extra.append(x)
        return ([f"{path}: lost {str(x)[:200]}" for x in gone] + [f"{path}: twice or new {str(x)[:200]}" for x in extra])
    if isinstance(a, list) and isinstance(b, list) and len(a) == len(b):
        return [d for i, (x, y) in enumerate(zip(a, b)) for d in differences(x, y, f"{path}/{i}")]
    return [] if a == b else [f"{path}: healthy {str(a)[:200]}, after the stop {str(b)[:200]}"]


def side_by_side(look, points, hands=6):
    """[look(p) for p in points], shared among a few processes (each point is its own scratch store and world)."""
    out = [None] * len(points)
    pipes = []
    for h in range(hands):
        r, w = os.pipe()
        pid = os.fork()
        if pid == 0:
            code = 1
            try:
                os.close(r)
                got = {i: look(points[i]) for i in range(h, len(points), hands)}
                with os.fdopen(w, "w") as f:
                    json.dump(got, f)
                code = 0
            except BaseException:
                traceback.print_exc()
            finally:
                os._exit(code)
        os.close(w)
        pipes.append((pid, r))
    for pid, r in pipes:
        with os.fdopen(r) as f:
            got = json.loads(f.read() or "null")
        os.waitpid(pid, 0)
        if got is None:
            raise AssertionError("a helper process broke: see above")
        for i, v in got.items():
            out[int(i)] = v
    return out


def quiet():
    """What a pass looks at beside its tasks: this Mac's load and memory, its browsers, the planner's server."""
    import herdr_task.automations as automations
    import herdr_task.queues as queues
    import herdr_task.tick as tick
    for m in (tick, automations):
        m.memory_guard = m.planner_pass = lambda *a, **k: None
    tick.browser_pass = lambda *a, **k: None
    tick.machine_hold = queues.machine_hold = lambda: None
    import herdr_task.overload as overload
    overload.measure = lambda: (0.0, 8)
    import herdr_task.assistant_settings as assistant_settings
    import herdr_task.reactions as reactions
    assistant_settings.settings_pass = reactions.reactions_pass = lambda *a: None  # their own test: test_settings_and_…
    automations.machines_pass = automations.backup_pass = automations.cli_check_pass = lambda *a, **k: None


def tick(case, **more):
    from herdr_task.tick import cmd_tick
    cmd_tick(argparse.Namespace(folder=None, json=True, **more))


def scheduler(case):
    from herdr_task.automations import one_pass
    one_pass({"started": [], "done": [], "attention": [], "fired": []})


def command(*argv):
    def step(case):
        from herdr_task.cli import main
        sys.argv = ["herdr-task", *argv, "--folder", case.folder]
        try:
            code = main()
        except SystemExit as e:
            code = e.code
        if code:
            raise base.Fail(f"exit {code}")
    return step


def task(id, state, **more):
    return {"id": id, "title": f"Task {id}", "prompt": f"Do {id}.", "mode": "here", "state": state, "created_at": T0 * 1000,
            "agents": [], **more}


def agent(address, **more):
    return {"address": address, "agent": "claude", "argv": ["claude"], "at": T0 * 1000 - 600000, **more}


def worker(case, address, id, status="working", **more):
    slug = store.slug_of(case.folder)
    case.world.add(address, {"herdr.task": f"{slug}#{id}", "herdr.task.space": "sp1", "herdr.agent": "claude"}, status, **more)


def told(case, slug, status="ready"):
    """Its Assistant knows of task 1 as it is: what a pass says next is news, whichever pass looks first."""
    case.write(".news.json", {"seen": {slug: {"_init": True, "1": {"status": status, "stall": None}}}})


def assistant(case, address="t9", space="sp1", **labels):
    case.world.add(address, {"herdr.role": "coordinator", "herdr.space": space, "herdr.tab": f"tab-{space}", **labels}, "idle")


class Base(unittest.TestCase):
    maxDiff = None

    @classmethod
    def setUpClass(cls):
        settings.SETTINGS_WAS = settings.SETTINGS
        # nothing of this Mac's own programs is asked (the agents' CLIs, herdr-app)
        path = mock.patch.dict(os.environ, PATH="/usr/bin:/bin")
        path.start()
        cls.addClassCleanup(path.stop)
        cls.top = os.path.realpath(tempfile.mkdtemp())
        cls.addClassCleanup(shutil.rmtree, cls.top, True)
        cls.repo = os.path.join(cls.top, "repo")
        git = ["git", "-c", "user.name=T", "-c", "user.email=t@example.com", "-c", "init.defaultBranch=main"]
        subprocess.run([*git, "init", "-q", cls.repo], check=True)
        with open(os.path.join(cls.repo, "a.txt"), "w") as f:
            f.write("a\n")
        subprocess.run([*git, "-C", cls.repo, "add", "."], check=True)
        subprocess.run([*git, "-C", cls.repo, "commit", "-q", "-m", "base"], check=True)
        subprocess.run(["git", "-C", cls.repo, "config", "shepherdr.id", "x"], check=True)

    def case(self, setup):
        c = Case(tempfile.mkdtemp(dir=self.top), self.repo)
        c.write(c.settings, {})
        setup(c)
        return c

    after = staticmethod(tick)  # the healthy rounds that follow

    def play(self, setup, rounds, patch, stop=None):
        """The scenario, stopped at `stop`: (outcome, the case)."""
        c = self.case(setup)
        (c.vm if (stop or {}).get("there") else c.world).change(stop=stop)
        for step in rounds:
            if isinstance(step, Again):
                if c.child(step.step, patch):
                    c.child(tick, patch)
                    if not step.there(c):
                        c.child(step.step, patch)
            else:
                c.child(step, patch)
        for _ in range(AFTER + (2 if (stop or {}).get("how", "").startswith(LONGER) else 0)):
            c.child(self.after, patch)
        return c.outcome(), c

    def every_point(self, setup, rounds, patch=quiet, ways=WAYS, allow=lambda how, verb, diff: False):
        """The scenario stopped at each call in each way. Fails with every point that ends otherwise than a healthy run."""
        healthy, c = self.play(setup, rounds, patch)
        self.assertEqual(c.errors, [], "the healthy run itself")
        self.assertTrue(self.worth(healthy), c.said())
        points, seen = [], set()
        calls = [(n, there, *call) for there, w in enumerate(c.worlds()) for n, call in enumerate(w.load()["calls"], 1)]
        for how, verbs in ways.items():
            for n, there, verb, (place, disk) in calls:
                if verb not in verbs if verbs is not None else verb in OWN:
                    continue
                # a killed pass leaves only the disk; a call that hangs is handled where it was made
                same = (how, there, verb, disk) if how == "killed after" and verb not in WRITES else (how, there, verb, place, disk)
                if verb in WRITES or same not in seen:
                    points.append((how, n, verb, there))
                seen.add(same)

        if not os.environ.get("HANG_POINTS"):  # all of them take 7 minutes: every write, and of the reads each fourth
            reads = [p for p in points if p[2] not in WRITES | OWN]
            points = [p for p in points if p[2] in WRITES | OWN] + reads[::4]

        def look(point):
            how, n, verb, there = point
            got, one = self.play(setup, rounds, patch, {"at": n, "how": how, "there": there})
            shutil.rmtree(one.tmp, True)
            return [d for d in differences(healthy, got) if not MAY_DIFFER.match(d) and not allow(how, verb, d)] + one.errors

        bad = {}  # what went wrong -> the points where it did
        for point, wrong in zip(points, side_by_side(look, points)):
            if wrong:
                bad.setdefault("\n    ".join(wrong), []).append("{0} at call {1} ({2}){3}".format(*point[:3], " there" if point[3] else ""))
        if os.environ.get("HANG_POINTS"):
            print(f"{self.id()}: {len(points)} points, {sum(map(len, bad.values()))} bad", file=sys.stderr)
        if bad:
            self.fail(f"{sum(map(len, bad.values()))} of {len(points)} points end otherwise than a healthy run:\n" + "\n".join(
                f"{', '.join(at[:6])}{f' and {len(at) - 6} more' if len(at) > 6 else ''}:\n    {wrong}" for wrong, at in bad.items()))

    def worth(self, outcome):
        return outcome["typed"] or outcome["started"] or outcome["ended"]


def killed_mid_send(how, verb, diff):
    """The one gap left: a pass killed (SIGKILL) in the instant between hc's answer to a send and the note of it. The line is
    typed again then, rather than lost."""
    return how == "killed after" and verb == "send" and diff.startswith("/typed: twice")


class Scheduler(Base):
    after = staticmethod(scheduler)

    def test_an_automation(self):
        from herdr_task.automations import parse_every

        def setup(c):
            assistant(c)
            c.list([], automations=[{"id": 1, "title": "Nightly", "prompt": "Look.", "space": "sp1", "every": parse_every("every 60 minutes"),
                                     "next_run": 1, "mode": "here", "enabled": True, "created_at": 1, "agent": "claude"}])
        self.every_point(setup, [scheduler])

    def test_an_event_is_heard_once_though_killed_before_that_was_noted(self):
        """Killed between the two files: the list with the new run is saved, .seen.json is not yet."""
        import herdr_task.automations as automations
        c = self.case(lambda c: (assistant(c), worker(c, "t1", 1, "idle"), c.list(
            [task(1, "running", space="sp1", started=T0 * 1000, agents=[agent("t1")])],
            automations=[{"id": 1, "title": "Look", "prompt": "Look.", "space": "sp1", "on": ["ready"], "mode": "here", "enabled": True,
                          "created_at": 1, "agent": "claude"}])))
        self.assertEqual(c.child(scheduler, quiet), 0)
        d = c.data()
        d["tasks"][0].update(state="ready", ready_at=T0 * 1000, ready_turns={"t1": 3})
        c.write(store.slug_of(c.folder) + ".json", d)

        def killed():
            quiet()
            automations.keep_seen = lambda seen: os._exit(9)
        self.assertEqual(c.child(scheduler, killed), 9)
        self.assertEqual(len(c.data()["tasks"]), 2)
        for _ in range(3):
            self.assertEqual(c.child(scheduler, quiet), 0)
        self.assertEqual(len(c.data()["tasks"]), 2)
        self.assertEqual(len(c.world.load()["runs"]), 1)

    def test_the_home_assistant_hears_of_its_machine(self):
        def setup(c):
            assistant(c)
            c.list([])
            c.write(".home.json", {"machines": {}, "outbox": [
                {"to": "home:local", "line": f'<herdr-health event="{x}">{x} is high</herdr-health>', "at": T0 * 1000} for x in ("load", "disk")]})

        def patch():
            quiet()
            import herdr_task.home as home
            home.main_here = lambda: True
            home.home_on = lambda *a: True
            home.local_report = lambda *a: {"assistant": "t9"}
        self.every_point(setup, [scheduler], patch, allow=killed_mid_send)

    def test_a_wake_after_the_scheduler_came_back_as_a_new_version(self):
        """os.execv: the same pid, another process, and nothing that runs at an exit."""
        def setup(c):
            assistant(c)
            c.list([])
            c.write(c.settings, {"everywhere": {"experiments": ["autopilot"]}})
            c.write(".autopilot.json", {"spaces": {"sp1": {"on": True, "name": "sp1", "folder": c.folder, "next_run": 1}}})
        c = self.case(setup)

        def again(case):
            scheduler(case)
            os._exit(0)
        for n in range(2):
            c.child(again, quiet)
            d = c.world.load()
            d["terminals"]["t9"]["turn"] += 1  # it did what it was woken for
            c.world.save(d)
            c.child(again, quiet)
            a = c.data(".autopilot.json")
            a["spaces"]["sp1"].update(next_run=1)
            a["spaces"]["sp1"].pop("inflight", None)
            c.write(".autopilot.json", a)
        self.assertEqual(len(c.world.load()["sends"]), 2, c.said())

    def test_autopilot(self):
        def setup(c):
            assistant(c)
            assistant(c, "t8", "sp2")
            c.list([])
            c.write(c.settings, {"everywhere": {"experiments": ["autopilot"]}})
            c.write(".autopilot.json", {"spaces": {sp: {"on": True, "name": sp, "folder": c.folder, "next_run": 1} for sp in ("sp1", "sp2")}})
        self.every_point(setup, [scheduler], allow=killed_mid_send)


class Commands(Base):
    """What the person or an Assistant ran: when it failed they run it again; once is enough all the same."""

    def again(self, *argv, **more):
        return Again(command(*argv), **more)

    def every_point(self, *a, ways=COMMAND_WAYS, **k):
        super().every_point(*a, ways=ways, **k)

    def test_start(self):
        def setup(c):
            assistant(c)
            c.list([task(1, "todo")])
        self.every_point(setup, [self.again("start", "1", "--space", "sp1", "--now")])

    def test_resume(self):
        def setup(c):
            assistant(c)
            worker(c, "t1", 1, "idle", foreground={"name": "zsh", "pid": 7}, agent=None)
            c.list([task(1, "running", space="sp1", started=T0 * 1000, agents=[agent("t1")])])
        self.every_point(setup, [self.again("resume", "1", "--space", "sp1")])

    def test_resume_a_ready_task(self):
        def setup(c):
            assistant(c)
            told(c, c.list([task(1, "ready", space="sp1", started=T0 * 1000, ready_at=T0 * 1000, ready_turns={"t1": 3}, agents=[agent("t1")])]))
        self.every_point(setup, [self.again("resume", "1", "--space", "sp1")], allow=killed_mid_send)

    def test_resume_a_done_task(self):
        def setup(c):
            assistant(c)
            told(c, c.list([task(1, "done", space="sp1", started=T0 * 1000, done_at=T0 * 1000, ended_at=T0 * 1000 + 1, archived=T0 * 1000,
                                 agents=[agent("t1", log_looked=T0 * 1000)])]), "done")
        self.every_point(setup, [self.again("resume", "1", "--space", "sp1")])

    def test_switch(self):
        def setup(c):
            assistant(c)
            worker(c, "t1", 1)
            c.list([task(1, "running", space="sp1", started=T0 * 1000, agents=[agent("t1")])])
        self.every_point(setup, [self.again("switch", "1", "--space", "sp1", there=lambda c: len(c.data()["tasks"][0]["agents"]) == 2)])

    def test_reply(self):
        def setup(c):
            assistant(c)
            worker(c, "t1", 1, "idle")
            c.list([task(1, "running", space="sp1", started=T0 * 1000, agents=[agent("t1")], ask={"text": "Which?", "to": "person", "at": 1})])
        self.every_point(setup, [self.again("reply", "1", "Blue")], allow=killed_mid_send)

    def test_review_more(self):
        def setup(c):
            assistant(c)
            worker(c, "t1", 1, "idle")
            c.list([task(1, "running", space="sp1", started=T0 * 1000, agents=[agent("t1")], set={"review": "on", "review_rounds": 1}, reviews=[{"result": "report", "text": "x", "at": 1, "commit": "x"}])])
        self.every_point(setup, [self.again("review-more", "1")], allow=killed_mid_send)

    def test_accept_merged_by_its_agent(self):
        def setup(c):
            assistant(c)
            worker(c, "t1", 1, "idle")
            wt = diverged(c)
            told(c, c.list([task(1, "ready", mode="worktree", space="sp1", started=T0 * 1000, ready_at=T0 * 1000, agents=[agent("t1")],
                                 ready_turns={"t1": 3}, **wt)]))
        self.every_point(setup, [tick, self.again("accept", "1")], allow=killed_mid_send)

    def test_accept_merged_by_a_new_agent(self):
        """Its own agent is gone: Accept starts one with the merge."""
        def setup(c):
            assistant(c)
            told(c, c.list([task(1, "ready", mode="worktree", space="sp1", started=T0 * 1000, ready_at=T0 * 1000, agents=[agent("t1")],
                                 ready_turns={"t1": 3}, **diverged(c))]))
        self.every_point(setup, [self.again("accept", "1", there=lambda c: c.data()["tasks"][0].get("merge_requested"))],
                         allow=killed_mid_send)

    def test_start_in_a_worktree(self):
        def setup(c):
            assistant(c)
            c.write(c.settings, {"everywhere": {"tasks": {"worktrees": True, "worktree_root": os.path.join(c.tmp, "wt")}}})
            c.list([task(1, "todo", mode="worktree")])
        self.every_point(setup, [self.again("start", "1", "--space", "sp1", "--now")])

    def test_start_in_a_worktree_with_a_setup_command(self):
        """The setup runs before the agent, whatever cut the first start short (tasks.setup: "Before the agent starts")."""
        def setup(c):
            assistant(c)
            c.write(c.settings, {"everywhere": {"tasks": {"worktrees": True, "worktree_root": os.path.join(c.tmp, "wt"), "setup": "make deps"}}})
            c.list([task(1, "todo", mode="worktree")])
        self.every_point(setup, [self.again("start", "1", "--space", "sp1", "--now")])
        self.assertEqual(self.play(setup, [self.again("start", "1", "--space", "sp1", "--now")], quiet)[0]["started"][0][2:], ["after its setup"])

    def test_fix(self):
        def setup(c):
            assistant(c)
            worker(c, "t1", 1, "idle")
            told(c, c.list([task(1, "ready", mode="worktree", space="sp1", started=T0 * 1000, ready_at=T0 * 1000, agents=[agent("t1")],
                                 ready_turns={"t1": 3}, **diverged(c))]))
        self.every_point(setup, [self.again("fix", "1")], allow=killed_mid_send)

    def test_review_findings(self):
        def setup(c):
            assistant(c)
            worker(c, "t1", 1, "idle")
            c.list([task(1, "running", space="sp1", started=T0 * 1000, agents=[agent("t1")], review={"round": 1, "of": 2, "reviewer": "t7"})])
        self.every_point(setup, [self.again("review", "1", "--changes", "Fix this.")], allow=killed_mid_send)

    def test_ready_merged_by_its_agent(self):
        """Settings merge it by themselves: ready asks its agent for it."""
        def setup(c):
            c.write(c.settings, {"everywhere": {"tasks": {"merge": "auto"}}})
            assistant(c)
            worker(c, "t1", 1, "idle")
            wt = diverged(c)
            c.list([task(1, "running", mode="worktree", space="sp1", started=T0 * 1000, agents=[agent("t1")], **wt)])
        self.every_point(setup, [self.again("ready", "1", "--summary", "It works")], allow=killed_mid_send)


class OtherMachine(Base):
    """SF-143: a line for vm/t3 is handed to vm's own herdr-task. Stopped at every call on both sides, it is typed there once."""

    def every_point(self, *a, ways=FAR_WAYS, **k):
        super().every_point(*a, ways=ways, **k)

    def vm(self, c, log=True, **labels):
        """An agent there, whose session log says what it was told, or, with no log, its screen."""
        vm = c.other_machine()
        path = os.path.join(c.tmp, "vm", "t3.jsonl")
        with open(path, "w") as f:
            f.write(json.dumps({"timestamp": "2020-01-01T00:00:00Z", "content": "long ago"}) + "\n")
        vm.add("t3", {**labels, **({"herdr.resume": json.dumps({"log": path})} if log else {})}, "working",
               **({"log": path} if log else {}))

    def worker(self, c):
        """Task 1's agent, there (hc ls shows this machine the terminals of the linked ones)."""
        self.vm(c, **{"herdr.task": store.slug_of(c.folder) + "#1", "herdr.task.space": "sp1", "herdr.agent": "claude"})

    def held(self, c):
        """What an older version held for that agent, and a line for one here."""
        c.write(".held.json", {"vm/t3": [{"text": f"Сделай вариант номер два, {how}", "how": how, "at": T0 * 1000} for how in ("send", "news")],
                               "t1": [{"text": "hello here", "how": "send", "at": T0 * 1000}]})

    def test_held_messages(self):
        for log in (True, False):
            def setup(c):
                self.vm(c, log)
                worker(c, "t1", 1)
                c.list([task(1, "running", space="sp1", started=T0 * 1000, agents=[agent("t1")])])
                self.held(c)
            with self.subTest(log=log):
                self.every_point(setup, [tick], allow=killed_mid_send)

    def test_a_hold_on_a_red_base_ends(self):
        """Its agent is there, its Assistant here."""
        def setup(c):
            self.worker(c)
            assistant(c)
            c.list([task(1, "running", space="sp1", started=T0 * 1000, agents=[agent("vm/t3")],
                         base="main", base_hold={"since": 1})],
                   systemic={"main": {"hold": {"repo": "o/r", "since": 1, "head": "a", "checks": ["Check"], "tasks": [1], "told": ["sp1"]}}})
            told(c, store.slug_of(c.folder))
        # (a link down as it looks for that agent: whether the task still has one is not this test's)
        self.every_point(setup, [tick], ways={**FAR_WAYS, "link down": {"far exec"}}, allow=killed_mid_send)

    def test_reply(self):
        def setup(c):
            self.worker(c)
            assistant(c)
            c.list([task(1, "running", space="sp1", started=T0 * 1000, agents=[agent("vm/t3")], ask={"text": "Which?", "to": "person", "at": 1})])
        self.every_point(setup, [Again(command("reply", "1", "Blue"))], ways={**FAR_WAYS, "refused": COMMAND_WAYS["refused"], "link down": {"far exec"}}, allow=killed_mid_send)

    def test_review_more(self):
        def setup(c):
            self.worker(c)
            assistant(c)
            c.list([task(1, "running", space="sp1", started=T0 * 1000, agents=[agent("vm/t3")], set={"review": "on", "review_rounds": 1},
                         reviews=[{"result": "report", "text": "x", "at": 1, "commit": "x"}])])
        self.every_point(setup, [Again(command("review-more", "1"))], ways={**FAR_WAYS, "refused": COMMAND_WAYS["refused"], "link down": {"far exec"}}, allow=killed_mid_send)


class HalfMade(Base):
    """What someone did in a worktree whose start came to nothing is never thrown away."""

    START = staticmethod(command("start", "1", "--space", "sp1", "--now"))

    def one(self):
        def setup(c):
            assistant(c)
            c.write(c.settings, {"everywhere": {"tasks": {"worktrees": True, "worktree_root": os.path.join(c.tmp, "wt")}}})
            c.list([task(1, "todo", mode="worktree")])
        return self.case(setup)

    def git(self, at, *a):
        return subprocess.run(["git", "-C", at, "-c", "user.name=T", "-c", "user.email=t@example.com", *a], check=True,
                              stdout=subprocess.PIPE, universal_newlines=True).stdout.strip()

    def made(self, c):
        return [x[9:] for x in self.git(c.folder, "worktree", "list", "--porcelain").split("\n") if x.startswith("worktree ")][1:]

    def works_in(self, path):
        with open(os.path.join(path, "mine.txt"), "w") as f:
            f.write("mine\n")

    def test_a_failed_hook(self):
        c = self.one()
        hook = os.path.join(c.folder, ".git", "hooks", "post-checkout")
        os.makedirs(os.path.dirname(hook), exist_ok=True)
        with open(hook, "w") as f:
            f.write("#!/bin/sh\nexit 1\n")
        os.chmod(hook, 0o755)
        self.assertEqual(c.child(self.START, quiet), 3)
        t = c.data()["tasks"][0]
        self.assertEqual((t["state"], t.get("making")), ("todo", None))
        path, = self.made(c)
        self.works_in(path)
        self.git(path, "add", ".")
        self.git(path, "commit", "-q", "-m", "mine")
        self.assertEqual(c.child(self.START, quiet), 0)
        self.assertTrue(os.path.exists(os.path.join(c.data()["tasks"][0]["worktree"], "mine.txt")))

    def stopped(self, commit):
        c = self.one()
        c.world.change(stop={"at": self.at(), "how": "half a worktree, killed"})
        c.child(self.START, quiet)
        self.assertTrue(c.data()["tasks"][0]["making"])
        path, = self.made(c)
        self.works_in(path)
        if commit:
            self.git(path, "add", "mine.txt")
            self.git(path, "commit", "-q", "-m", "mine")
        self.assertEqual(c.child(self.START, quiet), 0)
        wt = c.data()["tasks"][0]["worktree"]
        self.assertTrue(os.path.exists(os.path.join(wt, "a.txt")), "a whole worktree")
        self.assertEqual(wt, path)
        return c, wt

    def at(self):
        """The call that makes the worktree."""
        c = self.one()
        c.child(self.START, quiet)
        return 1 + [v for v, _ in c.world.load()["calls"]].index("worktree")

    def test_files_in_a_half_made_worktree_are_moved_aside(self):
        _, wt = self.stopped(commit=False)
        self.assertFalse(os.path.exists(os.path.join(wt, "mine.txt")))
        with open(os.path.join(wt + ".unfinished", "mine.txt")) as f:
            self.assertEqual(f.read(), "mine\n")

    def test_an_ignored_file_in_a_half_made_worktree_is_moved_aside_too(self):
        c, at = self.one(), self.at()
        with open(os.path.join(c.folder, ".git", "info", "exclude"), "a") as f:
            f.write(".env\n")
        c.world.change(stop={"at": at, "how": "half a worktree, killed"})
        c.child(self.START, quiet)
        path, = self.made(c)
        with open(os.path.join(path, ".env"), "w") as f:
            f.write("X=1\n")
        self.assertEqual(c.child(self.START, quiet), 0)
        self.assertTrue(os.path.exists(os.path.join(path + ".unfinished", ".env")))

    def test_what_a_hook_installed_is_not_someones_work(self):
        """A post-checkout hook cut short leaves a whole ignored folder (node_modules): no copy of it is kept each time."""
        c, at = self.one(), self.at()
        with open(os.path.join(c.folder, ".git", "info", "exclude"), "a") as f:
            f.write("node_modules/\n")
        c.world.change(stop={"at": at, "how": "half a worktree, killed"})
        c.child(self.START, quiet)
        path, = self.made(c)
        os.makedirs(os.path.join(path, "node_modules", "x"))
        with open(os.path.join(path, "node_modules", "x", "index.js"), "w") as f:
            f.write("1\n")
        self.assertEqual(c.child(self.START, quiet), 0)
        self.assertFalse(os.path.exists(path + ".unfinished"))

    def test_commits_in_a_half_made_worktree_stay_on_its_branch(self):
        c, wt = self.stopped(commit=True)
        self.assertTrue(os.path.exists(os.path.join(wt, "mine.txt")))
        self.assertEqual(c.data()["tasks"][0]["start"], self.git(c.folder, "rev-parse", "main"))

    def test_nothing_is_left_of_one_nobody_worked_in(self):
        c, at = self.one(), self.at()
        c.world.change(stop={"at": at, "how": "half a worktree, killed"})
        c.child(self.START, quiet)
        self.assertEqual(c.child(self.START, quiet), 0)
        wt = c.data()["tasks"][0]["worktree"]
        self.assertEqual(os.listdir(os.path.dirname(wt)), [os.path.basename(wt)])

    def test_after_the_last_try_it_can_be_started_again(self):
        c = self.one()
        c.child(lambda case: None, quiet)
        d = c.data()
        d["tasks"][0]["making"] = {"path": os.path.join(c.tmp, "wt", "x"), "branch": None, "tries": 3}
        c.write(store.slug_of(c.folder) + ".json", d)
        self.assertEqual(c.child(self.START, quiet), 3)
        self.assertRegex(c.said(), "wasn't finished in 3 tries")
        self.assertEqual(c.child(self.START, quiet), 0)


class Again:
    """A command run again, after a tick, when it failed and what it was for is still not there."""

    def __init__(self, step, there=lambda c: False):
        self.step, self.there = step, there


def diverged(c):
    """A task's worktree whose branch and base both moved: only its agent can merge it."""
    git = lambda at, *a: subprocess.run(["git", "-C", at, "-c", "user.name=T", "-c", "user.email=t@example.com", *a], check=True,
                                        stdout=subprocess.PIPE, universal_newlines=True).stdout.strip()
    wt, start = os.path.join(c.tmp, "wt"), git(c.folder, "rev-parse", "HEAD")
    git(c.folder, "worktree", "add", "-q", "-b", "work", wt)
    for at in (wt, c.folder):
        with open(os.path.join(at, "a.txt"), "w") as f:
            f.write(at)
        git(at, "commit", "-q", "-am", "change")
    return {"worktree": wt, "branch": "work", "base": "main", "start": start, "own": git(wt, "rev-parse", "HEAD")}


class Tick(Base):
    def test_news(self):
        """Every kind of line, for two Assistants."""
        def setup(c):
            assistant(c)
            assistant(c, "t8", "sp2")
            for n, at in ((1, "idle"), (2, "working"), (4, "working"), (5, "idle"), (6, "blocked")):
                worker(c, f"t{n}", n, at)
            on = lambda n, state="running", space="sp1", **more: task(n, state, space=space, started=T0 * 1000, agents=[agent(f"t{n}")], **more)
            slug = c.list([
                on(1, "ready", ready_at=1, summary="It works"),
                on(2, ask={"text": "Which colour?", "to": "assistant", "at": T0 * 1000}),
                on(3, "done", done_at=T0 * 1000, ended_at=(T0 + 1) * 1000, after_accept={"state": "failed", "code": 1, "command": "x"}),
                on(4, backup={"from": "claude", "to": "codex", "why": "Out of allowance", "state": "started", "at": 1}),
                on(5, "ready", "sp2", ready_at=1, summary="So does this"),
                on(6, space="sp2")])
            c.write(".news.json", {"seen": {slug: {"_init": True, **{str(n): {"status": "working", "stall": None} for n in range(1, 7)}}}})
        self.every_point(setup, [tick, tick], allow=killed_mid_send)

    def test_a_question_left_in_the_worktree(self):
        """What a sandboxed agent left is a file, gone once read."""
        def setup(c):
            from herdr_task import ask
            assistant(c)
            worker(c, "t1", 1)
            slug = c.list([task(1, "running", space="sp1", started=T0 * 1000, agents=[agent("t1")])])
            c.write(".news.json", {"seen": {slug: {"_init": True, "1": {"status": "working", "stall": None}}}})
            ask.leave(task(1, "running"), c.folder, "ask", {"text": "Which colour?", "to": "assistant", "at": T0 * 1000})
        self.every_point(setup, [tick, tick], allow=killed_mid_send)

    def test_news_of_main_and_a_pull_request(self):
        def setup(c):
            assistant(c)
            worker(c, "t1", 1, "idle")
            at = T0 * 1000
            c.list([task(1, "ready", mode="worktree", space="sp1", started=at, ready_at=at, agents=[agent("t1")], ready_turns={"t1": 3},
                         pr={"number": 7, "url": "https://x/7", "repo": "o/r", "checked": at + 10 ** 7, "news": {"text": "A review", "since": at, "at": at}},
                         gh_checked=at + 10 ** 7, **diverged(c))],
                   main_watch={"main": {"until": at + 10 ** 7, "checked": at + 10 ** 7, "repo": "o/r",
                                        "notice": {"space": "sp1", "text": "main is red", "at": at}}},
                   main_check={"main": {"space": "sp1", "notice": {"text": "the check failed", "at": at}}})
        self.every_point(setup, [tick], allow=killed_mid_send)

    def test_settings_and_reactions_changed(self):
        def setup(c):
            import herdr_task.assistant_settings as assistant_settings
            import herdr_task.reactions as reactions
            c.write(c.settings, {"everywhere": {"chat": {"reactions": True}}})
            rows = assistant_settings.rows("sp1", {"everywhere": {"chat": {"reactions": True}}})
            old = assistant_settings.digest([dict(r, value="other") for r in rows])
            assistant(c, **{assistant_settings.LABEL: old, reactions.LABEL: "off"})
            for n in (1, 2):
                worker(c, f"t{n}", n)
                d = c.world.load()
                d["terminals"][f"t{n}"]["labels"][reactions.LABEL] = "off"
                c.world.save(d)
            c.list([task(n, "running", space="sp1", started=T0 * 1000, agents=[agent(f"t{n}")]) for n in (1, 2)])
        import herdr_task.assistant_settings as assistant_settings
        import herdr_task.reactions as reactions
        passes = assistant_settings.settings_pass, reactions.reactions_pass

        def patch():
            quiet()
            assistant_settings.settings_pass, reactions.reactions_pass = passes
        self.every_point(setup, [tick], patch, allow=killed_mid_send)

    def test_a_hold_on_a_red_base_ends(self):
        """Its two Assistants hear which tasks go on: that list is nowhere else."""
        def setup(c):
            assistant(c)
            assistant(c, "t8", "sp2")
            told(c, store.slug_of(c.folder))
            tasks = [task(n, "running", space=f"sp{n}", started=T0 * 1000, base="main", base_hold={"since": 1}, agents=[agent(f"t{n}")]) for n in (1, 2)]
            for n in (1, 2):
                worker(c, f"t{n}", n)
            c.list(tasks, systemic={"main": {"hold": {"repo": "o/r", "since": 1, "head": "a", "checks": ["Check"], "tasks": [1, 2], "told": ["sp1", "sp2"]}}})
        self.every_point(setup, [tick], allow=killed_mid_send)

    def test_a_red_base_holds_tasks(self):
        """Its Assistants hear of it, one in each space."""
        def setup(c):
            for n in (1, 2):
                assistant(c, f"t{10 - n}", f"sp{n}")
                worker(c, f"t{n}", n)
            told(c, store.slug_of(c.folder))
            c.list([task(n, "running", space=f"sp{n}", started=T0 * 1000, base="main", base_hold={"since": 1}, agents=[agent(f"t{n}")]) for n in (1, 2)],
                   systemic={"main": {"hold": {"repo": "o/r", "since": T0 * 1000 - 10 * 60000, "head": "a", "checks": ["Check"], "red": "b" * 40,
                                               "tasks": [1, 2], "told": []}}})
        # who was told first is no difference
        self.every_point(setup, [tick], allow=lambda how, verb, diff: killed_mid_send(how, verb, diff) or "/hold/told/" in diff)

    def cut(self, text):
        """The agents' logs end on this provider error until they are told to go on."""
        def patch():
            quiet()
            import herdr_task.tick as tick
            tick.session_of = lambda pid: ("s", "log")
            tick.agent_log = lambda t, address: address
            tick.provider_cut = lambda log: None if any(a == log for a, _ in self.now_world().load()["sends"]) else {
                "id": "c1", "text": text, "code": None, "status": 529, "tries": 1, "at": T0 * 1000}
        return patch

    def now_world(self):
        return World(os.path.join(os.path.dirname(os.environ["HERDR_TASK_STORE"]), "world.json"))

    def test_a_turn_its_provider_cut_off(self):
        def setup(c):
            assistant(c)
            worker(c, "t1", 1, "idle")
            worker(c, "t2", 2, "idle")
            c.list([task(n, "running", space="sp1", started=T0 * 1000, agents=[agent(f"t{n}")]) for n in (1, 2)])
        self.every_point(setup, [tick, tick, tick], self.cut("API Error: Overloaded"), allow=killed_mid_send)

    def test_the_same_words_again_after_a_killed_tick(self):
        """The nudge went and was saved, and the tick was killed later (its 2 minutes). Cut off once more, the agent is told in the
        same words, and hears them."""
        c = self.case(lambda c: (worker(c, "t1", 1, "idle"),
                                 c.list([task(1, "running", space="sp1", started=T0 * 1000, agents=[agent("t1")])])))
        cuts = lambda: len(self.now_world().load()["sends"])

        def patch(killed=False):
            self.cut("")()
            import herdr_task.tick as tick
            tick.provider_cut = lambda log: {"id": f"c{cuts()}", "text": "API Error: Overloaded", "code": None, "status": 529, "tries": 1,
                                             "at": base.now()} if cuts() < 2 else None
            if killed:
                tick.archive_pass = lambda *a: os._exit(9) if cuts() else None
        for n in range(8):
            c.child(tick, lambda: patch(killed=n < 3))
        self.assertEqual([to for to, _ in c.world.load()["sends"]], ["t1", "t1"])

    def test_a_backup_takes_over(self):
        def setup(c):
            assistant(c)
            c.write(c.settings, {"everywhere": {"backup": {"agent": "codex", "argv": ["codex"]}}})
            for n in (1, 2):
                worker(c, f"t{n}", n, "idle")
            c.list([task(n, "running", space="sp1", started=T0 * 1000, agents=[agent(f"t{n}")]) for n in (1, 2)])

        def patch():
            self.cut("")()
            import herdr_task.takeover as takeover
            import herdr_task.tick as tick
            tick.provider_error = lambda *a: {"reason": "Out of allowance", "passing": False}
            real = tick.provider_cut
            tick.provider_cut = lambda log: real(log) if log in ("t1", "t2") else None
            takeover.chat_tail = lambda log, **k: ""
            takeover.here_state = lambda kind: "ready"
        self.every_point(setup, [tick, tick], patch, allow=killed_mid_send)

    def test_agents_back_as_a_shell(self):
        def setup(c):
            log = os.path.join(c.tmp, "log.jsonl")
            open(log, "w").close()
            for n in (1, 2):
                worker(c, f"t{n}", n, "idle", foreground={"name": "zsh", "pid": 7}, argv=["zsh"], shell=True, cwd=c.folder)
                d = c.world.load()
                d["terminals"][f"t{n}"].update(agent=None)
                d["terminals"][f"t{n}"]["labels"]["herdr.resume"] = json.dumps({
                    "kind": "claude", "session": f"s{n}", "log": log, "argv": ["claude"], "cwd": c.folder, "pid": 3, "working": True, "shell": False})
                c.world.save(d)
            c.list([task(n, "running", space="sp1", started=T0 * 1000, agents=[agent(f"t{n}")]) for n in (1, 2)])
        # its record says "typed here", or, the note of that lost, that the agent runs: both leave it alone
        self.every_point(setup, [tick], allow=lambda how, verb, diff: killed_mid_send(how, verb, diff) or (
            how != "frozen" and re.match(r"/labels/t\d/herdr.resume: ", diff)))

    def limit(self):
        quiet()
        import herdr_task.pause as pause
        import herdr_task.tick as tick
        until = (T0 + 270) * 1000  # time for a draft to go before it resets: a pause not said by then is rightly dropped
        pause.reading = lambda cli: (until, 95) if cli == "claude" and base.now() < until else None
        tick.near_limit = lambda: base.now() < until

    def test_the_usage_limit(self):
        """Two agents of one task and one of another, asked to stop, then told to go on."""
        def setup(c):
            worker(c, "t1", 1)
            worker(c, "t2", 1)
            worker(c, "t3", 2)
            c.list([task(1, "running", space="sp1", started=T0 * 1000, agents=[agent("t1"), agent("t2")]),
                    task(2, "running", space="sp1", started=T0 * 1000, agents=[agent("t3")])])
        self.every_point(setup, [tick] * 5, self.limit, allow=killed_mid_send)

    def test_held_messages(self):
        def setup(c):
            for n in (1, 2):
                worker(c, f"t{n}", n)
            c.list([task(n, "running", space="sp1", started=T0 * 1000, agents=[agent(f"t{n}")]) for n in (1, 2)])
            c.write(".held.json", {f"t{n}": [{"text": f"hello {n} by {how}", "how": how, "at": T0 * 1000} for how in ("news", "send")] for n in (1, 2)})
        self.every_point(setup, [tick], allow=killed_mid_send)

    def test_a_done_tasks_agents_end(self):
        def setup(c):
            for n in (1, 2):
                worker(c, f"t{n}", n, "idle")
            c.list([task(n, "done", space="sp1", started=T0 * 1000, done_at=1, agents=[agent(f"t{n}")]) for n in (1, 2)])
        self.every_point(setup, [tick])

    def test_queue(self):
        def setup(c):
            assistant(c)
            c.list([task(i, "queued", queued_at=i, queue={"space": "sp1", "argv": ["claude"]}) for i in (1, 2)])
        self.every_point(setup, [tick])

    def test_a_queued_start_that_fails(self):
        """No agent and no worktree to be had: the task leaves the queue and says so, once, and isn't tried again every tick."""
        for mode, verb in (("here", "run"), ("worktree", "run"), ("worktree", "worktree")):
            def setup(c):
                assistant(c)
                c.write(c.settings, {"everywhere": {"tasks": {"worktrees": True, "worktree_root": os.path.join(c.tmp, "wt")}}})
                c.list([task(1, "queued", mode=mode, queued_at=1, queue={"space": "sp1", "argv": ["claude"]})])
            with self.subTest(mode=mode, verb=verb):
                _, healthy = self.play(setup, [tick], quiet)
                at = 1 + [v for v, _ in healthy.world.load()["calls"]].index(verb)
                got, c = self.play(setup, [tick], quiet, {"at": at, "how": "refused"})
                t = c.data()["tasks"][0]
                self.assertEqual((t["state"], t.get("queue"), t["agents"], got["started"]), ("running", None, [], []))
                self.assertRegex(t["attention"], "Couldn't start: ")
                self.assertEqual([v for v, _ in c.world.load()["calls"]].count(verb), 1)

    def test_queue_in_worktrees(self):
        def setup(c):
            assistant(c)
            c.write(c.settings, {"everywhere": {"tasks": {"worktrees": True, "worktree_root": os.path.join(c.tmp, "wt")}}})
            c.list([task(1, "queued", mode="worktree", queued_at=1, queue={"space": "sp1", "argv": ["claude"]})])
        self.every_point(setup, [tick])


if __name__ == "__main__":
    unittest.main()
