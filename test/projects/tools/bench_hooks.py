#!/usr/bin/env python3
"""Benchmark of the hp hooks (HP-25). Stdlib only; not part of the unittest suite.

Everything runs in a throwaway HOME against the fake hc / herdr-app of test/projects/support/fakes, never against the
real configuration or a live Herdr. Prints markdown tables, and JSON with --json FILE.

  python3 test/projects/tools/bench_hooks.py --python /usr/bin/python3 --suite hooks --runs 50 --warmup 5
  python3 test/projects/tools/bench_hooks.py --python python3 --suite breakdown
  python3 test/projects/tools/bench_hooks.py --python python3 --suite sweep
  python3 test/projects/tools/bench_hooks.py --suite real-hc --runs 20       # needs the real hc (run with the sandbox off)

Never run it while a test suite runs: the numbers would be the load's.
"""
import argparse
import json
import os
import resource
import shutil
import statistics
import subprocess
import sys
import tempfile
import time

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.dirname(os.path.dirname(os.path.dirname(HERE)))      # the checkout
TOP = os.path.join(REPO, "test")                                   # `projects` is imported from here


def mod(repo, *parts):
    """A path inside the sidebar mod of the checkout `repo` (bin, lib, hooks)."""
    return os.path.join(repo, "mods", "projects-sidebar", *parts)


def tests(repo, *parts):
    """A path inside the tests of the checkout `repo`."""
    return os.path.join(repo, "test", "projects", *parts)

LEAD, MEMBER, COORD = "t1v", "t18h", "t21t"           # star.json: lead and member; tab-lead.json: the lead tab


def stats(values):
    v = sorted(values)
    p95 = v[min(len(v) - 1, int(round(0.95 * (len(v) - 1))))]
    return {"n": len(v), "min": v[0], "median": statistics.median(v), "p95": p95, "max": v[-1], "mean": statistics.mean(v)}


def md_table(headers, rows):
    out = ["| " + " | ".join(headers) + " |", "|" + "|".join("---" for _ in headers) + "|"]
    out += ["| " + " | ".join(str(c) for c in r) + " |" for r in rows]
    return "\n".join(out)


def fmt(x):
    return "%.1f" % x


