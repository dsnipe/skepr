// The sessions the person was in, for the search's "Cmd+K, Enter goes back" (mods/jump): shared "jump.recent", newest
// first. The tab bar watches what is on screen (watchRecent); the search writes where it goes, so two quick goes count too.
// Shared: the source is lib/recent.js; bin/sync-shared copies it into each mod in lib/COPIES.
// Edit lib/recent.js, never a mod's copy, then run bin/sync-shared.

import { focused, shared, setShared, window as win } from "herdr";
import { panes, terminals } from "./live.js";
import { chatPane } from "./core/spaces.js";
import { remember } from "./core/search.js";
import { leadPlaces, leadViewOf } from "./lead-tab.js";
import { every } from "./repeat.js";

export const RECENT = "jump.recent";
export const recent = () => shared(RECENT) ?? [];

// An agent that runs now: not a shell, not somebody's reviewer or helper.
export const isSession = (k) => k?.state === "live" && !k.program?.shell && k.program?.key !== "shell"
  && !["reviewer", "helper"].includes(k.labels?.["herdr.role"]);

// The session in one pane, by its address; "tab:<id>" for an Assistant's chat with no session yet; null: none.
function inPane(p, all) {
  const view = leadViewOf(p); // one more view of a lead: it is the lead that is being read
  if (view) return leadPlaces()?.leads?.[view]?.address ?? null;
  const k = p.mod === "chat" ? all.find((x) => isSession(x) && chatPane(x) === p.pane) : all.find((x) => x.address === p.terminal && isSession(x));
  if (k) return k.address;
  return Object.values(shared("coordinator.slots") ?? {}).some((s) => s.pane === p.pane) ? `tab:${p.tab}` : null;
}

// What is on screen: { key, tab }, or null (no session there). The focused pane's, else another in its tab.
export function here() {
  const f = focused();
  if (!f?.tab) return null;
  const all = terminals();
  const mine = panes().filter((p) => p.tab === f.tab).sort((a, b) => (b.pane === f.pane) - (a.pane === f.pane));
  for (const p of mine) {
    const key = inPane(p, all);
    if (key) return { key, tab: f.tab };
  }
  return null;
}

export function visit(entry) {
  if (!entry?.key) return;
  const list = recent();
  if (list[0]?.key !== entry.key || list[0]?.tab !== entry.tab) setShared(RECENT, remember(list, entry));
}

// Twice a second, but the panes and sessions are read only when the focus moved, or every few seconds (a session that
// started where the person already is).
export function watchRecent(cx) {
  let at = "", read = 0;
  every(cx, 500, () => {
    try {
      if (win()?.active === false) return;
      const f = focused(), now = `${f?.tab}|${f?.pane}`;
      if (now === at && Date.now() - read < 3000) return;
      at = now;
      read = Date.now();
      visit(here());
    } catch { /* a reload's old build */ }
  });
}
