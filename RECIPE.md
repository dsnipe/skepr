# Skepr

Turns your coding agents (Claude Code, Codex) into a team, so you switch between sessions less. An Assistant
for each repo splits your words into tasks, separate agents do them, several repos can make one project with a lead over them,
and sessions can take roles of your own. Reviews are there when you turn them on. What needs you comes to one list you
can go through from the keyboard, and a plan keeps what comes later. All in the Herdr window.

**Adding it? Install it, don't copy the folders:** from a clone of this repository run `./install.sh --dry-run`, show
the person what it says, then run `./install.sh` (a fresh clone goes to the newest release). Besides the layout and
its mods it adds hooks to Claude Code and Codex, an always-on background service (launchd or systemd), helpers in
`~/.local/bin`, instruction templates and keys, and downloads what it lacks (Bun, agent-browser, Chrome). Where
Tailscale runs it shares the web app, which can drive your agents, on your tailnet (`skepr web off` stops that).
With other machines linked in Herdr it copies its tools and instructions to each (the Other machines switch in
Settings › Machines stops that).
`skepr uninstall` takes it back out of this computer; run `skepr web off` first, as it leaves the tailnet share. Copies on
linked machines, Bun and Chrome stay.
Skepr 0.1.0, for herdr-app 0.1.12 and herdr-core 0.1.17 or newer.

![Skepr](preview.png)

## What you see

Each task is run by its own agent in its own git worktree, and one list shows what waits on you.

Left to right, on the theme's `canvas` background, no title bar, thin lines between the parts and no frames:

- **Sidebar** (391px, 44–480, the theme's `chrome`): Skepr's mark and name on top (46px, `workspace-chrome-skepr`), with
  Search and the sidebar's fold button.
  Under it two tabs: Spaces, with + for a new space, and Agents (every agent, by project or by state). Spaces (once
  another machine is linked, under a header per machine, "This computer" first) has Pinned and
  sections of your own you can drag spaces into. The space you are in lists its sessions, each with who it is (Assistant,
  or a role you gave) and what it is on; every other space is one line: its icon, when you gave it one, and name, who speaks there, and what it
  says in a word, with a red dot when it waits for you ("question", "error") and a green one when it is ready. With the Projects add-on on (it is
  at first) the spaces of a project stand together under its name, its lead (the session that runs the project) on the
  name's row, and the rest under "No project". At the foot, one row (36px): Settings (Skepr's; Herdr's own are a link in them) and Add machine.
- **Tab bar** (42px): the space's tabs with the same roles and words, the open one a sheet that runs into the panes
  below, the others plain words; those that don't fit are in one button ("+6 · 2 waiting"). In a space of a project the lead's small tab stands at
  the far left. On the right `+` and the side
  panels as words: Tasks with its red and green counts, Artifacts, and More, which holds Files and Changes.
- **Main** (the active tab): each pane has a 30px header (`pane-chat`): its session's role and name, in a grey chip in
  the pane you are in when there are several, the folder and branch in grey, a word when
  it waits or is ready, and Chat | Terminal. Chat shows the agent's conversation as
  bubbles with question, permission and secret cards in the timeline, a box with attach, model choice, dictation and
  Send. Panes and the side panel are one sheet with thin lines between them.
- **Side panel** (510px, 280–900): one of Files, Changes, Tasks or Artifacts. Tasks has a
  projects overview and a task list, with Waits on you above both; To do tasks are in Plan (a dialog over the window).
  A working task's dot fills like a pie with its % done, and its second line is its ref, what its agent is doing (at
  most 40 characters), and with every project shown, its project. A row that waits for you has a third line: its state, how long and why.
  A click opens a task in a dialog over the window (under Waits on you, a row with a card opens it in place): its
  dot, id, title and status line over Chat, Brief, Terminal, Pull request (once it has one) and Artifacts (where Herdr
  opens no dialog, it opens in the panel, under a 127px head). A ready task's Review, on its row, opens the Accept card. Artifacts lists agents' reports and draft
  screens; one opens in place under a 42px head.
- No bottom row: the machine is in the sidebar, the branch in a pane's header.
- Floating: toasts at the bottom right.

## How it behaves

- Agent status shows on the task dot and in the chat: working (amber pie with % and minutes left once real), needs
  you (one red dot: a question, permission or plan card waits), ready (green: its agent said it's finished, with a
  summary; Accept merges it and marks it done), done (grey check), queued and to do (outlines).
- A question or permission prompt from Claude Code or Codex arrives as a card in the chat (the hooks the installer
  adds); you answer with a click, also from the Assistant's chat. Secrets are typed into a masked card and never
  shown.