class Box:
    """A throwaway HOME with one projects.json, and the environment a hook runs in."""

    def __init__(self, repo, python, project="star", projects_text=None, scenario=None):
        self.repo, self.python = repo, python
        self.tmp = tempfile.mkdtemp(prefix="hp-bench-")
        self.home = os.path.join(self.tmp, "home")
        self.conf = os.path.join(self.home, ".config", "herdr-projects")
        self.data = os.path.join(self.home, ".local", "share", "herdr-projects")
        os.makedirs(self.conf)
        os.makedirs(self.data)
        if projects_text is None:
            with open(tests(repo, "fixtures", "projects", project + ".json"), encoding="utf-8") as f:
                projects_text = f.read()
        with open(os.path.join(self.conf, "projects.json"), "w", encoding="utf-8") as f:
            f.write(projects_text)
        self.scenario_path = os.path.join(self.tmp, "scenario.json")
        if scenario is not None:
            with open(self.scenario_path, "w", encoding="utf-8") as f:
                json.dump(scenario, f)
        self.calls_path = os.path.join(self.tmp, "calls.log")
        self.fakes = tests(repo, "support", "fakes")
        self.store = None
        helper = tests(repo, "support", "reachmap.py")
        if os.path.exists(helper):         # a tree whose hooks read the Assistants directory from the reach map (M5.3, WHO-22): the same list the fake herdr-task prints
            import importlib.util
            spec = importlib.util.spec_from_file_location("bench_reachmap", helper)
            reachmap = importlib.util.module_from_spec(spec)
            spec.loader.exec_module(reachmap)
            rows = (scenario or {}).get("data", {}).get("assistants")
            if rows is None:
                with open(tests(repo, "fixtures", "reference", "assistants.json"), encoding="utf-8") as f:
                    rows = json.load(f)
            self.store = os.path.join(self.tmp, "tasks-store")
            reachmap.write(self.store, rows)

    def close(self):
        shutil.rmtree(self.tmp, ignore_errors=True)

    def path_var(self):
        exe = self.python if os.path.isabs(self.python) else shutil.which(self.python)
        return os.path.dirname(os.path.realpath(exe)) + ":/usr/bin:/bin" if exe != "/usr/bin/python3" else "/usr/bin:/bin"

    def env(self, terminal=None, **extra):
        env = {"PATH": self.path_var(), "HOME": self.home, "HP_HOME": self.home, "HP_HC": os.path.join(self.fakes, "hc"),
               "HP_HERDR_APP": os.path.join(self.fakes, "herdr-app"),
               "HP_FAKE_CALLS": self.calls_path}
        if os.path.exists(self.scenario_path):
            env["HP_FAKE_SCENARIO"] = self.scenario_path
        if self.store:
            env["HERDR_TASK_STORE"] = self.store
        if terminal:
            env["HC_TERMINAL_ID"] = terminal
        env.update(extra)
        return env

    def wrapper(self, event):
        return ["sh", mod(self.repo, "hooks", "hp-hook.sh"), event]

    def direct(self, event):
        return [self.python, mod(self.repo, "bin", "hp"), "hook", event]

    def run(self, argv, stdin, env):
        """(wall ms, completed process, cpu ms of the process tree). CPU time is user+sys of the waited-for children: it does not
        grow with the load of the machine the way wall time does, so it is the number to compare between machines and states."""
        before = resource.getrusage(resource.RUSAGE_CHILDREN)
        t0 = time.perf_counter()
        done = subprocess.run(argv, input=stdin, env=env, capture_output=True, text=True, timeout=60)
        wall = (time.perf_counter() - t0) * 1000
        after = resource.getrusage(resource.RUSAGE_CHILDREN)
        return wall, done, ((after.ru_utime - before.ru_utime) + (after.ru_stime - before.ru_stime)) * 1000

    def drop_cache(self):
        shutil.rmtree(os.path.join(self.data, "state", "cache"), ignore_errors=True)

    def drop_role_state(self, terminal):
        try:
            os.unlink(os.path.join(self.data, "state", "roles", terminal + ".json"))
        except OSError:
            pass

    def reset_calls(self):
        try:
            os.unlink(self.calls_path)
        except OSError:
            pass

    def calls(self):
        try:
            with open(self.calls_path, encoding="utf-8") as f:
                return f.read().splitlines()
        except OSError:
            return []


def hook_input(repo, name, **patch):
    with open(tests(repo, "fixtures", "reference", "hook-io", name), encoding="utf-8") as f:
        data = json.load(f)
    data.update(patch)
    return json.dumps(data)


def pretool_input(repo, command):
    data = json.loads(hook_input(repo, "claude-PreToolUse-Bash.input.json"))
    data["tool_input"] = {"command": command}
    return json.dumps(data)


def measure(box, argv, stdin, env, runs, warmup, before=None, pause=0.05):
    """Wall ms of runs runs after warmup warm-up runs; before() runs untimed before each one. Returns (stats, calls per run, last output)."""
    times, cpus, ncalls, last = [], [], 0, None
    for i in range(warmup + runs):
        if before:
            before()
        box.reset_calls()
        ms, done, cpu = box.run(argv, stdin, env)
        if i >= warmup:
            times.append(ms)
            cpus.append(cpu)
            ncalls = len(box.calls())
        last = done
        time.sleep(pause)
    result = stats(times)
    result["cpu_median"] = statistics.median(cpus)
    result["cpu_min"] = min(cpus)
    return result, ncalls, last


