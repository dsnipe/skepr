// The project's lead as a small pinned tab (SF-223): the tab bar makes it in every space of the project, keeps it last in
// Herdr's order and draws it first; nothing but its menu's Stop lead ends the lead. A small window stands in for Herdr: tab.new,
// tab.move, pane.rename and pane.close do what Herdr's own say they do.
import { beforeEach, describe, expect, mock, test } from "bun:test";
import { fakeHerdr } from "./fake-herdr";
import { built, byId, handler, fakeGpuiBase, fakeGpuiKit } from "./fake-gpui";

let spaces: any[] = [], panes: any[] = [], terminals: any[] = [], kept: Record<string, any> = {}, machines: any[] = [], given: any = {};
let did: string[] = [], ran: any[] = [], opened: any[] = [], made = 0, broken: string | null = null, files: Record<string, string> = {}, mac = true;
const listed = () => spaces.map((s) => ({ machine: null, folder: "/dev/" + s.id, ...s, tabs: s.tabs.map((t: any, i: number) => ({ index: i + 1, status: null, ...t })) }));
const spaceOf = (tab: string) => spaces.find((s) => s.tabs.some((t: any) => t.id === tab));
function closePane(pane: string) {
  const p = panes.find((x) => x.pane === pane);
  panes = panes.filter((x) => x !== p);
  if (p && !panes.some((x) => x.tab === p.tab)) for (const s of spaces) s.tabs = s.tabs.filter((t: any) => t.id !== p.tab);
}
const herdr: Record<string, (a: any) => any> = {
  "tab.new": (a) => {
    const id = "tb-new" + ++made, pane = "p" + (100 + made);
    expect(a.focus).toBe("false");
    spaces.find((s) => s.id === a.space).tabs.push({ id, name: a.name, active: false });
    panes.push({ pane, tab: id, mod: a.mod, terminal: null, name: null, props: JSON.parse(a.props) });
    return { tab: id, pane };
  },
  "pane.rename": (a) => { panes.find((p) => p.pane === a.pane).name = a.name; },
  "pane.close": (a) => closePane(a.pane),
  "tab.move": (a) => { const s = spaceOf(a.id)!, t = s.tabs.find((x: any) => x.id === a.id); s.tabs = s.tabs.filter((x: any) => x !== t); s.tabs.splice(Number(a.index) - 1, 0, t); },
  "space.close": (a) => { spaces = spaces.filter((s) => s.id !== a.id); },
};
mock.module("herdr", () => fakeHerdr({
  home: () => "/h", appHome: () => "/app", hc: async () => ({ code: 0, stdout: "", stderr: "" }), readTextFile: async (p: string) => files[p] ?? null,
  exec: async (bin: string, a: string[]) => {
    if (bin !== "herdr-app") return { code: 1, stdout: "", stderr: "" };
    const args: any = {};
    for (let i = 2; i < a.length; i += 2) args[a[i].slice(2)] = a[i + 1];
    did.push(a[1]);
    if (broken === a[1]) return { code: 1, stdout: "", stderr: "no" };
    return { code: 0, stdout: JSON.stringify(herdr[a[1]](args) ?? {}), stderr: "" };
  },
  shared: (k: string) => kept[k], setShared: (k: string, v: any) => { kept[k] = v; }, layout: () => ({}), settings: () => ({}), machines: () => machines, agents: () => [], focused: () => null,
  theme: () => new Proxy({}, { get: (_t, k) => String(k) }), window: () => ({ platform: mac ? "macos" : "linux" }), props: () => given, keys: () => [{ section: "layout:skepr-projects", keys: "alt-0", action: "tabs-tasks.lead" }],
  panes: () => panes, spaces: listed, terminals: () => terminals, run: (...a: unknown[]) => { ran.push(a); }, openOverlay: (s: unknown) => { opened.push(s); }, closeOverlay: () => {},
  knownAgents: async () => [], nextCommand: () => new Promise(() => {}), watchFolder: () => new Promise(() => {}),
}));
mock.module("gpui-kit", () => fakeGpuiKit());
mock.module("gpui-base", () => fakeGpuiBase());

