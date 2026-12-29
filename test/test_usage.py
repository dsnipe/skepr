"""Usage log (docs/insights.md) never calls the network: its files use no network API, import nothing that can,
and the web app's one call goes to its own service (a relative api/action). No analytics or telemetry package either."""
import home_guard  # noqa: F401  (first: every test on a throwaway home, never the real one)
import json, os, re, unittest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
J = lambda *p: os.path.join(ROOT, *p)


def text_of(*p):
    with open(os.path.join(ROOT, *p), encoding="utf-8") as f:
        return f.read()


FILES = ["core/usage.js", "lib/usage.js", "lib/repeat.js", "lib/host-full.js", "service/usage.ts", "web/src/usage.ts"]
NETWORK = [r"\bXMLHttpRequest\b", r"\bWebSocket\b", r"\bsendBeacon\b", r"\bEventSource\b", r"https?://", r"\bBun\.connect\b",
           r"\bBun\.listen\b", r"\bBun\.serve\b", r"\bnode:(net|http|https|http2|dgram|tls|dns)\b", r"\brequire\(", r"\bimport\(",
           r"\bcurl\b", r"\bwget\b", r"\bnc\b", r"\bssh\b"]
# what each may import: local files and node's file system only
IMPORTS = {"herdr", "node:fs", "node:path", "./addons.js", "./core/usage.js", "./paths.ts", "../core/usage.js", "./window.ts",
           "./paths.js", "./dirs.js", "./core/paths.js",  # Skepr's folders (core/paths.js, lib/dirs.js): paths only
           "./repeat.js", "./host-full.js"}  # its timer (lib/repeat.js) and what says a full window (both checked here too)
TELEMETRY = ["posthog", "segment", "sentry", "mixpanel", "amplitude", "analytics", "telemetry", "datadog", "plausible", "heap"]


def inside(text, at):
    """What stands between a call's parentheses, the first of which ends at `at`."""
    deep, i = 1, at
    while deep:
        deep += {"(": 1, ")": -1}.get(text[i], 0)
        i += 1
    return text[at:i - 1]


