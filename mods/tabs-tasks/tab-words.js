// What each tab says in the Calm look (SF-183), by tab id: its sessions' states and what waits in it (inbox.js), in one word.
// Called in the tab bar's render: it reads only live.js's lists and shared state.
import { shared } from "herdr";
import { agents, terminals } from "./live.js";
import { chatAgents } from "./parked.js";
import { items, ready, tabOf } from "./inbox.js";
import { SAYS, groupWord, itemWord, sessionWord } from "./core/session-state.js";

// counts, greens: Skepr settings' "Red counts" and its green twin. Off, a tab says only what its own sessions do.
export function tabWords(opts) {
  return new Map([...tabSays(opts)].map(([tab, list]) => [tab, groupWord(list)]));
}

// The same before it is put in one word: every word of each tab, for the button that counts the tabs that don't fit.
export function tabSays({ counts = true, greens = true } = {}) {
  const records = new Map(terminals().map((k) => [k.address, k]));
  const asks = shared("inbox.asks");
  const by = new Map(), told = new Set(), tasks = new Set();
  const add = (tab, say) => { if (say) by.set(tab, [...(by.get(tab) ?? []), say]); };
  if (counts) for (const it of items()) {
    const tab = tabOf(it);
    if (!tab) continue;
    add(tab, itemWord(it, records.get(it.terminal)));
    if (it.terminal) told.add(it.terminal); // an item already speaks for this session
  }
  if (greens) for (const it of ready()) { const tab = tabOf(it); if (tab) { add(tab, SAYS.ready); tasks.add(tab); } }
  for (const a of [...agents(), ...chatAgents()]) {
    if (told.has(a.address)) continue;
    const say = sessionWord(a.status, records.get(a.address), { asks });
    // "2 ready" counts tasks to accept, not the Assistant that told of them
    if (!(say === SAYS.ready && tasks.has(a.tab))) add(a.tab, say);
  }
  return by;
}
