import * as APc from "../core/autopilot.js";
import { expect, test } from "bun:test";
import { mkdtempSync, writeFileSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// a throwaway settings file, never ~/.herdr/shepherdr.json
const file = join(mkdtempSync(join(tmpdir(), "shep-settings-")), "skepr.json");
writeFileSync(file, JSON.stringify({ everywhere: { machine: { start_load: 2 } }, spaces: { sp1: { folder: "/x" } } }));
process.env.HERDR_TASK_SETTINGS = file;
const { Settings } = await import("./settings.ts");
const CORE: any = await import("../core/settings.js");

test("the Tasks rows say the window's words, and a change keeps the rest of the file", () => {
  const s = new Settings();
  s.start();
  const tasks = s.sections("https://box/skepr/").find((x) => x.name === "Tasks" && x.level === "all")!;
  expect(tasks.rows.find((r) => r.key === "tasks.merge")).toMatchObject({ value: "When I accept", options: ["When I accept", "After checks", "Right away"] });
  s.set("tasks.merge", "After checks");
  s.set("tasks.max_running", "40");
  s.set("tasks.proof", "Off");
  s.set("tasks.overload", "35× cores");
  const f = JSON.parse(readFileSync(file, "utf8"));
  expect(f.everywhere.tasks).toEqual({ merge: "checks", max_running: 10, proof: false, overload: 35 });
  expect(f.everywhere.machine).toEqual({ start_load: 2 });
  expect(f.spaces.sp1.folder).toBe("/x");
  expect(() => s.set("tasks.merge", "Whenever")).toThrow();
  expect(() => s.set("secrets.vault", "x")).toThrow();
});

test("a space's own values go in its layer with its folder, and Reset drops them", () => {
  const s = new Settings();
  s.start();
  const scope = { id: "sp2", name: "web", machine: null, folder: "/repo" };
  s.set("tasks.merge", "Right away", "sp2", scope);
  s.set("role.worker", JSON.stringify({ agent: "codex", model: "gpt-5", effort: "high" }), "sp2", scope);
  let f = JSON.parse(readFileSync(file, "utf8"));
  expect(f.spaces.sp2).toEqual({ folder: "/repo", name: "web", tasks: { merge: "auto" }, worker: { agent: "codex", model: "gpt-5", effort: "high", fast: false, perm: null } });
  const tasks = s.sections(null, [scope]).find((x) => x.name === "Tasks" && x.level === "sp2")!;
  // as the window's: "Set for this space · Reset", Reset back to Everywhere's; Base branch only in a space's own
  expect(tasks.rows.find((r) => r.key === "tasks.merge")).toMatchObject({ value: "Right away", inherits: { from: "Every space" } });
  expect(tasks.rows.find((r) => r.key === "tasks.base")).toMatchObject({ label: "Base branch", text: true, placeholder: "Its current branch" });
  s.set("tasks.merge", null, "sp2", scope);
  f = JSON.parse(readFileSync(file, "utf8"));
  expect(f.spaces.sp2.tasks).toBeUndefined();
  expect(() => s.set("tasks.merge", "Right away", "sp3", null)).toThrow();
});

test("pi and opencode can be a space's Worker (SF-125), pi alone its Reviewer, neither an Assistant", () => {
  const s = new Settings();
  s.start();
  const scope = { id: "sp9", name: "web", machine: null, folder: "/repo" };
  s.set("role.worker", JSON.stringify({ agent: "pi", model: "anthropic/claude-sonnet-5-5", effort: "medium" }), "sp9", scope);
  s.set("role.worker", JSON.stringify({ agent: "opencode", perm: "auto" }), "sp9", scope);
  s.set("role.reviewer", JSON.stringify({ agent: "pi", model: "anthropic/claude-sonnet-5-5" }), "sp9", scope);
  expect(JSON.parse(readFileSync(file, "utf8")).spaces.sp9.worker).toMatchObject({ agent: "opencode", perm: "auto" });
  expect(() => s.set("role.reviewer", JSON.stringify({ agent: "opencode" }), "sp9", scope)).toThrow();
  expect(() => s.set("role.coordinator", JSON.stringify({ agent: "pi" }), "sp9", scope)).toThrow();
  expect(() => s.set("role.worker", JSON.stringify({ agent: "pi", perm: "auto" }), "sp9", scope)).toThrow();
});

test("Before the agent starts (#1197): a space's own command, in a monospace box before the notes", () => {
  const s = new Settings();
  s.start();
  const scope = { id: "sp7", name: "pi", machine: null, folder: "/pi" };
  const rows = () => s.sections(null, [scope]).find((x) => x.name === "Tasks" && x.level === "sp7")!.rows;
  const row = () => rows().find((r) => r.key === "tasks.setup")!;
  expect(row()).toMatchObject({ label: "Before the agent starts", multiline: true, mono: true, value: "", placeholder: "bun install" });
  // first of the boxes: it runs before the agent reads the notes
  const keys = rows().map((r) => r.key);
  expect(keys.indexOf("tasks.setup")).toBe(keys.indexOf("tasks.start_notes") - 1);
  s.set("tasks.setup", "ln -s ../../node_modules .", "sp7", scope);
  expect(JSON.parse(readFileSync(file, "utf8")).spaces.sp7.tasks.setup).toBe("ln -s ../../node_modules .");
  expect(row()).toMatchObject({ value: "ln -s ../../node_modules ." });
  s.set("tasks.setup", null, "sp7", scope);
  expect(JSON.parse(readFileSync(file, "utf8")).spaces.sp7.tasks).toBeUndefined();
  // the notes keep their keys
  s.set("tasks.start_notes", "Read the README", "all");
  expect(JSON.parse(readFileSync(file, "utf8")).everywhere.tasks.start_notes).toBe("Read the README");
  s.set("tasks.start_notes", null, "all");
});

test("Branch names (#570): Everywhere's or a space's own pattern, checked before it's kept", () => {
  const s = new Settings();
  s.start();
  const scope = { id: "sp6", name: "api", machine: null, folder: "/api" };
  const row = (level: string) => s.sections(null, [scope]).find((x) => x.name === "Tasks" && x.level === level)!.rows.find((r) => r.key === "tasks.branch")!;
  expect(row("all")).toMatchObject({ label: "Branch names", text: true, value: "", placeholder: "task/{n}-{slug}" });
  s.set("tasks.branch", "feat/{key}-{slug}", "all");
  s.set("tasks.branch", " {key} ", "sp6", scope);
  const f = JSON.parse(readFileSync(file, "utf8"));
  expect(f.everywhere.tasks.branch).toBe("feat/{key}-{slug}");
  expect(f.spaces.sp6.tasks.branch).toBe("{key}");
  expect(row("sp6")).toMatchObject({ value: "{key}", inherits: { value: "feat/{key}-{slug}", from: "Every space" } });
  expect(() => s.set("tasks.branch", "feat/{slug}", "all")).toThrow("Put {n} or {key} in it");
  expect(() => s.set("tasks.branch", "a b/{n}", "all")).toThrow("isn't a name git allows");
  s.set("tasks.branch", "", "sp6", scope);
  expect(JSON.parse(readFileSync(file, "utf8")).spaces.sp6.tasks).toBeUndefined();
});

test("Autopilot: Everywhere's unless a space sets its own, kept with the rest and sent to its machine", async () => {
  const { pushBody } = await import("./settings.ts");
  const s = new Settings();
  s.start();
  const web = { id: "sp4", name: "web", machine: null, folder: "/web" }, api = { id: "pi/sp5", name: "api", machine: "pi", folder: "/api" };
  const pilot = { everywhere: { every: "every 60 minutes", events: ["ready"], words: "Keep it green." } };
  s.set("autopilot.every", "weekdays 9:00", "pi/sp5", api);
  s.set("autopilot.heartbeat", "Only the API.", "pi/sp5", api);
  s.set("autopilot.events", "merged,ready", "all");
  let f = JSON.parse(readFileSync(file, "utf8"));
  expect(f.spaces["pi/sp5"].autopilot).toEqual({ every: "weekdays 9:00", heartbeat: "Only the API." });
  expect(f.everywhere.autopilot).toEqual({ events: ["ready", "merged"] });
  expect(JSON.parse(pushBody(f, "pi")).spaces.sp5.autopilot.every).toBe("weekdays 9:00");
  const page = (level: string) => s.sections(null, [web, api], ["pi"], "box", pilot).find((x) => x.name === "Autopilot" && x.level === level)!;
  const row = (level: string, key: string) => page(level).rows.find((r) => r.key === key)!;
  expect(row("pi/sp5", "autopilot.every")).toMatchObject({ value: "weekdays 9:00", inherits: { value: "Every hour", from: "Every space" } });
  expect(row("pi/sp5", "autopilot.events")).toMatchObject({ value: "ready,merged" });
  expect(row("pi/sp5", "autopilot.events").inherits).toBeUndefined();
  expect(row("sp4", "autopilot.every")).toMatchObject({ value: "every 60 minutes" });
  expect(row("sp4", "autopilot.heartbeat")).toMatchObject({ value: "Keep it green." });
  expect(row("all", "autopilot.every").others).toEqual([{ id: "pi/sp5", name: "api" }]);
  expect(() => s.set("autopilot.events", "lunch", "all")).toThrow();
  // a space's Direction: one line; empty, none (Everywhere's page has no Direction row)
  s.set("autopilot.direction", "  Launch the\n  shop ", "sp4", web);
  expect(JSON.parse(readFileSync(file, "utf8")).spaces.sp4.autopilot).toEqual({ direction: "Launch the shop" });
  expect(row("sp4", "autopilot.direction")).toMatchObject({ value: "Launch the shop", text: true });
  expect(row("all", "autopilot.direction")).toBeUndefined();
  s.set("autopilot.direction", "", "sp4", web);
  expect(JSON.parse(readFileSync(file, "utf8")).spaces.sp4.autopilot).toBeUndefined();
  // an earlier version's starter in Settings shows as today's
  s.set("autopilot.heartbeat", APc.OLD_STARTERS[0], "sp4", web);
  expect(row("sp4", "autopilot.heartbeat").value).toBe(APc.STARTER);
  s.set("autopilot.heartbeat", null, "sp4", web);
  expect(page("all").about).toContain("push the project forward");
  expect(page("all").about).toContain("never asking you");
  // Reset: back to Everywhere's
  s.set("autopilot.every", null, "pi/sp5", api);
  s.set("autopilot.heartbeat", null, "pi/sp5", api);
  f = JSON.parse(readFileSync(file, "utf8"));
  expect(f.spaces["pi/sp5"].autopilot).toBeUndefined();
  // without its add-on, no page
  expect(s.sections(null, [web], [], "box", null).some((x) => x.name === "Autopilot")).toBe(false);
});

test("machine limits: the page's words, the file's own units, and this computer as local", () => {
  const s = new Settings();
  s.start();
  s.sections(null, [], [], "box");
  s.set("machine.start_load", "1.5× cores", "all");
  s.set("machine.start_memory", "off", "m:box");
  s.set("machine.worker_memory", "4 GB", "m:box");
  const f = JSON.parse(readFileSync(file, "utf8"));
  expect(f.everywhere.machine.start_load).toBe(1.5);
  expect(f.machines.local.machine).toEqual({ start_memory: null, worker_memory: 4 });
  expect(() => s.set("machine.worker_memory", "3 GB", "all")).toThrow();
});

test("another machine's space keeps its machine/id key, and its machine is sent only its own", async () => {
  const { pushBody } = await import("./settings.ts");
  const s = new Settings();
  s.start();
  s.set("tasks.merge", "Right away", "vm/sp9", { id: "vm/sp9", name: "api", machine: "vm", folder: "/srv/api" });
  const f = JSON.parse(readFileSync(file, "utf8"));
  expect(f.spaces["vm/sp9"]).toMatchObject({ machine: "vm", folder: "/srv/api", tasks: { merge: "auto" } });
  const sent = JSON.parse(pushBody(f, "vm"));
  expect(sent).toMatchObject({ pushed_from: "herdr-app", here: "vm", spaces: { sp9: { folder: "/srv/api" } } });
  expect(Object.keys(sent.spaces)).toEqual(["sp9"]);
});

test("a machine that isn't connected, a prototype key, or an unreadable file is refused, and nothing is written", () => {
  const s = new Settings();
  s.start();
  s.sections(null, [], ["vm"], "box");
  const before = readFileSync(file, "utf8");
  expect(() => s.set("machine.start_load", "2× cores", "m:__proto__")).toThrow("isn't connected");
  expect(() => s.set("machine.start_load", "2× cores", "m:typo")).toThrow("isn't connected");
  expect(({} as any).machine).toBeUndefined();
  expect(readFileSync(file, "utf8")).toBe(before);
  writeFileSync(file, "{ half");
  expect(() => s.set("tasks.merge", "Right away")).toThrow();
  expect(readFileSync(file, "utf8")).toBe("{ half");
  writeFileSync(file, before);
});

test("Machines is one page as the window's: every machine's limits, then each machine's block (key@machine)", () => {
  const s = new Settings();
  s.start();
  const page = s.sections(null, [], ["vm"], "box").filter((x) => x.name === "Machines");
  expect(page.length).toBe(1);
  expect(page[0].rows.find((r) => r.key === "machine.home@local")).toMatchObject({ group: "This computer", value: "on" });
  expect(page[0].rows.find((r) => r.key === "machine.home@vm")).toMatchObject({ group: "vm", value: "off" });
  s.set("machine.worker_memory@vm", "8 GB");
  const f = JSON.parse(readFileSync(file, "utf8"));
  expect(f.machines.vm.machine.worker_memory).toBe(8);
});

test("the queue limit is in × cores: 6 in a few presses, a kept value between two steps stays, an older page's percent still counts (SF-199)", async () => {
  const C: any = await import("../core/settings.js");
  const s = new Settings();
  s.start();
  const kept = () => JSON.parse(readFileSync(file, "utf8")).everywhere.machine.start_load;
  const row = () => s.sections(null, [], ["vm"], "box").find((x) => x.name === "Machines")!.rows.find((r) => r.key === "machine.start_load")!;
  s.set("machine.start_load", null, "all");
  expect(row()).toMatchObject({ label: "Processor queue above, for 1 minute", value: "1× cores", stepFrom: "1× cores" });
  expect(row().steps?.[0]).toBe("0.25× cores");
  let v = 1, presses = 0;
  while (v < 6) { v = C.loadStep(v, 1); presses++; }
  expect([v, presses]).toEqual([6, 6]);
  // what the page sends for each step is what the window writes for it
  for (const x of C.LOAD_STEPS) { s.set("machine.start_load", C.loadWord(x), "all"); expect(kept()).toBe(x); }
  s.set("machine.start_load", "175%", "all");
  expect(kept()).toBe(1.75);
  const { steps, value } = row(), at = steps!.indexOf(value);
  expect([steps![at - 1], value, steps![at + 1]]).toEqual(["1.5× cores", "1.75× cores", "2× cores"]);
  expect([C.loadStep(1.75, -1), C.loadStep(1.75, 1), C.loadStep(15, 1), C.loadStep(0.25, -1)]).toEqual([1.5, 2, 15, 0.25]);
  for (const no of ["150", "0", "-1", "x", "2000%"]) expect(() => s.set("machine.start_load", no, "all")).toThrow();
  expect(kept()).toBe(1.75);
  s.set("machine.start_load", "Off", "all");
  expect(kept()).toBeNull();
  // the two limits by load tell themselves apart by their time
  expect([row().label, C.MACHINES.overload.title]).toEqual(["Processor queue above, for 1 minute", "Processor queue above, for 5 minutes"]);
});

test("Agents and Tasks say the window's words: the model button, Other CLI, Must fix only with a review", async () => {
  writeFileSync(file, "{}");
  const C: any = await import("../core/settings.js");
  const s = new Settings();
  s.start();
  s.choices = C.choicesFrom({ claude: { model: "opus[1m]", effort: "high", per: {} }, codex: { models: [{ id: "gpt-5", label: "GPT-5", efforts: ["low", "high"] }] } });
  const agents = s.sections(null).find((x) => x.name === "Agents" && x.level === "all")!;
  expect(agents.rows.map((r) => r.label)).toEqual(["Assistant", "Workers", "Reviewer", "Backup agent", "Emoji reactions", "Suggest my next message", "Report problems with Skepr", "Reopen my sessions after a restart"]);
  expect(agents.rows[0].value).toBe("Opus 5.6 · 1M · High");
  expect(agents.rows[2]).toMatchObject({ value: "Other CLI (Codex)", agent: { unset: true, other: false } });
  const tasks = s.sections(null).find((x) => x.name === "Tasks" && x.level === "all")!;
  expect(tasks.rows.some((r) => r.key === "tasks.must_fix")).toBe(false);
  // SF-137, on Machines since SF-263: the long overload, on by default
  expect(tasks.rows.some((r) => r.key === "tasks.overload")).toBe(false);
  expect(s.sections(null).find((x) => x.name === "Machines")!.rows.find((r) => r.key === "machine.overload")).toMatchObject({ value: "25× cores",
    options: ["Off", "15× cores", "25× cores", "35× cores"], label: C.MACHINES.overload.title, hint: C.MACHINES.overload.about });
  expect(tasks.rows.find((r) => r.key === "tasks.max_running")).toMatchObject({ hint: C.ABOUT["tasks.max_running"], steps: ["1", "2", "3", "4", "5", "6", "7", "8", "9", "10"] });
  const web = s.sections({ on: true, link: "https://box/skepr/", why: null }).find((x) => x.name === "Phone & web")!;
  expect(web.rows.map((r) => r.label)).toEqual(["Skepr on the web", "Link"]);
  expect(web.rows[0].hint).toBe("On, private to your tailnet.");
});

// SHEP-48: Reactions, one Agents row for every agent: on by default, off Everywhere, a space's own on, Reset back
test("Reactions: on by default for every agent, Everywhere's or a space's own", () => {
  writeFileSync(file, "{}");
  const s = new Settings();
  s.start();
  const sp = { id: "sp7", name: "shop", machine: null, folder: "/shop" };
  const row = (level: string) => s.sections(null, [sp]).find((x) => x.name === "Agents" && x.level === level)!.rows;
  expect(row("all").find((r) => r.key === "agents.reactions")).toMatchObject({ key: "agents.reactions", label: "Emoji reactions", value: "on", options: ["on", "off"], hint: CORE.REACTIONS.about });
  expect(CORE.REACTIONS.about).not.toMatch(/Assistant/);
  s.set("agents.reactions", "off", "all");
  let f = JSON.parse(readFileSync(file, "utf8"));
  expect(f.everywhere.agents).toEqual({ reactions: false });
  expect(row("sp7").find((r) => r.key === "agents.reactions")).toMatchObject({ value: "off" });
  s.set("agents.reactions", "on", "sp7", sp);
  f = JSON.parse(readFileSync(file, "utf8"));
  expect(f.spaces.sp7.agents).toEqual({ reactions: true });
  expect(row("sp7").find((r) => r.key === "agents.reactions")).toMatchObject({ value: "on", inherits: { value: "off", from: "Every space" } });
  expect(row("all").find((r) => r.key === "agents.reactions")?.others).toEqual([{ id: "sp7", name: "shop" }]);
  // the same as what it would inherit unsets it; Reset too; back on Everywhere is the default again
  s.set("agents.reactions", null, "sp7", sp);
  s.set("agents.reactions", "on", "all");
  f = JSON.parse(readFileSync(file, "utf8"));
  expect(f.spaces.sp7.agents).toBeUndefined();
  expect(f.everywhere.agents).toBeUndefined();
  expect(() => s.set("agents.reactions", "maybe", "all")).toThrow();
});

// SHEP-48: SHEP-42 kept it as the Assistant's (assistant.reactions): read as the Agents row, moved on the next change
test("Reactions set as the Assistant's before still apply, and move to agents on a change", () => {
  writeFileSync(file, JSON.stringify({ everywhere: { assistant: { reactions: false } }, spaces: { sp7: { folder: "/shop", assistant: { reactions: true } } } }));
  const s = new Settings();
  s.start();
  const sp = { id: "sp7", name: "shop", machine: null, folder: "/shop" };
  const row = (level: string) => s.sections(null, [sp]).find((x) => x.name === "Agents" && x.level === level)!.rows.find((r) => r.key === "agents.reactions");
  // the person's own are on: on, and the line says the agents' are off
  expect(row("all")).toMatchObject({ value: "on", hint: CORE.reactionsNow(false, true).about });
  expect(row("sp7")).toMatchObject({ value: "on", inherits: { value: "off", from: "Every space" } });
  // its old key still sets it (a page from before), written as agents'
  s.set("assistant.reactions", "on", "all");
  const f = JSON.parse(readFileSync(file, "utf8"));
  expect(f.everywhere).toEqual({});
  expect(f.spaces.sp7).toEqual({ folder: "/shop", agents: { reactions: true } });
  expect(CORE.upgradeReactions({ everywhere: { assistant: { reactions: false }, agents: { reactions: true } } })).toEqual({ everywhere: { agents: { reactions: true } } });
});

// SHEP-78: Feedback offers, on by default, per space as Reactions; no repo to choose (SF-262)
test("Feedback offers, and no repo to choose", () => {
  writeFileSync(file, "{}");
  const s = new Settings();
  s.start();
  const sp = { id: "sp7", name: "shop", machine: null, folder: "/shop" };
  const row = (level: string) => s.sections(null, [sp]).find((x) => x.name === "Agents" && x.level === level)!.rows;
  expect(row("all").find((r) => r.key === "agents.feedback")).toMatchObject({ label: "Report problems with Skepr", value: "on", options: ["on", "off"] });
  expect(row("all").find((r) => r.key === "agents.feedback_repo")).toBeUndefined();
  s.set("agents.feedback", "off", "sp7", sp);
  const f = JSON.parse(readFileSync(file, "utf8"));
  expect(f.spaces.sp7.agents).toEqual({ feedback: false });
  // one saved before is left in the file and read by nothing
  writeFileSync(file, JSON.stringify({ everywhere: { agents: { feedback_repo: "acme/shep" } } }));
  expect(row("all").find((r) => r.key === "agents.feedback")).toMatchObject({ value: "on" });
  expect(() => s.set("agents.feedback_repo", "acme/x", "all")).toThrow();
});

// SF-197: the person's own sessions after a restart: on by default, one switch for every space
test("Your sessions come back: Everywhere's only, on unless turned off", () => {
  writeFileSync(file, "{}");
  const s = new Settings();
  s.start();
  const sp = { id: "sp7", name: "shop", machine: null, folder: "/shop" };
  const row = (level: string) => s.sections(null, [sp]).find((x) => x.name === "Agents" && x.level === level)!.rows.find((r) => r.key === "agents.comeback");
  expect(row("all")).toMatchObject({ label: "Reopen my sessions after a restart", value: "on", options: ["on", "off"] });
  expect(row("sp7")).toBeUndefined();
  s.set("agents.comeback", "off", "all");
  expect(JSON.parse(readFileSync(file, "utf8")).everywhere.agents).toEqual({ comeback: false });
  expect(row("all")).toMatchObject({ value: "off" });
  expect(() => s.set("agents.comeback", "off", "sp7", sp)).toThrow();
  expect(() => s.set("agents.comeback", "maybe", "all")).toThrow();
  s.set("agents.comeback", "on", "all");
  expect(JSON.parse(readFileSync(file, "utf8")).everywhere?.agents).toBeUndefined();
});

test("Extra flags (#1222): a box per CLI, Everywhere's or a space's own, kept as herdr-task's list", () => {
  const s = new Settings();
  s.start();
  const scope = { id: "sp7", name: "api", machine: null, folder: "/api" };
  const row = (level: string, cli: string) => s.sections(null, [scope]).find((x) => x.name === "Tasks" && x.level === level)!.rows.find((r) => r.key === `tasks.${cli}_flags`)!;
  expect(row("all", "claude")).toMatchObject({ label: "Claude Code flags", text: true, value: "", placeholder: "--advisor opus" });
  expect(row("all", "codex")).toMatchObject({ label: "Codex flags", text: true, value: "" });
  s.set("tasks.claude_flags", JSON.stringify(["--advisor=opus", "--name=a b"]), "all");
  s.set("tasks.claude_flags", "[]", "sp7", scope);
  const f = JSON.parse(readFileSync(file, "utf8"));
  expect(f.everywhere.tasks.claude_flags).toEqual(["--advisor=opus", "--name=a b"]);
  expect(f.spaces.sp7.tasks.claude_flags).toEqual([]);
  expect(row("all", "claude").value).toBe("--advisor=opus '--name=a b'");
  expect(row("sp7", "claude")).toMatchObject({ value: "none", inherits: { value: "--advisor=opus '--name=a b'", from: "Every space" } });
  expect(() => s.set("tasks.codex_flags", JSON.stringify(["a prompt"]), "all")).toThrow("Not a list of flags.");
  s.set("tasks.claude_flags", null, "sp7", scope);
  expect(JSON.parse(readFileSync(file, "utf8")).spaces.sp7.tasks).toBeUndefined();
});

test("SHEP-275: When a task is accepted is a command box under the notes, Everywhere's or a space's own", () => {
  const s = new Settings();
  s.start();
  const scope = { id: "sp3", name: "api", machine: null, folder: "/api" };
  s.set("tasks.accept_command", 'dropdb --if-exists "test_$HERDR_TASK_ID"', "sp3", scope);
  const f = JSON.parse(readFileSync(file, "utf8"));
  expect(f.spaces.sp3.tasks).toEqual({ accept_command: 'dropdb --if-exists "test_$HERDR_TASK_ID"' });
  const tasks = s.sections(null, [scope]).find((x) => x.name === "Tasks" && x.level === "sp3")!;
  const keys = tasks.rows.map((r) => r.key);
  expect(keys.slice(-3)).toEqual(["tasks.start_notes", "tasks.finish_notes", "tasks.accept_command"]);
  expect(tasks.rows.at(-1)).toMatchObject({ label: "When a task is accepted", multiline: true, mono: true, value: 'dropdb --if-exists "test_$HERDR_TASK_ID"' });
  s.set("tasks.accept_command", null, "sp3", scope);
  expect(JSON.parse(readFileSync(file, "utf8")).spaces.sp3.tasks?.accept_command).toBeUndefined();
});

test("Web: Remote access on the serving machine, the link by the mode", () => {
  const s = new Settings();
  const web = (w: any) => s.sections({ on: true, why: null, ...w }, [], [], "box").find((x) => x.name === "Phone & web")!;
  const cf = { mode: "cloudflare", host: "shep.example.com", team: "t", aud: "a".repeat(64), email: "me@example.com" };
  const on = web({ link: "https://shep.example.com/skepr/", remote: cf });
  expect(on.rows.find((r) => r.key === "web.remote")).toMatchObject({ value: "Cloudflare", options: ["Tailscale", "Cloudflare", "Nothing"], remote: cf });
  expect(on.rows.find((r) => r.key === "web.link")!.copy).toBe("https://shep.example.com/skepr/");
  expect(on.rows[0].hint).toContain("behind Cloudflare Access");
  expect(web({ link: "https://box.tailnet.example/skepr/", remote: { mode: "tailscale" } }).rows[0].hint).toBe("On, private to your tailnet.");
  const off = web({ link: null, why: "Remote access is off.", remote: { mode: "off" } });
  expect(off.rows.find((r) => r.key === "web.link")).toBeUndefined();
  expect(off.rows.find((r) => r.key === "web.remote")!.value).toBe("Nothing");
  // another machine serves it: its own setting applies there
  const elsewhere = web({ link: "x", remote: { mode: "tailscale" }, serve: { rows: [{ name: "vm", label: "vm", serves: true, state: "connected" }], host: "vm", reachable: true, moving: null, error: null } });
  expect(elsewhere.rows.find((r) => r.key === "web.remote")).toBeUndefined();
});