- Cmd+K (Ctrl+Shift+K on Linux) opens Jump (sessions, spaces, tasks, artifacts), Cmd+Y (Ctrl+Shift+Y) the next thing that waits on
  you, Cmd+Enter (Ctrl+Enter) presses a card's main button. Ctrl+Shift+? the keys list, Ctrl+Shift+D dictates, Ctrl+F finds in the chat. Alt+1…9 pick a tab, Alt+0 the project's lead, Alt+Up/Down the next lead or Assistant,
  Alt+Shift+Up/Down the next session, Alt+Enter splits.
- Settings (the sidebar foot): General, Agents, Tasks, Machines, Phone & web and Secrets, for every space or, picked over the
  pages, one space's own (Agents, Tasks, Notifications and Secrets). Most add-ons are switched on General (Projects, Artifacts, Dictation, Task browser, the usage log); Other
  machines is on Machines, Reactions on Agents and the web app on Phone & web, with its link and Served from, the machine that
  serves it. Herdr's own settings are the link under the pages.
- The web app (`https://<this machine>/skepr/` on your tailnet, or through Cloudflare Access): the same spaces, Assistants, tasks, cards,
  artifacts and settings on a phone, a tablet or another browser, on the same data.

## Built from

- `layouts/skepr.json`: root row → `sidebar` column (`brand` workspace-chrome-skepr, `spaces` projects-sidebar
  `{view: "lists"}`, which is spaces-chat while the Projects add-on is off, `sidebar-footer` workspace-chrome-skepr `{footer: true, row: true}`) and `work` column (`tabs` tabs-tasks, `work-sheet` row → margin `work-edge`, `work-body` row
  of `main` `{tab: "active"}` with the pane-chat header and `panel` column → `panel-body` stack of files, changes,
  `tasks` stack (`tasks-list` tasks; `tasks-thread`: chat `{panel, head}`, then a stack of chat `{panel}`, a terminal
  block, task-pr, task-browser, task-artifacts, chat `{panel, brief}`) and `artifacts` stack (list; head, body); `status` workspace-status-chat, hidden; margin `work-bottom`).
  Floating `toasts` (bottom, end); `chat-call` (top, center) is put there only while Voice calls are on.
- 33 mods in `mods/` (lib/addons.json lists them by add-on), plus Herdr's shipped `files`, `changes` and
  `workspace-chrome`. Shared modules have one source in `lib/` and are copied into each mod (`bin/sync-shared`).
- Programs: `herdr-task` (mods/tasks/bin, Python: the tasks and their scheduler), `herdr-artifact`
  (mods/artifacts/bin), `hp` (mods/projects-sidebar/bin), `herdr-secret`, `herdr-browser` and `skepr` (bin/), linked
  into `~/.local/bin`; the role instructions
  in `~/.config/herdr-core/templates` (assistant.md, worker.md, reviewer.md); `keys.json`.
- The web app: `web/` (React), served with the background work by one always-on service (`service/`, Bun on
  `127.0.0.1:7788`, systemd or launchd) and shared with `tailscale serve`; `core/` holds the logic it shares with the
  mods. `./install.sh --web` installs it alone.
- The mods run programs (`exec`: herdr-task, git, gh, hc, agent-browser, bun), read files outside their
  folders (`~/.local/share/skepr`, `~/.config/skepr`, the agents' logs, `~/.config/herdr-core/templates`) and reach the network through those
  programs (GitHub, ElevenLabs for dictation).

## Watch out

- Install it with `./install.sh` from this repo, not by copying the folders: the helpers in `bin/`, `lib/`, the
  templates and the hooks are outside `mods/`, and the installer links them, merges `keys.json` (asking before it
  replaces a key you set; Herdr's own defaults count as free), backs up what it replaces and records what it put there (`skepr uninstall` takes it
  back out). `./install.sh --dry-run` shows everything first.
- Mod names are fixed (`chat`, `tasks`, …): their state in `data/<mod>` and pane names follow them. The installer
  refuses a folder by the same name that isn't Skepr's.
- Needs python3 3.8+ and git; bun and Tailscale for the web app; gh for pull requests, node for the task browser
  (Skepr installs agent-browser 0.41.x and Chrome itself), bun and pw-record/pw-play (Linux) or Apple's command line tools (macOS) for dictation,
  an ElevenLabs key for dictation. Claude Code or Codex as the agents.
- Three blocks are rewritten while you use it (`tasks-thread-term` points at the shown task's terminal,
  `tasks-thread-browser` gets the task browser's view, `artifacts-view-body` the opened artifact): ship them blank.

## Done when

- `skepr doctor` says "whole", and `bin/sync-shared --check` passes.
- Ctrl+Shift+L shows the Skepr layout: the sidebar lists your spaces, the tab bar has Tasks,
  Artifacts and More, and there is no bottom row.
- A new space's Assistant opens as a chat; asking it for a task adds a row under Working in Tasks with a working mark
  (a pie once it reports its % done), and once ready its row has Review, which opens the Accept card.
- An agent's permission prompt shows as a card in its chat.
- Turning Emoji reactions off in Settings › Agents hides the smiley on messages; turning it on brings it back.
