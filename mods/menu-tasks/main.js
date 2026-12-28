// Changed from the Herdr app's menu mod (Apache-2.0, LICENSE-herdr): see NOTICE.
// Context menus (Herdr's items). Opened as a popup with
// props { tab: "pane" | "tab" | "session" | "space" | "global", target, heading? }.
// ↑/↓ move, Enter runs, Esc closes. An item is [label, command, args];
// a command "worktree" opens the worktree dialog instead.
// props().view "role" and "role-new": a tab's Role… (role.js); "move": Move to tab… (move-menu.js); "projects": the projects a
// space can be added or moved to (projects-menu.js).

import { View, div, svg, image } from "gpui-kit";
import { v_flex, h_flex, ScrollHandle } from "gpui-base";
import { run, props, closeOverlay, openOverlay, theme, keys, exec, knownAgents, window, notify, setShared, shared } from "herdr";
import { terminals, spaces, panes, inRender } from "./live.js";
import { TEXT, RADIUS, menuRow, openSettings } from "./ui.js";
import { stateMark } from "./state-mark.js";
import { whoName } from "./who-name.js";
import { spaceMenu, tabMenu, quietMenu, appMenu, COPY_LINK } from "./core/menus.js";
import { rectOf, besideRow, agentIn, coordinatorIn, isCoordinator, isCoordinatorTab, entryFor, restartAgent, closeTab, taskOf, switchTask, renameTab, renameSpace, closeSpace, tabAgent } from "./coordinator.js";
import { RoleMenu, RoleDialog, mayHaveRole } from "./role.js";
import { MoveMenu } from "./move-menu.js";
import { ProjectsMenu, askSidebar } from "./projects-menu.js";
import { chatPane } from "./core/spaces.js";
import { placesFor } from "./move.js";
import { leadBy, leadViewOf, onlyLeadView, pinnedLead, stopLead } from "./lead-tab.js";
import { errorText } from "./host-full.js";
import { guardStart } from "./host-full-view.js";

const PARTS = { role: RoleMenu, "role-new": RoleDialog, move: MoveMenu, projects: ProjectsMenu };

// Where a space is now: its first terminal's live folder, else where it was made.
function place(s) {
  const tabs = new Set((s.tabs ?? []).map((c) => c.id));
  return panes().find((p) => tabs.has(p.tab) && p.cwd)?.cwd || s.folder;
}

// A space's checkout: "main" (a repo's own), "linked" (a worktree), or null.
async function checkout(folder, on) {
  const top = await exec("git", ["rev-parse", "--show-toplevel"], { cwd: folder, on });
  const common = await exec("git", ["rev-parse", "--path-format=absolute", "--git-common-dir"], { cwd: folder, on });
  if (top.code !== 0 || common.code !== 0) return null;
  return common.stdout.trim() === `${top.stdout.trim()}/.git` ? "main" : "linked";
}