const { LeadKeeper, EMPTY_MS, GONE_MS } = await import("../mods/tabs-tasks/lead-keeper.js");
const { leadPaneName, leadTabOf, onlyLeadView, showLead, showLeadHere } = await import("../mods/tabs-tasks/lead-tab.js");
const { closeTab, renameTab } = await import("../mods/tabs-tasks/coordinator.js");
const { toAgent, toAlert } = await import("../mods/tabs-tasks/inbox.js");
const { placesFor } = await import("../mods/tabs-tasks/move.js");
const { default: Tabs } = await import("../mods/tabs-tasks/main.js");
const { default: Menu } = await import("../mods/menu-tasks/main.js");
const { default: Pane } = await import("../mods/pane-chat/main.js");
const { spacesFromDoc } = await import("../core/spaces.js");
const { tabMenu } = await import("../core/menus.js");

const CLAUDE = { key: "claude", name: "Claude Code", agent: true };
const PLACES = "projects-sidebar.lead-places";
const lead = (more = {}) => ({ title: "Shop", dark: "#4cc38a", light: "#17693f", address: "t2", space: "infra", tab: "inf2", assistant: false, ...more });
const tab = (id: string, name: string, active = false) => ({ id, name, active });
// The lead lives in infra, in its second tab; site and api are the project's other spaces, notes is in no project.
beforeEach(() => {
  spaces = [
    { id: "infra", name: "shop-infra", active: false, tabs: [tab("inf1", "Assistant", true), tab("inf2", "Lead"), tab("inf3", "zsh")] },
    { id: "site", name: "shop-site", active: true, tabs: [tab("si1", "Assistant", true), tab("si2", "Empty cart page")] },
    { id: "api", name: "shop-api", active: false, tabs: [tab("ap1", "Assistant", true)] },
    { id: "notes", name: "notes", active: false, tabs: [tab("no1", "zsh", true)] },
  ];
  panes = spaces.flatMap((s) => s.tabs).map((t: any, i) => ({ pane: "p" + i, tab: t.id, terminal: "t" + (i + 1), name: null, program: CLAUDE, status: null }));
  terminals = panes.map((p) => ({ address: p.terminal, state: "live", status: "idle", turn: 1, labels: {}, program: CLAUDE, cwd: "/h/dev/shop-infra" }));
  kept = { [PLACES]: { machine: "mac-a", leads: { shop: lead() }, spaces: { infra: "shop", site: "shop", api: "shop" } } };
  machines = [{ name: null, layout: "ready" }];
  did = []; ran = []; opened = []; made = 0; broken = null; files = {}; mac = true; built.length = 0;
});

const cx: any = { notify() {}, stop_propagation() {}, sleep: async () => {}, spawn: (f: any) => f(cx), timer: { after() {}, every() {} }, focus_handle: () => ({ focus() {} }), write_to_clipboard() {} };
const settle = async () => { for (let i = 0; i < 30; i++) await new Promise((r) => setImmediate(r)); };
// The bar looks at each draw; a draw follows each change.
const look = async (keeper: any = new LeadKeeper(), times = 4) => { for (let i = 0; i < times; i++) { keeper.look(cx); await settle(); } return keeper; };
const order = (id: string) => spaces.find((s) => s.id === id).tabs.map((t: any) => t.name);
const views = (id: string) => panes.filter((p) => p.name?.startsWith("lead-tab:") && spaceOf(p.tab)?.id === id);
const later = async (ms: number, work: () => Promise<any>) => { const real = Date.now; Date.now = () => real() + ms; try { return await work(); } finally { Date.now = real; } };

