// Changed from the Herdr app's pane mod (Apache-2.0, LICENSE-herdr): see NOTICE.
// A pane's header, for layouts that frame their panes:
//   { "tab": "active", "pane": { "header": { "content": { "mod": "pane-chat" } } } }
// Shows the program's icon (the app's program table), the agent's name or
// the terminal's title, the folder, and the agent's status; buttons split, zoom and close
// this pane. Props from the app: { pane, terminal }. Click: focus the pane.
//
// Agent panes (Claude Code, Codex) also get a Chat / Terminal switch. Chat puts the `chat`
// mod in the agent pane's exact spot: it splits beside the agent's pane, then the agent's
// terminal is parked (it keeps running, without a pane), so the chat takes the whole slot and
// every other pane stays as it was. Terminal does the reverse: the terminal gets a pane
// beside the chat again and the chat closes. Parking turns core keep off; the chat turns it
// back on. Each swap's last step removes the pane this header is on, so it goes last.
// Which chat shows which agent is the agent's core label herdr.chat=<chat pane>: every screen
// sees it, and the agents list, tab bar, spaces and status bar read it (chat/parked.js).
// A swap that stops half-way can leave a chat beside the terminal with that label gone, so a
// switch also finds chats by the Assistant's slot and the last swap (shared "pane-chat.chats"):
// Chat reuses that pane instead of splitting a second one. An extra copy already there stays,
// for the person to close.

import { View, div, svg, image } from "gpui-kit";
import { h_flex } from "gpui-base";
import { props, run, theme, home, exec, hc, notify, nextCommand, shared, setShared } from "herdr";
import { panes, terminals, spaces, inRender } from "./live.js";
import { spaceName, chatPane, chatLabel } from "./core/spaces.js";
import { apSpace, apWatch, apPoll, apGroup, apHeartbeatLink, COMPACT_BELOW } from "./autopilot.js";
import { button as uiButton, segmented, TEXT, RADIUS, toast, plainError } from "./ui.js";
import { on as addonOn } from "./addons.js";
import { calm } from "./look.js";
import { stateMark } from "./state-mark.js";
import { sessionWord } from "./core/session-state.js";
import { LEADS, builtInRole, leads, ownerOf, ownRole, whoIs } from "./core/roles.js";
// "End Claude Code?" and its buttons: core/menus.js (the web app's header asks in the same words).
import { every } from "./repeat.js";
import { endAgent } from "./core/menus.js";

const CHAT = "chat";
const LABEL = "herdr.chat";
// When a toggle last swapped a pane (every copy of this build shares it).
let lastSwap = 0;
// Agents being swapped now, by address: { at, pane }. One swap per agent across every header (a
// press on the other header mid-swap would close both views). A header can go with its pane before
// it clears its entry: `pane` is the one the swap removes last, so its going ends the swap.
const swaps = new Map();
const swapping = (terminal) => {
  const s = swaps.get(terminal);
  return Boolean(s) && Date.now() - s.at < 60000 && panes().some((p) => p.pane === s.pane);
};
// { [the agent's herdr.chat.origin, else its address]: the chat pane last used for it }.
const KNOWN = "pane-chat.chats";

function icon(p, size, color) {
  if (!p?.icon) return null;
  return p.tint ? svg(p.icon).size(size).flex_none().text_color(color) : image(p.icon).w(size).h(size).flex_none();
}

function folder(cwd) {
  if (!cwd) return "";
  const h = home();
  return cwd === h ? "~" : cwd.startsWith(h + "/") ? "~" + cwd.slice(h.length) : cwd;
}

// The git branch where pane `p` works (`self` is this header's own pane). A chat pane's agent is parked, and a parked
// terminal has no branch in Herdr's lists: then a pane beside it in the same folder says it, else its space there. An
// Assistant not started yet (`lazy`) has no folder: it will start in its space's. An agent in another folder, one under
// its space's too (it may be a worktree of its own), gets none rather than a wrong one.
function branchOf(p, self, lazy) {
  if (p.branch) return p.branch;
  if (!p.cwd) return lazy ? spaces().find((s) => s.tabs?.some((x) => x.id === self.tab))?.branch ?? null : null;
  return panes().find((x) => x.tab === self.tab && x.cwd === p.cwd && x.branch)?.branch
    ?? spaces().find((s) => s.folder === p.cwd && s.tabs?.some((x) => x.id === self.tab))?.branch ?? null;
}