function items(p, git, known) {
  p = p ?? {};
  const tg = p.target ?? {};
  switch (p.tab) {
    // The tab bar's More: the side panels it has no word for, each shown, or hidden when it is the open one.
    case "more":
      return (p.rows ?? []).map((r) => [r.label, "panel", r]);
    case "pane": {
      // A kept sub-agent can go back under its parent, still running.
      const all = terminals();
      const term = all.find((t) => t.address === tg.terminal);
      const parent = term?.parent && all.find((t) => t.address === term.parent);
      // Once they go to the program, Shift+right-click still opens this menu.
      // Of a tab's several sessions, the tab's menu moves the one it is named for; a pane's menu moves its own.
      const session = term ?? all.find((x) => x.state === "live" && chatPane(x) === tg.pane);
      const toProgram = term?.labels?.["herdr.right-click"] === "program";
      return [
        ["Split right", "pane.split", { direction: "right", pane: tg.pane }],
        ["Split down", "pane.split", { direction: "down", pane: tg.pane }],
        ["Zoom", "pane.zoom", { pane: tg.pane }],
        ...(placesFor(session).length ? [["Move to tab…", "move.menu", { terminal: session.address }]] : []),
        ...(term
          ? [
              toProgram
                ? ["Use Herdr right-click menu", "terminal.right_click", { terminal: term.address, to: "menu" }]
                : ["Send right-clicks to pane", "terminal.right_click", { terminal: term.address, to: "program" }],
            ]
          : []),
        ...(parent ? [[`Send back to ${parent.name || parent.program?.name || "its parent"}`, "terminal.park", { terminal: term.address }]] : []),
        // the pane header names no address: its menu has the link to each session, a tab's second one too
        ...(session?.program?.agent ? [[COPY_LINK.row, "session.link", { terminal: session.address }]] : []),
        // the lead's view in its pinned tab would only come back
        ...(leadViewOf(panes().find((x) => x.pane === tg.pane)) ? [] : [["Close pane", "pane.close", { pane: tg.pane }]]),
      ];
    }
    // A session's row without a tab (a worker, a reviewer): its link is all there is to do.
    case "session": {
      if (!tg.end) return [[COPY_LINK.row, "session.link", { terminal: tg.terminal }]];
      // A quiet one in the Agents tab (SF-221): core/menus.js's quietMenu.
      const does = {
        open: ["terminal.peek", { terminal: tg.terminal }],
        pin: ["session.pin", { terminal: tg.terminal }],
        link: ["session.link", { terminal: tg.terminal }],
        end: ["session.end", { terminal: tg.terminal, end: tg.end }],
      };
      return quietMenu().filter((it) => !it.sep).map((it) => [it.label, ...does[it.id]]);
    }
    case "tab": {
      // An agent tab can restart, or switch to another agent; a coordinator's also edits its role.
      // Restarting goes through this machine's core: agents here only.
      // Opened from a session's row in the left panel (tg.terminal), it is about that one: a lead beside the Assistant isn't
      // restarted as the Assistant.
      // The project's pinned lead tab is about the lead, wherever it runs; a row of another session in it, about that one.
      const pinned = pinnedLead(tg.id), lead = pinned && [undefined, pinned.lead?.address].includes(tg.terminal) ? pinned : null;
      const about = lead ? lead.lead?.address : tg.terminal;
      const clicked = (about && terminals().find((x) => x.address === about && x.state === "live")) || null;
      const shown = clicked && !isCoordinator(clicked) ? (panes().some((x) => x.terminal === clicked.address) ? clicked : null) : agentIn(tg.id);
      const agent = shown?.address.includes("/") ? null : shown;
      const coord = clicked && !isCoordinator(clicked) ? null : coordinatorIn(tg.id);
      // A coordinator tab, with its agent or still waiting for the person's first message.
      const coordTab = !lead?.pane && isCoordinatorTab(tg.id) && (!clicked || isCoordinator(clicked));
      const restartable = agent && (taskOf(agent) || (coord ? !agent.labels?.["herdr.agent"] || entryFor(agent, known ?? []) : entryFor(agent, known ?? [])));
      // Its rows and words: core/menus.js's tabMenu (the web app's tab menu reads the same list).
      // The session it is about, behind a chat or on another machine too.
      const session = clicked ?? tabAgent(tg.id);
      const does = {
        role: ["role.menu", { terminal: session?.address }],
        rename: ["tab.rename", { id: tg.id }],
        move: ["move.menu", { terminal: session?.address }],
        link: ["session.link", { terminal: session?.address }],
        instructions: ["coordinator.edit", { tab: tg.id, terminal: coord?.address }],
        switch: ["coordinator.switch", { terminal: agent?.address }],
        restart: ["coordinator.restart", { terminal: agent?.address }],
        stop: ["lead.stop", { terminal: lead?.lead?.address }],
        close: ["tab.close", { id: tg.id }],
        end: ["session.end", { terminal: tg.terminal, end: tg.end }],
      };
      return tabMenu({ end: Boolean(tg.end),  lead: lead ? (lead.pane ? "view" : "tab") : null, link: Boolean(session), role: !coordTab && mayHaveRole(session), movable: !lead?.pane && placesFor(session).length > 0, assistant: coordTab, switchable: Boolean(agent && known?.some((a) => a.installed)), restartable: Boolean(restartable) })
        // a lead with no session now can't be stopped; a lead's view has no name of its own
        .filter((it) => !it.sep && !(it.id === "stop" && !session) && !(it.id === "rename" && onlyLeadView(tg.id))).map((it) => [it.label, ...does[it.id]]);
    }
    case "space": {
      // A space in the list with projects (mods/projects-sidebar). Its rows and words: core/menus.js's spaceMenu (the
      // plain list's menu, mods/spaces-chat), without what that list alone keeps (Notify, Start Assistant, read, Pin).
      const does = {
        rename: ["space.rename", { id: tg.id }],
        settings: ["space.settings", { space: tg.id }],
        "worktree-new": ["worktree", { space: tg.id, action: "new" }],
        "worktree-open": ["worktree", { space: tg.id, action: "open" }],
        "worktree-remove": ["worktree", { space: tg.id, action: "remove" }],
        close: ["space.close", { id: tg.id }],
      };
      if (p.project) does.project = ["projects.make", { id: tg.id }];
      if (p.member) does.takeout = ["projects.takeout", { id: tg.id, project: p.member }];
      if (p.member || p.to) does.join = ["projects.join", { space: tg.id, to: p.to ?? [], member: Boolean(p.member) }];
      return spaceMenu({ git, project: Boolean(p.project), member: p.member ?? null, others: Boolean(p.to) }).filter((it) => does[it.id]).map((it) => [it.label, ...does[it.id]]);
    }
    // The tab bar's "+6" (SF-188): the tabs that don't fit, in the order the bar gave them; one closed since
    // the list opened is gone from it.
    case "overflow": {
      const open = new Set(spaces().flatMap((s) => (s.tabs ?? []).map((c) => c.id)));
      return (p.rows ?? []).filter((r) => open.has(r.id)).map((r) => [r.role || r.on || "", "overflow-tab", r]);
    }
    default:
      // Its rows and words: core/menus.js's appMenu (the web app's tab bar offers the same, but the themes).
      return appMenu().filter((it) => !it.sep).map((it) =>
        // The New space dialog (mods/newspace) on the shown space's machine, through the tab bar; our own keys list
        // (mods/keybinds): plain names, grouped (Herdr's help shows raw ids); Herdr's themes.
        it.id === "new-space" ? [it.label, "tabs-tasks.newspace", {}] : it.id === "keybinds" ? [it.label, "mod.open", { name: "keybinds" }] : [it.label, "app.theme", { name: it.theme }]);
  }
}