class UsageIsLocal(unittest.TestCase):
    maxDiff = None

    def test_no_network_calls(self):
        for f in FILES:
            text = open(J(f)).read()
            code = re.sub(r"(?m)^\s*(//|\*|/\*).*$", "", text)  # comments may say what it never does
            for pat in NETWORK:
                self.assertNotRegex(code, pat, f"{f} uses {pat}")
            for m in re.findall(r"""^import[^'"]*['"]([^'"]+)['"]""", code, re.M):
                self.assertIn(m, IMPORTS, f"{f} imports {m}")
            calls = re.findall(r"\bfetch\(\s*([^,)]+)", code)
            if f == "web/src/usage.ts":
                self.assertEqual(calls, ["'api/action'"], "the web app sends only to its own service")
            else:
                self.assertEqual(calls, [], f"{f} calls fetch")

    def test_the_window_writes_with_a_local_shell_only(self):
        text = open(J("lib/usage.js")).read()
        progs = re.findall(r"\bexec\(\s*\"(\w+)\"", text)
        self.assertTrue(progs and set(progs) == {"sh"}, progs)
        self.assertNotIn("on:", text, "the window writes on its own machine only")

    def test_no_telemetry_packages(self):
        for p in ("package.json", "web/package.json"):
            if not os.path.isfile(J(p)):
                continue
            pkg = json.load(open(J(p)))
            deps = " ".join({**pkg.get("dependencies", {}), **pkg.get("devDependencies", {})}).lower()
            for name in TELEMETRY:
                self.assertNotIn(name, deps, f"{p} depends on a {name} package")

    def test_the_addon_says_its_promise(self):
        a = next(x for x in json.load(open(J("lib", "addons.json")))["addons"] if x["id"] == "usage")
        self.assertTrue(a["switch"])
        self.assertNotIn("experiment", a, "on by default (SF-261)")
        self.assertIn("Stays on your machines", a["about"])
        # the row is short; the whole promise is in the docs
        with open(J("docs", "insights.md")) as f:
            self.assertIn("**Never your words, names or paths.**", f.read())

    def test_every_place_that_writes_an_event_hands_over_only_this(self):
        """All the callers there are, with what they hand over. A new or changed one fails here: look at it with docs/insights.md's promise
        in hand (a kind, an id, a count or a time; never words a person or an agent wrote), then add it."""
        want = {
            "mods/accept-card/main.js": ['"act", { type: "accept", task: p.ref }'],
            "mods/artifacts/main.js": ['"view", { view: "artifact", artifact: a.id }'],
            "mods/chat/main.js": ['"feature", { type: "chat-find" }', '"feature", { type: "dictation" }', '"feature", { type: "voice-call" }', '"send", { n: msg.files.length }'],
            "mods/jump/main.js": ['"feature", { type: "jump" }'],
            "mods/skepr-settings/main.js": ['"view", { view: "settings", section: s.id }',
                                            '"view", { view: "settings", section: this.section, ...(this.scope ? { space: this.scope } : {}) }'],
            "mods/toasts/main.js": ['"error", { type: "toast" }'],
            "lib/usage.js": ['"view", { view: "tab", space: shown.space, tab: shown.tab, ms: Math.max(0, now - since) }'],
            "service/asks.ts": ['"ask", { type: a.words?.kind || undefined, ms: Math.max(0, Date.now() - askAt(a.id) + 999), '
                                '...(/terminal/i.test(how) ? { from: "terminal" } : / in Tasks$/.test(how) ? { from: "tasks" } : {}) }'],
            "service/main.ts": ['"act", { from: "voice", type: body?.type }', '"feature", { from: "web", type: "voice-call" }', '"send", { from: "voice" }'],
            "web/src/dictation.ts": ["'feature', { type: 'dictation' }"],
            "web/src/kernel.ts": ["'error', { type: a.type, status: r.status }"],
            "web/src/usage.ts": ["'act', { type: a.type, ...(a.type === 'setting' && typeof a.key === 'string' ? { key: a.key } : {}) }", "'send'",
                                 "'view', { ...shown.fields, ms: now - shown.since }"],
        }
        copies = {f"mods/{m}/{x}" for m in os.listdir(J("mods")) for x in ("usage.js", "core/usage.js")}
        got = {}
        for top in ("core", "lib", "mods", "service", "web/src", "web/plugins", "web/shared"):
            for d, dirs, names in os.walk(J(top)):
                dirs[:] = [x for x in dirs if x not in ("node_modules", "dist") and x[0] != "."]
                for n in names:
                    rel = os.path.relpath(os.path.join(d, n), ROOT)
                    if not n.endswith((".js", ".ts", ".tsx")) or ".test." in n or rel in copies:
                        continue
                    text = re.sub(r"(?m)^\s*(//|\*|/\*).*$", "", text_of(d, n))
                    if not re.search(r"""from ['"][./\w]*usage(\.js|\.ts)?['"]""", text) and rel not in want:
                        continue
                    calls = [inside(text, m.end()) for m in re.finditer(r"""(?:^|[^.\w])(?:note|noteUsage)\((?=['"](?:view|act|send|feature|error|ask)['"])""", text)]
                    if calls:
                        got[rel] = sorted(calls)
        self.assertEqual(got, {k: sorted(v) for k, v in want.items()})
        # and the one way in past note(): the web app's batch, cleaned like the rest
        records = [f for f in os.listdir(J("service")) if f.endswith(".ts") and ".test." not in f and re.search(r"[^.\w]record\(", text_of("service", f))]
        self.assertEqual(sorted(records), ["main.ts", "usage.ts"])

    def test_nothing_else_reads_the_log(self):
        """Whoever names the file: its writer, Delete, stats (the asks' times), the help for the person's own Assistant. Not a voice call,
        whose words go to ElevenLabs, nor an artifact, feedback or the web app's pages."""
        named = set()
        for top in ("bin", "core", "lib", "mods", "service", "web/src", "web/plugins", "web/shared", "templates"):
            for d, dirs, names in os.walk(J(top)):
                dirs[:] = [x for x in dirs if x not in ("node_modules", "dist", "__pycache__") and x[0] != "."]
                for n in names:
                    if ".test." in n:
                        continue
                    try:
                        text = text_of(d, n)
                    except (UnicodeDecodeError, OSError):
                        continue
                    if re.search(r"usage(\.1)?\.jsonl", re.sub(r"(?m)^\s*(//|\*|/\*|#).*$", "", text)):
                        named.add(re.sub(r"^mods/[\w-]+/(core/)?(usage|settings)\.js$", r"copy of \2", os.path.relpath(os.path.join(d, n), ROOT)))
        self.assertEqual(named, {"core/usage.js", "core/settings.js", "copy of usage", "copy of settings", "mods/tasks/bin/herdr_task/help.py",
                                 "mods/tasks/bin/herdr_task/stats.py"})


if __name__ == "__main__":
    unittest.main()