describe("the tab in every space of the project", () => {
  test("made last in Herdr's order, a view that never owns the lead; none in a space of no project; the lead's own space has its real one, last", async () => {
    await look();
    expect(order("site")).toEqual(["Assistant", "Empty cart page", "Lead · Shop"]);
    expect(order("api")).toEqual(["Assistant", "Lead · Shop"]);
    expect(order("infra")).toEqual(["Assistant", "zsh", "Lead"]);
    expect(order("notes")).toEqual(["zsh"]);
    expect(views("site")[0].props).toEqual({ terminal: "t2", copy: true, lead: "shop", machine: "mac-a" });
    expect(did.filter((d) => d === "tab.new").length).toBe(2);
  });
  test("once: looked at again and again, and by a second window or after a restart, there is one", async () => {
    await look(); await look(); await look(new LeadKeeper(), 6);
    expect(did.filter((d) => d === "tab.new").length).toBe(2);
    expect(kept["tabs-tasks.lead-unnamed"]).toEqual([]);
  });
  test("two windows made one each: the older stays, the other goes, the lead runs on", async () => {
    await look();
    const first = views("site")[0].pane;
    spaces[1].tabs.push(tab("tb-other", "Lead · Shop"));
    panes.push({ pane: "p1000", tab: "tb-other", mod: "chat", terminal: null, name: leadPaneName("shop", "mac-a") });
    await look();
    expect(views("site").map((p) => p.pane)).toEqual([first]);
    expect(ran).toEqual([]);
  });
  test("a new tab or a drag puts it back at the end: Alt+1, Alt+2 keep their tabs", async () => {
    await look();
    spaces[1].tabs.push(tab("si3", "npm")); panes.push({ pane: "p50", tab: "si3", terminal: "t50" });
    await look();
    expect(order("site")).toEqual(["Assistant", "Empty cart page", "npm", "Lead · Shop"]);
    spaces[1].tabs.reverse();
    await look();
    expect(order("site").at(-1)).toBe("Lead · Shop");
  });
  test("\"Assistant · Lead\": its own space gets no second tab and its order stays; the others have it", async () => {
    kept[PLACES].leads.shop = lead({ address: "t1", tab: "inf1", assistant: true });
    await look();
    expect(order("infra")).toEqual(["Assistant", "Lead", "zsh"]);
    expect(leadTabOf(listed()[0])).toBeNull();
    expect(views("site").length).toBe(1);
  });
  test("a project without a lead, or nothing told yet: nothing is made, and what is there stays until it is told", async () => {
    await look();
    const before = did.length;
    kept[PLACES] = undefined;
    await look();
    expect([did.length, views("site").length]).toEqual([before, 1]);
    kept[PLACES] = { machine: "mac-a", leads: {}, spaces: {} };
    await look();
    expect([views("site"), views("api")]).toEqual([[], []]);
    expect(order("infra")).toEqual(["Assistant", "zsh", "Lead"]); // the real tab is the person's
  });
  test("the space left the project: its tab goes, what the person put beside the lead stays", async () => {
    await look();
    panes.push({ pane: "p60", tab: views("site")[0].tab, terminal: "t60" });
    delete kept[PLACES].spaces.site;
    await look();
    expect(views("site")).toEqual([]);
    expect(order("site")).toEqual(["Assistant", "Empty cart page", "Lead · Shop"]);
    expect(panes.some((p) => p.pane === "p60")).toBe(true);
  });
  test("the space went to another project: that one's lead", async () => {
    await look();
    kept[PLACES].leads.docs = lead({ title: "Docs", address: "t7", space: "notes", tab: "no1" });
    Object.assign(kept[PLACES].spaces, { site: "docs", notes: "docs" });
    await look();
    expect(views("site").map((p) => p.name)).toEqual([leadPaneName("docs", "mac-a")]);
    expect(order("site").at(-1)).toBe("Lead · Docs");
  });
  test("the lead restarts: the tab stays; gone for longer, it goes; its machine away, it stays", async () => {
    const keeper = await look();
    kept[PLACES].leads.shop.address = null;
    await look(keeper);
    expect(views("site").length).toBe(1);
    kept[PLACES].leads.shop.away = true;
    await later(GONE_MS + 100, () => look(keeper));
    expect(views("site").length).toBe(1);
    delete kept[PLACES].leads.shop.away;
    await look(keeper);
    await later(GONE_MS + 100, () => look(keeper));
    expect(views("site")).toEqual([]);
  });
  test("the last own tab went by itself: the space goes, as Herdr would close it; not at once, a tab may follow", async () => {
    const keeper = await look();
    closePane(panes.find((p) => p.tab === "ap1").pane);
    await look(keeper);
    expect(spaces.some((s) => s.id === "api")).toBe(true);
    await later(EMPTY_MS + 100, () => look(keeper));
    expect(spaces.some((s) => s.id === "api")).toBe(false);
  });
  test("another machine's space: only while its layout is here", async () => {
    spaces.push({ id: "vm-b/sp1", machine: "vm-b", name: "shop-ads", active: false, tabs: [tab("vm-b/x1", "Assistant", true)] });
    panes.push({ pane: "vm-b/p1", tab: "vm-b/x1", terminal: "vm-b/t1" });
    kept[PLACES].spaces["vm-b/sp1"] = "shop";
    machines.push({ name: "vm-b", layout: "unavailable" });
    const keeper = await look();
    expect(views("vm-b/sp1")).toEqual([]);
    machines[1].layout = "ready";
    await look(keeper);
    expect(views("vm-b/sp1").length).toBe(1);
  });
  test("Herdr refuses: tried again later, not at every draw", async () => {
    broken = "tab.new";
    await look(new LeadKeeper(), 12);
    expect(did.filter((d) => d === "tab.new").length).toBe(2); // once a space
  });
  test("a naming that fails: the tabs count all the same, one a space, and are named later, each in its time", async () => {
    broken = "pane.rename";
    const keeper = await look(new LeadKeeper(), 12);
    const n = panes.length;
    expect([did.filter((d) => d === "tab.new").length, did.filter((d) => d === "pane.rename").length]).toEqual([2, 4]); // at making, once more, then it waits
    expect([order("site"), order("api")]).toEqual([["Assistant", "Empty cart page", "Lead · Shop"], ["Assistant", "Lead · Shop"]]);
    broken = null;
    await later(60000, () => look(keeper));
    await look(); // and a window that starts now
    expect(kept["tabs-tasks.lead-unnamed"]).toEqual([]);
    expect([views("site").length, views("api").length, panes.length]).toEqual([1, 1, n]);
  });

  test("Herdr says only the tab it made: its pane is found; a pane closed before it was named is forgotten", async () => {
    const real = herdr["tab.new"];
    herdr["tab.new"] = (a) => ({ tab: real(a).tab });
    broken = "pane.rename";
    const keeper = await look(new LeadKeeper(), 8);
    expect([did.filter((d) => d === "tab.new").length, kept["tabs-tasks.lead-unnamed"].length]).toEqual([2, 2]);
    herdr["tab.new"] = real;
    spaces = spaces.filter((s) => s.id !== "api");
    panes = panes.filter((p) => !p.tab.startsWith("ap") && spaceOf(p.tab));
    await later(120000, () => look(keeper, 1));
    expect(kept["tabs-tasks.lead-unnamed"].length).toBe(1);
  });

  // Two computers show the same space; each has projects of its own.
  const other = (places: any) => { const mine = kept[PLACES]; return async (keeper: any) => { kept[PLACES] = { machine: "mac-b", ...places }; await look(keeper, 2); kept[PLACES] = mine; }; };
  test("another computer that knows nothing of the project leaves the tab: no making and closing without end", async () => {
    const a = new LeadKeeper(), b = new LeadKeeper(), there = other({ leads: {}, spaces: {} });
    for (let i = 0; i < 6; i++) { await look(a, 2); await there(b); }
    expect([did.filter((d) => d === "tab.new").length, did.filter((d) => d === "pane.close").length]).toEqual([2, 0]);
  });
  test("another computer with a lead of its own for the space adds none beside it and doesn't move it", async () => {
    const a = new LeadKeeper(), b = new LeadKeeper();
    const docs = lead({ title: "Docs", address: "t7", space: "notes", tab: "no1" }), home = lead({ title: "Docs", address: "t5", space: "site", tab: "si2" });
    for (const places of [{ leads: { docs }, spaces: { site: "docs" } }, { leads: { docs: home }, spaces: { site: "docs" } }]) {
      const there = other(places);
      for (let i = 0; i < 4; i++) { await look(a, 2); await there(b); }
    }
    expect(views("site").map((p) => p.name)).toEqual([leadPaneName("shop", "mac-a")]);
    expect(did.filter((d) => d === "tab.move").length).toBeLessThanOrEqual(1); // the lead's own space, once
  });
  test("both made one at once: the older stays, each closes only its own", async () => {
    await look();
    const first = views("site")[0].pane;
    spaces[1].tabs.push(tab("tb-other", "Lead · Shop"));
    panes.push({ pane: "p1000", tab: "tb-other", mod: "chat", terminal: null, name: leadPaneName("shop", "mac-b") });
    const a = await look();
    expect(views("site").length).toBe(2); // not ours to close
    await other({ leads: { shop: lead() }, spaces: { site: "shop" } })(new LeadKeeper());
    expect(views("site").map((p) => p.pane)).toEqual([first]);
    void a;
  });
  test("something keeps taking it away: made again later each time", async () => {
    const keeper = new LeadKeeper();
    for (let i = 0; i < 10; i++) { await look(keeper, 2); for (const v of views("site")) closePane(v.pane); }
    expect(did.filter((d) => d === "tab.new").length).toBe(2);
  });
  test("a tab opened while the empty space was about to close: it stays", async () => {
    const keeper = await look();
    closePane(panes.find((p) => p.tab === "ap1").pane);
    await look(keeper);
    spaces[1].tabs.push(tab("si3", "npm")); panes.push({ pane: "p50", tab: "si3", terminal: "t50" }); // a step before the close
    const move = herdr["tab.move"];
    herdr["tab.move"] = (a) => { move(a); spaces[2].tabs.push(tab("ap2", "zsh")); panes.push({ pane: "p51", tab: "ap2", terminal: "t51" }); herdr["tab.move"] = move; };
    await later(EMPTY_MS + 100, () => look(keeper, 1));
    expect(spaces.find((s) => s.id === "api")?.tabs.length).toBe(2);
  });
});