def scenarios(repo, python):
    """name, box builder, then (argv builder, stdin, env extras, terminal, before, prime) per scenario."""
    ups_in = hook_input(repo, "claude-UserPromptSubmit.input.json", prompt="what is going on?")
    start_in = hook_input(repo, "claude-SessionStart-startup.input.json")
    send = pretool_input(repo, 'hc send t1v "status please"')
    harmless = pretool_input(repo, "ls -la")
    return [
        dict(name="session-start (member)", event="session-start", term=MEMBER, stdin=start_in, env={"HP_ROLE_REFRESH": "0"}),
        dict(name="session-start (lead; starts the news loop)", event="session-start", term=LEAD, stdin=start_in, env={"HP_ROLE_REFRESH": "0"}, pause=0.6),
        dict(name="pre-tool-use, harmless command", event="pre-tool-use", term=MEMBER, stdin=harmless),
        dict(name="pre-tool-use, hc send (caches warm)", event="pre-tool-use", term=MEMBER, stdin=send),
        dict(name="pre-tool-use, hc send (caches cold)", event="pre-tool-use", term=MEMBER, stdin=send, cold=True),
        dict(name="user-prompt-submit, plain (role refresh off)", event="user-prompt-submit", term=MEMBER, stdin=ups_in, env={"HP_ROLE_REFRESH": "0"}),
        dict(name="user-prompt-submit, steady state (refresh on, role current)", event="user-prompt-submit", term=MEMBER, stdin=ups_in,
             env={"HP_ROLE_REFRESH": "1"}, prime=("session-start", start_in)),
        dict(name="user-prompt-submit, lead tab with news", event="user-prompt-submit", term=COORD, stdin=ups_in, env={"HP_ROLE_REFRESH": "1"},
             project="tab-lead", tab=True, news=True, prime=("session-start", start_in)),
        dict(name="user-prompt-submit, role refresh (judges the role)", event="user-prompt-submit", term=MEMBER, stdin=ups_in,
             env={"HP_ROLE_REFRESH": "1", "HP_REFRESH_BUDGET": "60"}, drop_state=True),
    ]


def seed_news(box):
    sys.path.insert(0, mod(box.repo, "lib"))
    from datetime import datetime, timezone
    from hp.leadinbox import LeadInbox
    digest = '<hp-news project="apricot" from="x" to="y" count="1">\nline\n</hp-news>'
    LeadInbox(os.path.join(box.data, "state", "news", "lead-inbox")).append("apricot", digest, datetime.now(timezone.utc))


def suite_hooks(args):
    rows, data = [], {}
    sys.path.insert(0, os.path.join(args.repo, "test"))
    for sc in scenarios(args.repo, args.python):
        scenario = None
        if sc.get("tab"):
            from projects.support import fixtures
            scenario = {"terminals": fixtures.lead_tab_scenario_terminals()}
        box = Box(args.repo, args.python, project=sc.get("project", "star"), scenario=scenario)
        try:
            env = box.env(sc["term"], **sc.get("env", {}))
            argv = box.wrapper(sc["event"])
            if sc.get("prime"):
                box.run(box.wrapper(sc["prime"][0]), sc["prime"][1], box.env(sc["term"], HP_ROLE_REFRESH="0"))
            def before(sc=sc, box=box):
                if sc.get("cold"):
                    box.drop_cache()
                if sc.get("drop_state"):
                    box.drop_role_state(sc["term"])
                if sc.get("news"):
                    seed_news(box)
            st, ncalls, last = measure(box, argv, sc["stdin"], env, args.runs, args.warmup, before, sc.get("pause", 0.05))
            data[sc["name"]] = dict(st, external_calls=ncalls, exit=last.returncode, out_chars=len(last.stdout))
            rows.append([sc["name"], fmt(st["min"]), fmt(st["median"]), fmt(st["p95"]), fmt(st["max"]), fmt(st["cpu_median"]), ncalls, len(last.stdout)])
        finally:
            box.close()
    print("\n### Hook wall time (ms), %s, %d runs after %d warm-up\n" % (python_version(args.python), args.runs, args.warmup))
    print(md_table(["hook", "min", "median", "p95", "max", "cpu median", "ext. calls/run", "stdout chars"], rows))
    return {"hooks": data}


