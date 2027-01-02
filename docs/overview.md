# What this Skepr is

> Kept current by each task: a change to what this page describes updates it in the same commit, pictures included
> (how to make each picture again: [the last section](#how-the-pictures-are-made)).

Skepr, developed from upstream 3.1.46, with the Projects add-on. You write what
you want to a space's Assistant; it turns that into tasks; a separate agent does each task, usually in its own copy of the code.
By default **you only decide**: you answer questions, accept finished work and say when to install it.

![The web app: spaces on the left, an Assistant's chat in the middle, Tasks on the right with what waits on you](overview/main.png)

## Why it exists

Working on several things with agents means switching context all day: which session asked, what it was about, where
the rest stands. Watching many terminals does not scale. Skepr tries to take that switching away:

- a [lead](#projects-several-spaces-one-lead), if the project has one, hands out work across its spaces when you ask
  and hears how the tasks on its machine are going;
- what needs a person comes to [one list](#waiting-on-you), which the window lets you go through
  [from the keyboard](waits.md#from-the-keyboard);
- [Tasks and Plan](#tasks-and-plan-now-and-later) show what is being done, what comes next and what is for later;
- [roles](messages.md) pass work and reports on to each other, so you are not the one carrying them.

It was built for its author's own work first, out of experience of working in startups; so that others can use it too,
its author tries to keep it as flexible as possible. It is still one view of how to work:
[ideas and fixes](../CONTRIBUTING.md) are welcome.

This Skepr is separate from upstream; the installed copy changes only through `install.sh`.

The aim is a team you can shape like a company: departments with their own specialists, and leads who keep them working
together. Specialist agents for research, design and other work are planned; today you can give such work a space of its
own, with its own instructions, agent and model.

## How the parts fit

![You use the window or the web app; an Assistant turns words into tasks; workers and reviewers run in herdr-core](overview/parts.png)

| Part | What it does | More |
|---|---|---|
| **Herdr window** | The desktop app. Skepr is a layout and mods inside it: spaces on the left, a chat in the middle, Tasks on the right. | [install](install.md) |
| **Space** | A folder on a machine, with its own Assistant. | [add-ons](addons.md) |
| **Assistant** (coordinator) | Turns what you write into tasks, watches them, tells you the news. It never writes code. | [assistant.md](../templates/assistant.md) |
| **Task** and **worker** | One piece of work with its own agent (Claude Code or Codex; pi and opencode opt-in, [pi-opencode.md](pi-opencode.md)), usually in its own git worktree and branch. | [worker.md](../templates/worker.md) |
| **Reviewer** | A second agent that only reads the change and reports findings, each with its proof and a level (blocker, major, minor), and whether each thing the task asked for was met; the worker fixes them. | [reviewer.md](../templates/reviewer.md) |
| **herdr-task** | The command and scheduler behind tasks: add, queue, start, merge, automations. | [commands](../templates/assistant.md), [queue](waits.md#priority-and-the-queue) |
| **herdr-core** (`hc`) | Keeps the agents running when the window closes and links your machines. | [web](web.md#how-it-runs) |

Everything is an add-on you can list in [`lib/addons.json`](../lib/addons.json); some can be switched off in Skepr
settings → General ([which](addons.md)).

## A task, from idea to installed

![An idea goes to To do in Plan, is queued, worked on, reviewed, Ready, accepted and merged, then installed](overview/task-path.png)

- **Add.** Ask an Assistant. It runs `herdr-task add`; with `--queue` it starts at once or waits. Starting a task that
  has to wait queues it. Or add one by hand in the **New task** form: from Tasks it is Next (it starts when it can), or
  For later (Plan keeps it); it can also ask the Assistant to write the brief.
- **Queue.** A queued task waits for the tasks it comes after (`--after`), a free slot (10 tasks at once per folder by
  default, "Tasks at once" in Settings) and room on the machine, which must not be busy ("Hold new tasks when a machine is busy", in Settings › Machines). A higher priority goes first.
- **Work.** In a git repository a task usually has its own worktree, so your checkout is not touched while it works. For
  research, with worktrees off, or in a plain folder, the agent works in the folder itself.
- **Review.** Off until you turn it on in Settings. When on, a fresh agent reads the diff until nothing at the "must
  fix" level is left, or the rounds run out.
- **Ready.** The worker says what changed in plain words and adds a **proof** (an artifact: screenshots, command output,
  and a list of what was not proven).
- **Accept.** By default only you make a task done (the Merge setting can let Herdr merge on its own or after
  checks). Accept merges it: a squash-merged pull request on GitHub; without one, a
  fast-forward of the base branch, or the task's agent rebases, checks (a light check after a clean rebase) and merges. You can also send it back.
  Comments on the pull request by people who can't push there show on the card and don't reach the agent ([words from GitHub](messages.md#words-from-github)).
- **Install.** Merging changes the repository, not your running Skepr. That happens only when you say so:

```bash
./install.sh
skepr doctor
```

## Tasks and Plan: now and later

The two screens split the work:

| **Tasks** = now and next | **Plan** = later and progress |
|---|---|
| Waits on you (Answer, Accept, Stuck), what is working, the queue with "after X", done | To do by priority with **Start** or **Queue**, grouped by goal, progress per project this week |

To do tasks are not in Tasks; a search there still finds them, under "Later · in Plan". Plan opens on the space you are
in; its scope menu switches, for example to All projects (pictured).

![The Plan: progress per project, and later work grouped by goal, with Start, Queue and Add to plan](overview/plan.png)

A task may have a **goal**, the theme of work it serves ("Chat improvements"): ask the Assistant, or `herdr-task edit
--goal`. Plan then groups later work by goal (every live goal a row with "N of M" and a bar of done, working and
queued), a Tasks row carries the goal as a tag, and the scope menu narrows Tasks to one. Goals are optional: they show once a task has one.

Click a task to open it in a dialog over the window and watch it: its chat or its terminal, then its pull request
and artifacts (its browser shows when its agent asks you in, or from the task's menu). **Brief**, right after Chat, is
what it was asked to do, with who asked, its agent and reviewer, its review rounds and its proof; a task that hasn't
started opens on it. ✕ or a click beside it closes the dialog (Esc too, except over a terminal, which keeps Esc for the
agent). If the dialog can't open, the task opens inside the Tasks panel, so a click always shows it.

In the window, Tasks has two views, switched at its header's right ([waits](waits.md#the-windows-two-views)). **Waits on
you** stays one row under the header in both, open unless you close it, its requests right under it. The **projects overview** has a line per project at work, with a ring for its
slots (green: taken; amber: full with work waiting for a slot); the **task list** keeps those rings in a strip, then
Working (each row says what its worker is doing), Next in order and Done today. A project's line, a ring or the Next line
opens the list on it; Esc goes back. On a change of view the rings glide between their lines and the strip (not with macOS's
Reduce motion on).

![The window's Tasks: the projects overview and the task list, Waits on you and its requests above both](overview/tasks-panel.png)

In the web app, click a project's line in Tasks to see only it: what runs, then the queue in the order it will start.

![A project's view: what waits, what is working, and the queue in order](overview/tasks-project.png)

## Waiting on you

One list in three sections: Answer, Accept, Stuck. In each, tasks that hold up others come first, then the oldest. A question, permission or plan opens in its row and is
answered there, with the same card as in the chat ([waits](waits.md)). A reply's row shows what the agent asked, with its
suggested answer as a button. A worker asks with `herdr-task ask` (you, or its Assistant;
[how sessions talk](messages.md)); a task out of review rounds
has **One more round** on its card. A task whose pull request's checks stay queued on GitHub for 20 minutes waits under Stuck
as **Checks not starting**, with **Open checks**. A check GitHub found no machine for is run again by itself first.

![A task's question opened in Tasks, with its choices](overview/task-card.png)

## The planner link

Skepr needs no planner and chooses none: the Plan and Tasks work on the task lists alone. If your team keeps a shared
one, you can link chosen repos to it: Skepr is then the fast layer (the work), the planner the slow one (backlog,
priorities, who does what). Today the one you can link is itsaplan. Delegating an issue to the Skepr member there makes a **To do** task, never a started one;
the task's state and short, redacted comments go back to the issue through an outbox. Title, description and priority
belong to the planner; the state of an open task to Skepr; a goal is an initiative there, and a change on either
side follows. The link syncs beside the scheduler's tick
([planner](planner.md)). **Add to plan** adds a local task: it first shows the exact title and text
that will be sent, where, and who can read it there. The brief is never sent. Moving a card on the board asks for a
step: a start and a send-back are done; accept, cancel, reopen and stop wait for your yes in Skepr. Where anybody can
write a card, one by an [outsider](planner.md#a-card-by-an-outsider) is marked with their name and can't start before
you have read it and said what to do.

## Chat, web, phone, other machines

The web app is the same spaces, chats, tasks and cards on a phone or another computer, shared only on your own tailnet (or, if you choose it, at your own hostname behind Cloudflare Access),
never the open internet ([web](web.md)). Other machines added to herdr-core show up in the same sidebar; the web app can
be served from one that stays on.

In the window's chat, choose **File links…** under the words or in a question or plan card: one file opens at once, several are listed in a small window where you choose. File links in the other window cards and reports open directly. Programs and unknown files are shown in the file manager; the web app and links to other machines offer Copy path.

![The phone: a chat, and Tasks with what waits on you](overview/phone.png)

## Projects: several spaces, one lead

The Projects add-on (`hp`) groups spaces into a **project**, for work that spans several repositories.

- **Members** are spaces. A space belongs to one project. **Home** (optional) is a space that sees every project.
- **The lead** is one voice over the project: a member space's Assistant, or a session of your own. Your
  session stays the lead wherever in its space you put it, beside the Assistant too; when it is closed, the project has no
  lead until you pick one. A project may have no lead at all; then it is only a group in the sidebar, with no rules. With two
  or more spaces its heading then offers a quiet **Add a lead**; **Not now** takes that away for good, and the project's menu
  and settings still have it. Naming or changing the lead asks first, and says who may then write to whom.
- **Who may write to whom**: a member and its lead, the sessions of one space among themselves, a reply, plus
  exceptions you list in `projects.json` (`links`). `herdr-task tell` always keeps to it and goes through the lead or an
  Assistant where it must; for the other ways to send it is by default only **recorded**, not enforced; it is a guard
  against mistakes, not a lock. The whole table, what an order is worth and how your answer reaches a worker:
  [how sessions talk to each other](messages.md).
- **Roles**: hooks tell each agent its role at start and after `/compact`, for Claude Code and Codex.
- **News**: the lead gets a short digest when a member's task becomes ready, needs you, is done or fails (members on
  this machine only; checked every 60 s).

![The project model: a lead with members, a tab with a link, another project refused, home sees all](projects/diagrams/01-project-model.png)

**The sidebar** draws every project, of one space
too, as a group, the projects first and the spaces of no project below them under **No project**. Its header has a square in the project's colour, the name, what waits on you there (a click opens
Tasks on it) and a quiet **Lead** button that opens the lead and says how it is doing; a click elsewhere on the header folds. A thin
line in the project's colour runs down beside its spaces. The lead has no other row there: while it is open its project's header is lit,
and a short bar marks the space you are in. When the lead's session is closed the button says **No lead**, and a
click on it picks a new one.
The web app's space list, on the phone too, has the same projects in the same colours: **Pinned** first, then the
projects, then your own sections, then **No project**. A project with spaces on two machines is one group there, the
other machine's spaces carry a small tag with its name, and each machine keeps one line under the list. A folded
heading there keeps the words that say what waits on you and the unread spaces, its Lead button opens the lead's chat, and a space of a
project stays in its project: it isn't dragged into a section ([the web app](web.md#projects-in-the-space-list)).

In the window the lead is also at hand in every space of its project: a small tab at the far left, with a sign in the project's colour and no word.
It is the same chat wherever you open it; Alt+0 goes to it, and the Lead button opens it in place
([more](settings.md#the-leads-pinned-tab)).

![The tab bar in a space of a project: the lead's small tab first, at rest, working, asking and open](overview/lead-tab.png)

The sidebar, as a drawing, not a screenshot:

![The sidebar with each project as a group under a header row](projects/diagrams/04-sidebar-stage1.png)

**A space becomes a project** in one press: **Make it a project**, first in the menu of a space of no project. The
project takes the space's name, written right in the list to be changed (Enter saves, Esc does not); it has no lead,
its colour picks itself, and the space's tabs, sessions, Assistant and tasks stay. Undo in the note that follows, or
**Delete project…**, gives back the plain space.

**A project from a folder:** New project (the "+") lists the open spaces and has **Add a folder…**, so it works with
nothing open: the folder's space is made for you, with its Assistant. A folder that isn't there is created as a git
repo; one that can't be made says why and what to do; with two or more machines connected you pick where it is. Undo
removes only the project: the folder and the space stay. **New space** has a **Project** field for the other way round.

**Add, move, take out:** a space's own menu has **Add to a project**, **Move to a project** and **Take out**, and the
project's menu has **Add a space…** (any number at once). With no lead concerned this happens at once, with Undo; with a
lead, or when a project would lose its last space, a card first says what stops and what stays, and, if the lead's space
is the one leaving, who leads next. One Undo gives it all back.

**The project menu** (right click on the header, or "…"): open the lead (or choose one), add a space, show status, rename (in the list
itself), **Project settings…** and delete; repair while a space was closed. **Project settings** is one page: name, colour, spaces
with Take out and Add, lead, the switch "News to the lead", delete. Every edit is written at once and its note has Undo; where a
lead or a last space is concerned a card asks first (New project's Create writes at once when it takes another project's last
space and no lead is concerned: it says so under its list first). A deleted project comes back from the note's Undo, or for a day
from the "+". A space's row has its own menu (right click): its project (above), rename, Space settings…, worktrees, close; a
session's row has its tab's (Role…, Rename…, Move to tab…, Copy link); a row without a tab (a worker, a reviewer) and a pane's
menu have Copy link too. A drawing of the project menu and settings:

![The project menu and its dialogs](projects/diagrams/10-ui-project-menu.png)

Optional, off by default, in `~/.config/herdr-projects/sidebar.json`: `project_scope` (a strip of project chips, Ctrl+Alt+1..9; also Settings › General › **Strip of projects**)
and `machine_tags` (another machine's name beside its spaces instead of a row for each machine)
([the sidebar](../mods/projects-sidebar/README.md)).

**On or off:** Projects is an add-on in Skepr settings → General, on at first. The left panel follows it at once: with
projects as above, or plain spaces. Make the first project from the sidebar's "+" (New project…), or:

```bash
hp project new "Project A" --space web --space api
hp project lead project-a --space web
hp status
```

`hp project` prints its plan and writes only after a yes. More: the [spec](projects/09-spec.md) and its
[pictures](projects/11-visuals.md).

## What you can do

| Job | What you do | How to open it |
|---|---|---|
| Set up work | Make a space for a folder. | Ctrl+Shift+N, or "+" in the sidebar |
| Give work | Say what you want; the Assistant makes tasks. | the space's chat |
| Tell tabs apart | An unnamed Claude Code tab shows its session's topic. A name you give the tab or the session (`/rename`) reaches the other. | double-click a tab, or F2 |
| Give a session a role | "Designer", "Copywriter" or any word of yours; the session is told ([more](settings.md#how-the-window-looks)). | right-click its tab, **Role…** |
| Put two sessions side by side | A running session goes beside what another tab of its space shows, with its conversation ([more](settings.md#move-a-session-to-another-tab)). | right-click its tab, **Move to tab…** |
| Tell another session | "Pass this to the designer in shop-site", said to any agent: it finds the session and says whom it told. Or pick it from the list behind # or @, or paste its link ([more](messages.md#tell-a-session-by-name)). | the chat; right-click a session, **Copy link** |
| Talk to the project's lead | From any space of the project, without leaving it ([more](settings.md#the-leads-pinned-tab)). | Alt+0, or the small tab at the far left |
| Add one task | Title, optional brief, where, priority; Next or For later. | **+** in Tasks or N; **New for later** in Plan |
| Order work | Ask for "after X", "for later", a priority. | the chat, or `herdr-task add --after` |
| Automate | Start tasks on a schedule or an event. | ask the Assistant (`herdr-task auto`) |
| See at a glance who needs you | Each session says its role, what it is on and one word: a red dot for a question or an error, a green one for ready work; everything else is quiet ([more](settings.md#how-the-window-looks)). | the left panel, the tabs, a pane's header |
| Watch | See each task's state, chat, terminal, files, diff, artifacts. | the Tasks button, then a task |
| Jump | Go to any session, space or task ([more](#find-a-session)); list every key, the panels' single letters included. | Cmd+K on a Mac, Ctrl+Shift+K on Linux · Ctrl+Shift+? |
| Go to what waits for you | The first question, permission, plan or finished task in Waits on you opens, from any space, and has the keyboard; the key again goes to the next ([more](waits.md#from-the-keyboard)). | Cmd+Y on a Mac, Ctrl+Shift+Y on Linux |
| Press the main button | Accept, Allow, Approve or Send, on the card or dialog you are in; the button shows its key. | Cmd+Enter on a Mac, Ctrl+Enter on Linux |
| Do something by name | Tasks, search, the filters and Group by, Plan, a new task or space, the Assistant, Skepr settings, the keys list. Artifacts, Projects and the other add-ons you can switch off are not listed. | Herdr's command palette, Cmd+Shift+P on a Mac |
| Walk the left list | Down or up the leads and Assistants; with Shift, every session. | Alt+Up/Down · Alt+Shift+Up/Down |
| Answer | Answer a question, permission or plan in place. | click the row under Waits on you |
| Accept | Check the proof and merge. | **Review** on a Ready row |
| Plan later work | Start or queue what is not committed yet. | **Plan**, P or Ctrl+Shift+P |
| Read an outsider's card | See all of it, hidden parts too, and write what to do; only then can it start. | **Read** in Plan |
| Share a plan | Read what will be sent, then put a task into the planner. | **Add to plan** in Plan |
| Chat | Find in a chat, dictate (with an ElevenLabs key, or on this computer on a Mac). | Ctrl+F · Ctrl+Shift+D |
| Close a chat | As in a terminal: the first press says so by the box, a second within 2 seconds closes the chat's tab (in a tab with other panes, only its pane; a task's thread closes the view, not the worker). It asks what closing the tab asks, so a plain working agent ends without a question. In the window only. Off a Mac, with text selected it copies instead. | Ctrl+C twice |
| While dictating | Finish and send what you said, or drop the recording ([more](dictation.md#finishing-a-recording)). | Enter · Esc |
| Reply in one key | Send the agent's suggested next message, the grey text in an empty box. | Ctrl+Enter (Tab to edit it first) |
| See a drawing | An agent's `mermaid` and `figure` blocks show as pictures ([which kinds](web.md#pictures-in-a-reply)). | the chat; **Source** in the block's bar, or click a diagram to enlarge it in the window |
| Read reports | Open an agent's artifact and mark it up. | the Artifacts button |
| Give a secret | Type a key into a masked card; the agent only learns its name. | the card in the chat |
| Phone | Use the web app on your tailnet, or through Cloudflare Access. | Skepr settings → Phone & web (QR code) |
| Other machines | Add one; its spaces and tasks appear. | **Add machine** in the sidebar |
| Projects | See status, change members or the lead. | the project menu, `hp status` |
| Update and check | Take the newest release (or, on channel `main`, what was merged: [which one](upgrading.md#releases-or-main)), then check it. A card says when a release is out. | **Update** on the card, or `skepr update`, `skepr doctor` |

### Find a session

The search (Jump) finds the sessions you talk to, your tasks, spaces and artifacts. With nothing typed it shows, top to
bottom: the session you were in before (Enter takes you back, and the same again returns), your leads and Assistants,
the other sessions open in the left panel, the tasks that need you, the tasks at work, the queued ones, then spaces and
artifacts. Typed, the groups keep that order, and a task's id or a session's or space's whole name goes to the very
top. Done tasks show only when you type, folded into one line "Done · N" (the web app finds the ones done in the last
7 days); archived ones are never listed. A task's
workers and reviewers aren't sessions here: open its row.

A session's name says whose it is: "Project A › shop-site · Assistant", "Project A · Lead", a role you named
("Project A › shop-site · Designer"), else its tab's name. Type any part, in any order; letters typed with the other
keyboard layout on ("дуфв" for "lead") find it too.

## Where to read more

- [Install](install.md), [upgrading](upgrading.md) and [settings](settings.md)
- [Add-ons](addons.md): every part and its switch
- [Waits on you](waits.md): the Tasks panel, answering, priority and the queue
- [The planner link](planner.md): the Plan window too
- [The web app](web.md) and [the phone's glance feed](glance.md)
- [Projects](projects/09-spec.md)
- [Develop](develop.md): code layout and checks

## How the pictures are made

**Screenshots** (`overview/main.png`, `plan.png`, `task-card.png`, `tasks-project.png`, `phone.png`) are the web app fed
with made-up data, never yours:

```bash
bun install && bun web/build-plugins.ts && bun run build
bun docs/overview/make-pictures/stub.ts
```

Open `http://127.0.0.1:47613/` in a task's browser and save these raw screenshots in one folder. At 1280×800: the `web`
space (`main.png`), its "Sign-in page" row opened (`card.png`), the "Project A" line clicked (`project.png`), and Plan
with "All projects" picked in its scope menu (`plan.png`). At 390×844: the chat (`phone-chat.png`) and the Tasks tab (`phone-tasks.png`). Then cut them:

```bash
python3 docs/overview/make-pictures/crop.py <that folder>
```

**The gallery's picture** (`preview.png` in the repository's root, for the [herdr.dev
listing](develop.md#the-herdrdev-listing)) is the desktop window, not the web app: the gallery lists Herdr windows. One
script draws it for real, in a Linux container it builds and removes (Docker, Xvfb at 1600×1000, software rendering,
Herdr's own installer), with this checkout installed, invented spaces, tasks, a project lead and a role, and a stand-in agent
(`make-pictures/window_agent.py`: no model, no login, nothing of your computer mounted). Takes a few minutes the first
time and needs the network. It installs the last commit, so commit a change of the window first:

```bash
python3 docs/overview/make-pictures/window.py
```

It clicks at fixed places of that window size, so look at the picture before you commit it; `--keep` leaves the
container to look around in. The README shows the same window in both themes: `preview.png` is the dark one, and
`window.py --light` draws `overview/window-light.png`. Renew the two together. Renew it whenever `main.png` is renewed for a change the window shows too.

**The window's Tasks** (`overview/tasks-panel.png`) is the mod's own code drawn with the bun tests' gpui stand-ins
into HTML pages, with made-up data (no window runs it). Write the pages, screenshot each at 380×640 in a task's browser into
one folder, then put them side by side:

```bash
bun install && bun web/build-plugins.ts
(cd docs/overview/make-pictures && OUT=<folder> bun test ./tasks-panel.ts)
python3 docs/overview/make-pictures/tasks-panel.py <folder>
```

`ALL=1` writes every width (320–480), light, the opened waits and many projects too.

**The lead's tab** (`overview/lead-tab.png`) is the tab bar's and the pane header's own code drawn the same way. It
writes a light page, the picture, and a dark one. Screenshot `lead-tab-light.html` at 800×440, two pixels to one:

```bash
(cd docs/overview/make-pictures && OUT=<folder> bun test ./lead-tab.ts)
```

**The two diagrams** are SVG sources with a PNG beside each (nothing here draws mermaid):

```bash
rsvg-convert -z 2 docs/overview/parts.svg -o docs/overview/parts.png
rsvg-convert -z 2 docs/overview/task-path.svg -o docs/overview/task-path.png
```

**The Projects pictures** are the drawings of [projects/11-visuals.md](projects/11-visuals.md); they are kept up there.