describe("the strip", () => {
  const bar = (room = 0, more = 0) => {
    built.length = 0;
    const v: any = new (Tabs as any)();
    Object.assign(v, { panels: {}, width: 900, room, moreWidth: more, syncPanel: () => {}, widths: { sync() {} }, leadKeeper: { look() {} } });
    if (more) v.tabWidths = new Map(spaces[1].tabs.map((t: any) => [t.id, 150]));
    v.draw(cx);
    return v;
  };
  const said = (e: any, name: string) => e.calls.filter(([n]: [string]) => n === name).map(([, a]: [string, unknown[]]) => a[0]);
  const all = (e: any): any[] => [e, ...e.kids.filter((k: any) => typeof k === "object").flatMap(all)];
  const words = (e: any) => all(e).flatMap((x) => x.kids.filter((k: any) => typeof k !== "object"));
  const src = (e: any) => all(e).filter((x) => x.kind === "svg").flatMap((x) => said(x, "src")).map((s: any) => s.split("/").pop());
  const at = (say: Record<string, unknown>) => { Object.assign(terminals.find((t) => t.address === "t2"), say); };
  beforeEach(async () => { await look(); ran = []; });

  test("first, the sign alone in the project's colour: no word, no close mark, not among the measured tabs", () => {
    bar();
    const e = byId("tab-lead"), row = byId("tabs-bar").kids;
    expect(row.indexOf(e)).toBeLessThan(row.indexOf(byId("tab-scroll")));
    expect([words(e), src(e)]).toEqual([[], ["lead-cells-16.svg"]]);
    expect(all(e).flatMap((x) => said(x, "text_color"))).toContain("#4cc38a");
    expect(built.filter((x) => said(x, "id").some((id: any) => /^(tab|tabw|close)-tb-new/.test(id)))).toEqual([]);
    expect(said(e, "tooltip")).toEqual(["Lead · Shop\n⌥0"]);
    mac = false; bar();
    expect(said(byId("tab-lead"), "tooltip")).toEqual(["Lead · Shop\nAlt+0"]);
  });
  test("a narrow bar: the lead stays, the others go into +N", () => {
    bar(100, 60);
    expect(byId("tab-lead")).toBeDefined();
    expect(words(byId("tabs-more"))).toContain("+1");
  });
  test("works: a ring round smaller cells; asks: ?; an error: !; ready: a dot; each a shape of its own", () => {
    const looks = (say: Record<string, unknown>) => { at(say); bar(); const e = byId("tab-lead"); return [src(e), words(e), Boolean(byId("lead-ready"))]; };
    expect(looks({ status: "working" })).toEqual([["lead-ring.svg", "lead-cells-14.svg"], [], false]);
    expect(looks({ status: "blocked", report: { kind: "question" } })).toEqual([["lead-cells-16.svg"], ["?"], false]);
    expect(looks({ status: "error" })).toEqual([["lead-cells-16.svg"], ["!"], false]);
    expect(looks({ status: "done", turn: 2, report: null })).toEqual([["lead-cells-16.svg"], [], true]);
  });
  test("its question's own words are in the tooltip, read once", async () => {
    kept["inbox.asks"] = [{ id: "t2.1700000000.7", terminal: "t2" }];
    files["/app/data/chat-asks/req/t2.1700000000.7.json"] = JSON.stringify({ tool_name: "AskUserQuestion", tool_input: { questions: [{ question: "Friday or Monday?" }] } });
    bar(); await settle(); bar();
    expect(said(byId("tab-lead"), "tooltip")).toEqual(["Lead · Shop\nquestion: Friday or Monday?\n⌥0"]);
  });
  test("open: the sheet's colour, no tab of the row is open", () => {
    spaces[1].tabs.forEach((t: any) => { t.active = t.name.startsWith("Lead"); });
    bar();
    expect(said(byId("tab-lead"), "bg")).toEqual(["background"]);
    expect(said(byId("tab-si1"), "bg")).toEqual([]);
  });
  test("a click shows it; a tab let go over it moves nothing", () => {
    const v = bar();
    v.pressed = 1;
    handler(byId("tab-lead"), "on_mouse_up")!({}, cx);
    handler(byId("tab-lead"), "on_click")!({}, cx);
    expect([v.pressed, ran]).toEqual([null, [["tab.select", { id: views("site")[0].tab }]]]);
  });
  test("a drag of the others goes by their own places", () => {
    const v = bar();
    v.pressed = 0;
    handler(byId("tab-si2"), "on_mouse_up")!({}, cx);
    expect(ran).toEqual([["tab.move", { id: "si1", index: 2 }]]);
  });
  test("in the lead's own space its real tab is that one, and there is one", () => {
    spaces[0].active = true; spaces[1].active = false;
    bar();
    expect(byId("tab-lead")).toBeDefined();
    expect(byId("tab-inf2")).toBeUndefined();
    handler(byId("tab-lead"), "on_click")!({}, cx);
    expect(ran).toEqual([["tab.select", { id: "inf2" }]]);
  });
  test("a space of no project has none", () => {
    spaces[1].active = false; spaces[3].active = true;
    bar();
    expect(byId("tab-lead")).toBeUndefined();
  });
});