def python_version(python):
    return subprocess.run([python, "-c", "import sys;print('python '+sys.version.split()[0])"], capture_output=True, text=True).stdout.strip()


def timed(argv, runs, warmup, env=None, stdin=None):
    t, c = [], []
    for i in range(warmup + runs):
        before = resource.getrusage(resource.RUSAGE_CHILDREN)
        t0 = time.perf_counter()
        subprocess.run(argv, input=stdin, env=env, capture_output=True, text=True, timeout=60)
        wall = (time.perf_counter() - t0) * 1000
        after = resource.getrusage(resource.RUSAGE_CHILDREN)
        if i >= warmup:
            t.append(wall)
            c.append(((after.ru_utime - before.ru_utime) + (after.ru_stime - before.ru_stime)) * 1000)
    result = stats(t)
    result["cpu_median"] = statistics.median(c)
    return result


PHASES = r'''
import io, json, os, subprocess, sys, time
t0 = time.perf_counter()
sys.path.insert(0, os.path.join(%(repo)r, "mods", "projects-sidebar", "lib"))
import hp.cli as cli
t1 = time.perf_counter()
calls = []
orig = subprocess.run
def run(argv, *a, **k):
    s = time.perf_counter()
    try:
        return orig(argv, *a, **k)
    finally:
        calls.append(["%%s %%s" %% (os.path.basename(argv[0]), " ".join(argv[1:3])), (time.perf_counter() - s) * 1000])
subprocess.run = run
sys.stdin = io.StringIO(%(stdin)r)
real = sys.stdout
sys.stdout = io.StringIO()
rc = cli.main(["hook", %(event)r], environ=os.environ)
sys.stdout = real
t2 = time.perf_counter()
print(json.dumps({"import_ms": (t1 - t0) * 1000, "main_ms": (t2 - t1) * 1000, "calls": calls}))
'''

LOAD = r'''
import json, os, sys, time
sys.path.insert(0, os.path.join(%(repo)r, "mods", "projects-sidebar", "lib"))
from hp import schema
text = open(%(path)r, encoding="utf-8").read()
t0 = time.perf_counter(); schema.load_text(text, "dev-personal-macbook-pro"); first = (time.perf_counter() - t0) * 1000
t0 = time.perf_counter()
for _ in range(200):
    schema.load_text(text, "dev-personal-macbook-pro")
each = (time.perf_counter() - t0) * 1000 / 200
t0 = time.perf_counter()
for _ in range(200):
    json.loads(text)
raw = (time.perf_counter() - t0) * 1000 / 200
print(json.dumps({"first_ms": first, "each_ms": each, "json_loads_ms": raw, "bytes": len(text)}))
'''


def import_top(python, repo, env, event="pre-tool-use", stdin=""):
    """Median cumulative import time (ms) per module over 7 runs of "python -X importtime bin/hp hook <event>"."""
    per = {}
    for _ in range(7):
        done = subprocess.run([python, "-X", "importtime", mod(repo, "bin", "hp"), "hook", event], input=stdin, env=env,
                              capture_output=True, text=True, timeout=60)
        for line in done.stderr.splitlines():
            if line.startswith("import time:") and "cumulative" not in line:
                parts = line[len("import time:"):].split("|")
                if len(parts) == 3:
                    try:
                        per.setdefault(parts[2].strip(), []).append(int(parts[1]) / 1000.0)
                    except ValueError:
                        pass
    med = {k: statistics.median(v) for k, v in per.items() if len(v) >= 5}
    return sorted(med.items(), key=lambda kv: -kv[1])