// Calm look: who is in this pane, { role, on } (core/roles.js). k: its session's record, null for an Assistant's chat with none
// yet (`lazy`); an Assistant is on its space. The tab's name is only the session's the tab is named for: a Reviewer beside the
// Assistant isn't called "Assistant".
function whoHere(self, k, lazy, space, program) {
  const terms = terminals(), here = panes().filter((x) => x.tab === self.tab);
  const own = lazy || here.some((x) => x.mod === CHAT && lazySlot(x.pane) && !agentOf(x.pane)) ? null
    : ownerOf(here.map((x) => terms.find((y) => y.state === "live" && y.program?.agent && (x.mod === CHAT ? chatPane(y) === x.pane : y.address === x.terminal))).filter(Boolean));
  const tab = own && own.address === k?.address ? spaces().flatMap((s) => s.tabs ?? []).find((x) => x.id === self.tab) : null;
  const who = whoIs(k, { waiting: lazy, lead: leads(shared(LEADS), k, self.tab), name: tab?.name ?? null, program, topics: shared("tabbar.topics") !== false });
  return space ? { ...who, on: spaceName(space, { home: home() }) } : who;
}

// Calm look's greys, each the theme's text colour let through a little, so they follow every theme. The chip around the
// active pane's name; the text of the panes without the keyboard: Herdr's veil (0.18, layouts/*.json) fades it further,
// and theme().muted would then be under 4.5 : 1. theme().dim is under it even without the veil.
const CHIP = "2c", BESIDE = "c0";

// Chat reads Claude Code's and Codex's own session logs; other agents have no chat.
const chatty = (p) => Boolean(p?.terminal) && (["claude-code", "codex"].includes(p.app) || ["claude", "codex"].includes(p.program?.key));

const chatPanes = () => new Set(panes().filter((p) => p.mod === CHAT).map((p) => p.pane));
// The chat pane showing a terminal, if one is open.
function chatOf(terminal) {
  const c = chatPane(terminals().find((x) => x.address === terminal));
  return c && chatPanes().has(c) ? c : null;
}
const originOf = (terminal) => terminals().find((x) => x.address === terminal)?.labels?.["herdr.chat.origin"] || terminal;
function remember(terminal, pane) {
  const have = chatPanes();
  const kept = Object.fromEntries(Object.entries(shared(KNOWN) ?? {}).filter(([, p]) => have.has(p)));
  setShared(KNOWN, { ...kept, [originOf(terminal)]: pane });
}
// Every chat pane in a tab that shows a terminal, the labelled one first: by its label, by the
// Assistant's slot, by the last swap. A pane another live agent's label names is not one.
function chatsOf(terminal, tab) {
  const k = terminals().find((x) => x.address === terminal);
  if (!k) return [];
  const slot = k.labels?.["herdr.chat.slot"];
  const here = new Set(panes().filter((p) => p.mod === CHAT && p.tab === tab).map((p) => p.pane));
  const taken = new Set(terminals().filter((x) => x.address !== terminal && x.state === "live").map(chatPane));
  return [...new Set([chatPane(k), slot && shared("coordinator.slots")?.[slot]?.pane, shared(KNOWN)?.[originOf(terminal)]])]
    .filter((c) => c && here.has(c) && !taken.has(c));
}
// The agent a chat pane shows, its label lost or moved to another copy included.
function shownBy(chat) {
  const own = agentOf(chat);
  if (own) return own;
  const slot = Object.entries(shared("coordinator.slots") ?? {}).find(([, r]) => r?.pane === chat)?.[0];
  const origin = Object.entries(shared(KNOWN) ?? {}).find(([, p]) => p === chat)?.[0];
  return terminals().find((x) => x.state === "live"
    && ((slot && x.labels?.["herdr.chat.slot"] === slot) || (origin && originOf(x.address) === origin)))?.address ?? null;
}
// A Coordinator tab's chat with no agent yet (mods/coordinator records it in shared
// "coordinator.slots"): it has the switch too; Terminal starts its agent first (mods/chat).
const lazySlot = (pane) => Object.values(shared("coordinator.slots") ?? {}).find((r) => r?.pane === pane) ?? null;