describe("closing and stopping", () => {
  const menu = (id: string, more = {}) => {
    given = { tab: "tab", target: { id, space: "site", ...more }, overlay: "o1" };
    built.length = 0;
    const m: any = new (Menu as any)();
    m.init({}, cx); m.draw(cx);
    const rows = built.flatMap((e) => (e.calls.some(([n, a]: any) => n === "id" && /^mi-\d+$/.test(a[0])) ? [e] : []));
    const all = (e: any): string[] => e.kids.flatMap((k: any) => (typeof k === "object" ? all(k) : [String(k)]));
    return { m, rows: rows.map((r) => all(r)[0]) };
  };
  beforeEach(async () => { await look(); ran = []; opened = []; });

  test("Ctrl+Shift+W does nothing on it, here or in the lead's own space; no rename of the view", () => {
    closeTab(views("site")[0].tab); closeTab("inf2");
    renameTab({ id: views("site")[0].tab, name: "Lead · Shop" });
    expect([ran, opened]).toEqual([[], []]);
  });
  test("it isn't one of the space's own tabs: closing the last own one offers to close the space", () => {
    closeTab("ap1");
    expect(opened[0].props).toMatchObject({ verb: "Close space", command: { name: "space.close", args: { id: "api" } } });
    closeTab("si2");
    expect(ran).toEqual([["tab.close", { id: "si2" }]]);
  });
  test("its menu: Stop lead… in place of Close, and it asks first", () => {
    const { m, rows } = menu(views("site")[0].tab);
    expect(rows).toContain("Stop lead…");
    expect(rows.some((r) => /Close|Rename|Move/.test(r))).toBe(false);
    m.choose(rows.indexOf("Stop lead…"), cx);
    expect(ran).toEqual([]);
    expect(opened.at(-1)).toMatchObject({ mod: "confirm-chat", props: { title: "Stop the lead of Shop?", verb: "Stop lead", command: { name: "terminal.kill", args: { terminal: "t2" } } } });
  });
  test("the lead's session has ended, its terminal runs on: the real tab closes as any other", () => {
    kept[PLACES].leads.shop.address = null;
    const { rows } = menu("inf2");
    expect(rows).toContain("Close tab");
    expect(rows).not.toContain("Stop lead…");
    closeTab("inf2");
    expect(ran).toEqual([["tab.close", { id: "inf2" }]]);
  });
  test("a view another computer keeps, of a project unknown here, can be closed here", () => {
    const id = views("site")[0].tab;
    kept[PLACES] = { machine: "mac-b", leads: {}, spaces: {} };
    const { rows } = menu(id);
    expect(rows).toContain("Close tab");
    expect(rows).not.toContain("Rename…");
    closeTab(id);
    expect(ran).toEqual([["tab.close", { id }]]);
  });
  test("the real tab's menu keeps the rest; another session's row and other tabs close as before", () => {
    expect(menu("inf2").rows).toEqual(expect.arrayContaining(["Rename…", "Stop lead…"]));
    expect(menu("si2").rows).toContain("Close tab");
  });
  test("the web's tab menu is what it was", () => {
    expect(tabMenu({}).map((r: any) => r.id ?? "-")).toEqual(["rename", "-", "close"]);
  });
  test("no session is moved into it", () => {
    expect(placesFor(terminals[4]).map((t: any) => t.id)).toEqual(["si1"]);
  });
});

