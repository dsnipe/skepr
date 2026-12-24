"""A stand-in herdr-core for tests that stop a pass at any of its outside calls (test_hang_points.py). It lives in a file, so
what a killed pass (a forked child) did is still there, and it behaves as hc 0.1.23 was seen to (SF-138):

- frozen (SIGSTOP, an overloaded Mac): no call answers. A write whose client was killed is carried out all the same once the
  core wakes: the text is typed, the agent starts, the label is set.
- restarted: what it had not done is lost, and `server status` says a short uptime.
- a send held behind a person's unfinished draft: the core answers everything else; the client killed, nothing is ever typed.
- a terminal of another machine (vm/t3) lives in a world of its own (World.there), with its own core, clock and store: this one
  only passes calls on. A line goes there as `hc exec --on vm … herdr-task _take …`, which runs the real receiver in a process of
  its own, and that one can be stopped at each of its calls in all the ways above. The link between the two can break under a
  call, carried out there or not ("link broke, done", "link broke, lost": hc says exit 5 both times), carry it out and never
  answer ("no answer, done"), or be down for two rounds ("link down": exit 5, never "no such terminal", exit 3), also right
  after it broke ("link broke, done, then down"). "too old": the herdr-task there doesn't know _take.
- a call can also just fail ("refused"): `hc run` starts nothing, a post-checkout hook ends `git worktree add` with an error.
"""
import hashlib
import json
import os
import re
import subprocess
import sys
import time

WRITES = {"send", "run", "label", "kill", "rm", "keys", "exec", "far exec", "far label", "far kill", "far keys"}
FAKED = {"hc", "gh", "herdr-app", "tailscale"}
NOT_FOUND = '{"error": {"kind": "not_found", "message": "no terminal"}}'  # as hc 0.1.23 says it
UNREACHABLE = '{"error": {"kind": "unavailable", "message": "vm is unreachable: cannot reach vm"}}'
LOST = '{"error": {"kind": "unavailable", "message": "lost the line to vm during the call"}}'
sleep = time.sleep  # the real one: the tests' passes don't sleep


