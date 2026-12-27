// Keeps the project's lead tab in every space of its project (lib/lead-tab.js): makes it where it is missing, keeps it last in Herdr's
// order (the bar draws it first, so Alt+1, Alt+2 stay the person's own tabs), and takes it away where it no longer belongs.
// Started from the tab bar's draw, as new spaces are watched there: no clock of its own, but for what has to wait a moment.
// What to do is worked out by plan(), pure; the rest does it, one step at a time.
import { exec, machines, setShared, shared } from "herdr";
import { panes, spaces, terminals } from "./live.js";
import { leadMakerOf, leadOf, leadPaneName, leadPlaces, leadViewOf, onlyLeadView } from "./lead-tab.js";

// A lead with no session this long is gone, not restarting. A space left with nothing but its lead's tab this long is empty, not
// between two tabs. A step that failed waits, twice as long each time.
export const GONE_MS = 15000, EMPTY_MS = 3000, RETRY_MS = 5000, RETRY_MOST_MS = 5 * 60000;
const RUN_LIMIT = 2 * 60000;
// A space whose tab was made is waited for as after a failure until this long after: somebody else may be taking it away.
const CALM_MS = 60000;

// Every window picks the same one of two views made at once: the older pane ("p9" before "p12").
const older = (a, b) => a.pane.length - b.pane.length || (a.pane < b.pane ? -1 : 1);

// This window keeps the tabs its own computer made (places.machine). One another computer made is left alone, and none is added beside it.
// given: { places (leadPlaces()), spaces, panes, ready: (machine) => bool, live: (address) => bool, now, since: Map, kept by the caller between looks }
// -> { steps, wake }: steps [{ key, do: "open" | "close" | "last" | "empty", ... }]; wake: when to look again, or null.
export function plan({ places, spaces, panes, ready, live, now, since }) {
  const steps = [], waiting = new Set();
  let wake = null;
  // true once `key` has been so for `ms`
  const lasted = (key, ms) => {
    waiting.add(key);
    if (!since.has(key)) since.set(key, now);
    const due = since.get(key) + ms;
    if (now >= due) return true;
    wake = Math.min(wake ?? Infinity, due);
    return false;
  };
  if (places) for (const space of spaces) {
    if (!space.tabs?.length || !ready(space.machine ?? null)) continue;
    const ids = new Set(space.tabs.map((t) => t.id)), lead = leadOf(space.id, places);
    const wanted = lead && !lead.home, address = lead?.address && live(lead.address) ? lead.address : null;
    const views = panes.filter((p) => ids.has(p.tab) && leadViewOf(p));
    const mine = (p) => leadMakerOf(p) === places.machine;
    let keep = views.filter((p) => !mine(p) || (wanted && leadViewOf(p) === lead.project)).sort(older)[0] ?? null;
    for (const p of views) if (p !== keep && mine(p)) steps.push({ key: `close:${p.pane}`, do: "close", pane: p.pane });
    const own = space.tabs.some((t) => !onlyLeadView(t.id, panes));
    if (keep && mine(keep) && !address && !lead.away && lasted(`gone:${space.id}`, GONE_MS)) {
      steps.push({ key: `close:${keep.pane}`, do: "close", pane: keep.pane });
      keep = null;
    }
    // Herdr closes a space with its last tab; the lead's view alone must not keep it.
    if (keep && !own) {
      if (lasted(`empty:${space.id}`, EMPTY_MS)) steps.push({ key: `empty:${space.id}`, do: "empty", space: space.id });
      continue;
    }
    if (wanted && address && own && !views.some((p) => !mine(p) || leadViewOf(p) === lead.project))
      steps.push({ key: `open:${space.id}`, do: "open", space: space.id, project: lead.project, title: lead.title, terminal: address, machine: places.machine });
    const last = keep ? (mine(keep) ? keep.tab : null) : lead?.home && !lead.assistant ? lead.tab : null;
    const at = last ? space.tabs.findIndex((t) => t.id === last) : -1;
    if (at >= 0 && at !== space.tabs.length - 1) steps.push({ key: `last:${last}`, do: "last", tab: last, index: space.tabs.length });
  }
  for (const key of [...since.keys()]) if (!waiting.has(key)) since.delete(key);
  return { steps, wake };
}

async function app(name, args) {
  const r = await exec("herdr-app", ["do", name, ...Object.entries(args).flatMap(([k, v]) => [`--${k}`, typeof v === "string" ? v : JSON.stringify(v)])]);
  let out = {};
  try { out = JSON.parse(r.stdout || "{}"); } catch {}
  if (r.code !== 0 || out.error) throw new Error(out.error || r.stderr?.trim() || `${name} failed`);
  return out;
}