describe("going to the lead", () => {
  beforeEach(async () => { await look(); ran = []; });
  const show = (id: string) => { for (const s of spaces) s.active = s.id === id; };

  test("Answer and a notice: here in a space of the project, else where the lead lives", () => {
    const here = [["tab.select", { id: views("site")[0].tab }], ["pane.focus", { pane: views("site")[0].pane }]];
    toAgent("t2");
    expect(ran).toEqual(here);
    ran = []; toAlert({ terminal: "t2" });
    expect(ran).toEqual(here);
    ran = []; show("notes"); toAgent("t2");
    expect(ran).toEqual([["space.select", { id: "infra" }], ["tab.select", { id: "inf2" }], ["pane.focus", { pane: "p1" }]]);
    ran = []; show("site"); toAgent("t4");
    expect(ran[0]).toEqual(["tab.select", { id: "si1" }]); // another session's own tab
  });
  test("Alt+0: the space's lead tab, the real one at home, the Assistant's where it leads, nothing without a project", () => {
    showLead();
    show("infra"); showLead();
    kept[PLACES].leads.shop = lead({ address: "t1", tab: "inf1", assistant: true }); showLead();
    show("notes"); showLead();
    expect(ran).toEqual([["tab.select", { id: views("site")[0].tab }], ["tab.select", { id: "inf2" }], ["tab.select", { id: "inf1" }]]);
  });
  test("another project's lead isn't here", () => {
    expect([showLeadHere("docs"), showLeadHere("t9"), showLeadHere(null)]).toEqual([false, false, false]);
  });
});

