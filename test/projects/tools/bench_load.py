#!/usr/bin/env python3
"""HP-38 benchmark: the prompt hook's role judging on a busy machine, two code trees side by side.

Stdlib only; run by hand, never inside a suite and never while one runs. It starts CPU burners (--burn N processes) for the
whole run, then alternates "episodes" between the trees so that both see the same load. An episode drops the terminal's role
state and the outside-call cache (a changed projects.json: every terminal is judged once) and sends up to --prompts prompts, one
every --gap seconds, until the terminal's state is decided (its key is the current one, with no retry).

  python3 test/projects/tools/bench_load.py --tree before=/path/to/old --tree after=. --episodes 30 --burn 40

It talks to the REAL hc / herdr-app / herdr-task, read-only (`hc get`, `hc ls`, `herdr-app ls`, `herdr-task assistants`,
`hc server status`), in a throwaway HOME; it never writes a real configuration. Needs the sandbox off and a Herdr terminal.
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


def pct(values, q):
    v = sorted(values)
    return v[min(len(v) - 1, int(round(q * (len(v) - 1))))] if v else float("nan")


class Home:
    def __init__(self, repo):
        self.tmp = tempfile.mkdtemp(prefix="hp-load-")
        self.home = os.path.join(self.tmp, "home")
        self.data = os.path.join(self.home, ".local", "share", "herdr-projects")
        conf = os.path.join(self.home, ".config", "herdr-projects")
        os.makedirs(conf)
        os.makedirs(self.data)
        shutil.copy(os.path.join(repo, "test", "projects", "fixtures", "projects", "star.json"), os.path.join(conf, "projects.json"))

    def reset(self):
        shutil.rmtree(os.path.join(self.data, "state"), ignore_errors=True)

    def state(self, terminal):
        try:
            with open(os.path.join(self.data, "state", "roles", terminal + ".json"), encoding="utf-8") as f:
                return json.load(f)
        except (OSError, ValueError):
            return None

    def timing(self):
        try:
            with open(os.path.join(self.data, "log", "hook-timing.jsonl"), encoding="utf-8") as f:
                return [json.loads(x) for x in f.read().splitlines()]
        except OSError:
            return []

    def close(self):
        shutil.rmtree(self.tmp, ignore_errors=True)


def prompt(tree, home, terminal, ccpu, fake=None):
    env = dict(os.environ, HP_HOME=home.home, HP_HOOK_SLOW_S="0", HP_ROLE_REFRESH="1", HC_TERMINAL_ID=terminal)
    for k in ("HP_HC", "HP_HERDR_APP", "HP_HOOK_RUN", "HP_REFRESH_BUDGET", "HP_FAKE_SCENARIO"):
        env.pop(k, None)
    if fake:       # the test fakes with the delays of --delay: the outside calls of a busy machine, repeatable
        fakes = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "support", "fakes")
        env.update(HP_HC=os.path.join(fakes, "hc"), HP_HERDR_APP=os.path.join(fakes, "herdr-app"), HP_FAKE_SCENARIO=fake)
    before = resource.getrusage(resource.RUSAGE_CHILDREN)
    t0 = time.perf_counter()
    done = subprocess.run(["sh", os.path.join(tree, "mods", "projects-sidebar", "hooks", "hp-hook.sh"), "user-prompt-submit"], input='{"prompt":"hi"}', env=env,
                          capture_output=True, text=True, timeout=120)
    wall = time.perf_counter() - t0
    after = resource.getrusage(resource.RUSAGE_CHILDREN)
    ccpu.append(after.ru_utime + after.ru_stime - before.ru_utime - before.ru_stime)
    return wall, done


def decided(state):
    return bool(state) and state.get("key") and "retry_after" not in state


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--tree", action="append", required=True, metavar="NAME=DIR")
    ap.add_argument("--episodes", type=int, default=20)
    ap.add_argument("--prompts", type=int, default=5)
    ap.add_argument("--gap", type=float, default=1.0)
    ap.add_argument("--burn", type=int, default=0, help="CPU burner processes to run during the whole benchmark")
    ap.add_argument("--json", metavar="FILE")
    ap.add_argument("--fake-terminal", metavar="ID", help="use the test fakes (a member's terminal such as t18h) instead of the real tools")
    ap.add_argument("--delay", action="append", default=[], metavar="CALL=SECONDS", help='with --fake-terminal: e.g. "herdr-task assistants=3.0"')
    args = ap.parse_args()
    terminal = args.fake_terminal or os.environ.get("HC_TERMINAL_ID")
    fake = None
    if args.fake_terminal:
        fake = os.path.join(tempfile.mkdtemp(prefix="hp-load-fake-"), "scenario.json")
        with open(fake, "w", encoding="utf-8") as f:
            json.dump({"delays": {k: float(v) for k, v in (d.rsplit("=", 1) for d in args.delay)}}, f)
    if not terminal:
        sys.exit("run this inside a Herdr terminal (HC_TERMINAL_ID)")
    trees = [t.split("=", 1) for t in args.tree]
    burners = [subprocess.Popen([sys.executable, "-c", "while True: pass"]) for _ in range(args.burn)]
    results = {name: {"wall": [], "first": [], "cpu": [], "deadline": 0, "runs": 0, "decided_at": [], "episodes": 0} for name, _ in trees}
    homes = {name: Home(os.path.abspath(path)) for name, path in trees}
    try:
        time.sleep(2)
        print("load before: %s" % os.getloadavg()[0], file=sys.stderr)
        for ep in range(args.episodes):
            for name, path in (trees if ep % 2 == 0 else trees[::-1]):
                home, r = homes[name], results[name]
                home.reset()
                seen = len(home.timing())
                r["episodes"] += 1
                at = None
                for n in range(1, args.prompts + 1):
                    wall, done = prompt(os.path.abspath(path), home, terminal, r["cpu"], fake)
                    r["wall"].append(wall)
                    r["runs"] += 1
                    if n == 1:
                        r["first"].append(wall)
                    if decided(home.state(terminal)):
                        at = n
                        break
                    time.sleep(args.gap)
                r["decided_at"].append(at)
                rows = home.timing()[seen:]
                r["deadline"] += sum(1 for x in rows if x.get("deadline"))
        print("load after: %s" % os.getloadavg()[0], file=sys.stderr)
    finally:
        for b in burners:
            b.kill()
        for h in homes.values():
            h.close()
    print("| tree | prompts | median s | p95 s | p99 s | max s | first prompt of an episode, median s | cpu median s | deadline hits | decided by prompt 1 | by 2 | not within %d |" % args.prompts)
    print("|---|---|---|---|---|---|---|---|---|---|---|---|")
    for name, _ in trees:
        r = results[name]
        d = r["decided_at"]
        print("| %s | %d | %.2f | %.2f | %.2f | %.2f | %.2f | %.2f | %d | %d | %d | %d |" % (
            name, r["runs"], statistics.median(r["wall"]), pct(r["wall"], .95), pct(r["wall"], .99), max(r["wall"]),
            statistics.median(r["first"]), statistics.median(r["cpu"]), r["deadline"],
            sum(1 for x in d if x == 1), sum(1 for x in d if x == 2), sum(1 for x in d if x is None)))
    if args.json:
        with open(args.json, "w", encoding="utf-8") as f:
            json.dump(results, f)


if __name__ == "__main__":
    main()
