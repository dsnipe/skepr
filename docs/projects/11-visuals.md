# 11. Visuals

Pictures that explain how the Projects add-on works. They are **generic on purpose**: no real project, space or terminal names ("Project A", "Lead", "Member 1"), so they can go into public docs and the README as they are. Each picture is an SVG (the source, editable as text) and a PNG render of the same file.

> **Keep these in sync.** When a change touches something a picture shows, update the SVG and re-render the PNG in the same commit. The table says which spec section each picture depends on.

Render: `rsvg-convert -z 2 docs/projects/diagrams/NN-name.svg -o docs/projects/diagrams/NN-name.png`

| Picture | Shows | Depends on |
|---|---|---|
| `01-project-model` | projects, lead, members, home (optional), links, refused paths, what a tab may write to in its own space | `09-spec.md` sections 2 and 4 (`projects.json`, `allowed`, ALW-4, PJ-46) |
| `02-message-flow` | one outgoing message through the PreToolUse hook, and one incoming message through the UserPromptSubmit hook | `09a-spec-hooks-news.md` sections 5.2 and 5.3, `09-spec.md` section 4 (WHO-3, WHO-14, WHO-24) |
| `03-install-map` | what `skepr install` creates for the Projects add-on (the mod in the Herdr app folder, the `hp` link), what is appended, what is never edited (other mods, `projects.json` and `sidebar.json`) | `09b-spec-install-prompts-ui.md` sections 7 and 9.1 |
| `04-sidebar-stage1` | the window sidebar as drawn by the `projects-sidebar` mod (in Skepr's layout, while the Projects add-on is on): every project is a group, of one space too (a header row with the project's colour, what waits on you and the Lead button; the lead space and the members beside the project's line), the lead open (the header lit, a bar by the space on screen), a folded project that says what waits inside, a project of one space (a header and line too), the spaces of none below them under "No project" (SB-66); the one "+" of the head; invented names; and the web/stock channel | `09b-spec-install-prompts-ui.md` section 9.1 (SB-1, SB-2, SB-3, SB-7, SB-9, SB-10, SB-12..14, SB-51, SB-62, SB-65), `sidebar-contract.md` sections 1, 8, 9, 20 and 23 |
| `05-news-loop` | the lead's SessionStart ensuring one loop, a tick (list, compare, one digest), the state files, what is not polled | `09a-spec-hooks-news.md` section 6 (NEWS-1..19, NEWS-26..30), HK-SS-12 |
| `09-ui-header-states` | the project's header row in every state (the lead working, asking, idle or unreadable, ready, open with the whole row lit, its session closed with the button "No lead", no lead with two spaces ("Add a lead"), folded, the pointer on it with the menu's "…", news waiting for the lead (no mark) and news over a day old (a warning mark); and, for a project with a closed or reopened space, the header with "lead closed" and the count, the dim "closed" row and the reopened row with its hint); a drawing with invented names | `09b-spec-install-prompts-ui.md` 9.1 (SB-12, SB-13, SB-14, SB-16, SB-59, SB-62, SB-82), `sidebar-contract.md` sections 9, 11 and 23 |
| `10-ui-project-menu` | the project menu (a drawing): the entries, the status card, the toast of the news switch with its Undo button and of a failure, the plan card of an undo, the name written in the heading, the Add a space dialog and its notes, the "+" menu and the New project dialog (with a sleeping machine and another project's last space), the lead picker, its plan card that says who may write to whom, a Lead field that can't be used with its toast, and the menu of "Add a lead" on a heading; the red delete card, the toast that undoes it and the last project; Project settings on one page, a colour picked there and the project in it; the menu of a project's space with Move to a project, the move card with Now and After, and the next lead chosen in the card (SB-76, SB-77); "Make it a project" in a space's menu, the name ready to be typed over with its toast, and a taken name; invented names | `09b-spec-install-prompts-ui.md` 9.1 (SB-16, SB-17, SB-18, SB-30..SB-38, SB-55, SB-56, SB-69..SB-83), `sidebar-contract.md` section 11 |
| `11-project-lifecycle` | the life of a project with `hp project`: new, add/remove (several spaces, the next lead, the last space), lead, delete; the five steps of every write (names, validate, plan, write with backup and log, roles refresh), undo, and who may write; invented names | `09-spec.md` section 3.8 (PC-1..23, PC-32..38), PJ-2, PJ-42 |
| `13-pinned-sessions` | a pinned session of a project's space in the Pinned group with the project's icon and title as a tag, and the space row inside the project's group with the small pin mark ("1 pinned above"); what does not change; a drawing with invented names | `09b-spec-install-prompts-ui.md` section 9.1 (SB-25..27), `sidebar-contract.md` section 13 |
| `14-space-identity` | how a project's recorded space id is resolved at read time after a space was closed and opened again: live, unknown (cannot tell / away), reopened (exactly one open space with the same name and recorded folder), closed, ambiguous; nothing is written by a read; one Python module (`lib/hp/identity.py`) and its JavaScript twin in the sidebar (`space-identity.js`) with shared golden fixtures | `09-spec.md` PJ-43, PJ-44, PC-28..PC-30 |

## 1. Project model and message rules

![Project model](diagrams/01-project-model.png)

A project is a group of spaces with one **lead** and several **members**. The lead is a space's Assistant or the person's own session, in whatever tab of its space it sits (its space's Assistant is then an ordinary member; the rules are the same). A project needs no lead, at any size: without one it is only a group, with no rules at all. By default a member talks to its lead and the lead talks to its members, the sessions of one space write to each other, and a `tell-assistant` message may be answered for 3 hours. Anything else between a project's spaces needs an explicit `links` entry in `projects.json` ([the whole table](../messages.md)); the picture shows a tab (Deploy) that by default may write to its own space, to the Assistant and to another tab there (Notes), and to the lead by a link. A task's worker is not opened this way; a reviewer has no place of its own, so the rules let a message to it through. Messages across projects are refused with a reason. The **home** space, which is optional (the rules work with none and with several), sees everyone and may read and ask, but does not change other people's tasks.

The boundary is soft: hooks and hints catch mistakes and noise. An agent with a shell can still go around them.

## 2. Life of one message

![Message flow](diagrams/02-message-flow.png)

`herdr-task tell` asks for its way itself and refuses before it sends ([how sessions talk](../messages.md)); this picture is the hook's part. When an agent runs `herdr-task tell-assistant` or `hc send`, the PreToolUse hook asks `hp` who the caller is (the terminal's labels give the space, the tab **id** and, in `where`, the names; the window, `herdr-app ls`, is asked only when they don't say, WHO-24) and whether the rule allows the target (from `projects.json`). If yes, the command runs unchanged. If no, then in the default **observe** mode (`enforcement` in `projects.json`) the command still runs and one line (who, whom, the rule, the reason; never the message) goes to `DATA/log/would-block.jsonl`, which `hp enforcement` lists; in **block** mode the hook refuses and explains the reason and how to open an exception. Any error in our own code lets the command through (fail-open), so the add-on never blocks legitimate work by accident.

The lower strip of the picture is the receiving side: a UserPromptSubmit hook looks only at a prompt that starts with an `<herdr-assistant …>` tag, finds the real sender from its `from` terminal, would drop the message when the tag does not match that sender or the rules allow neither direction (in the default observe mode it is delivered and logged; in block mode the person is shown why and the agent never sees it), and otherwise lets it through and remembers who wrote, so that a reply is allowed for 3 hours. Anything unsure passes. A SessionStart hook gives each agent its role again after start, resume, clear and compact. The strip at the bottom is a lead that is the person's own session: it and its members reach each other with `herdr-task tell`, which asks `hp route` for the way and signs what it brings; a plain `hc send` text carries no tag, so the receiving side cannot verify its sender.

## 3. Install map

![Install map](diagrams/03-install-map.png)

`skepr install` is idempotent: running it again changes nothing. It copies the Projects mod, with every other mod, into Herdr's app folder (`~/.config/herdr-app/mods/projects-sidebar/`, every file's sha in `data/skepr/installed.json`), links `hp` into `~/.local/bin`, leaves the user's rules in `~/.config/herdr-projects/projects.json` and the sidebar's settings in `sidebar.json` next to it alone (they are never created or overwritten) and only **appends** hook entries to the Claude and Codex configs, after a backup of each (Codex asks once to trust them). Other mods are not edited; the mod is the left panel of Skepr's layout while the Projects add-on is on. `uninstall` removes what the record lists and takes out only our hook entries.

## 4. The Spaces panel

![Spaces panel: the project as a group, its header with the Lead button](diagrams/04-sidebar-stage1.png)

A drawing with invented space names. `projects-sidebar`, the left panel while the Projects add-on is on, draws every project, of one space too, as a group: a header with the project's colour, what waits on you and a Lead button that opens the lead (a click elsewhere on it folds), and the spaces beside a line in that colour, all from `projects.json`. See `diagrams/09-ui-header-states.png` and `diagrams/10-ui-project-menu.png`. The web app's space list draws the same projects from the same rule (SB-67, no diagram; `overview/main.png` shows it). The stock sidebar uses `spaces-chat.icons`, set once in the sidebar menu.

**Pinned sessions.** A session can be pinned to the top of the list; Herdr pins sessions, not spaces. The pinned session of a project's space keeps its place in the Pinned group and names its project as a tag; the space row inside the group shows a small pin.

![A pinned session keeps its project: a tag on its row, a mark on the space row](diagrams/13-pinned-sessions.png)

A drawing with invented names.

## 5. The news loop

![News loop](diagrams/05-news-loop.png)

The lead's SessionStart hook starts `hp news --ensure` in the background; it takes a file lock and starts the loop (`hc run --bg --no-parent --keep`, labelled `herdr.projects=loop`) only when neither a fresh heartbeat of a live process nor a live terminal with that label exists. After a reboot herdr-task's tick does the same once the heartbeat is old. Every 60 s the loop lists every folder's tasks once, keeps the members' tasks (not the lead's folder, not tasks the lead started itself, not members on another machine), compares them with the saved state of each project and, when something changed, sends **one** digest per project (at most every 120 s) to the lead through Skepr's tell-assistant call. The first run only records a baseline. A digest that was not delivered stays pending and is retried after 60 s, 120 s, ... up to 10 min; a failure in one project never stops the others. `hp doctor` reads the heartbeat and the retry counters. The box at the bottom is a lead that is the person's own session: no `tell-assistant`; the digest goes into `DATA/state/news/lead-inbox/` and the lead's UserPromptSubmit hook adds it to the next prompt.

## 6. Creating and changing projects

![Project lifecycle](diagrams/11-project-lifecycle.png)

What `hp project` does, in the order a project lives: made from spaces by name, grown, given a lead (a tab, a space, or none), deleted as an entry. Every write goes the same five steps; `undo` takes back the last change of one project and leaves what was changed since; a member space's Assistant and a task worker are refused, a soft check.

## 7. The project menu and New project

![The menu, the dialogs, the card and the toast](diagrams/10-ui-project-menu.png)

The menu on a project's header (a drawing with invented names): its six entries (SB-79), the status card, the toast of the news switch with its Undo button, Project settings (SB-80), "Bring back" in the "+" (SB-81), the plain-words card every other change ends on (SB-69, the file under Details; no green dot on a done toast, SB-70), the name written in the heading (SB-75), the space picker (a space of another project says it moves), the "+" menu with the New project dialog it opens (its spaces and **Add a folder…**), the lead picker (each Assistant followed by its named tabs, the lead now marked, "No lead" last), its card with what starts, stops and stays, the dim entry whose click says why, and Delete project… (the red card that only a click applies, the toast that undoes it, the "+" that holds it later, the last project), and "Make it a project" in a space's menu with the name ready in the new heading (SB-75).
