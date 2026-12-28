// The window of the approved picture of the Agents tab (SF-220): 30 agents in eight spaces, three of them on another machine, four
// quiet for more than a day. Invented names. Not a test file itself.
import { open } from "./window.js";

const CLAUDE = { key: "claude", name: "Claude Code", icon: "icons/claude.svg", tint: true, agent: true };
export const MIN = 60000, HOUR = 60 * MIN, DAY = 24 * HOUR;
const COORD = { "herdr.role": "coordinator" };

// A space: [id, sessions]; a session: [address, name, status, minutes in it, more]; more: labels, kids (the same, workers), seen.
const work = (address, name, status, min, task, more = {}) => [address, name, status, min, { labels: { "herdr.task": task }, ...more }];
const review = (address, status, min, task) => [address, "review", status, min, { labels: { "herdr.task": task, "herdr.role": "reviewer" } }];
export const THIRTY = [
  ["shop-site", [["t1", "Assistant", "working", 4, { labels: COORD, kids: [
    work("w1", "card form", "working", 12, "shop#1"), work("w2", "balance check", "blocked", 8, "shop#2"),
    work("w3", "receipt", "idle", 6, "shop#3", { kids: [review("r3", "working", 6, "shop#3")] }), work("w4", "payment retries", "error", 21, "shop#4")] }],
  ["t3", "card layout", "idle", 90], ["t2", "Lead", "idle", 200]]],
  ["shop-api", [["t4", "Assistant", "idle", 50, { labels: COORD, kids: [work("w5", "refund route", "idle", 14, "api#5")] }], ["t5", "docs lookup", "idle", 70]]],
  ["atlas-web", [["t6", "Assistant", "working", 2, { labels: COORD, kids: [
    work("w6", "faster tiles", "working", 48, "atlas#6"), work("w7", "search page", "idle", 3, "atlas#7", { kids: [review("r7", "working", 3, "atlas#7")] })] }],
  ["t7", "map colours", "working", 1]]],
  ["atlas-docs", [["t8", "Assistant", "idle", 40, { labels: COORD }], ["t9", "style guide", "done", 30]]],
  ["notes", [["t10", "Assistant", "idle", 300, { labels: COORD }], ["t11", "trip plan", "idle", 5 * 1440 + 9]]],
  ["vm-demo/billing", [["vm-demo/t1", "Assistant", "idle", 60, { labels: COORD, kids: [work("vm-demo/w1", "invoice pages", "working", 33, "billing#1"), work("vm-demo/w2", "tax rules", "working", 5, "billing#2")] }],
    ["vm-demo/t2", "price table", "idle", 1440 + 9]]],
  ["vm-demo/data-jobs", [["vm-demo/t3", "Assistant", "working", 9, { labels: COORD, kids: [work("vm-demo/w3", "nightly import", "blocked", 61, "data#3"), work("vm-demo/w4", "csv cleanup", "idle", 6 * 1440 + 9, "data#4")] }],
    ["vm-demo/t4", "Lead", "idle", 45], ["vm-demo/t5", "old report", "idle", 4 * 1440 + 9]]],
  ["vm-demo/backup", [["vm-demo/t6", "Assistant", "idle", 80, { labels: COORD }]]],
];
export const PROJECTS = { version: 1, machine: "mac-a", projects: {
  shop: { title: "Shop", lead: "tab:shop-site#Lead", members: ["shop-api"] },
  atlas: { title: "Atlas", color: "violet", lead: "atlas-web", members: ["atlas-docs"] },
  billing: { title: "Billing", color: "blue", lead: "vm-demo/billing", members: [] },
  data: { title: "Data", color: "copper", lead: "tab:vm-demo/data-jobs#Lead", members: [] },
} };
// A few agents; and hardly anything but the quiet.
export const FEW = [
  ["shop-site", [["t1", "Assistant", "working", 4, { labels: COORD, kids: [work("w1", "card form", "blocked", 2, "shop#1"), work("w3", "receipt", "idle", 6, "shop#3", { kids: [review("r3", "error", 6, "shop#3")] })] }], ["t2", "Lead", "idle", 20]]],
  ["notes", [["t10", "Assistant", "idle", 30, { labels: COORD }]]],
];
export const ONE_SHOP = { version: 1, machine: "mac-a", projects: { shop: { title: "Shop", lead: "tab:shop-site#Lead", members: [] } } };

// The window Herdr would tell of: spaces, agents in panes, terminals. shown: the address of the session on screen.
export function windowOf(world, { shown = "t1", now = Date.now(), panes = true } = {}) {
  const out = { spaces: [], agents: [], panes: [], terminals: [], slots: {}, tab: "tab-" + shown };
  const terminal = (address, name, status, min, more = {}, parent = null) => {
    out.terminals.push({ address, parent, name, state: "live", status, status_ms: now - min * MIN, turn: 1, program: CLAUDE, labels: more.labels ?? {} });
    for (const [a, n, s, m, x] of more.kids ?? []) terminal(a, n, s, m, x, address);
  };
  for (const [id, sessions] of world) {
    const machine = id.includes("/") ? id.split("/")[0] : null;
    const tabOf = (address) => (machine ? `${machine}/tab-${address.split("/")[1]}` : "tab-" + address);
    out.spaces.push({ id, machine, name: id.split("/").pop(), active: sessions.some(([a]) => a === shown), tabs: sessions.map(([a, name]) => ({ id: tabOf(a), name, active: a === shown })) });
    for (const [address, name, status, min, more] of sessions) {
      if (panes) {
        out.agents.push({ address, space: id, space_name: id, tab: tabOf(address), tab_name: name, pane: "p-" + address, status: status === "error" ? "blocked" : status, focused: address === shown, program: CLAUDE });
        out.panes.push({ pane: "p-" + address, tab: tabOf(address), focused: address === shown });
      }
      terminal(address, name, status, min, panes ? more : { ...more, labels: { ...more?.labels, "herdr.tab": tabOf(address).split("/").pop() } });
    }
  }
  return out;
}

const machines = (world) => [{ name: null, layout: "ready" }, ...(world.some(([id]) => id.includes("/")) ? [{ name: "vm-demo", layout: "ready" }] : [])];
// The Agents tab on that window. ready: the tasks to accept (their workers say "ready"), with when each became so.
export async function agentsTab({ world = THIRTY, projects = PROJECTS, px = 268, stored = {}, settings = { project_scope: true }, more = {}, ready = [["w5", 14]], ...rest } = {}) {
  const now = Date.now();
  const view = await open({ window: windowOf(world, { now, ...rest }), projects, settings, width: px, stored: { "lists.tab": "agents", ...stored },
    more: { layout: { id: "sidebar", size: { px } }, machines: machines(world), ...more } });
  globalThis.fake.shared["inbox.tasks"] = ready.map(([address, min]) => ({ ref: address, live: [address], kind: "merge", at: now - min * MIN }));
  return view;
}
// Its rows as lines: two spaces a step, a heading's colour as [ ], the words of the row.
export const lines = (root) => {
  const list = root.get("ag-list");
  return list.kids.map((row) => {
    const step = Math.max(0, ((row.arg("pl") ?? 8) - 8) / 14);
    const square = row.all().some((el) => String(el.arg("id") ?? "").startsWith("agents-square-"));
    return "  ".repeat(step) + (square ? "■ " : "") + row.text() + (row.icons().some((i) => i === "chevron-right") ? " ›" : row.icons().includes("spinner") ? " ○" : "");
  });
};