function menuIcon(command, args) {
  if (command === "panel") return args.icon;
  if (command === "session.end") return "mods/workspace-chrome/x.svg";
  if (command === "session.pin") return "mods/workspace-chrome/pin.svg";
  const own = { "role.menu": "mods/menu-tasks/user-round.svg", "session.link": "mods/menu-tasks/link.svg", "move.menu": "mods/workspace-chrome/panel-right.svg", "mod.open": "mods/keybinds/keyboard.svg", "coordinator.edit": "mods/workspace-chrome/file-text.svg", "coordinator.switch": "mods/coordinator/arrow-left-right.svg", "coordinator.restart": "mods/coordinator/rotate-ccw.svg" }[command];
  if (own) return own;
  if (command === "projects.make" || command === "projects.join") return "mods/workspace-chrome/folder-plus.svg";
  if (command === "projects.takeout") return "mods/workspace-chrome/minus.svg";
  const name = command.endsWith(".close") || command === "lead.stop" ? "x" : command.endsWith(".rename") ? "square-pen" : command.endsWith(".new") || command === "tabs-tasks.newspace" ? "plus" : command === "worktree" ? "git-branch" : command === "app.help" ? "terminal" : command === "app.theme" || command === "space.settings" ? "settings" : command === "pane.split" ? "panel-right" : command === "pane.zoom" ? "square" : "terminal";
  return `mods/workspace-chrome/${name}.svg`;
}