class World:
    def __init__(self, path):
        self.path = path
        self.there = None    # the world of the machine vm
        self.caller = None   # HC_TERMINAL_ID of the call at hand
        self.receive = None  # runs that machine's herdr-task: argv -> (exit code, output)
        if not os.path.exists(path):
            self.save({"terminals": {}, "next": 50, "sends": [], "runs": [], "kills": [], "n": 0, "round": 0, "stop": None,
                       "born": {}, "frozen": False, "waiting": [], "started": 1000.0, "calls": [], "clock": 1800000000.0})

    def load(self):
        with open(self.path) as f:
            return json.load(f)

    def save(self, d):
        tmp = self.path + ".tmp"
        with open(tmp, "w") as f:
            json.dump(d, f)
        os.replace(tmp, self.path)

    def change(self, **values):
        d = self.load()
        d.update(values)
        self.save(d)

    def add(self, address, labels=None, status="idle", name="claude", **more):
        d = self.load()
        d["terminals"][address] = {"address": address, "state": "live", "labels": labels or {}, "status": status, "turn": 3,
                                   "agent": name, "foreground": {"name": name, "pid": 10 ** 8 + int(address.split("/")[-1][1:])},
                                   "pid": 10 ** 8 + int(address.split("/")[-1][1:]), "created_ms": 1, "argv": [name], "screen": "", **more}
        self.save(d)

    def wake(self, restarted=False):
        """The core answers again: what waited in it is carried out, or, restarted, lost."""
        d = self.load()
        waiting, d["waiting"], d["frozen"] = d["waiting"], [], False
        if restarted:
            d["started"] = d["clock"] + 30  # after the call that hung was given up
        else:
            d["round"] += 1  # what it starts only now is still a shell at the next look (#1053)
            for args in waiting:
                self.do(d, args)
            d["round"] -= 1
        self.save(d)

    # ---- one call --------------------------------------------------------------------------------------------------

    def do(self, d, args):
        """The call's answer (exit code, output), its effect made in d."""
        verb, rest = args[0], [a for a in args[1:] if a != "--json"]
        terms = d["terminals"]
        if verb == "exec":
            return self.receive(json.loads(rest[-1])) if '_take "$1"' in " ".join(rest) else (0, "")  # no cards there; its own install
        if rest and rest[0].startswith("vm/"):
            if verb == "send":
                raise AssertionError("typed over the link: a line for another machine is handed to its herdr-task (far.py)")
            far = self.there.load()
            code, out = (None, None) if far["frozen"] else self.there.do(far, [verb, rest[0][3:], *rest[1:]])
            self.there.save(far)
            if verb == "get" and code == 0:
                out = json.dumps({**json.loads(out), "address": rest[0]})
            return None if code is None else (code, out)

        def find(x):
            return terms.get(x) or next((t for t in terms.values() if t.get("name_") == x and t["state"] == "live"), None)

        if verb == "ls":
            want = dict(rest[i + 1].split("=", 1) for i, a in enumerate(rest) if a == "--label")
            out = []
            far = self.there.load() if self.there and d.get("down", 0) < d["round"] else {}
            there = [] if far.get("frozen") else [{**t, "address": "vm/" + a} for a, t in far.get("terminals", {}).items()]
            for t in [*terms.values(), *there]:
                if t["state"] == "live" and all(t["labels"].get(k) == v for k, v in want.items()):
                    k = {x: v for x, v in t.items() if x not in ("labels", "foreground", "born", "screen", "shown", "name_")}
                    out.append(dict(k, labels=t["labels"]) if want else k)
            return 0, json.dumps({"terminals": out})
        if verb == "get":
            t = find(rest[0])
            if not t:
                return 3, NOT_FOUND
            t = {k: v for k, v in t.items() if k not in ("screen", "shown")}
            if t.get("born") == d["round"]:  # #1053: a moment after its start the shell still shows
                t["foreground"], t["agent"] = {"name": "sh", "pid": t["pid"]}, None
            return 0, json.dumps(t)
        if verb == "read":
            return 0, (find(rest[0]) or {}).get("screen", "")
        if verb == "label":
            t = find(rest[0])
            for pair in rest[1:]:
                k, _, v = pair.partition("=")
                if v:
                    t["labels"][k] = v
                else:
                    t["labels"].pop(k, None)
            return 0, "{}"
        if verb == "send":
            rest = [a for a in rest if not a.startswith("--")]
            if not find(rest[0]) or find(rest[0])["state"] != "live":
                return 1, "gone"
            d["sends"].append([rest[0], rest[1]])
            d.setdefault("callers", []).append(self.caller)
            t = find(rest[0])
            t["shown"] = t.get("shown", "") + rest[1] + "\n"
            if t.get("log"):
                with open(t["log"], "a") as f:
                    f.write(json.dumps({"timestamp": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime(d["clock"])), "content": rest[1]}) + "\n")
            if t.get("shell"):  # a line typed into a plain shell starts its agent
                t.update(shell=False, foreground={"name": "claude", "pid": t["pid"] + 1000}, agent="claude", status="working")
            return 0, "{}"
        if verb == "run":
            own = rest[:rest.index("--")]
            address = f"t{d['next']}"
            d["next"] += 1
            labels = dict(own[i + 1].split("=", 1) for i, a in enumerate(own) if a == "--label")
            terms[address] = {"address": address, "state": "live", "labels": labels, "status": "working", "turn": 1, "agent": "claude",
                              "foreground": {"name": "claude", "pid": 10 ** 8 + d["next"]}, "pid": 10 ** 8 + d["next"], "created_ms": 1,
                              "argv": ["claude"], "born": d["round"], "name_": own[own.index("--name") + 1], "screen": ""}
            d["runs"].append([labels.get("herdr.task"), rest[-1][:60], *(["after its setup"] if "herdr-setup" in rest else [])])
            return 0, json.dumps({"address": address})
        if verb in ("kill", "rm"):
            t = find(rest[0])
            if t and verb == "kill":
                t["state"] = "exited"
                d["kills"].append(rest[0])
            return 0, "{}"
        if verb == "server":
            return 0, json.dumps({"uptime_ms": int((d["clock"] - d["started"]) * 1000), "pid": 1, "core": {"id": d.get("core", "corea")}})
        if verb == "machine":
            return 0, json.dumps({"machines": d.get("machines", [])})
        return 0, "{}"

    def popen(self, real):
        world = self

        class Popen(real):
            """subprocess.Popen, its hc calls answered by the world."""

            def __init__(self, args, *a, **kw):
                name = os.path.basename(args[0]) if isinstance(args, (list, tuple)) else ""
                self.faked = list(args[1:]) if name == "hc" else None
                if name in FAKED and name != "hc":
                    self.faked, self.returncode, self.pid = [name], 1, 1 << 30
                    self.answer = 1, ""
                    return
                if self.faked is None:
                    if "_track" in args:
                        args = ["true"]
                    self.half = name == "git" and "worktree" in args and "add" in args and world.git(args)
                    super().__init__(args, *a, **kw)
                    return
                self.pid, self.returncode, self.args = 1 << 30, None, args
                self.stdin = self.stdout = self.stderr = None
                if kw.get("text") is None and not kw.get("universal_newlines"):  # news.screen_raw's look at the input line
                    self.stdout, self.answer = world.screen(self.faked[-1]), (0, "")
                    return
                world.caller = (kw.get("env") or os.environ).get("HC_TERMINAL_ID") or None
                self.answer = world.call(self.faked)

            def communicate(self, input=None, timeout=None):
                if self.faked is None:
                    out = super().communicate(input, timeout)
                    half, self.half = getattr(self, "half", None), None
                    if half:  # stopped with only some of the files there
                        if half == "refused":
                            self.returncode = 1
                            return "", "the post-checkout hook failed"
                        path = next(a for a in self.args[self.args.index("add") + 1:] if a.startswith("/"))
                        os.remove(os.path.join(path, "a.txt"))
                        if half == "killed":
                            os._exit(9)
                        raise subprocess.TimeoutExpired(self.args, timeout or 0)
                    return out
                if self.answer is None and timeout is None:  # it was killed
                    self.returncode = -9
                    return "", ""
                if self.answer is None:
                    raise subprocess.TimeoutExpired(self.args, timeout or 0)
                self.returncode = self.answer[0]
                return self.answer[1], self.answer[2] if len(self.answer) > 2 else ""

            def poll(self):
                return super().poll() if self.faked is None else self.returncode

            def kill(self):
                super().kill() if self.faked is None else None

            terminate = kill

            def wait(self, timeout=None):
                return super().wait(timeout) if self.faked is None else self.returncode

            def __del__(self, *a, **kw):
                if getattr(self, "faked", None) is None and hasattr(self, "_child_created"):
                    super().__del__(*a, **kw)

        return Popen

    def place(self):
        """Where this call is made and what is on disk by then: two calls alike in both are one point to stop at."""
        f, at = sys._getframe(2), []
        while f:
            if "herdr_task" in f.f_code.co_filename:
                at.append(f"{os.path.basename(f.f_code.co_filename)}:{f.f_lineno}")
            f = f.f_back
        disk = hashlib.sha1()
        store = os.environ["HERDR_TASK_STORE"]
        taken = os.path.join(store, ".taken")
        for path in [os.path.join(store, n) for n in sorted(os.listdir(store)) if n.endswith(".json")] + \
                [os.path.join(taken, n) for n in (sorted(os.listdir(taken)) if os.path.isdir(taken) else [])]:
            with open(path, "rb") as f:
                disk.update(re.sub(rb"\d{13}|\b[0-9a-f]{24}\b", b"T", f.read()))
        return " ".join(at), disk.hexdigest()

    def count(self, verb):
        """A stop point that is no hc call: whether this is the one to stop at, and how."""
        d = self.load()
        d["n"] += 1
        d["calls"].append([verb, self.place() if d["stop"] is None else None])
        self.save(d)
        return d["stop"]["how"] if (d["stop"] or {}).get("at") == d["n"] else None

    def git(self, args):
        """`git worktree add` stopped half-way: "hung" or "killed"; "refused": all there, and its hook failed. Else None."""
        return {"half a worktree": "hung", "half a worktree, killed": "killed", "refused": "refused"}.get(self.count("worktree"))

    def screen(self, address):
        """What a watcher of this terminal is shown (nothing while the core is frozen), as a file."""
        d = self.load()
        with open(self.path + ".screen", "w") as f:
            f.write("" if d["frozen"] or ("/" in address and d.get("down", 0) >= d["round"]) else "Ready.\n" + (d["terminals"].get(address) or {}).get("shown", ""))
        return open(f.name, "rb")

    def busy(self):
        """Whether another herdr-task holds this list now, and for the rest of this process."""
        if self.count("list") == "busy":
            self.change(busy=True)
        return bool(self.load().get("busy"))

    def call(self, args):
        """What this call answers: (code, output), or None: it hangs."""
        d = self.load()
        d["n"] += 1
        stop = d["stop"] or {}
        now = stop.get("at") == d["n"]
        far = args[0] == "exec" or any(a.startswith("vm/") for a in args[1:2])
        d["calls"].append([("far " if far else "") + args[0], self.place() if d["stop"] is None else None])
        if now and stop["how"] == "link down":
            d["down"] = d["round"] + 1
        if far and not d["frozen"] and d.get("down", 0) >= d["round"]:
            self.save(d)
            return 5, UNREACHABLE
        if now and stop["how"] == "too old":
            self.save(d)
            return 2, "", "usage: herdr-task [-h] ...\nherdr-task: error: argument cmd: invalid choice: '_take' (choose from 'add')"
        if now and stop["how"].startswith(("link broke", "no answer")):
            if "then down" in stop["how"]:
                d["down"] = d["round"] + 1
            self.save(d)
            if "done" in stop["how"]:
                self.do(d, args)
            return None if stop["how"].startswith("no answer") else (5, LOST)
        if now and stop["how"] == "killed before":
            self.save(d)
            os._exit(9)
        if now and stop["how"] == "draft" and args[0] == "send":
            self.save(d)
            return None  # held behind a draft: nothing typed, and everything else answers
        if now and stop["how"] == "draft, then frozen" and args[0] == "send":
            d["frozen"], d["draft"] = True, args[1]  # held behind a draft too, which is still there at the next look
            d["terminals"][args[1]]["labels"]["herdr.typing"] = str(int(d["clock"] * 1000))
            self.save(d)
            return None
        if now and stop["how"] == "refused" and args[0] == "run":
            self.save(d)
            return 1, "no such folder"
        if (now and stop["how"] in ("frozen", "restarted", "frozen and killed")) or d["frozen"]:
            d["frozen"] = True
            if args[0] in WRITES:
                d["waiting"].append(args)
            self.save(d)
            if stop["how"] == "frozen and killed":  # a tick at its limit while this call hangs
                sleep(1.5)
                os._exit(9)
            return None
        self.save(d)
        out = self.do(d, args)
        self.save(d)
        if now and stop["how"] == "killed after":
            os._exit(9)
        return out
