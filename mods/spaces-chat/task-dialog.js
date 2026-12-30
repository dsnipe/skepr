// A task in its own dialog (SF-78): Herdr kind "dialog", the window dimmed, a click beside it closes it. It is a layout
// overlay: a head (mods/chat props { panel, head, dialog }: id, title, status words, the tabs, the X) over one block for
// the picked tab: the worker's chat (mod chat), its Brief (mod chat too), its raw terminal (a terminal block), its Pull request, Artifacts or
// Browser. A layout overlay can't switch a block in place, so another tab is the same dialog opened again. A terminal
// gets Esc (agents use it), so those tabs have a foot that says how to close. Which task: shared "tasks.thread", as for
// the drill-in (mods/chat/panel.js). The open dialog: shared "tasks.dialog" = { id, tab, terminal, view }.
// "tasks.thread".dialog says which shows it: true, the dialog (the Tasks panel's drill-in copies stay empty); else the
// drill-in does, so a task sent there (the dialog didn't open, or an older copy of a mod still running) is never blank.
// Shared: the source is lib/task-dialog.js; bin/sync-shared copies it into each mod in lib/COPIES.
import { openOverlay, closeOverlay, shared, setShared, run, terminals, hc, layout } from "herdr";

export const WIDTH = 860, HEIGHT = 0.9, HEAD_PX = 108, FOOT_PX = 28;
const TABS_KEPT = 200;

export const openDialog = () => { const d = shared("tasks.dialog"); return d?.id ? d : null; };

export const live = (addr) => Boolean(addr) && terminals().find((k) => k.address === addr)?.state === "live";

// The task a "tasks.thread" is about, as one key: its list's slug and id, else its agent's herdr.task label.
export function taskKeyOf(want) {
  const k = want?.key;
  if (k?.slug) return `${k.machine ?? ""}:${k.slug}#${k.id}`;
  const addr = want?.terminal;
  const label = addr ? terminals().find((x) => x.address === addr)?.labels?.["herdr.task"] : null;
  if (label) return `${addr.includes("/") ? addr.split("/")[0] : ""}:${label}`;
  return addr ?? null;
}

// Never started (no agent, nor a conversation left behind): it has no chat, so it opens on its brief (SF-292). Only a
// task: an ended session without one opens on its chat.
export const unstarted = (want) => !want.terminal && !want.log && Boolean(want.key || want.task);

// Chat or Terminal, the one last used for this task (Chat the first time); Terminal only while its agent runs.
export function firstTab(want) {
  if (unstarted(want)) return "brief";
  const key = taskKeyOf(want);
  return key && shared("tasks.dialog.tabs")?.[key] === "term" && live(want.terminal) ? "term" : "chat";
}

function remember(want, tab) {
  const key = taskKeyOf(want);
  if (!key || (tab !== "chat" && tab !== "term")) return;
  const all = { ...(shared("tasks.dialog.tabs") ?? {}) };
  if ((all[key] ?? "chat") === tab) return;
  delete all[key];
  all[key] = tab;
  setShared("tasks.dialog.tabs", Object.fromEntries(Object.entries(all).slice(-TABS_KEPT)));
}

// The dialog's blocks for a tab. view: the Browser's viewer terminal, once it runs.
export function dialogLayout(tab, terminal, view = null) {
  const mod = (name, props) => ({ type: "block", content: { mod: name, ...(props ? { props } : {}) } });
  const screen = tab === "term" ? terminal : tab === "browser" ? view : null;
  const body = screen ? { type: "block", content: { terminal: screen } }
    : tab === "pr" ? mod("task-pr", { dialog: true })
    : tab === "artifacts" ? mod("task-artifacts", { dialog: true })
    : tab === "browser" ? mod("task-browser", { dialog: true })
    : tab === "brief" ? mod("chat", { panel: true, brief: true, dialog: true })
    : mod("chat", { panel: true, dialog: true });
  return { type: "column", background: "background", children: [
    { type: "block", size: { px: HEAD_PX }, content: { mod: "chat", props: { panel: true, head: true, dialog: true } } },
    body,
    ...(screen ? [{ type: "block", size: { px: FOOT_PX }, content: { mod: "chat", props: { panel: true, foot: true, dialog: true } } }] : []),
  ] };
}