// The key bound to a command, for the hint on the right.
function shortcut(name, args) {
  if (name === "coordinator.switch" || name === "projects.join") return "\u203a";
  // Bound in this layout's keys, on the key New space has everywhere else.
  if (name === "tabs-tasks.newspace") return shortcut("space.new");
  // `pane.split:right` binds pane.split with { direction: "right" }.
  const value = args && Object.values(args)[0];
  const k = keys().find((b) => b.section === "global" && (b.action === name || b.action === `${name}:${value}`));
  return k ? keyText(k.keys) : "";
}

// keys.json's "ctrl-shift-t" as the person reads it: "Ctrl+Shift+T" (⌃⇧T on macOS), as new-menu-tasks shows it.
function keyText(keys) {
  const mac = window()?.platform === "macos";
  const names = mac ? { ctrl: "⌃", alt: "⌥", shift: "⇧", cmd: "⌘", fn: "fn" } : { ctrl: "Ctrl", alt: "Alt", shift: "Shift", cmd: "Super", fn: "Fn" };
  const alias = { secondary: mac ? "cmd" : "ctrl", super: "cmd", win: "cmd" };
  return keys.trim().split(/\s+/).map((stroke) => {
    const parts = stroke.split("-");
    let key = parts.pop();
    if (key === "") { key = "-"; parts.pop(); }
    const held = new Set(parts.map((m) => alias[m.toLowerCase()] ?? m.toLowerCase()));
    if (/^[A-Z]$/.test(key)) held.add("shift");
    const label = key.length === 1 ? key.toUpperCase() : key[0].toUpperCase() + key.slice(1).toLowerCase();
    return [...Object.keys(names).filter((m) => held.has(m)).map((m) => names[m]), label].join(mac ? "" : "+");
  }).join(" ");
}

export default class Menu extends View {
  init(given, cx) {
    const Part = PARTS[props()?.view];
    this.part = Part ? new Part() : null;
    if (this.part) return void this.part.init(given, cx);
    // More: the keyboard starts at the open panel ("+6"'s rows have an "on" too, their topic: it starts at the first)
    this.at = props()?.tab === "more" ? Math.max(0, props().rows.findIndex((r) => r.on)) : 0;
    // "+6": the tab the keyboard is on, kept when a row above it closes; its list scrolls along
    this.atTab = null;
    this.scroll = props()?.tab === "overflow" ? ScrollHandle.new() : null;
    this.git = null;
    this.known = null;
    this.handle = cx.focus_handle();
    this.handle.focus();
    const p = props();
    const space = p?.tab === "space" && spaces().find((s) => s.id === p.target?.id);
    if (p?.tab === "tab")
      cx.spawn(async (cx) => {
        this.known = await knownAgents().catch(() => []);
        cx.notify();
      });
    const folder = space && place(space);
    if (folder)
      cx.spawn(async (cx) => {
        this.git = await checkout(folder, space.machine).catch(() => null);
        cx.notify();
      });
  }

  close() { this.part?.close?.(); }

  // Where the keyboard is in the list: the same tab as before while it is there, never past the end.
  cursor(list) {
    const same = this.atTab ? list.findIndex((it) => it[2]?.id === this.atTab) : -1;
    return same >= 0 ? same : Math.max(0, Math.min(this.at, list.length - 1));
  }

  // The keyboard moves to row i.
  move(list, i) {
    this.at = i;
    this.atTab = props()?.tab === "overflow" ? list[i]?.[2]?.id ?? null : null;
    this.scroll?.scroll_to_item(i);
  }