// The agent a chat pane shows.
const agentOf = (chat) => terminals().find((x) => chatPane(x) === chat && x.state === "live")?.address ?? null;

// Zoom (SF-207): Herdr zooms one pane of a tab, and a switch puts another pane in the old one's place, so the zoom goes
// with it. Herdr doesn't say what split, terminal.keep and pane.close do to a zoom, and pane.zoom is a toggle: the state
// is read first, and pressed only for a pane that isn't zoomed. Another pane zoomed by then is the person's choice.
const zoomedIn = (tab) => panes().find((x) => x.tab === tab && x.zoomed)?.pane ?? null;
// Zooms `next`, taking over from `old`: it has the zoom now, or it had it (`was`) and no pane has it. True: the zoom went
// from `old` to `next`, pressed here or taken along by Herdr.
function passZoom(tab, old, next, was) {
  const now = zoomedIn(tab);
  if (was && now === next) return true;
  if (now !== old && !(was && now === null)) return false;
  run("pane.zoom", { pane: next });
  return true;
}
// Another pane than `next` is zoomed: it isn't given the keyboard, which would pull it from what the person looks at.
const theirZoom = (tab, next) => ![null, next].includes(zoomedIn(tab));
// Waits for the new pane to be listed (terminal.keep finishes in the background), 5 s at most. still: `old` kept its zoom
// until then; a zoom that changed while nothing new had opened yet is the person's doing.
async function listed(cx, find, tab, old) {
  for (let i = 0, still = true; ; i++) {
    const found = panes().find(find);
    if (found || i >= 100) return { pane: found?.pane ?? null, still };
    still &&= zoomedIn(tab) === old;
    await cx.sleep(50);
  }
}

// One app command, waited for (the swap's steps must go in order).
async function app(name, args) {
  const r = await exec("herdr-app", ["do", name, ...Object.entries(args).flatMap(([k, v]) => [`--${k}`, typeof v === "string" ? v : JSON.stringify(v)])]);
  let out = {};
  try { out = JSON.parse(r.stdout || "{}"); } catch {}
  if (r.code !== 0 || out.error) throw new Error(out.error || r.stderr.trim() || `${name} failed`);
  return out;
}

// A parked agent, shown in a chat pane: what the header shows for it.
function parked(terminal) {
  const k = terminals().find((x) => x.address === terminal);
  if (!k) return null;
  const st = ["working", "blocked", "done", "idle"].includes(k.status) ? k.status : null;
  return { program: k.program, status: st, cwd: k.foreground?.cwd ?? k.cwd ?? null, title: k.title ?? "" };
}

export default class Pane extends View {
  init(_props, cx) {
    this.hovered = false;
    // An Assistant's header: its Autopilot, looked at again now and then (the scheduler changes it).
    every(cx, 4000, (cx) => apPoll(this, cx));
    this.opening = false;
    // A copy just started (the swap's new pane) may still be handed the toggle that made it:
    // it would swap straight back. Toggles go to copies at least 2 s old, one swap per 3 s.
    this.born = Date.now();
    // "pane-chat.toggle" (a key, or `herdr-app do`): the focused pane switches.
    // At most 5 s per wait (one pending nextCommand), so a reload's old build ends at its next
    // cx use instead of staying in memory.
    cx.spawn(async (cx) => {
      let cmd = null;
      for (;;) {
        cmd ??= nextCommand();
        const c = await Promise.race([cmd, cx.sleep(5000)]);
        if (c === undefined) continue;
        cmd = null;
        const self = this.me();
        if (c !== "toggle" || !self?.focused) continue;
        if (Date.now() - this.born < 2000 || Date.now() - lastSwap < 3000) continue;
        lastSwap = Date.now();
        if (self.mod === CHAT) { if (shownBy(self.pane)) this.toTerminal(self.pane, cx); }
        else if (chatty(self)) this.toChat(self, cx);
      }
    });
  }

  me() {
    return panes().find((p) => p.pane === props()?.pane);
  }