def suite_breakdown(args):
    py, repo = args.python, args.repo
    out = {}
    sys.path.insert(0, os.path.join(repo, "test"))
    box = Box(repo, py)
    try:
        env = box.env(MEMBER)
        send = pretool_input(repo, 'hc send t1v "status please"')
        harmless = pretool_input(repo, "ls -la")
        print("\n### Floor: interpreter start (ms), %s\n" % python_version(py))
        rows = []
        for label, argv in [("/usr/bin/true", ["/usr/bin/true"]), ("sh -c :", ["sh", "-c", ":"]),
                            ("python -S -c pass", [py, "-S", "-c", "pass"]), ("python -I -S -c pass", [py, "-I", "-S", "-c", "pass"]),
                            ("python -c pass", [py, "-c", "pass"]), ("python -E -c pass", [py, "-E", "-c", "pass"]),
                            ("python -c 'import json,os,re,subprocess,time,datetime,argparse,collections,unicodedata,fcntl'",
                             [py, "-c", "import json,os,re,subprocess,time,datetime,argparse,collections,unicodedata,fcntl"])]:
            st = timed(argv, args.runs, args.warmup, env=env)
            out["floor " + label] = st
            rows.append([label, fmt(st["min"]), fmt(st["median"]), fmt(st["p95"]), fmt(st["max"]), fmt(st["cpu_median"])])
        print(md_table(["command", "min", "median", "p95", "max", "cpu median"], rows))

        print("\n### Where one pre-tool-use run goes (hc send, caches cold), median of %d runs\n" % args.runs)
        ph = []
        for _ in range(args.runs):
            box.drop_cache()
            done = subprocess.run([py, "-c", PHASES % {"repo": repo, "stdin": send, "event": "pre-tool-use"}], env=env,
                                  capture_output=True, text=True, timeout=60)
            try:
                ph.append(json.loads(done.stdout.strip().splitlines()[-1]))
            except (ValueError, IndexError):
                print("phases failed:", done.stdout[-300:], done.stderr[-500:])
                break
        if ph:
            imp = statistics.median(p["import_ms"] for p in ph)
            main = statistics.median(p["main_ms"] for p in ph)
            ext = statistics.median(sum(c[1] for c in p["calls"]) for p in ph)
            names = [c[0] for c in ph[-1]["calls"]]
            per_call = {}
            for p in ph:
                for c in p["calls"]:
                    per_call.setdefault(c[0], []).append(c[1])
            out["phases"] = {"import_ms": imp, "main_ms": main, "external_ms": ext, "work_ms": main - ext, "calls": {k: statistics.median(v) for k, v in per_call.items()}}
            print(md_table(["phase", "ms"], [["import of hp.cli and its modules", fmt(imp)], ["main(): total", fmt(main)],
                                             ["  of which external calls (%d: %s)" % (len(names), "; ".join(names)), fmt(ext)],
                                             ["  of which hp's own work (read + validate + resolve + decide + log)", fmt(main - ext)]]))
            print("\nExternal calls, median ms each: " + ", ".join("%s %s" % (k, fmt(statistics.median(v))) for k, v in per_call.items()))
        for name, argv in [("fake hc ls --json", [os.path.join(box.fakes, "hc"), "ls", "--json"]),
                           ("fake herdr-app ls", [os.path.join(box.fakes, "herdr-app"), "ls"])]:
            st = timed(argv, args.runs, args.warmup, env=env)
            out[name] = st
            print("\n%s: median %s ms (min %s, p95 %s)" % (name, fmt(st["median"]), fmt(st["min"]), fmt(st["p95"])))

        print("\n### Importing the hp modules, top 10 by cumulative time (ms, median of 7 runs of pre-tool-use)\n")
        top = import_top(py, repo, env, stdin=harmless)
        out["importtime"] = top[:25]
        print(md_table(["module", "cumulative ms"], [[k, fmt(v)] for k, v in top[:10]]))
        print("\nhp modules loaded: %d; stdlib+other top-level cost shown above." % len([k for k, _ in top if k.startswith("hp")]))

        print("\n### Reading and validating projects.json (in process, ms)\n")
        path = os.path.join(box.conf, "projects.json")
        done = subprocess.run([py, "-c", LOAD % {"repo": repo, "path": path}], env=env, capture_output=True, text=True)
        out["load"] = json.loads(done.stdout.strip().splitlines()[-1])
        L = out["load"]
        print(md_table(["file", "first call", "later calls (mean of 200)", "json.loads alone"],
                       ["%d bytes" % L["bytes"], fmt(L["first_ms"]), "%.3f" % L["each_ms"], "%.3f" % L["json_loads_ms"]] and
                       [["%d bytes" % L["bytes"], fmt(L["first_ms"]), "%.3f" % L["each_ms"], "%.3f" % L["json_loads_ms"]]]))

        print("\n### The shell wrapper itself (ms)\n")
        rows = []
        for label, argv, e in [("hp-hook.sh, unhandled event (sh start + case)", box.wrapper("bogus"), env),
                               ("hp-hook.sh, outside Herdr (no HC_TERMINAL_ID)", box.wrapper("pre-tool-use"), box.env(None)),
                               ("hp-hook.sh pre-tool-use, harmless command", box.wrapper("pre-tool-use"), env),
                               ("python3 bin/hp hook pre-tool-use directly, harmless command", box.direct("pre-tool-use"), env)]:
            st = timed(argv, args.runs, args.warmup, env=e, stdin=harmless)
            out["wrapper " + label] = st
            rows.append([label, fmt(st["min"]), fmt(st["median"]), fmt(st["p95"]), fmt(st["max"]), fmt(st["cpu_median"])])
        print(md_table(["command", "min", "median", "p95", "max", "cpu median"], rows))
    finally:
        box.close()
    return {"breakdown": out}