  choose(i, cx) {
    const it = items(props(), this.git, this.known)[i];
    if (!it) return;
    if (it[1] === "session.link") return void this.copyLink(it[2].terminal, cx);
    closeOverlay(props()?.overlay);
    if (it[1] === "panel") this.panel(it[2]);
    else if (it[1] === "lead.stop") stopLead(leadBy(it[2].terminal));
    else if (it[1] === "session.pin") this.pin(it[2].terminal);
    else if (it[1] === "session.end") this.end(it[2]);
    else if (it[1] === "overflow-tab") run("tab.select", { id: it[2].id });
    else if (it[1].startsWith("coordinator.") || it[1] === "tab.close" || it[1] === "role.menu" || it[1] === "move.menu") this.agentAction(it[1], it[2]);
    // Our dialogs (the app's one footer), not Herdr's prompt and confirm.
    else if (it[1] === "tab.rename") renameTab(spaces().flatMap((s) => s.tabs).find((x) => x.id === it[2].id));
    else if (it[1] === "space.rename") renameSpace(it[2].id);
    else if (it[1] === "projects.make") askSidebar("make", null, { space: it[2].id });
    else if (it[1] === "projects.takeout") askSidebar("takeout", it[2].project, { id: it[2].id });
    else if (it[1] === "projects.join") openOverlay({ mod: "menu-tasks", kind: "popup", width: 210, height: Math.min(420, 56 + it[2].to.length * 32),
      at: this.rowAt ? besideRow(this.rowAt, 236, 210, props()?.right) : "pointer", props: { view: "projects", space: it[2].space, to: it[2].to } });
    else if (it[1] === "space.close") closeSpace(it[2].id);
    // Its own settings: the Settings window on this space (not a Herdr command).
    else if (it[1] === "space.settings") openSettings(it[2]);
    else if (it[1] === "worktree") openOverlay({ mod: "worktree", kind: "dialog", ...(it[2].action === "open" ? { width: 560, height: 480 } : { width: 440, height: 260 }), props: it[2] });
    else run(it[1], it[2]);
  }

  // Copy link: the menu stays until the link is on the clipboard (its machine's herdr-task makes it).
  copyLink(address, cx) {
    if (this.copying) return;
    this.copying = true;
    cx.notify();
    cx.spawn(async (cx) => {
      const [machine, own] = address.includes("/") ? [address.slice(0, address.lastIndexOf("/")), address.slice(address.lastIndexOf("/") + 1)] : [null, address];
      const r = await exec("herdr-task", [...(machine ? ["--on", machine] : []), "session-link", own]).catch((e) => ({ code: 1, stderr: String(e?.message ?? e) }));
      const link = r.code === 0 ? String(r.stdout ?? "").trim() : "";
      if (link) cx.write_to_clipboard(link);
      notify(link ? { title: COPY_LINK.done, body: COPY_LINK.hint, timeout: 2500 }
        : { title: COPY_LINK.failed, body: errorText(String(r.stderr ?? "").trim().split("\n").pop()), level: "error" });
      closeOverlay(props()?.overlay);
    });
  }

  // A popup's work ends when it closes, so these ask the left panel that stays (mods/projects-sidebar, views/agents.js).
  pin(terminal) {
    setShared("projects-sidebar.pin", terminal);
    run("projects-sidebar.pin");
  }

  // "End session…": the question (the panel worked out its words). Its button runs projects-sidebar.end, which finds here what
  // was asked last and looks at everything again before it ends anything.
  end({ terminal, end }) {
    setShared("projects-sidebar.end", { address: terminal, at: Date.now(), plan: end.plan, name: end.name });
    openOverlay({ mod: "confirm-chat", kind: "dialog", width: 400, height: 168, props: {
      title: end.title, detail: end.detail, verb: end.verb, command: { name: "projects-sidebar.end" } } });
  }

  panel({ id, on }) {
    if (on) run("layout.hide", { id: "panel" });
    // Insights counts the usage afresh as it opens, so the tab bar opens it (lib/insights-open.js).
    else if (id === "skepr-insights") run("tabs-tasks.insights");
    else { run("layout.select", { stack: "panel-body", child: id }); run("layout.show", { id: "panel" }); }
  }