// The views made and not named yet, [{ pane, name }]: they count as named, and are named at a later look.
const UNNAMED = "tabs-tasks.lead-unnamed";
const unnamed = () => shared(UNNAMED) ?? [];
// One whose pane isn't listed this long after it was made is closed: forgotten.
const forget = (now) => {
  const all = unnamed(), left = all.filter((u) => now - u.at < CALM_MS || panes().some((p) => p.pane === u.pane));
  if (left.length !== all.length) setShared(UNNAMED, left);
};
const name = async ({ pane, name }) => {
  await app("pane.rename", { pane, name });
  setShared(UNNAMED, unnamed().filter((u) => u.pane !== pane));
};

const DO = {
  name,
  async open({ space, project, title, terminal, machine }) {
    // focus false: made at the end, and neither the space, the tab nor the keyboard moves
    // machine: whose address `terminal` is; another computer's chat doesn't use it (mods/chat)
    const out = await app("tab.new", { space, name: `Lead · ${title}`, mod: "chat", props: { terminal, copy: true, lead: project, machine }, focus: false });
    const pane = out.pane ?? (out.tab && panes().find((p) => p.tab === out.tab && p.mod === "chat")?.pane);
    if (!pane) throw new Error("Herdr didn't say which pane it made");
    const made = { pane, name: leadPaneName(project, machine), at: Date.now() };
    setShared(UNNAMED, [...unnamed(), made]);
    await name(made);
  },
  // Only the lead's own pane: what the person put beside it stays, and the lead runs on.
  close: ({ pane }) => app("pane.close", { pane }),
  last: ({ tab, index }) => app("tab.move", { id: tab, index }),
  // Looked at again: the steps before this one took a while, and a tab may have come.
  empty: async ({ space }) => {
    if (spaces().find((s) => s.id === space)?.tabs.every((t) => onlyLeadView(t.id))) await app("space.close", { id: space, confirmed: true });
  },
};

export class LeadKeeper {
  constructor() {
    this.since = new Map();
    this.tries = new Map(); // step's key -> { n, next }
    this.busy = 0; // since when; a run Herdr cut off never says it ended
    this.again = false;
    this.timer = null; // when the next look is due
  }

  look(cx) {
    const now = Date.now(), all = machines();
    if (this.busy && now - this.busy < RUN_LIMIT) { this.again = true; return; }
    // before the core has told its terminals every lead looks gone
    const running = new Set(terminals().filter((k) => k.state === "live").map((k) => k.address));
    if (!running.size) return;
    const ready = (m) => all.find((x) => (x.name ?? null) === m)?.layout === "ready";
    if (unnamed().length && all.every((m) => m.layout === "ready")) forget(now);
    const late = unnamed(), called = (p) => (leadViewOf(p) ? null : late.find((u) => u.pane === p.pane));
    const list = late.length ? panes().map((p) => { const u = called(p); return u ? { ...p, name: u.name } : p; }) : panes();
    const { steps, wake } = plan({ places: leadPlaces(), spaces: spaces(), panes: list, ready, live: (a) => running.has(a), now, since: this.since });
    for (const p of late.length ? panes() : []) if (called(p)) steps.unshift({ key: `name:${p.pane}`, do: "name", ...called(p) });
    let next = wake;
    for (const [key, t] of [...this.tries]) if (!steps.some((s) => s.key === key) && (!key.startsWith("open:") || now > t.next + CALM_MS)) this.tries.delete(key);
    const due = steps.filter((s) => {
      const t = this.tries.get(s.key);
      if (!t || now >= t.next) return true;
      next = Math.min(next ?? Infinity, t.next);
      return false;
    });
    if (due.length) this.run(due, cx);
    else if (next !== null) this.wakeAt(next, cx);
  }

  wakeAt(at, cx) {
    if (this.timer !== null && this.timer <= at) return;
    this.timer = at;
    cx.timer.after(Math.max(50, at - Date.now()), (cx) => { if (this.timer === at) { this.timer = null; cx.notify(); } });
  }

  run(steps, cx) {
    const mine = this.busy = Date.now();
    cx.spawn(async (cx) => {
      for (const step of steps) {
        const n = (this.tries.get(step.key)?.n ?? 0) + 1;
        this.tries.set(step.key, { n, next: Date.now() + Math.min(RETRY_MOST_MS, RETRY_MS * 2 ** (n - 1)) });
        try {
          await DO[step.do](step);
        } catch (e) {
          console.warn(`tabs-tasks: the lead's tab, ${step.do}: ${e?.message ?? e}`);
        }
      }
      // Herdr's lists follow a moment later; what still isn't so then is tried again, later each time.
      await cx.sleep(300);
      if (this.busy !== mine) return;
      this.busy = 0;
      this.again = false;
      cx.notify();
    });
  }
}