def synth_projects(repo, projects, spaces):
    """star.json's three real spaces plus synthetic ones, grouped into the given number of projects."""
    with open(tests(repo, "fixtures", "projects", "star.json"), encoding="utf-8") as f:
        base = json.load(f)
    p1 = base["projects"]["apricot"]
    extra = ["sp%032x" % (i + 1) for i in range(max(0, spaces - 3))]
    ids = [p1["lead"]] + list(p1["members"]) + extra
    base["names"].update({s: "space-%d" % i for i, s in enumerate(extra)})
    rest = ids[1 + len(p1["members"]):]
    projs = {"apricot": p1}
    per = max(1, len(rest) // max(1, projects - 1)) if projects > 1 else 0
    for n in range(1, projects):
        chunk = rest[(n - 1) * per:n * per] if n < projects - 1 else rest[(n - 1) * per:]
        if len(chunk) >= 2:
            projs["proj-%d" % n] = {"title": "Project %d" % n, "lead": chunk[0], "members": chunk[1:]}
        elif chunk:
            projs["proj-%d" % n] = {"title": "Project %d" % n, "members": chunk}
    if projects == 1:
        p1["members"] = p1["members"] + rest
    base["projects"] = projs
    return json.dumps(base, indent=1)


def suite_sweep(args):
    py, repo = args.python, args.repo
    sys.path.insert(0, os.path.join(repo, "test"))
    rows, out = [], {}
    for projects, spaces in [(1, 5), (1, 50), (5, 5), (5, 50), (20, 20), (20, 50)]:
        text = synth_projects(repo, projects, spaces)
        box = Box(repo, py, projects_text=text)
        try:
            env = box.env(MEMBER)
            send = pretool_input(repo, 'hc send t1v "status please"')
            st, ncalls, last = measure(box, box.wrapper("pre-tool-use"), send, env, args.runs, args.warmup)
            done = subprocess.run([py, "-c", LOAD % {"repo": repo, "path": os.path.join(box.conf, "projects.json")}], env=env, capture_output=True, text=True)
            L = json.loads(done.stdout.strip().splitlines()[-1])
            out["%dp/%ds" % (projects, spaces)] = {"hook": st, "load": L, "exit": last.returncode}
            rows.append(["%d / %d" % (projects, spaces), L["bytes"], "%.3f" % L["each_ms"], fmt(st["min"]), fmt(st["median"]), fmt(st["p95"])])
        finally:
            box.close()
    print("\n### Size sweep, %s: pre-tool-use with an hc send (caches warm), %d runs\n" % (python_version(py), args.runs))
    print(md_table(["projects / spaces", "file bytes", "load+validate ms", "hook min", "hook median", "hook p95"], rows))
    return {"sweep": out}


def suite_real_hc(args):
    out = {}
    term = os.environ.get("HC_TERMINAL_ID")
    cmds = [("hc server status --json", ["hc", "server", "status", "--json"]), ("hc ls --json", ["hc", "ls", "--json"]), ("herdr-app ls", ["herdr-app", "ls"]), ("herdr-task assistants --json", ["herdr-task", "assistants", "--json"])]
    if term:
        cmds.insert(0, ("hc get <this terminal> --json", ["hc", "get", term, "--json"]))
    rows = []
    for label, argv in cmds:
        if not shutil.which(argv[0]):
            continue
        st = timed(argv, args.runs, 2)
        out[label] = st
        rows.append([label, fmt(st["min"]), fmt(st["median"]), fmt(st["p95"]), fmt(st["max"])])
    print("\n### Real read-only calls (ms), %d runs\n" % args.runs)
    print(md_table(["call", "min", "median", "p95", "max"], rows))
    return {"real_hc": out}


def suite_compiled(args):
    out = {}
    tmp = tempfile.mkdtemp(prefix="hp-floor-")
    try:
        rows = []
        for label, cc, src, name, extra in [("C hello (cc -O2)", "cc", 'int main(void){return 0;}', "hello_c", ["-O2"]),
                                            ("Rust hello (rustc -O)", "rustc", 'fn main(){}', "hello_rs", ["-O"])]:
            if not shutil.which(cc):
                rows.append([label, "no toolchain", "", "", ""])
                continue
            path = os.path.join(tmp, name + (".c" if cc == "cc" else ".rs"))
            with open(path, "w") as f:
                f.write(src)
            exe = os.path.join(tmp, name)
            r = subprocess.run([cc, path, "-o", exe] + extra, capture_output=True, text=True)
            if r.returncode:
                rows.append([label, "build failed: " + r.stderr[:80], "", "", ""])
                continue
            st = timed([exe], args.runs, args.warmup)
            out[label] = st
            rows.append([label, fmt(st["min"]), fmt(st["median"]), fmt(st["p95"]), fmt(st["max"])])
        st = timed(["/usr/bin/true"], args.runs, args.warmup)
        out["/usr/bin/true"] = st
        rows.append(["/usr/bin/true", fmt(st["min"]), fmt(st["median"]), fmt(st["p95"]), fmt(st["max"])])
    finally:
        shutil.rmtree(tmp, ignore_errors=True)
    print("\n### Compiled floor (ms to start and exit)\n")
    print(md_table(["program", "min", "median", "p95", "max"], rows))
    return {"compiled": out}


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--python", default=sys.executable, help="the interpreter to benchmark (the hooks use the python3 of PATH)")
    ap.add_argument("--repo", default=REPO, help="the tree to benchmark (a modified copy for a cheap-win experiment)")
    ap.add_argument("--suite", default="hooks", choices=["hooks", "breakdown", "sweep", "real-hc", "compiled", "all"])
    ap.add_argument("--runs", type=int, default=50)
    ap.add_argument("--warmup", type=int, default=5)
    ap.add_argument("--json", help="write the numbers here")
    args = ap.parse_args()
    suites = {"hooks": suite_hooks, "breakdown": suite_breakdown, "sweep": suite_sweep, "real-hc": suite_real_hc, "compiled": suite_compiled}
    todo = [s for s in suites if s != "real-hc"] if args.suite == "all" else [args.suite]
    result = {"python": python_version(args.python), "runs": args.runs, "warmup": args.warmup}
    for s in todo:
        result.update(suites[s](args))
    if args.json:
        with open(args.json, "w", encoding="utf-8") as f:
            json.dump(result, f, indent=1)


if __name__ == "__main__":
    main()