  agentAction(command, args) {
    const k = terminals().find((x) => x.address === args.terminal);
    if (command === "tab.close") closeTab(args.id);
    // Beside the Role… row, as Switch agent's; a popup is as tall as its rows, the height is only the most.
    else if (command === "role.menu") openOverlay({ mod: "menu-tasks", kind: "popup", width: 210, height: 480,
      at: this.rowAt ? besideRow(this.rowAt, 236, 210, props()?.right) : "pointer", props: { view: "role", terminal: args.terminal } });
    else if (command === "move.menu") openOverlay({ mod: "menu-tasks", kind: "popup", width: 210, height: Math.min(420, 40 + placesFor(k).length * 32),
      at: this.rowAt ? besideRow(this.rowAt, 236, 210, props()?.right) : "pointer", props: { view: "move", terminal: args.terminal } });
    else if (command === "coordinator.edit") {
      // Beside the coordinator: the open instructions pane if there is one, else a new one.
      const open = panes().find((p) => p.tab === args.tab && p.mod === "coordinator");
      // An agent in Chat mode, or none yet: beside the tab's chat pane.
      const beside = panes().find((p) => p.terminal && p.terminal === args.terminal) ?? panes().find((p) => p.tab === args.tab && p.mod === "chat");
      if (open) run("pane.focus", { pane: open.pane });
      else run("pane.split", { direction: "right", pane: beside?.pane, mod: "coordinator", props: { view: "instructions" } });
    } else if (command === "coordinator.switch") {
      const n = (this.known ?? []).filter((a) => a.installed).length;
      // Beside the Switch agent row, as a submenu (clicked; from the keyboard: at the pointer).
      openOverlay({ mod: "coordinator", kind: "popup", width: 210, height: Math.min(420, 40 + n * 32),
        at: this.rowAt ? besideRow(this.rowAt, 236, 210, props()?.right) : "pointer", props: { view: "agents", terminal: args.terminal } });
    } else if (command === "coordinator.restart" && k && taskOf(k)) {
      switchTask(k);
    } else if (command === "coordinator.restart" && k) {
      // A coordinator started from the template restarts from it (edited instructions apply).
      const entry = k.labels?.["herdr.agent"] || !isCoordinator(k) ? entryFor(k, this.known ?? []) : null;
      restartAgent(k, entry?.run);
    }
  }

  // One copy of Herdr's live lists for the whole render (live.js): past ~50 ms Herdr stops it.
  render(cx) {
    return inRender(() => (this.part ?? this).draw(cx));
  }

  // SF-208: a tab has no program icon, so its menu names the program, in a line that does nothing.
  programLine(t) {
    const p = props();
    if (p?.tab !== "tab") return null;
    const own = panes().filter((x) => x.tab === p.target?.id);
    const lead = pinnedLead(p.target?.id)?.lead?.address;
    const prog = (own.some((x) => leadViewOf(x)) ? terminals().find((x) => x.address === lead)?.program : null) ?? (own.find((x) => x.program?.agent) ?? own.find((x) => x.program?.name))?.program;
    if (!prog?.name) return null;
    const pic = !prog.icon ? div().w(14).flex_none() : prog.tint ? svg(prog.icon).size(14).flex_none().text_color(t.muted) : image(prog.icon).w(14).h(14).flex_none();
    return h_flex().id("mi-program").h(28).flex_none().px(8).gap(8).items_center().text_size(TEXT.label).text_color(t.muted)
      .child(pic).child(div().min_w(0).truncate().child(prog.name));
  }

  // A space of a project opened from the narrow rail says which it is first: "shop-api · Project A" (a number there says nothing).
  headingLine(t) {
    const heading = props()?.tab === "space" ? props().heading : null;
    if (!heading) return null;
    // the space's name is cut first: the project's name is what the number can't say
    return v_flex().flex_none()
      .child(h_flex().id("mi-heading").h(28).flex_none().px(8).gap(4).items_center().text_size(TEXT.label).text_color(t.muted)
        .child(div().min_w(0).flex_shrink(1000).truncate().child(heading.space))
        .child(div().min_w(0).flex_shrink(1).truncate().child(`· ${heading.project}`)))
      .child(div().mx(8).my(4).h(1).bg(t.border));
  }