  // A 24 px icon button (split, zoom, close).
  button(t, id, icon, command, args, fn = null) {
    return h_flex()
      .id(id)
      .size(24)
      .flex_none()
      .items_center()
      .justify_center()
      .rounded(RADIUS.control)
      .text_color(t.dim)
      .cursor_pointer()
      .hover((s) => s.bg(t.hover).text_color(t.foreground))
      .on_click((_e, cx) => {
        cx.stop_propagation();
        if (fn) fn(cx); else run(command, args);
        cx.notify();
      })
      .child(svg(`mods/pane-chat/${icon}.svg`).size(14));
  }

  // Terminal → Chat: the chat takes this agent pane's spot. One already in this tab (a swap
  // that stopped half-way left it there) is that chat.
  toChat(p, cx) {
    const terminal = p.terminal;
    const open = chatOf(terminal);
    const here = chatsOf(terminal, p.tab);
    // Its chat shows in another tab: go there.
    if (open && !here.includes(open)) { run("pane.focus", { pane: open }); return; }
    if (this.busy || swapping(terminal)) return;
    this.busy = true;
    swaps.set(terminal, { at: Date.now(), pane: p.pane });
    const was = zoomedIn(p.tab) === p.pane;
    cx.spawn(async (cx) => {
      let moved = null;
      try {
        let chat = here[0];
        if (!chat) {
          const out = await app("pane.split", { direction: "right", pane: p.pane, mod: CHAT, props: { terminal } });
          if (!out.pane) throw new Error("Herdr didn't open the chat");
          chat = out.pane;
        }
        // Before anything else, and before the old pane goes: the other panes show for as short a time as can be.
        const still = was && (await listed(cx, (x) => x.pane === chat, p.tab, p.pane)).still;
        if (passZoom(p.tab, p.pane, chat, still)) moved = chat;
        // The agent knows its chat: if that pane goes with its tab or space, the agents list
        // ends the agent (parked.js sweep), as closing its own pane would have.
        await hc(["label", terminal, `${LABEL}=${chatLabel(chat)}`]);
        remember(terminal, chat);
        if (!theirZoom(p.tab, chat)) run("pane.focus", { pane: chat });
        // Last: parking removes this pane, and this header with it. The chat turns core keep
        // back on once the park has gone through (mods/chat).
        await app("terminal.park", { terminal });
      } catch (e) {
        // Half-way: the old pane is zoomed as it was, unless the person has changed it since.
        if (moved && zoomedIn(p.tab) === moved) run("pane.zoom", { pane: p.pane });
        toast({ title: "Chat didn't open", body: plainError(e), level: "error" });
      }
      swaps.delete(terminal);
      this.busy = false;
      cx.notify();
    });
  }

  // Chat → Terminal: the agent's terminal gets a pane beside the chat, then the chat closes,
  // so the terminal is back in the same spot.
  toTerminal(chat, cx) {
    const terminal = shownBy(chat);
    const live = Boolean(terminal);
    if (live && swapping(terminal)) return;
    // Not running, or still in a pane of its own (a chat opened beside it): just close the chat.
    const own = live && panes().find((x) => x.terminal === terminal);
    const tab = panes().find((x) => x.pane === chat)?.tab;
    // Another copy stays on screen: the next Chat goes back to it.
    const other = live ? chatsOf(terminal, tab).find((c) => c !== chat) : null;
    if (!live || own) {
      if (other) remember(terminal, other);
      // Its own pane in this tab takes the chat's place, its zoom too.
      if (own && own.tab === tab) passZoom(tab, chat, own.pane, zoomedIn(tab) === chat);
      run("pane.close", { pane: chat });
      if (terminal) hc(["label", terminal, `${LABEL}=`]);
      if (own) run("pane.focus", { pane: own.pane });
      return;
    }
    if (this.busy) return;
    this.busy = true;
    swaps.set(terminal, { at: Date.now(), pane: chat });
    const was = zoomedIn(tab) === chat;
    cx.spawn(async (cx) => {
      let moved = null;
      try {
        await app("pane.focus", { pane: chat });
        const out = await app("terminal.keep", { terminal, place: "right" });
        const added = (x) => (out.pane ? x.pane === out.pane : x.terminal === terminal);
        const got = was ? await listed(cx, added, tab, chat) : { pane: panes().find(added)?.pane ?? out.pane, still: false };
        const next = got.pane;
        // A zoomed chat isn't closed on a terminal that never showed: there would be neither.
        if (was && !next) throw new Error("Herdr didn't open the terminal's pane");
        if (next && passZoom(tab, chat, next, got.still)) moved = next;
        // Should closing the chat fail, the next Chat still finds it.
        remember(terminal, other ?? chat);
        await hc(["label", terminal, `${LABEL}=`]);
        if (next && !theirZoom(tab, next)) run("pane.focus", { pane: next });
        // Last: closing the chat removes this header too.
        await app("pane.close", { pane: chat });
      } catch (e) {
        if (moved && zoomedIn(tab) === moved) run("pane.zoom", { pane: chat });
        toast({ title: "Terminal didn't come back", body: plainError(e), level: "error" });
      }
      swaps.delete(terminal);
      this.busy = false;
      cx.notify();
    });
  }