describe("the lead's chat in its tab", () => {
  const head = () => {
    given = { pane: views("site")[0].pane };
    built.length = 0;
    const v: any = new (Pane as any)();
    Object.assign(v, { width: 700, hovered: true });
    v.draw(cx);
    return given.pane;
  };
  const text = (e: any): string => e.kids.map((k: any) => (typeof k === "object" ? text(k) : String(k))).filter(Boolean).join(" ");
  beforeEach(async () => { await look(); ran = []; });

  test("its header: Lead, the project, the lead's folder; no close mark; Terminal opens over the tab", () => {
    const pane = head();
    expect(text(byId("pane-name-" + pane))).toBe("Lead");
    expect(text(byId("pane-on-" + pane))).toBe("Shop");
    expect(text(byId("pane-where-" + pane))).toContain("~/dev/shop-infra");
    expect(byId("ph-x-" + pane)).toBeUndefined();
    const press = built.flatMap((e) => (text(e) === "Terminal" ? [handler(e, "on_click")] : [])).filter(Boolean).at(-1)!;
    press({}, cx);
    expect(ran).toContainEqual(["terminal.peek", { terminal: "t2" }]);
  });
  test("it never shows in the web app, and closing its space there can't reach the lead", () => {
    const block = (props: any) => ({ type: "block", id: "p1", content: { mod: "chat", props } });
    const [s] = spacesFromDoc({ spaces: [{ id: "site", tabs: [{ id: "a", root: block({ terminal: "t4" }) }, { id: "b", root: block({ terminal: "t2", copy: true, lead: "shop" }) }] }] });
    expect(s.tabs.map((t: any) => t.terminals)).toEqual([["t4"], []]);
  });
  test("only a view, unless something of the person's stands beside it", () => {
    const { tab: id } = views("site")[0];
    expect(onlyLeadView(id)).toBe(true);
    panes.push({ pane: "p70", tab: id, terminal: "t70" });
    expect(onlyLeadView(id)).toBe(false);
  });
});