  // A row of the "+6" list: who the tab is, and at the right how it is doing. A line stands between those that wait on
  // the person (a question, an error, something ready) and the rest.
  tabRow(it, i, list, cx) {
    const t = theme();
    const r = it[2], at = i === this.at;
    const asks = (x) => x?.tone === "red" || x?.tone === "green";
    return v_flex()
      .when(i > 0 && asks(list[i - 1][2].say) && !asks(r.say), (el) => el.child(div().mx(8).my(4).h(1).bg(t.border)))
      .child(h_flex().id(`mi-${i}`).h(32).w_full().flex_none().px(8).gap(12).items_center().rounded(RADIUS.control).text_size(TEXT.body)
        .cursor_pointer().hover((s) => s.bg(t.hover)).when(at, (el) => el.bg(t.selected))
        .on_click((_e, cx) => { cx.stop_propagation(); this.choose(i, cx); cx.notify(); })
        // on the keyboard's row, whose background is stronger, grey would be under 4.5 : 1
        .child(div().flex_1().min_w(0).child(whoName(`mi-who-${i}`, r, { strong: at || asks(r.say), lit: at })))
        .when(Boolean(r.say), (el) => el.child(stateMark(`mi-state-${i}`, r.say, { lit: at }))));
  }

  draw(cx) {
    const t = theme();
    const list = items(props(), this.git, this.known);
    const tabs = props()?.tab === "overflow";
    if (tabs) this.at = this.cursor(list);
    const program = this.programLine(t);
    const heading = this.headingLine(t);
    return v_flex()
      .id("menu")
      .track_focus(this.handle)
      .w_full()
      .min_h(0)
      .p(5)
      .bg(t.popover)
      .text_size(TEXT.body)
      .on_key_down((e, cx) => {
        this.rowAt = null; // a key chooses: no clicked row to open a submenu beside
        if (e.key === "down" && list.length) this.move(list, (this.at + 1) % list.length);
        else if (e.key === "up" && list.length) this.move(list, (this.at + list.length - 1) % list.length);
        else if (e.key === "enter") this.choose(tabs ? this.cursor(items(props(), this.git, this.known)) : this.at, cx);
        else if (e.key === "escape") closeOverlay(props().overlay);
        else return;
        cx.notify();
      })
      .when(Boolean(program), (el) => el.child(program))
      .when(Boolean(heading), (el) => el.child(heading))
      .when(tabs, (el) => el.h_full().overflow_y_scrollbar().when(Boolean(this.scroll), (s) => s.track_scroll(this.scroll)))
      .when(tabs && !list.length, (el) => el.child(div().h(32).px(8).flex().items_center().text_color(t.muted).child("Those tabs are closed")))
      .children(
        tabs ? list.map((it, i) => this.tabRow(it, i, list, cx)) : list.map((it, i) =>
          v_flex()
            .when(i > 0 && (it[1].endsWith(".close") || it[1] === "lead.stop" || it[0] === "Keybinds" || (it[1] === "app.theme" && list[i - 1][1] !== "app.theme")), el => el.child(div().mx(8).my(4).h(1).bg(t.border)))
            // a line under what the menu says of the projects
            .when(i > 0 && list[i - 1][1].startsWith("projects.") && !it[1].startsWith("projects."), el => el.child(div().mx(8).my(4).h(1).bg(t.border)))
            // lib/ui.js's 32 menu row; the keyboard's row is selected too.
            .child(menuRow(`mi-${i}`, this.copying && it[1] === "session.link" ? COPY_LINK.loading : it[0], { icon: menuIcon(it[1], it[2]), hint: shortcut(it[1], it[2]), onClick: (_e, cx) => this.choose(i, cx) })
              .on_mouse_down("left", (e) => { this.rowAt = rectOf(e); })
              .when(i === this.at, (el) => el.bg(t.selected))),
        ),
      );
  }
}

guardStart(Menu);