  // A chat pane's ✕ does what an agent pane's does: ends the agent, and the pane goes. It asks
  // first, in the header itself ("End Claude Code?" End agent / Cancel): this.ending.
  closeChat(chat) {
    this.ending = false;
    const terminal = agentOf(chat);
    if (terminal) run("terminal.kill", { terminal });
    run("pane.close", { pane: chat });
  }

  // Chat | Terminal: the shared switch (ui.js segmented), as the task view's header has it.
  switcher(t, id, chatMode, onChat, onTerminal) {
    return segmented(id, [["chat", "Chat"], ["terminal", "Terminal"]], chatMode ? "chat" : "terminal",
      (v, _e, cx) => (v === "chat" ? onChat(cx) : onTerminal(cx)));
  }

  // One copy of Herdr's live lists for the whole render (live.js): past ~50 ms Herdr stops it.
  render(cx) {
    return inRender(() => this.draw(cx));
  }

  draw(cx) {
    const t = theme();
    const self = this.me();
    if (!self) return div();
    // A chat pane wears its agent's header: same name, folder and status.
    const chatMode = self.mod === CHAT;
    const agent = chatMode ? agentOf(self.pane) : null;
    const entry = agent ? { terminal: agent } : null;
    const p = (entry && parked(entry.terminal)) ?? self;
    const lazy = chatMode && !entry && lazySlot(self.pane);
    // A copy of a chat whose agent's label names another pane: it still switches.
    const stray = chatMode && !entry ? shownBy(self.pane) : null;
    // An artifact (mods/artifacts: mod "art-<id>") shows its title and version.
    const art = self.mod?.startsWith("art-") ? shared("artifacts.titles")?.[self.mod] ?? self.title : null;
    const prog = ((p.program?.agent || p.program?.shell) && p.program.name) || p.title || p.program?.name || "Shell";
    // An Assistant reads as its space ("tor-gameboy"), never what it runs (SHEP-36: the composer's model menu says which
    // agent): the space's name, then its folder, quieter. In the Calm look its role stands before the space.
    const record = terminals().find((x) => x.address === (agent ?? self.terminal)) ?? null;
    const isAssistant = Boolean(lazy) || record?.labels?.["herdr.role"] === "coordinator";
    const space = isAssistant ? spaces().find((s) => s.tabs?.some((x) => x.id === self.tab)) : null;
    // A role the person gave stands before the name (SF-186); the Calm look writes it its own way (whoHere).
    const role = art === null && !calm() && !builtInRole(record, { lead: leads(shared(LEADS), record) }) ? ownRole(record) : null;
    const name = art ?? (isAssistant ? spaceName(space, { home: home() }) : (role ? `${role} · ` : "") + (chatMode && p === self ? "Chat" : prog));
    const pic = art !== null ? svg("mods/artifacts/artifacts.svg").size(14).flex_none().text_color(t.dim) : icon(p.program, 14, t.dim);
    const st = p.status;
    const pane = self.pane;
    // Calm look (look.js): no frame says which pane has the keyboard, so its name stands in a grey chip. Alone in its tab,
    // or zoomed over the others, there is nothing to tell apart: no chip.
    const quiet = calm();
    // The role, bolder, then what the session is on, in grey; a pane with no session keeps its one name, and no bold word.
    const session = quiet && art === null && Boolean(lazy || (record?.state === "live" && record.program?.agent));
    const who = session ? whoHere(self, lazy ? null : record, Boolean(lazy), space, prog) : { role: null, on: name };
    const alone = self.zoomed || panes().filter((x) => x.tab === self.tab).length < 2;
    const chip = quiet && self.focused && !alone;
    const beside = quiet && !self.focused && !alone;
    const grey = !quiet ? t.dim : beside ? t.foreground + BESIDE : t.muted;
    const branch = quiet ? branchOf(p, self, Boolean(lazy)) : null;
    // the pointer is on the pane's name: a cut branch can be read (below)
    const reading = Boolean(branch && this.hovered && this.reading);
    // Autopilot's switch and words in the same greys: on is the filled track and its knob at the right, no colour
    const apT = !quiet ? t : { raised: t.raised, background: t.background, foreground: t.foreground, hover: t.hover, accent: grey, accent_foreground: t.background, muted: grey, dim: grey };
    // The state in the words every place uses (core/session-state.js); the terminal's address shows with the program's icon.
    const address = agent ?? self.terminal ?? null;
    const word = quiet ? sessionWord(p === self ? st : null, terminals().find((x) => x.address === address), { seen: shared("chat.seen"), asks: shared("inbox.asks") }) : null;
    const say = word?.kind === "ready" && self.focused ? null : word; // the person is looking at it
    const canSwitch = chatMode ? Boolean(entry) || Boolean(lazy) || Boolean(stray) : chatty(self);
    // An Assistant (chat or terminal): its Autopilot switch on the right, before the hover buttons (none while the
    // Autopilot add-on is off).
    const apFor = addonOn("autopilot") ? apSpace(agent ?? (chatMode ? null : self.terminal), lazy || null) : null;
    apWatch(this, apFor, cx);
    return h_flex()
      .id(`pane-head-${pane}`)
      .size_full()
      .px(10)
      .gap(8)
      .items_center()
      .bg(t.background)
      .border_b(1)
      .border_color(t.border)
      .text_size(TEXT.label)
      .on_hover((hovered, cx) => { this.hovered = hovered; if (!hovered) this.ending = this.reading = false; cx.notify(); })
      .on_size_change((size, cx) => { if (Math.round(size.width) !== this.width) { this.width = Math.round(size.width); cx.notify(); } })
      .on_click(() => run("pane.focus", { pane }))
      .when(Boolean(pic) && !quiet, (el) => el.child(pic))
      .when(!quiet, (el) => el.child(div().flex_none().max_w(260).min_w(0).truncate().font_medium().text_color(t.foreground).child(name)))
      // The chip's box is there without its fill too, so no word moves when the keyboard goes to another pane.
      .when(quiet, (el) => el.child(div().id(`pane-name-${pane}`).on_hover((over, cx) => { this.reading = over; cx.notify(); })
        // a topic can be long: with no role before it, it is cut too, after the folder
        .when(!session || Boolean(who.role), (el) => el.flex_none()).when(session && !who.role, (el) => el.flex_shrink(1)).max_w(276).min_w(0).h(20).line_height("20px").px(8).ml(-6).rounded(RADIUS.control)
        .truncate().when(Boolean(who.role), (el) => el.font_medium()).text_color(beside ? grey : t.foreground).when(chip, (el) => el.bg(t.foreground + CHIP)).child(who.role ?? who.on)))
      // Cut after the folder and the branch, except while a cut branch is read.
      .when(quiet && Boolean(who.role && who.on), (el) => el.child(div().id(`pane-on-${pane}`).flex_shrink(reading ? 1000 : 1).max_w(260).min_w(0).truncate().text_color(grey).child(who.on ?? "")))
      // The folder gives way first; the switch keeps its width; the gap after pushes the rest right.
      .when(!quiet, (el) => el.child(div().flex_shrink_1().min_w(0).truncate().text_color(grey).child(folder(p.cwd))))
      // Calm look has no bottom row, where the branch stood: it is written after the folder, and cut before it. With the
      // pointer on the pane's name a cut branch can be read: it takes the folder's room, and the buttons wait. The name,
      // because it never moves and the buttons never come under it, in a narrow pane too (no tooltip: nothing pops up).
      .when(quiet, (el) => el.child(h_flex().id(`pane-where-${pane}`).flex_shrink(session && !(who.role && (reading || !who.on)) ? 1000 : 1).when(Boolean(who.role && who.on), (el) => el.ml(-4)).min_w(0).gap(4).text_color(grey)
        .child(div().flex_shrink(reading ? 1000 : 1).min_w(0).truncate().child(who.role && who.on && p.cwd ? `· ${folder(p.cwd)}` : folder(p.cwd)))
        .when(Boolean(branch), (el) => el.child(div().id(`pane-branch-${pane}`).flex_shrink(reading ? 1 : 1000).min_w(0)
          .when(!reading, (el) => el.max_w(180)).truncate().child(`· ${branch}`)))))
      .child(div().flex_1())
      // Calm look keeps the program's coloured icon and the terminal's address for the pointer too, beside the buttons, where
      // they move no word; a narrow pane has no room for them.
      .when(quiet && this.hovered && !reading && (this.width ?? Infinity) >= COMPACT_BELOW, (el) => el
        .when(Boolean(pic), (el) => el.child(pic))
        .when(Boolean(address), (el) => el.child(div().id(`pane-address-${pane}`).flex_none().max_w(80).truncate().text_color(grey).child(address))))
      .when(Boolean(say), (el) => el.child(stateMark(`pane-state-${pane}`, say, { size: TEXT.label, capital: true, ring: (this.width ?? Infinity) < COMPACT_BELOW, grey })))
      // The status in words, right-aligned with the controls: "Working…" with its spinner, "Needs you", nothing at
      // rest (done is the normal state, no mark).
      .when(!quiet && st === "working", el => el.child(h_flex().flex_none().gap(6).items_center().text_color(t.muted)
        .child(svg("mods/workspace-chrome/spinner.svg").size(12).flex_none().text_color(t.working).spin(900))
        .when((this.width ?? Infinity) >= COMPACT_BELOW, el => el.child(div().whitespace_nowrap().child("Working…")))))
      .when(!quiet && st === "blocked", el => el.child(div().flex_none().px(6).h(18).flex().items_center().rounded(RADIUS.control).bg(t.blocked + "26").text_size(TEXT.id).font_semibold().text_color(t.blocked).child("Needs you")))
      // Autopilot sits with the other controls on the right, not mid-bar after the folder.
      // "Write a heartbeat" before it, so nothing after the switch comes and goes with it.
      .when(Boolean(apFor), (el) => el.child((quiet ? apHeartbeatLink(this, apFor, pane)?.text_color(grey) : apHeartbeatLink(this, apFor, pane)) ?? div())
        .child(apGroup(this, apT, apFor, pane, (this.width ?? Infinity) < COMPACT_BELOW)))
      // Ending a chat's agent asks first, in place of the hover buttons.
      .when(Boolean(entry) && this.ending === true, el => el
        .child(div().flex_none().whitespace_nowrap().text_color(t.foreground).child(endAgent(prog).ask))
        .child(uiButton(`ph-end-no-${pane}`, endAgent(prog).cancel, { kind: "plain", onClick: () => { this.ending = false; } }))
        .child(uiButton(`ph-end-${pane}`, endAgent(prog).verb, { kind: "primary", onClick: () => this.closeChat(pane) })))
      // Hover buttons come before the switch so Chat | Terminal never moves.
      .when(this.hovered && !reading && !(entry && this.ending === true), el => el
        .child(this.button(t, `ph-r-${pane}`, "split-right", "pane.split", { direction: "right", pane }))
        .child(this.button(t, `ph-d-${pane}`, "split-down", "pane.split", { direction: "down", pane }))
        .child(this.button(t, `ph-z-${pane}`, self.zoomed ? "unzoom" : "zoom", "pane.zoom", { pane }))
        .when(!entry, el => el.child(this.button(t, `ph-x-${pane}`, "close", "pane.close", { pane })))
        .when(Boolean(entry), el => el.child(this.button(t, `ph-x-${pane}`, "close", null, null, () => { this.ending = true; }))))
      .when(canSwitch, (el) => el.child(this.switcher(t, `ph-mode-${pane}`, chatMode,
        (cx) => this.toChat(self, cx),
        // No agent yet: the chat starts it (no first message) and then shows its terminal.
        (cx) => (lazy && !shownBy(pane) ? setShared("chat.startreq", { pane, at: Date.now() }) : this.toTerminal(pane, cx)))));
  }
}
