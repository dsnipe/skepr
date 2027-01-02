# Settings: every space and a space's own

Every setting has a value for **every space**, the default. A setting that makes sense per space can also be set for
one **space**: the space's own wins there, and a setting the space doesn't set is every space's. Reset drops the
space's own, and it follows again. A few settings are one for every space, or one per machine. (In the settings file, and below,
the layer for every space is called `everywhere`.)

## The pages

| Page | What is on it |
|---|---|
| General | What notifies you, the left panel and tabs (Strip of projects, Name tabs by topic), the features you can switch off, the usage log, the version with Update and [Tell me about new versions](upgrading.md#when-a-release-is-out) |
| Agents | Who does the work (Assistant, Workers, Reviewer, Backup agent) and how they behave |
| Tasks | Before a task is done (Review, Proof, Merge) and while tasks run. **Advanced**: the check after a clean rebase, branch names, archive, extra CLI flags |
| Autopilot | Only while [its experiment](experiments.md) is on |
| Dictation | Who writes dictation down, your languages, the download and your words ([below](#dictation)) |
| Machines | Hold new tasks when a machine is busy, memory for one worker, other machines, then each machine: health, plans, its Home Assistant, its own limits. **Advanced**: what counts as busy, worker priority |
| Phone & web | The web app: on or off, its link and QR code, the machine it is served from, how it is reached ([The web app](web.md)) |
| Secrets | The kept secrets, Add a secret, and the machine that keeps them |

**Advanced** folds the rare rows. Its line names what is inside; when one of them isn't the default, it names that one instead, in
the accent colour (*Changed: archive done tasks after*). A row whose button has an arrow (Review, Steps around a task, Extra CLI
flags, a machine's Limits) opens its own rows under it.

**Settings** in the left panel's foot opens them. Herdr's own settings are the link **Herdr settings** under the pages; a dot on
it, and on the foot's Settings, says a Herdr update waits.

## Where you set them

- **The picker over the pages:** *Settings: Every space ⌄*. It lists Every space, then every space by machine (a Find box
  once there are many), each with how many settings it has of its own. For one space (*Settings of: shop-site*) only the
  pages it can set are listed: Agents, Tasks, Notifications and Secrets.
- **A space's menu › Space settings…** (a right click on the space) opens Settings on that space, in the window (the list
  with projects too) and on the web.
- **Under a row set in this space:** *Set for this space · Reset*. The others say nothing: they are every space's. For every space, a row
  that some spaces set their own of says *2 spaces set their own*, which lists them (each opens that space's).

## Which agent runs each role

| Role | Runs on | What you can set |
|---|---|---|
| Assistant | Claude Code, Codex | model, effort, speed, permissions |
| Worker | Claude Code, Codex; also pi and opencode | the same, and for one task its agent, model and effort |
| Reviewer | Claude Code, Codex; also pi | model, effort, number of rounds, what must be fixed |

Set them once for everything, or differently for each space. A lead uses the settings of the session it runs in.

pi and opencode are not in the Settings menus yet: ask an Assistant to use one for a task. They have
[limits of their own](pi-opencode.md): pi never asks for permission, opencode by default allows everything its own config
doesn't forbid, and you can't set opencode's effort.

## Dictation

A page for every space (not a space's own): who writes dictation down (On this computer, in the window on a Mac, or
ElevenLabs), your languages, the download and your own words. [What each does](dictation.md#in-the-window), and
[the keys while recording](dictation.md#finishing-a-recording) (Enter sends, Esc cancels). It is kept
in `everywhere.dictation`, so linked machines get it with the rest.

## Tab names

A Claude Code tab you haven't named shows its session's topic (**Name tabs by topic**, on by default). A name you give
is kept in step between the tab and the session: renaming the tab sends the session `/rename`, and `/rename` in the
session names the tab; the last one wins. The switch turns only the topics off.

The name is typed into a session only when its agent has finished or waits and its prompt is empty; otherwise it goes
later. On the first run nothing is typed, the names of that moment are only remembered. Left alone: Assistant, task,
reviewer and helper tabs, the tab a project's lead sits in, tabs with two agents, Codex, and sessions with a `CLAUDE_CONFIG_DIR` of their
own. Each machine's service keeps its own tabs; on a machine without it, topics show but names don't travel.

## Move a session to another tab

**Move to tab…**, in the right-click menu of a session's tab or pane, lists the other tabs of its space. The session goes to the
right of what the tab you choose shows, still running, with its conversation; one you watch in Chat view takes its chat along.
So a project's lead can sit beside the Assistant and stays the lead. An Assistant and a task's agents have no such entry.
To give a session a tab of its own again, open a new tab first and move it there.
The web app shows one chat for each tab: the Assistant's in its own tab, else the first one. A session you moved beside another
has no tab there until it has one of its own again; its questions come there only as alerts, so answer them in the window.
Closing a tab there names the other sessions in it first, as they would end too.

## After a restart

After a reboot or a crash the agents that were running open again on their own conversations: Assistants and project
leads first, then tasks' agents, then the Claude Code sessions you opened in tabs yourself, a few at a time. Yours come
back quiet, with the flags you started them with. **Reopen my sessions after a restart** (Agents, on by default) turns that off for
your own sessions only.

Left closed: a session you had quit (one you quit in the last two minutes before the restart may still open, unless
you left it with `/exit`), one whose conversation is already open somewhere else, a tab where you have begun to type or
run something, and one whose shell prompt ends in no usual sign (`$`, `%`, `#`, `>`, `❯` and the like). Codex sessions
come back by themselves, whatever the switch says. On another machine this works where Skepr has tasks or an Assistant.

## How the window looks

There is one layout, `skepr`, with one look, and nothing to turn on. Its left panel shows projects while the Projects add-on is on
(Settings → General), and plain spaces while it is off.

The pane you are in has no coloured frame: its name stands in a grey chip in the pane's header (no chip when the tab
has one pane, or one is zoomed). The panes and the side panel are one sheet with thin lines between them (the panes you
are not in stay a little dimmed), the message box has a grey edge, and there is no bottom row. In a pane's header only
what waits on you or is ready has a colour: a dot beside its word, on the right (the words are below). The
program's icon shows beside the buttons while the pointer is on the header, if the pane is wide enough. What other layouts say in a
bottom row stands here:

| What | Where |
|---|---|
| The space's machine | in the sidebar, on another machine's spaces |
| The branch | in a pane's header, in grey after the folder (not for a chat whose agent works outside its space's own folder). When there is little room it is cut first; point at the pane's name, and it takes the folder's and the buttons' room |
| Needs you | the red count on the Tasks button |
| Commands | its key (Ctrl+Shift+? lists every key) |

The tabs: the one you are in is a sheet that runs into the panes below it, the others are plain words. The Assistant's tab has
Skepr's mark. The close mark of the open tab shows while the pointer is on it. Tabs that don't fit go into one button after
the others, **+6**, that also says what waits among them ("+6 · 2 waiting", "+3 · 1 error", "+2 · 1 ready"). Its list puts
those that wait for you first; the tabs themselves keep their order, and the tab you are in is always shown. In a space of a
project the first tab is a small one with a sign and no word: the project's lead ([below](#the-leads-pinned-tab)). On the right of the bar are words without icons:
**Tasks**, **Artifacts** (gone when that add-on is off) and **More**, which holds Files and Changes; in a narrow
window Artifacts moves into More too. The word of the open panel is the bright one.

In the [web app](web.md), on a computer or a tablet, the tabs have the same roles and words, the pane header says them
for the space's session, and in a split view the pane you are in has its name in the same grey chip instead of the line
along its top. A phone keeps a look of its own, with icons for the states. A plain terminal's header still names the program in it. A lead is shown as one only when a window has said who the leads are.

How a session is doing stands in words instead of icons, the same in the left panel, the tabs and
the pane headers:

| Word | Means | Colour |
|---|---|---|
| question | It asks you something: an answer, a permission, a plan | red dot |
| error | It stopped on an error, or it is signed out | red dot |
| Needs you | It waits for you, and Skepr can't tell which of the two | red dot |
| ready | It finished and you haven't looked yet, or a task of it waits for your yes | green dot |
| working | It works: a grey word, in a tab or a narrow pane's header a grey ring; left out in a left panel narrower than 230 px | none |

In the layout with projects, a project's heading is its colour's dot, its name and a quiet **Lead** button at the right.
The button opens the lead; the rest of the heading folds the project (the arrow shows when it is folded, or under the
pointer). The lead's own word stands inside the button, what waits in the project by the name ("2
waiting", "1 ready"). The project's news reaches the lead with the next message it gets, so no count of it is shown;
only once it has waited over a day does the button get a small warning mark: write anything to the lead and it gets it.
The circles and chips of the project strip have a dot and no number: red for a question or an error, green for ready
work. A narrow panel writes "Lead" without its sign.

A project with no lead and two or more spaces has a grey **Add a lead** there instead. It opens a small menu: the
Assistants of its spaces, **A session of your own…** and **Not now**, which removes the offer from the heading in this
window, after a restart too. **Choose a lead…** in the project's menu and **Lead** in Project settings stay.

**With the lead open, the project's heading is the lit row**, in whichever space of the project you are, and the button
leaves out "working". The space whose tabs you see has a bright name and a short grey bar at the panel's left edge. A press
on that space goes back to the tab you were on before the lead (after a restart of the window, to the Assistant), and a press
on a session or a tab goes there. A press on the heading only folds or unfolds the project; folded, it stays lit and says
the space's name beside the project's.

A thin line in the project's colour runs from the square in its heading down to its last row, so you see which spaces
belong to it: they stand a step to the right of the line. A
project of one space has its heading and line like any other. A folded project has no line.

Projects come first, in the order of their first spaces; the spaces of no project stand below them under a quiet **No
project**, at the left edge. With no project, or with every space in one, there are no such words. Dragging only changes
the order, never which project a space is in: a space of no project dropped on a project (a row or its heading) goes to the top of No project, a
project's space dropped below the projects stays where it is, and a project's heading dropped there goes to the end of the
projects. Alt+↓ and Alt+↑ walk that list: a project's lead, the Assistant of each of its spaces, the next project, then the spaces
of no project. Alt+Shift+↓ and Alt+Shift+↑ walk every session in it.

In the narrow rail the numbers count the list as drawn, a short line stands before the spaces of no project, a soft line
stands beside the numbers of one project, and a right click on a number opens its space's menu, headed by the space and the
project.

Who a session is stands first, bolder, and then in grey what it is on, in the same three places. No bold word means no role:

| Role | Which session |
|---|---|
| Assistant | the space's Assistant; in its pane's header the space's name follows |
| Lead | the session that leads a project, in whatever tab of its space it is (the layout with projects). An Assistant that leads its project is "Assistant · Lead" |
| Worker | it works on a task |
| Reviewer | it reviews a task's work |
| a word of yours | you gave it with **Role…** (below) |

**Role…** is in the right-click menu of a session's tab and, in the layout with projects, of its row in the left panel. It opens a second menu: No role, the roles you
used before with a check at the session's own, New role…, and What it is for…. A role is one line of at most 40 characters; what it
is for ("you own how the shop looks", at most 200) is optional and kept with the role, so a role given again has it. An Assistant, a
Lead, a Worker and a Reviewer have their role from Skepr, so they have no Role…, and their words can't be given.

- **It stays** through Rename…, `/rename` and a new topic, Chat view and back, Restart and Switch agent, a restart of Herdr, and a
  conversation you resume in another tab of the same machine. **It doesn't** go to a fork of the conversation
  (`--fork-session`), to one resumed on another machine, or to one resumed within some 15 seconds of getting its role. The web
  app doesn't show it yet.
- **Kept as** the labels `herdr.own-role` and `herdr.own-role.about` on the session's terminal, never `herdr.role`. The roles used
  before are Everywhere's `own_roles` in Skepr's settings file (`[{ "name", "about"? }]`, the last ten, the newest first).
- **The session is told** ([below](#what-every-session-is-told)).

What it is on is the name you gave its tab, else the topic of its talk (unless Skepr settings › General has tab topics off), else a
worker's or a reviewer's own name or task. A name that only repeats the role ("Lead") isn't written twice. Of two sessions in
one tab only one has the tab's name: the Assistant, else the first.

In the left panel, with and without projects, the space you are in always lists its sessions. Every other space is one line:
its name, who speaks there, and on the right its word ("shop-api  Designer  question"). A small arrow after the name, only
where a space has more than one session, opens and closes that list; it is remembered. In a panel narrower than 230 px a line with a word leaves out who
says it. The narrow rail, and a panel set to two lists (`combined` off), have no such lines.

Under a space stand its own sessions: the Assistant and the sessions in your tabs. The lead of a project has no row there: it is
its project's heading, whose Lead button says what the lead asks. An agent that is both has its row, "Assistant · Lead". The workers of tasks and their reviewers have no row
unless you opened one in a tab of its own, also not when one asks or has stopped: the **Agents** tab lists them all. What they
say is still said. A question, a stopped task and ready work are in the number by the project's name, and what that number
doesn't hold, such as a session that ended in an error, is a word beside it. In a space with no project the word is on the
space's own line. A click on the number opens Tasks, a click on such a word opens the session that says it. In a panel narrower
than 230 px "question" and "error" stand on a second line, so the name has the whole row; when both the lead of a project
and something else in it wait, the lead keeps only its dot in the Lead button. While an "Assistant · Lead" has its row under the open
project, that row has the word at any width, and the button at most a dot.

**The Agents tab** lists every agent that runs, by project: the projects and spaces in the order of the Spaces tab, the Assistant in
its space's row, and one step under it the lead, the sessions in your tabs and the workers, each with its reviewer. Rows don't move
when a state changes. From half an hour on a word says for how long ("working 48m"). The line above counts them, "3 waiting,
2 ready, 10 working": a click on one shows only those, a second click all. With **Strip of projects** on (Settings › General), a project
picked there is picked here too, and the rest is one line, **Everything else**. A click on a project's heading, or on the arrow a
space's row shows under the pointer, folds it; folds and pins are still there after a restart. Sessions that have said nothing for a
day, with nothing at work under them, are in **Quiet for a day or more** at the end, which a click opens; Assistants, leads, pinned
sessions and the one on screen never go there.

A right click on a row there has **End session…** (in the place of **Close tab**; a session without a tab has a small menu with
**Open**, **Pin to the top** and **Copy link** too). A row with something pinned, at work or waiting under it has the usual menu
instead. It asks first and ends that session alone; sub-agents it started end with it, except those started to keep running, as a task's workers are. When
its tab is the space's last one, the question says that the space closes too. If the session has started to work or to ask in the
meantime, nothing happens and a toast says so.

The button at the top right has the other order, **By state**: **Waiting** (who has waited longest first), **Ready**, **Working** and
**Quiet**, a row for every session with its project's square, its space and the time. Quiet is folded, and opens by itself while
nobody works, waits or is ready. The row under the pointer and the session on screen stay where they are until you leave them.

A key can go through waiting, ready, working and all; from the Spaces tab it opens Agents with what waits. None is set: add one of
your own to `~/.config/herdr-app/keys.json`, in the section `global`: `"ctrl-alt-a": "projects-sidebar.agents-filter"`.

The panel without projects (the `skepr` layout) is the same, with what follows from having no projects and no Agents tab.
There are no project headings and no **Lead** buttons, and no tooltips (how long a session has been in its state is told only in
the panel with projects). Sessions have no right-click **Role…** of their own there: it is on their
tab's menu, which a right click on the row opens. The workers of tasks and their reviewers have no row unless you opened one in
a tab; the Tasks panel has them, and what they say, like a task that stopped or is ready to accept, is said on their space's
line. A click on such a word opens the session that says it, or the Tasks panel when there is none. A space's line shows the
emoji you picked for it (no `#` without one) and leaves out the branch; a folded **Pinned** or section says a word instead of
its counts, and the narrow rail has a dot.

Several together are counted, like "2 waiting" on a space's line or on a tab whose tasks wait too. An idle session says
nothing. A session's program's icon shows while the pointer is on its row or on the pane's header. A tab
shows none, so nothing comes over its name: its right-click menu names the program on its first line. How long a session has said its word is in the word's tooltip in the left panel, where Skepr
knows it; an idle session has no word, so no time. A project's number there is red
for what asks you something or is stuck; when nothing does, it is green and counts the tasks to accept. The web
app still shows the icons.

In the Tasks panel, and on the Tasks button, how much waits on you is two counts and never one sum: a red one for questions
and errors, a green one for ready work. A row under **Waits on you** has a red or green dot, and on its second line says whose it
is: the role, what it is on and its space; a third line says what it waits for, how long and why. The name of the task has the
row's width; when the second line is short of room the space is cut first, then what it is on, never the role. A goal's label is
not on the rows: open the task to see it.

Red and green wait for you, amber works, grey rests. A working task's mark is amber and stands still: a pie filling with how much is
done, or a pulse line when its agent gave no number; a task merging by itself turns an amber ring. A queued task has three grey dots, one behind another task the blocked
mark, a scheduled one a calendar, one to do an empty ring. The task's dialog and Jump show the same marks. A project's ring is
amber while anything runs in it (closed when every slot is taken) and grey when nothing does. The words, times and everything
else in the panel are grey; a project's dot keeps its colour.

Files and Changes are Herdr's own panels and keep the thin grey frame they draw themselves.

**A layout you changed yourself** gets the look by an update: a copy of your file goes to the backup folder first, then the look's
own values and blocks are put in. Your sizes, your blocks, their order and every value you set yourself stay, and a bottom row of
your own is not hidden. What can't go in safely (the block with the panes is gone or another one, say) stays as it is in your
file, and `skepr doctor` says what and why, with the new layout beside yours as `.new`. How it works:
[Develop](develop.md#the-look-and-how-an-update-puts-it-into-a-layout).

### The lead's pinned tab

With the Projects add-on on, each open space of a project that has a lead shows the lead at the far
left of its tabs: three small cells in the project's colour. It is the same chat as in the lead's own space, with the same
draft and the same questions, so you can talk to the lead without leaving the space you are in.

| It shows | It means |
|---|---|
| the cells alone | the lead rests |
| a thin ring round them | it works |
| a red **?** | it asks you something |
| a red **!** | it stopped on an error |
| a green dot | its answer is ready |

Point at it for the project's name and the question's own words. It is always there, also when other tabs go into **+6**.

- **Keys.** **Alt+0** opens it. Alt+1 to Alt+9 keep the tabs they had, and Alt+Left and Alt+Right pass through it. (The number after your
  last tab opens it too.)
- **The Lead button** in the left panel, a notification and **Answer** in Tasks open it where you are when the space on
  screen is one of the project's; from any other space they take you to the lead's own.
- **In the left panel** the project's heading is lit while you are in it, and a press on the space takes you back to the tab you
  were on ([above](#how-the-window-looks)).
- **It can't be closed.** Ctrl+Shift+W does nothing on it. To end the lead's session, right-click it, **Stop lead…**, which asks
  first. Closing the last of the other tabs closes the space, as before. Once the lead's session has ended, its own tab
  closes like any other. On a second computer that shows the space and doesn't have the project, the tab says that this lead
  isn't known there, and closes like any other too.
- **The lead's own space** has its real tab in that place, no second one. When the space's Assistant is the lead there is nothing
  to add: its tab stays first, and Alt+0 opens it.
- **It follows the project.** With another lead the tab shows that one; when the lead's session is closed, or the space leaves
  the project, the tab goes. What you put beside the lead there stays. While the lead's machine isn't connected the tab waits.
- **Terminal** in its header opens the lead's terminal over the tab.

The web app and the phone don't have it: there the lead is in its own space.

## The audit

| Page | Setting | Level | Why |
|---|---|---|---|
| Agents | Assistant (CLI, model, effort, fast, permissions) | Every space, space | A repo may want a stronger model or another CLI |
| Agents | Workers | Every space, space | The same: what a task in this space runs on |
| Agents | Reviewer | Every space, space | The same |
| Agents | Backup agent | Every space, space | A space whose work shouldn't move to the other CLI |
| Agents | Emoji reactions (every agent reacts with an emoji, and you can; on) | Every space, space | A space may want a plainer chat |
| Agents | Suggest my next message (greyed out in the box; on) | Every space, space | A space may not want the guesses |
| General (a space's: Agents) | Report problems with Skepr (an agent that hits a problem in Skepr itself offers to file it as a GitHub issue, only on your yes; on) | Every space, space | A space may not want the offers |
| Agents | Reopen my sessions after a restart (on) | Every space only | A tab of yours is yours whatever its space works on |
| Agents | Instructions (assistant.md, worker.md, reviewer.md) | Every space only | Repo rules belong in the repo's AGENTS.md or CLAUDE.md, which every agent there reads |
| Tasks | Review (its rounds and what must be fixed), Proof, Merge | Every space, space | How much care a repo needs differs |
| Tasks | Tasks at once | Every space, space | It counts per folder already |
| Tasks | Archive done tasks after | Every space, space | Some repos keep done work in view longer |
| Tasks | Worktrees | Every space, space | A folder that isn't a repo, or one that can't take worktrees |
| Tasks | Base branch | Space only | A branch only means something in one repo |
| Tasks | Branch names (a pattern: `{n}`, `{key}`, `{slug}`; empty: `task/{n}-{slug}`; a task's own `--branch` wins) | Every space, space | A team may name branches after its tickets |
| Tasks | Run automations | Every space, space | Pause one repo's automations |
| Tasks | Steps around a task › Before the agent starts (a shell command) | Every space, space | A repo's dependencies, needed before its agent loads |
| Tasks | Steps around a task › When a task starts, when it finishes | Every space, space | Setup and cleanup steps are a repo's |
| Tasks | Steps around a task › When a task is accepted (a shell command Herdr runs in the repo once a task is done) | Every space, space | What a repo's tasks leave behind (test databases, containers) is the repo's |
| General (a space's: Notifications) | Messages from Assistants: All, Needs me, Off | Every space, space | A busy space can be quiet |
| Secrets | A secret | Every space, machine, space | A key for one repo, or one machine's own |
| Secrets | Kept on | All machines | One vault every machine's agents and dictation use; follows Served from unless picked |
| Machines | Hold new tasks when a machine is busy | All machines | One switch over every limit below: off, none of them holds a task |
| Machines | What counts as busy (memory, disk, the queue for the processor over 1 and over 5 minutes), low priority, memory for one worker | All machines, machine | About a machine's hardware, not a space's work |
| Machines | Home Assistant | Machine only | One per machine |
| General | Strip of projects, Name tabs by topic | Every space only | How the screen looks |
| General | Version (with Update when a release is out), Tell me about new versions (on) | Every space only | One choice for every machine; Update is for the machine you press it on |
| Agents | Assistant in new spaces | Every space only | About spaces not made yet |
| General, and the page it is about | Add-ons | Every space only | Which mods run: the window's, for every space |
| General | Usage log (on by default), and Delete… in the same row | Every space only | One log of how you use Skepr on each of your machines, one switch for all ([what it keeps](insights.md)) |
| Phone & web | The web app, its link, Served from, Reach it through | Every space only | One web app for every machine |

**No Machine level for the rest.** A space already lives on one machine, so a space's own covers "this machine's
repos" without a third layer, and one less layer keeps "where does this value come from" one line long. What a machine
genuinely differs in (its hardware, its home space, a key only it has) is already on Machines and Secrets. Agent and
task values a machine set before (the old machine scope) still apply there until Reset, and say so on Machines.

## Where they're kept, and how they travel

- `~/.config/skepr/settings.json`: `everywhere` and `spaces[<space id>]` (another machine's space as `<machine>/<id>`), each
  with `coordinator`, `worker`, `reviewer`, `backup`, `tasks`, `automations` and `agents` (`{ reactions }`). The window pushes each machine its share (Everywhere's and its spaces' by their
  ids there), and when the web app is served from another machine its service keeps the file in step with that host
  (`service/sync.ts`). So a space on any machine, and the web on an always-on machine, see the same values.
- `tasks.accept_command`: run by herdr-task itself (`after_accept.py`), once per task, as it becomes Done
  (accepted and merged, merged on GitHub, or nothing to merge), in the background with `/bin/sh -c` in the repo's main
  folder, at most 10 min. It gets `HERDR_TASK_ID` (SHEP-4), `HERDR_TASK_NUMBER`, `HERDR_TASK_TITLE` (it can be somebody else's words: keep it in double quotes), `HERDR_TASK_BRANCH`,
  `HERDR_TASK_BASE`, `HERDR_TASK_WORKTREE` (which may already be removed) and `HERDR_TASK_FOLDER`. How it went is kept on
  the task (`after_accept`: running, ok or failed, its exit code and last lines; the whole output in
  `<tasks>/.after-accept/<list>-<n>.log`). A failure never undoes the Done: its row says "Cleanup failed", `herdr-task
  show` says why, and its space's Assistant is told once (news event `accept-failed`).
- `tasks.merge_check` (a command, empty by default; no row in the window yet): the full check before a task's local merge
  (Accept after `main` moved, or Settings' merge-at-once). Set it for one folder in that space's `tasks`; it must name every
  check the merge needs, not one of them. Unset, the task's agent rebases, runs "the project's checks" and merges by hand.
  Set, the agent runs `herdr-task merge-run <task>`, which merges it ([Develop](develop.md), Merging, which also has this
  repository's own command).
- `machine.hold` (Machines › Hold new tasks when a machine is busy; in `everywhere` only, on unless `false`): off, no task waits for a
  busy machine, neither by `tasks.overload` nor by the machine's start limits; the limits stay as they are for when it is on again. A
  plan that is used up still holds its tasks.
- `tasks.overload` (Machines › Processor queue above, for 5 minutes; 25 by default, `0` off; `everywhere` or a machine, no longer a space:
  one a space set before is not read): new tasks wait while
  the machine the task would run on is overloaded (`herdr_task/overload.py`). The number is the 5-minute load average
  per processor core (`os.getloadavg`, so no program runs for it): held above it, let go only under three fifths of it,
  so on 8 cores held above 200 and let go under 120. A held task stays queued with "the Mac is overloaded: the queue for the processor is
  36× its cores" (the machine's name where it has one; the number is renewed every 5 minutes) and starts by itself, one every 3 minutes
  after a hold. `herdr-task start <id> --now` starts it anyway. Only new starts wait: running tasks, reviews, merges and
  agents brought back after a crash are never touched. A space whose tasks have waited 30 minutes for it has its
  Assistant told once, until nothing of the space waits any more (the person gets an alert when its Assistant can't). A load that can't be read holds nothing. Memory
  pressure and swap are not used. Machines' own start limits (below) still apply after this one.
- `machine.start_load` (Machines › Processor queue above, for 1 minute; 1 by default, null off; all machines or one machine): new tasks
  wait while the 1-minute load average is above this many times the machine's cores, and start as soon as it isn't. It
  is for a short peak, `tasks.overload` for a long one. Its steps go from 0.25 to 15 (`core/settings.js` `LOAD_STEPS`,
  the window's and the web's). A waiting task says "vm-demo's queue for the processor is 9× its cores". Beside it,
  `start_memory` and `start_disk` (percent).
- A machine's health shows **CPU**, the share of the processor in use since the last read (0 to 100%, from the system's
  own counters: `machine.cpu_used`), and under it the **queue**: how many programs run or wait for the processor (the
  1-minute load average) and how many times the cores that is. The limits and the colour go by the queue: amber above the machine's own limit,
  red above 15× (`ALERT` in `core/machines.js` and `machine.py`), where work got slow; an ordinary busy morning
  runs at 4 to 20×, 9× in the middle. The Home Assistant hears of it at the same level, and that it is back only under 1.35×
  (`CALM_LOAD`). A machine with an older Skepr sends no share: its CPU says "Unknown", its queue shows.
- `tasks.merge_rebase` (Tasks › Advanced › Check again after a clean rebase; `light` by default, or `full`; every space or a space):
  with a merge check set, `light` runs only a fast check when a task's branch rebases onto `main` without conflicts and
  nothing that landed meanwhile touches a file it touches; the full check then runs on `main` in the background, and a
  failure there is told to the space's Assistant. `full` runs `tasks.merge_check` before every merge that needs a check.
- `tasks.merge_check_light` (a command, empty by default; no row in the window): the fast check. Unset, the repo's
  `test/tools/run_light.py` if it has one; with neither, the full check runs.
- `tasks.worktree_root` (in `everywhere`, a machine's or a space's `tasks`; no row in the window yet): the folder new
  task worktrees go in, e.g. a bigger disk (`~` allowed). Unset: `~/.local/share/skepr/worktrees`. A task keeps
  the worktree it has.
- `tasks.setup` (Tasks › Steps around a task › Before the agent starts): a shell command herdr-task runs in each new task worktree,
  in the agent's own terminal just before the agent (e.g. `bun install`, or linking the main folder's `node_modules`),
  so an agent that loads project code at startup finds it there. Its output shows in that terminal and is kept in
  `~/.local/share/skepr/tasks/.setup/<list>-<id>.log`. It fails: the agent isn't started, and the task shows Needs
  you with the exit code, the output's last line and the log (`herdr-task _setup-failed`); starting it again runs the
  setup again. It never runs for a task working in the folder itself, nor again in a worktree whose setup passed.
- Secrets live in one vault, `~/.local/share/skepr/secrets/vault.json` on the machine that keeps them (Secrets › Kept on). Which one:
  herdr-core document `shepherdr.secrets` = `{ id, at, by }` on every machine, handed on by each service as
  `shepherdr.host` is (`core/secrets.js`). `herdr-secret` on any other machine passes `set`, `rm` and `names` there
  over herdr-core (the value on stdin, scopes renamed into that machine's words); that machine's service answers every
  agent's request even with no window open, and dictation and voice calls read the ElevenLabs key from there into memory only.
  `skepr secrets move-to <machine>` moves the vault (a backup on both sides; `move-to here --restore` on the old
  one rolls back when the other is gone). By default the secrets follow Served from (Kept on says so under it): with no machine picked, each service names where the secrets are now (the machine whose vault has
  some, else the one serving the web app: `autoKeeper`, a record with `auto: true`) and hands it on, so dictation
  and agents work with no setup; then the machine serving the web app moves them to itself with `move-to` (backup,
  verified copy, rollback), and does so again when Served from moves. Picking another machine in Kept on stops the
  following; picking the Served from machine starts it again. Dictation and voice calls with no record yet ask each linked machine
  for the key. No record and nothing to decide yet: the machine without `~/.local/share/skepr/secrets/remote` keeps them.
- What notifies you is in the shared document (`notify`), kept in step the same way.
- herdr-task reads the effective value: `settings_for()` for agents and tasks (the Settings block every brief ends
  with names who set each line).

## Reactions

Agents › Emoji reactions, on by default, is one switch for every space over the agents' reactions and yours (the smiley on a message, the
`reactions` add-on). Where the two were set differently before, it shows on and its line says who reacts now; off and on sets both. A
space's own is its agents' alone. On, every agent reacts to some of your messages with one emoji, as a person would:
Assistants, task workers, automation runs and plain agent tabs, on every machine. It picks the most specific,
delightful or funny one that fits, not a generic 👍 or 👀 by default (🚀 for a launch, 🔥 for a great result, 🐛 for a
bug report, 🧹 for a cleanup ask, 🫡 for a direct order, 🤌 for a nice detail, 🍿 for drama). Tasteful: most messages
get none, never more than one, and never instead of an answer you need. Off, none reacts. The reactions show on your messages in every chat, the
Assistant's, a task's and an agent tab's, in the window and on the web (`core/chat-log.js`).

- **Kept as** `agents.reactions` at each level. An older file's `assistant.reactions` still
  applies where a level has no `agents.reactions` (herdr-task, the window's chain), and the window and the web app
  move it there when they read the file (`upgradeReactions` in `core/settings.js`), so their next change writes it.
- **How it's told.** The chat's SessionStart hook (`mods/chat/session-note.sh`) asks `herdr-task _session-note` for
  every agent's extra words, after the line on who it is (below): an Assistant's settings block ends with them, any other agent gets just them
  (`herdr_task/reactions.py`): the when-and-how paragraph (GUIDE) when on, "never react" when off, by its space (its
  terminal's space or task-space label, else the space whose folder holds its folder, else Everywhere's). It runs at
  every start, resume and compaction, for Claude Code and Codex, and labels the terminal `herdr.reactions=on|off`. The
  role instructions (`assistant.md`, `worker.md`, `reviewer.md`) don't carry it: they are your words to edit, and the
  hook is the one start path that knows the setting now.
- **Changed mid-session.** A `<herdr-setting name="reactions" value scope>` line: an Assistant's comes with its other
  changed settings (below); every other live agent its hook taught gets it alone from herdr-task's news pass
  (`reactions_pass`), once, ending "carry on with what you were doing; if nothing, reply only `<hc no-reply/>`", so a
  worker mid-task keeps working. One started before this isn't told until it starts again.
- **Reviewers** run as their worker's own helper agents (an hc child, shown as a subagent in its chat): their hook
  teaches them too, but your messages rarely reach them, so they seldom react.
- **A reaction only.** A reply of a `<hc react … />` line and `<hc no-reply/>` shows just the reaction on your
  message.

## What every session is told

Each session's start note begins with one line on who it is (`herdr_task/who.py`), for Claude Code and Codex, at every start, resume
and compaction:

- `You are the session "Checkout notes" in shop-site (project Shop; its lead: the Assistant of shop-site).`
- `You are the Deployer in shop-api (project Shop; its lead: the Assistant of shop-site): you put shop-site and shop-api on staging and live.`
- `You are a Worker in shop-site (project Shop), on SHOP-4.` (a Reviewer the same)
- `You are the Assistant of shop-site, the lead of project Shop.`

What isn't known is left out: the project on a machine without the Projects add-on's file, a name nobody gave.

**A role given, changed or taken away while it runs**, or new words for what it is for: herdr-task's tick on the session's machine tells
it once, within some 15 seconds, as a `<herdr-setting name="role" …>` line that the chat hides, ending "carry on with what you were
doing". It waits while you are writing to the session. The terminal's label `herdr.who` says what it was told last, and `herdr.who.session` which
conversation it started with (Codex has no other record of it). With the Chat
add-on off, or for another program than those two, nothing is told; the role shows all the same.

## What the Assistant is told

A space's Assistant knows the settings that shape how it makes and runs tasks, resolved for its space (Everywhere's,
then the space's own), without guessing (`herdr_task/assistant_settings.py`):

- **At every start, resume, compaction and handoff** the chat's SessionStart hook (`mods/chat/session-note.sh`) asks
  `herdr-task _session-note` for a "Your settings" block, like the Settings block a worker's brief ends with: Review
  (rounds, must fix, reviewer), Merge, Proof, Task agent, Base branch, Worktrees, Tasks at once, Hold when busy, Task notes (start and
  finish notes set or not) and Emoji reactions, one line each. A line that differs
  from Herdr's default says who set it (*set for this space*, *your setting everywhere*). The terminal is labelled
  `herdr.settings` with a short hash of each line.
- **Changed while it runs** (in the window or on the web, every space's or the space's): herdr-task's news pass (on a
  settings change) sends each live Assistant whose lines differ one message,
  a line per changed setting: `<herdr-setting name="review" value="on" scope="everywhere|space">Review is now on, …
  Tasks you add from now on get it; running ones keep their brief.</herdr-setting>`, the last ending "reply only
  `<hc no-reply/>`". A save that changes nothing for its space says nothing. One started before this (no label) gets the
  whole block once it has had a turn. Busy with the person: next pass.
- **The chat hides them**, as every Herdr tag (`core/chat-log.js`), and the `<hc no-reply/>` after: a settings change
  already shows where it was made, so a news row would only repeat it.
- **Other agents get only who they are and Reactions** (above): a worker's brief's Settings block is fixed when it starts.