const killView = (view) => { if (view) Promise.resolve(hc(["kill", view])).catch(() => {}); };

// The keyboard to a terminal shown in a block, only while its agent runs: an ended one (a worker that finished a moment
// after the click, SF-123) has nothing to focus, and Herdr answers pane.focus with a "no such pane" toast. false: not focused.
export function focusTerminal(addr) {
  if (!live(addr)) return false;
  run("pane.focus", { terminal: addr });
  return true;
}

function show(tab, terminal, view) {
  const prev = openDialog();
  // Before the old one closes: its head's close() must not take this for the person closing the dialog.
  setShared("tasks.dialog", null);
  if (prev) { try { closeOverlay(prev.id); } catch {} }
  if (prev?.view && prev.view !== view) killView(prev.view);
  const id = openOverlay({ kind: "dialog", width: WIDTH, height: HEIGHT, layout: dialogLayout(tab, terminal, view) });
  if (!id) throw new Error("Herdr opened no overlay");
  setShared("tasks.dialog", { id, tab, terminal: terminal ?? null, view: view ?? null });
  const screen = tab === "term" ? terminal : tab === "browser" ? view : null;
  // The Browser's viewer was only just started: not in the list yet, so it is focused as before.
  if (tab === "term") focusTerminal(screen); else if (screen) run("pane.focus", { terminal: screen });
  return id;
}

const hasNode = (node, id) => Boolean(node) && typeof node === "object" && (node.id === id || (node.children ?? []).some((c) => hasNode(c, id)));

let logged = false;
// The dialog didn't open: the task shows in the Tasks panel as before SF-78 (without that view, its agent peeked at),
// and why is logged once. A click must always show something.
function drillIn(want, e) {
  if (!logged) { logged = true; console.error(`task dialog didn't open, the Tasks panel shows the task: ${e?.message ?? e}`); }
  setShared("tasks.dialog", null);
  setShared("tasks.thread", { ...want, dialog: false, at: Date.now() });
  const tree = layout();
  if (!hasNode(tree, "tasks-thread")) { if (live(want.terminal)) run("terminal.peek", { terminal: want.terminal }); return null; }
  run("layout.select", { stack: "panel-body", child: "tasks" });
  run("layout.select", { stack: "tasks", child: "tasks-thread" });
  const child = unstarted(want) && hasNode(tree, "tasks-thread-brief") ? "tasks-thread-brief" : "tasks-thread-chat";
  if (hasNode(tree, "tasks-thread-body")) run("layout.select", { stack: "tasks-thread-body", child });
  run("layout.show", { id: "panel" });
  return null;
}

// Opens a task: want = { terminal, task, title, key, log, note } as "tasks.thread" holds it. An open one is replaced.
// tab: a tab asked for by name (an alert's Terminal, a call); else the one last used for this task.
export function openTaskDialog(want, tab = null) {
  const w = { terminal: null, task: null, title: null, ...want, dialog: true, at: Date.now() };
  setShared("tasks.thread", w);
  try {
    const t = tab === "term" && !live(w.terminal) ? "chat" : tab ?? firstTab(w);
    if (tab) remember(w, t);
    return show(t, w.terminal, null);
  } catch (e) {
    return drillIn(w, e);
  }
}

// Another tab of the open dialog. view: the Browser's viewer terminal, once task-browser has started it. keep: false
// when the dialog moves by itself (its agent ended), which is not the tab the person last used.
export function showTab(tab, view = null, keep = true) {
  const d = openDialog();
  if (!d) return null;
  const want = shared("tasks.thread") ?? {};
  if (tab === "term" && !live(want.terminal)) return d.id;
  if (d.tab === tab && d.view === view && (tab !== "term" || d.terminal === want.terminal)) return d.id;
  if (keep) remember(want, tab);
  try { return show(tab, want.terminal, view); } catch (e) { return drillIn(want, e); }
}

export function closeTaskDialog() {
  const d = openDialog();
  if (!d) return false;
  setShared("tasks.dialog", null);
  try { closeOverlay(d.id); } catch {}
  killView(d.view);
  return true;
}

// From the dialog's head as it closes (the X, Esc, a click beside it): forgotten, unless another dialog took its place.
export function dialogClosed(id) {
  const d = openDialog();
  if (!d || d.id !== id) return;
  setShared("tasks.dialog", null);
  killView(d.view);
}
