# The planner link

Skepr needs no planner, and none is chosen for you. The Plan and Tasks work in full on the task lists alone, and
nothing asks you to link one. A folder has the planner you linked for it, or none.

## With no planner

A new install has no planner. Every task is local: add it, start it, queue it, accept it, give it a goal. The
[Plan window](#the-plan-window) shows every To do and each project's progress, and its footer says "No planner linked:
the plan is this list."

## Linking a planner

If your team keeps a shared one, Skepr can be the fast layer (the work) under that slow one (backlog, priorities, who
does what): the link mirrors chosen repos with a planner project. Every command that links names the planner, and one
that doesn't is refused with the names you can choose. There is one today, [itsaplan](#itsaplan),
and one being built, [GitHub Issues](#github-issues-unfinished); `mods/tasks/bin/herdr_task/planner/` holds one interface, so another service can be added beside it.

```bash
herdr-task planner connect <planner> --url <its address>
herdr-task planner project add <planner> <project key> --folder <repo>
herdr-task planner check      # reads only: reached, and which column each state goes to
```

Options of `project add`: `--machine <name>` (the repo is on another machine), `--new-tasks` (tasks added in that
repo go to the plan too, their title and short text, never the brief; off by default, and only for a place that says it
is private: [what leaves this computer](#what-leaves-this-computer)), `--review-column "In review"`, and `--board` (what a [person's move](#moving-a-card-asks-for-a-step) does: `requests`, `readonly`, and for GitHub
`never`). `planner project remove <planner> <key>` stops
mirroring it. `planner machine <name>` moves the link to another machine (`""`: the hub).

With `--me "<your name in the planner>"` on `planner connect`, a delegation made by anyone else is marked
"from your colleague" in the Plan window. Without it nobody is marked.

## itsaplan

[itsaplan](https://github.com/croffasia/itsaplan), checked against v1.15.0.

1. In itsaplan, add one external **agent member** (say "Skepr") to the team, attach to it each project you will
   mirror, and copy its API key: the one key serves them all. Leave its runner scope at "team", so that a colleague's
   delegations reach it too.
2. On the machine that runs the link (the hub), store both secrets in the macOS Keychain. Each value is typed at the
   prompt; neither goes into Skepr settings, which travel to other machines.

   ```bash
   security add-generic-password -U -s skepr-planner -a itsaplan-api-key -w
   security add-generic-password -U -s skepr-planner -a itsaplan-basic-auth -w   # user:password of the proxy
   ```

3. Point Skepr at the server and map each project to the repo that takes its tasks:

   ```bash
   herdr-task planner connect itsaplan --url https://plan.example.com
   herdr-task planner project add itsaplan MKT --folder ~/dev/shop
   herdr-task planner check
   ```

Particular to it: a delegation is held back before it can be claimed (the agent's delay, 2 minutes by default), and a
task's goal is an **initiative** of the mirrored project.

A link saved before planners had to be named is an itsaplan link: the name is written into the settings once, and
nothing else changes (links, waiting writes and cards stay). A machine not updated yet reads the result as before. A
link without a name after that is not mirrored, and `planner status` says how to name it.

## GitHub Issues (unfinished)

**This isn't finished.** Skepr brings a repository's issues in and sets the status of the ones it has a task for. It writes nothing
else to GitHub. Nothing in Skepr offers it yet: only these commands turn it on.

```bash
gh auth status                # the login it uses is the one gh already has
herdr-task planner project add github mira/shop-site --folder ~/dev/shop
herdr-task planner import mira/shop-site --dry-run          # the open issues not here yet
herdr-task planner import mira/shop-site --issue 12 --issue 15
```

A folder is linked to one repository, which need not be the one its code is in. A folder has one plan: one that is linked to
another planner, or another repository, is refused until that link is removed. Skepr keeps and prints no token: every request goes
through `gh`. Linking says what will be written there and who can read it.

- **Issues come in only as you pick them:** with **Bring in issues…** in the Plan, or `--issue`. Each picked one becomes a To do;
  nothing comes in, and nothing starts, by itself. The list has the newest 500 open ones; pull requests are left out. Keys look like `#12`.
- **Who wrote it** stands beside each issue. A member is somebody with the right to push, asked of GitHub; the word GitHub
  shows beside a name ("collaborator", "contributor") decides nothing. Where your login may not ask, and for bots and deleted accounts,
  the author counts as an [outsider](#a-card-by-an-outsider) in a public repository. An outsider's issue comes in marked, unread and unable to start.
  At most 25 authors are asked about at a time; when there are more, the list says so, and opening it again checks on.
- **The status** is GitHub's own issue status, a public preview there, read by its category and not by its name:

  | On GitHub | In Skepr |
  |---|---|
  | open, no status or a backlog one | Backlog |
  | planned | To do |
  | started | In progress; one whose name says review: In review |
  | completed, or closed | Done |
  | closed as not planned, or as a duplicate | Canceled |
  | a category Skepr doesn't know | no move is read |

- **Its status follows its task,** and a status changed there by hand is a question here: [the next part](#what-happens-at-each-step). A
  title or text changed there reaches a task not started, as [below](#who-owns-what).
- **What is missing is said:** no issue statuses in the repository, an archived one, issues turned off, a repository this login can't
  read, `gh` missing or not signed in. Tasks already here stay.
- **A new address is shown, not followed.** A renamed repository stops being read, and the footer says its new name; `planner project
  add github <new name>` follows it and keeps the links and the writes that wait. An issue moved to another repository, or deleted, is a note on its task with
  the new address. That one is noticed within an hour, or at `planner sync`.
- **GitHub away:** the footer says since when. Nothing is lost.
- **The hourly limit.** The list is asked for once a minute at most, never each card, with the mark of the answer before it; an
  unchanged answer costs nothing of the limit. Measured on the tests' fake GitHub: an hour with no change, three linked issues, is 70
  requests and 0 of them are charged. A change costs one list. A repository that can't be read is asked about every 5 minutes. At the limit Skepr asks nothing until it is over, and says so.

### What happens at each step

Skepr reads the issue right before it writes, and writes only when GitHub says something else. The one thing it ever sends is the
status.

| What happened | On GitHub | In Skepr |
|---|---|---|
| The task is queued or at work | Skepr sets In progress | |
| Ready, its pull request open | GitHub sets In review itself, when the pull request says it closes the issue | sees it, writes nothing |
| The pull request opened before Ready | In review already | no question, nothing written |
| Ready, with no pull request or one that doesn't close the issue | Skepr sets In review | |
| Its pull request is made a draft, or closed unmerged | GitHub sets In progress | a Ready task's issue is put back to In review |
| Sent back | Skepr sets In progress | |
| Merged, by Accept or with the button on GitHub | GitHub closes it: Done | no question, nothing written |
| Accepted, and GitHub doesn't close it (another branch, closing turned off, no "Closes") | Skepr sets Done after a minute | |
| Closed by hand or by another pull request while the task isn't finished | stays closed | the work goes on, and the task asks: **Keep working** (for a Ready task **Accept**), **Open the issue again**, or **Cancel task** |
| Opened again after the task was Done | stays open | asks whether to **reopen** the task; Keep done leaves the issue open |
| You reopen the task here | stays closed | asks whether to **open the issue too** |
| Moved to another column by hand | stays there while asked | a [step](#moving-a-card-asks-for-a-step), or "Put it back?": **Put it back** or **Leave it there** |
| A task that was started is canceled or deleted | Skepr closes it as Not planned | a To do that never started just leaves, its issue stays open |

- **A closed issue is never opened without your answer.** Keep working leaves it closed, and Skepr writes nothing more to it, until
  somebody opens it again.
- **Every move by hand is asked about,** a start too: GitHub's list doesn't say who moved an issue, and Skepr uses your own account. Only
  what GitHub does with the task's own pull request is no question. For an issue in another repository than its pull request,
  GitHub sets no In review: Skepr does.
- **Who closed it** is said in the question (by pull request #7, by sam-k, by lee (an outsider)). While GitHub can't say, nothing is asked.
- **Who can read the repository** is looked at before every write and whenever the project is read. It became public, or GitHub no longer says:
  writing stops, what waits is kept in order, and one of its tasks asks: **Go on writing** or **Never write there**. Private
  again, and it goes on by itself. A repository that was public when you linked it is written to.
- **Never write:** `--board never` on `planner project add github …`. Nothing is sent, whatever happens; moves and closings are still
  questions where your answer changes the task. `--board requests` turns writing on. `--board readonly` is less: there Skepr still writes, and moves every
  move back.
- **No right to write** is named: changing a status takes the repository's Triage role or higher. What waits is kept, and goes out once the right is there.
- **A broken connection** doubles nothing: the issue is read again before the write is repeated, and the others wait behind it in order.
- **A folder linked before Skepr could write** stays as it was, only read. Only `--board requests` turns writing on, and `planner status` shows that command.

### Not there yet

Add to plan, commenting on an issue, `--new-tasks`, goals, GitHub Projects, servers other than github.com.

## What moves

- **In.** Delegating an issue to the agent member queues a run. Skepr claims it, adds a **To do** task in the
  mapped repo (title, description and the issue URL as its brief, the issue's priority) and answers "Queued as
  SF-41". It is never started: you start it (`list` and `show` tell the Assistant so). The same issue delegated again makes no second task. Other triggers
  (mention, schedule, ...) get a short "seen". A card by an outsider is [another matter](#a-card-by-an-outsider): its text
  is no brief, and nothing starts it before you have read it.
- **Out.** A task queued or working moves the issue to the first *started* column, ready to "In review", accepted to
  the first *completed* column; sent back returns to the started column with a comment (not when only its agent's own
  turn took it back from Ready: a message in its chat, a background job's notice). A short comment goes at ready
  and at accept, redacted (no paths, secrets, e-mail addresses or names), with the pull request's link. Only changes
  are sent. Writes wait in an outbox while the server is away.
- **Goals.** A task may have a **goal**, a short name for the theme of work it serves (`herdr-task add --goal "Chat
  improvements"`, `edit --goal ""` clears it). In the planner it is a group of the mirrored project
  (an initiative in itsaplan). A delegated
  issue in one brings its title as the goal. A goal set here goes to the linked issue (`plan` too); a
  group of that title is created (status active) when the project has none, said once in the task's log. A change on
  either side follows to the other, before and after the start: a goal is not part of the brief. The latest change wins.
- **Add to plan.** Tasks made in Skepr stay local. **Add to plan** in the Plan shows the card first, then creates the
  issue, linked ([below](#what-leaves-this-computer)). `herdr-task plan SF-41` does it from a terminal where only
  people let in can read; `herdr-task plan SF-41 --unlink` drops the link and keeps both.

## What leaves this computer

A task's brief is written for its worker and may name a client, a price or a plan. It is never sent. A card has words of
its own: a title (the task's, until you write another) and a short text for other people's eyes (empty until somebody
writes one).

**Add to plan** in the Plan, in the window and the web app, first shows exactly what would go: the title, the text, the
labels, the priority and goal where they go too, the place, the account when the planner says it, and who can read it
there. Both texts can be changed on the spot. What is sent is what was on screen. If the place, the account or what goes with the
words changed since, or if Skepr took something private out of what you typed, nothing is sent and it is shown again.

Redaction (secrets, e-mail addresses, names, paths) is the second net, not the first: you see the text after it.

Each planner says who can read a place:

| The place is | Who sends a new card | What goes later |
|---|---|---|
| **private**: only people let in (itsaplan) | you in the Plan, `herdr-task plan`, or `--new-tasks` by itself | its column, its goal, and the short comments at Ready and Done |
| **public**, or nobody can say (**unknown** counts as public) | only you, in the Plan, once you have read these very words | its column, nothing else |

For a public place `herdr-task plan SF-41` is refused in the command itself and says what to do: an agent may propose the
words (`herdr-task plan SF-41 --title "…" --text "…"`, or `--plan-text "…"` on `add`), and they wait for you in the
Plan. `--new-tasks` can't be turned on there. If a place becomes public later, new tasks stay here and `add` says so. The
link looks at the place once more right before it sends: a card nobody confirmed, or one confirmed when the place was not
known to be public, or for another account or none, stays here with a note on the task. Its machine is told what the link
found, so the next look shows it; a machine that doesn't run the link knows a place by what the link last told it. A yes to one text allows no other text and no other task.

`herdr-task plan SF-41 --preview` prints what would go and sends nothing.

Every way a task's words could leave:

| What | Private place | Public or unknown place |
|---|---|---|
| A new card's title and text | sent, redacted | sent once you confirmed them |
| The brief, chat, files, folder names | never | never |
| Labels | none are sent | none are sent |
| Priority | with a new card | never |
| A goal's name | with the card, and when it changes, redacted | never |
| Comments at Ready and Done: the summary and the pull request's link | sent, redacted | never |
| The answer to a card somebody handed to Skepr there ("Queued as SF-41") | fixed words with the task's id | the same |
| Other comments (moved back, waiting for your yes) | fixed words | never |
| The status of a linked issue on GitHub | the status, no words | the same; asked once more when a repository becomes public |
| A task renamed or its brief edited here | never: the planner owns the card's words | never |
| A question an agent asks you | never | never |

The comments at Ready and Done go to a private place without a question: a summary is written for people, and it went there before.

This stops an honest mistake. It is not a lock: an agent runs as you, so one signed in to the same service (with your
`gh`, say) can still post there around Skepr, and could pass herdr-task a yes you never gave.

## Moving a card asks for a step

The column is Skepr's to set. A person's move on the board is read as a request, by the columns' `stateType`
(never their names), and the link keeps driving the card afterwards.

| Move | Task | What happens |
|---|---|---|
| backlog or to do → started | To do, Scheduled | It **starts** (`herdr-task start`): it queues when it must wait; the card stays |
| review column → started | Ready | **Sent back** with the newest comment a person wrote on the card since the move; none within 2 minutes: Needs you, "say what to change" |
| → completed | Ready | Needs you: **Accept** from the planner? (Accept / Keep in review) |
| → canceled | not Done | Needs you: **Cancel** from the planner? (Cancel task / Keep) |
| completed → any other | Done | Needs you: **Reopen** from the planner? (Reopen / Keep done) |
| started → backlog or to do | queued, running | Needs you: **stop** it and put it back to To do? (Stop / Keep working) |
| backlog ↔ to do | To do, Scheduled | Planning: nothing |
| anything else | any | Moved back, with one short comment on what to do instead |

- While a yes is waited for, the card stays where it was put, with the comment "Waiting for confirmation in
  Skepr". Keep moves it back. Only the yes in Skepr (the card under the task in Waits on you, window or web,
  or `herdr-task plan SF-41 --confirm` / `--keep`; a question with more answers takes `--answer <one of them>`, and names them when it
  gets none) changes anything: a misclick or a phone changes nothing by itself.
  A button answers only the question it showed: if the card was moved again meanwhile, nothing happens and the new
  question is said.
- A **reopen** asked by dragging the card to backlog or to do puts the task in To do; otherwise it goes back to work.
- **Cancel** ends the task's agents and takes the task off the list; its worktree and branch stay on disk. **Stop**
  ends the agents and returns the task to To do, its worktree kept for the next start.
- On GitHub some moves are [asked about in other words](#what-happens-at-each-step), and none gets a comment.
- Only the column the card is in at the next look counts, however often it moved. A move made while the link's own
  move still waits wins over it. A task that changes state in Skepr drops what the board asked once it no longer fits.
- **Who moved it** is read from the issue's history. The agent member's own moves are never requests (moved back
  quietly). A planner automation's move is moved back with a comment naming it. Where the history can't be read,
  the move counts as a person's. The agent member's id is learned from a delegation, an issue the link creates, or
  its first own move.
- **Hands off:** a card with the label `skepr: hands off` is left alone: nothing is read as a request and nothing
  is written to it. Take the label off and the card follows its task again.
- **A read-only board** instead: `herdr-task planner project add itsaplan MKT --board readonly` moves every move
  back (`--board requests` returns).
- An [outsider](#a-card-by-an-outsider)'s move, closing and reopening included, is a question to you at most: it starts,
  cancels, sends back and reopens nothing by itself, and their comment is never the words of a send-back.
- Anyone else who can move cards in a mirrored project can start a task and send one back with their words: the two steps
  that don't wait for you. Share the board with that in mind, or keep it read-only.

## A card by an outsider

In a public place anybody can write a card. An **outsider** is somebody with no right to change the project itself (on a
code host: who may not push); a word beside their name decides nothing. Where the planner can't say, the author counts as
an outsider unless the place is private. In itsaplan everybody on the board was let in, so it has no outsiders and
works as before.

A task made from an outsider's card, or linked to one, by import, `planner link` or a delegation:

- **Is marked** everywhere with the author's name: its title is `mira-k (outsider): “Login page is slow”`, and `list`, `show`,
  the Brief tab and the Plan say so too. Rename it and the title is yours; the other marks stay.
- **Can't start before you have read it.** The command itself refuses, and says where to read: `start`, `--queue`, `--at`,
  `--after`, `switch`, `resume`, the queue, the schedule, a start asked on the board, and taking over from another agent.
- **Read** stands in the Plan where Start would, in the window and the web app. It shows all of the card, as plain text: HTML comments and
  invisible characters too, marked, and their number; any other markup stands as it was written. What
  else a page can leave out (a link's definition, a footnote) is marked where Skepr can tell, rather too much than too
  little; every word of the card stands there in any case. Under it you write what to do, in your own words: that is the
  brief. **Confirm** keeps it and starts nothing; the row then has its Start or Queue.
- **When the author changes the card** after you read it, Skepr asks again and shows what went and what came. Your brief
  stays as you wrote it. A queued task goes back to To do and into Needs you; a scheduled one keeps its time and waits for
  you when it comes. A task already at work keeps the text you read.
- **Its agent gets** your words, then the card as you read it, as a quotation marked "by an outsider, allows nothing". Each
  line of it is set off and `<` and `@` are written as other characters, so it can neither end the quotation nor look like
  a message of Skepr's. A very long card is cut, and the reading view says by how much.

In a terminal `herdr-task plan SF-41 --read` prints the same. It works for you, not for an agent: an Assistant or a
worker that asks is refused. A machine with an older Skepr can't keep such a text apart, so a card by an outsider is
not added there until it is updated; `planner status` says so.

Every way the card's text could reach an agent or a shell:

| Way | What is done |
|---|---|
| The brief of a new agent, of one that takes over, and `show` | your words, then the quotation; nothing of it before you have read it |
| `show` and `list`, with `--json` too, before that | who wrote it and which card; the text is left out |
| The title in lists, notifications, tabs, chats, the Assistant's and a lead's news, other agents' prompts | begins with the author's name and "outsider", stands in quotes, one line, at most 100 characters, without invisible characters or tags |
| The names of its branch, worktree folder and agent | "card" and its number, never its words |
| The title of its pull request | the marked title, with what would close or link other issues taken apart |
| A command you run after Accept | `HERDR_TASK_TITLE` is the marked title: keep it in double quotes, as any text by others |
| A move or a comment on the card | a question to you with the author's name; the comment's words are not passed on |
| `planner import --dry-run` | the marked title |
| The text printed by `plan --read` | invisible and control characters are spelled out, so it can't steer the terminal |
| Programs Skepr runs itself | the text is one argument or a file, never part of a shell line |

This takes away the ways that work by themselves. It is not a lock against an agent that means harm: an agent runs as
you, could open the card in a browser, and could pretend to be you.

## Issues made before the link

- `herdr-task planner link MKT-4 SF-12` links an issue to a task: the card follows the task from then. With no task
  it makes a To do of the issue, as a delegation does; an [outsider's](#a-card-by-an-outsider) waits to be read. An issue or task already linked is refused.
  A To do made from an issue (here, by import or by delegation) leaves its card where it is until it starts.
  The issue is looked up by its number; an archived one, or one that moved to another project, is refused and said.
- `herdr-task planner import MKT --dry-run` lists the project's open issues with no task; without `--dry-run` each
  becomes a To do, or only the ones named with `--issue MKT-4` (again for more). None is started. `--column backlog|unstarted|started` narrows it. Always the dry run first.
  The planner gives at most 500 issues of one column: a column with more is named, and the rest of it is not looked at.
- Both run on the link machine. Without them: delegate the issues to the agent member (in bulk, on the board).

## The Plan window

A dialog in the app (mod `plan`, part of the Tasks add-on: the planner link is part of herdr-task, not an
add-on of its own). Open it with the "Plan" button in the Tasks header (a second click closes it; lit while open), `P`
while Tasks has the keyboard, Tasks' ••• menu, `Ctrl+Shift+P` or "Plan" in the command palette. The button's number is
the To do tasks in the current scope, in the plan or not (Tasks doesn't list them); none at 0.
It follows the Tasks scope, and
This space when on; a project's view has no button. In a narrow panel the word goes first, then the number. The window behind it is dimmed; Esc, ✕ or a click beside it closes it, and so do "Show in Tasks" and "open in Tasks". It does not come back after a restart.

Tasks shows now and next (what runs, what waits on you, the queue). The Plan shows later and progress. A To do
is not committed: nothing starts it.

- **Header:** the scope menu (all projects or one), "Open the board" (the scope's project board, else the planner).
- **Progress:** a card per project in scope (the scope menu's buckets and colours): "N done of M", a bar (done green,
  working amber, queued grey, later empty), the counts, and "open in Tasks ›" (Tasks scoped to it). The period is this
  week, from Monday 00:00 local: done is what was accepted since, M is that plus everything not done. A project with
  nothing in the period and nothing open is left out.
- **Later:** every To do and Scheduled task in scope, by priority, then due date, then id. A row ends with **Start** (it
  would run now) or **Queue** with the reason before it ("after SF-48", "full · 2 ahead", the machine too busy): both
  run `herdr-task start`, which queues what has to wait and starts it by itself later. What a Start would wait for is
  `herdr-task list --json`'s `start_waits`. The pressed row leaves Later: it is in Tasks' Next. A Scheduled one says
  when it starts and has no button. A card by an [outsider](#a-card-by-an-outsider) you haven't read as it is now has **Read** instead. The first 12 rows show, then "N more" (remembered open).
- **With a planner linked,** Later is two lists. **From the plan:** linked tasks (delegated, or added to the plan);
  "from your colleague" is said, and while the planner's "blocked by" holds one it says "after MKT-4" and has no button
  (a blocker in a project that isn't mirrored is named, and Start stays: its state isn't known here). **Only here:**
  the tasks not linked; those of mirrored repos also keep "Add to plan", which shows [what would be
  sent](#what-leaves-this-computer) in the rows' place; Esc or Cancel goes back to them.
- **Bring in issues…** beside "From the plan", only for a planner whose issues come in as they are picked ([GitHub](#github-issues-unfinished)): the open
  issues not here yet, in the rows' place, each with its status and author (an outsider's in amber), and a box to find one. Tick some and press
  **Bring in**; one that changed meanwhile is named and stays out. Esc or Cancel goes back.
- **Footer:** the link's health, and since when it fails; with no planner, "No planner linked: the plan is this list."

- **Goals** (when they show, see below): Later is one list grouped by goal, and every live goal has a row, even one
  whose tasks all work, wait in the queue or are done. The row has a square in its colour, its name, "N of M" (a
  planner's goal counts its issues, plus the tasks not in the plan; one with no task says "No tasks yet"), a stacked bar
  (done green, working amber, queued grey, later empty), the counts of the parts there are ("1 working · 1 ready · 2
  later"), the target date and a chevron. Closed, its To do by priority sit under it, the first 5 and "N more"; a goal
  with no To do is only its row. A click on the row (or the chevron) opens it: **At work** (running, ready, queued: read-only,
  a click opens the row and "Show in Tasks" goes there), **Later** (Start, Queue) and "N done ›" folded last. A goal that is
  the planner's also has "Open in itsaplan", named after the planner that folder is linked to. Goals go by the initiative's priority and target date, then name; goals with nothing
  open fold into one line "N finished goals ›" that opens the list of them; "No goal" is last, only with To do tasks.
  A planner goal with no task here, and a goal whose tasks are all archived, have no row. From the plan and Only here
  are not split then.

Goals show on every screen once a task not archived has one; there is nothing to set. In Tasks a row then
carries its goal as a small tag after its id, and the scope menu lists a project's goals under "All of <project>": one
picked narrows Tasks to it.

A click on a row shows its id, due date and last words, with "Show in Tasks" and "Open the issue". The window reads the
task lists itself, what a Start would wait for from `herdr-task list --all --json` (only machines with a To do), and the
rest from `herdr-task planner view` (the link's own state: no network). The board, drag and drop and other edits are not
part of it.

### On the web

The web app has the same screen (web/plugins/plan), so the plan is on the phone too: the "Plan" button in the Tasks
header (as the window's) or in its menu, `P` while the Tasks list has the keyboard, or `?plan` in the address (keep it
as a link); Esc or Back closes it. On a desktop it covers the middle column, on a phone the whole screen, a row on two
lines. Same sections, rows, order and words as the window (both use core/plan-view.js), with the same writes: Start,
Queue, Add to plan, Read and Bring in issues. A phone's Tasks has no scope, so its progress cards have no "open in Tasks". Its scope is its own,
kept in the browser. The service reads `herdr-task planner view` and the lists' `start_waits` only while a page has the
screen open: every 60 s and when a task list changes.

## Who owns what

The planner owns title, description, priority, estimate, dates, labels, cycle and assignee. The initiative (a task's
goal) is shared: the latest change wins. Skepr
owns the state while a task is open, the pull request link and the status comments.

- A title, description or priority changed there **before** the task starts changes that part of the task. A brief
  written here (a task added to the plan from Skepr) is never replaced: a changed description is a note instead. An
  [outsider's](#a-card-by-an-outsider) change never touches the brief: you are asked to read it again.
  **After** the start any change is a note; the brief is never rewritten.
- A note makes a task that is working, or not started, **Needs you**; a Ready task stays Ready and shows the note.
  Starting the task, accepting it or `herdr-task plan SF-41 --seen` clears it.
- An issue the planner keeps refusing to create (5 tries) is given up with a note; `plan` may be asked again.

## How it runs

One pass beside the tick's news, on the link machine only: it reads `/sync/rev` (cheap change counters), claims runs
when the offer counter moves (and every 5 minutes; every 60 s while it reads "0", which is also how a key that may not
read it answers), reads linked issues when the board counter moves (and every 5 minutes; a finished one only when the
project's issue list says it changed), answers what waits on a send-back's comment, and sends the outbox.
Another machine's repo is read and written over `herdr-task --on`. No webhooks: they cannot reach a laptop.

**A board that can't be read.** A server answers "not found" for a deleted card and also for a project this sign-in
may no longer read. So a "not found" is checked by reading the project itself. It reads: the card is gone, and a write
to it is dropped. It doesn't: nothing of that project is dropped, moved or concluded, its goals and links stay, the
writes wait, and the footer and `planner status` say so in one note. They go out when the board is back. For a
project removed for good, `planner project remove` stops mirroring it (its waiting writes go with it).

`herdr-task planner status [--json]` shows health, last sync, the outbox, each project and a delegation that could
not be added; `herdr-task show` a
task's issue key and URL, as the web app does. State: `.planner.json` in the task store; on a machine that
doesn't run the link, `.planner-places.json` keeps what it was told of who can read a place.

## For adapter authors

An adapter is a `Planner` subclass (`planner/__init__.py` has the plain dicts it speaks), listed in `config.SERVICES`.
It must read a project's columns, its change marks and its cards (`project`, `marks`, `fetch`, `find`, `find_created`,
`issues`, `changed`), create and move a card, and give a card's and a board's address. Errors are `PlannerError` with
a kind: `offline`, `auth`, `missing`, `denied` (this sign-in lacks the right: the write waits) or `refused`. Answer `missing` for "not found" from any call, `project` included:
the link tells a lost board from a deleted card by it, so never turn one into an empty list. `plain=True` says the words are whole
as they are; `gone` carries a card's new address, or says it was deleted.

**Who wrote it.** Unless only people let in can write its cards (`writers = "members"`, as itsaplan), each card carries
`author`: a name and a `standing` of `"member"`, `"outsider"` or `"unknown"`, and so does each move and comment in
`history` (`standing`). Say `"member"` only for somebody who may change the project itself, asked of the service (for
GitHub `ghwriters.may_push` does it), never read off a label such as "contributor". Left out, it is unknown, which
counts as an outsider unless the place is private.

Everything else it declares, and the link asks before it uses it. itsaplan has all but `one_list`.

| Declare | It means | Without it |
|---|---|---|
| `needs_url` | a server address (`planner connect --url`) | `connect` needs none |
| `secrets`, `secrets_note` | keys kept in the Keychain as `<planner>-<name>`, required or not | none is asked for |
| `split_key`, `key_example` | how a card's key is typed (`MKT-4` by default; `#12`) | |
| `"queue"` in `can` | `claim`, `acknowledge`, `delegator`: work handed to Skepr | no delegations |
| `"history"` | `history` says who moved a card | every step from the board is a question, a start and a send-back too |
| `"member"` | a member of its own, by which Skepr knows its own moves | the same |
| `"comments"` | `comment`, and the people's comments in `history` | nothing is written on cards; a send-back asks what to change |
| `"goals"` | `groups`, `set_group`, `group_url` | goals stay on the tasks |
| `"make_goals"` | `create_group` | only goals already there are set; the task says when one is not |
| `visibility` | who can read a place: `"public"`, `"private"`, or `"unknown"` when each one differs; `project` then answers `visibility`, and `account` when it knows whom it posts as | unknown, which counts as public |
| `writers` | who can write its cards: `"members"`, or `"unknown"` when each card says so | unknown: a card that doesn't say is an outsider's unless the place is private |
| `"one_list"` | `cards(project, only)`: a project's cards, each whole, in one request (`only`: the linked ones, when nothing else is wanted) | one request per linked card |
| `code_host = True` | its projects are repositories, its cards close and move with pull requests. It is written to only once the person said so, who can read it is looked at before each write, and a closed card is never opened without a yes. It answers `closed_by` (who closed a card) and `pull` (what a pull request does to one by itself) | a card goes wherever its task is |
| `makes = False` | it changes cards that are there and makes none: no Add to plan, no `--new-tasks` | it makes them |
| `label` | what people call it ("GitHub") | its name |
| `may_write`, `why_not` in `project` | this sign-in can't change a card there, and why, in one sentence | it can |
| `writes = False` | it is only read: no write is ever queued for it, and commands that would write refuse | its cards are moved and made |
| `picked_only = True` | issues come in only as the person picks them; the Plan has "Bring in issues…" | `import` brings in all |
| `unfinished = True` | no help, list or message offers it; `connect` and `project add` take its name | it is offered |
| `look_at`, `looked` | a linked card's own look, now and then: gone, or moved to another address | what `fetch` says |
| `open_list`, `list_notes`, `notes` | the open cards to pick from, with a mark when cut; what the person should know of that list, and of a project | `issues`; none |
| `resume`, `clean_key` | what it kept from the pass before (marks, when to ask again); a project's key as it is written | |

The question for a start is answered like the others: on the card in Waits on you, or `herdr-task plan SF-41
--confirm` / `--keep`. A move that is no step is moved back either way. The tests' `test/fake_poor_planner.py` is the
smallest one: it declares only `one_list`.
