# Waits on you

What waits on the person, in the Tasks panel (window and web) and in `herdr-task`.

## The panel

**Render time.** Herdr gives a window render about 50 ms, then shows the last one that worked. What a render reads is made once a
render (a task's entry, a list's tasks by number, Herdr's machines), never once a row; `service/tasks-render.test.ts` fails when the
work grows faster than the tasks, and `TASKS_BENCH=1 bun test service/tasks-render.test.ts` prints the times. A render follows
every change of a terminal, so what the lists alone say is kept until they are read again: where each task not started, done or
archived goes, its entry (made again when the day or a space's name or colour changes) and the lists by number
(`service/tasks-kept.test.ts`).

Tasks is minimal by default: **Waits on you**, then a summary of a few lines; the rest opens on a click. The web
app's side column does so; the phone keeps its earlier layout. The window has two views instead
([below](#the-windows-two-views)); the summary and a project's view below are the web app's, the rest is both.

**The header**: "Tasks", the **scope menu** ("All projects"; "All spaces" with no projects) and ⋯. The menu lists All projects and
each project (its sidebar colour, working/slots, how many wait on the person) and each space in no project (as below), then "Group by space or machine…" (the web:
"Status" / "Place"; Status stays the default) and **Search** (F). Picking a project shows only its tasks, Waits on you and the
summary included, opens that project's view ([below](#a-projects-view)) and is remembered. It is the panel's own: the sidebar's chips don't drive it. The search field is hidden until F,
`tasks.search`, the jump (Cmd+K, Ctrl+Shift+K on Linux) or the menu asks for it; Esc on an empty one hides it again. The window's status chips ("This space",
"All statuses") show with it, or while one of them narrows the list.

With the Projects add-on, the red number on a project's row in the window's sidebar (and on its chip and rail avatar) is
this list's count for that project (no number while this computer's task lists couldn't be read for a minute and a half); a click on the row's number opens the list. A task is one row: one that is both asking
and stuck shows the question, and the stuck row once you have answered. In the web app a project's heading says how many of its tasks wait (**2 waiting**), or how many are ready when none wait; a click opens Tasks.

**Waits on you** (the window's grouping "For you", the web's Status view) has three labelled sections:

| Section | What is in it (the kind word on its row) |
|---|---|
| Answer | a question, permission, plan, trust dialog, or a reply the agent waits for; out of review rounds (`review`); `terminal`: a question no card holds any more |
| Accept | a Ready task (`ready`) |
| Stuck | stopped, provider cut-off, failing checks and checks that don't start on GitHub (`checks`), a failed automation |

- In each section, a task that holds other tasks up (their `--after`, directly or down a chain; only tasks not started count) comes
  first, with **"unblocks N"** on its line; otherwise **oldest first**. The order is only shown, not set by hand.
- Each row ends with its kind and how long it has waited ("question · 35 m", "ready · 2 h 10 m"); its second line keeps the 40-character reason.
- The heading says how many wait and the oldest ("5 wait · oldest 2 h 10 m").
- When nothing waits and no project's line shows, one line says **"Nothing waits on you"**, with "Last answer 12 m ago" when that is known: the scheduler stamps
  `answered_at` when a question or permission stops waiting while its agent is still there.

**Checks that don't start.** Checks that show on a pull request and stay queued for 20 minutes (no runner takes them)
put the task under Stuck: **Checks not starting**, then which checks, how many of them, how long and the runner's label, and
**Open checks** (the pull request's checks page); while it is Ready, **Review** stays beside it (a turn of its agent that
changes nothing leaves it Ready). Its Assistant gets the usual needs-you news, and "checks started" if it was told.
The task doesn't merge by itself meanwhile (your Accept still asks GitHub to merge), and its agent isn't handed it. It clears by
itself when one of them starts, they finish or a new commit is pushed. A check that joined the queue later and starts before
its own 20 minutes only drops off the list: the others keep their wait.

**Checks GitHub found no machine for.** GitHub gives up on such a check after about 15 minutes and fails the run, though
nothing ran. That waits on nobody: the task keeps saying the checks run, and the failed jobs are run again by themselves 10, 30
and 60 minutes after each miss. Still no machine after the third: Stuck, **Checks not starting**, saying no machine was
found; its agent isn't handed it. A merge-queue group without a machine goes back in the queue after the same pauses. A real failure beside it, or a check a person cancelled, is a failing check as ever.

**The summary**:

- One line per project with work **under way**: a task holding a slot, ready (its pull request's checks running too), merging,
  queued or scheduled. Only To do, done or archived tasks: no line. After the name, dim, at most three parts, the most active
  first: **running/slots** ("2/3"; with no slot taken it is left out, never "0/3"), "1 merging" (accepted, or merging by itself:
  its checks, an approval, GitHub's merge queue), "1 ready" (only your Accept is left), "1 in checks" (GitHub still checks its pull request),
  "1 working" or "1 waits" (one said ready that went back to work, or needs you), "Next 4" (queued or scheduled), "2 blocked"
  (after another task): "Project B 2/3 · 1 merging · Next 4", "Project A 1 in checks". With every slot taken and tasks queued for
  one the name turns amber: "full · 4 wait for a slot". A space in no project is a line of its own under the space's name, as a project
  is (the most active first: slots taken, then merging and ready, then next; after the projects; the scope menu shows the space's own sidebar colour). Spaces are told apart by name, so two of one name share a line.
  With more than four such spaces, the three busiest keep their line and the rest fold into one **No project** line (the one picked
  in the scope menu keeps its own). With the Projects add-on off or no usable `projects.json`: every space has its line, most
  active first, none folded. A click on a line opens that project's view. Slots are "Tasks at once" from the settings, which the
  scheduler writes on each task list (`slots`); without it the line shows the running count alone. The scope menu says the same
  words for a project with no slot taken. The phone says them for each space under its one folded line.
- One dim line: "Next 5 · 2 blocked · Done today 2" (queued or scheduled; waiting on another task; finished today). A click unfolds
  every group, Automations and Archived. Searching shows everything.

**What is open** (one row, the unfolded summary, a project's view and its folds) is remembered across restarts. Only one row is open
at a time: opening another closes it.

The shared rules are `core/waits.js` (sections, kinds, "35 m", the heading), `lib/panel-summary.js` (unblocks, the project lines,
the dim line, the scope) and `lib/project-load.js` (which project a task is in). The window keeps a wait's time where it knows a
better one (an ask's id), else the task's `needs_since`.

## The window's two views

The window's Tasks shows one of two views, switched
by two buttons at the header's right: **Projects overview** (layers) and **Task list** (checklist). The view is shared state
(`tasks.view`, beside `tasks.scope`), so it survives restarts.

- **Waits on you** is one 46 px row right under the header in both views, whatever the scope, outside the scrolling: a red
  message icon, "Waits on you", the count, the oldest wait's age ("· oldest 18 m", shortened first when room runs out) and a
  chevron. It is **open** unless you close it: its rows (the sections above) sit right under it, above the strip or the project
  rows, at most about half the panel, then they scroll. A close is remembered per scope (`waitsclosed` in the mod's storage).
  At zero: a muted check, 0, no chevron ("· last answer 12 m ago" when it fits), nothing to open.
- **The fold:** on a change of view (the Next line, a view button, a project's row or a pick that names a project, Esc
  back) every ring glides between its row and its strip cell in 180 ms, and the incoming view's words fade in (the list's after
  74 ms, rising 6 px; the overview's after 64 ms, falling 4 px). Native transitions with an ease-out curve. After turning
  Reduce motion off, restart the app if the change of view is still instant. Skipped, so the view just changes, with macOS's Reduce motion on or when the list was scrolled; a second change
  meanwhile settles it. Nothing else replays it (a project picked inside the list, counts, the requests, a refresh).
- **Projects overview**: one row per project with work under way (a slot taken, ready, merging, queued, scheduled, or a wait
  of its own): a ring, the name and one short line ("1 to review", "1 to answer", "2 waiting for a slot", "Next 2", "1 blocked",
  "Next at 17:00"), "taken / slots" and a chevron; then one "Next 3 · 1 blocked · 4 done today" line. A row opens the task
  list on that project; the Next line opens it on all of them. Hovering a row turns its chevron into **+** (add a task there).
- **Task list**: a strip of small rings under Waits on you, one per such project in the same order, with a short label (the
  name up to 6 letters, else its task prefix or initials; the full name is its accessible name, and the header's once picked); it scrolls sideways inside itself when
  they don't fit. A ring picks its project (the header's scope follows), again or All projects clears it. Below the strip:
  **Working** (with each task's project when all are shown), **Next** in the order it will start with blocked tasks
  in place ("3 in order · 1 blocked"), and **Done today**, folded. A picked project's goal line ("Goal · 1 of 2") stays.
- **Long parts** (any group, chip, search, Pinned or Archived) show 30 rows (150 in all) and **Show N more**, which adds 30; a task that
  needs you, is ready or is working is never behind it, and counts are of every task. Folded groups cost nothing. If Herdr
  cuts a render off (a very busy computer), the panel redraws itself with fewer rows for half a minute.
- **Rings** are slots, not tokens: the green arc is the share of "Tasks at once" taken; amber, full, means queued work waits for a
  slot; an empty track is nothing running. Unknown slots: a dashed ring and "2 running". Sizes follow the panel's width (22, 25
  or 28 px in the overview rows; 16–18 in the strip).
- **Esc** steps back: an open row, the search, the archived list, then the task list back to the overview. Searching, a status
  chip or the archived list show the list. Picking a project in the scope menu shows the list too; a picked project whose work is
  all done falls back to All projects, still in the list. Group by space or machine keeps its groups in the list, without
  the Ready and Needs-you groups (they are in Waits on you).

The ring and width rules are pure functions in `core/project-view.js` (`ringOf`, `ringSizes`, `rowWords`, `shortLabels`,
`waitsAge`, and for the fold `FOLD`, `foldIn`, `stripCells`, `stripRings`, `rowRings`); the ring pictures are `mods/tasks/ring/` (an arc per 5 %).

## A project's view

The web app's (the window's is the task list above, picked on a project). A click on a project's line, or picking it in the scope menu, is one thing: the panel shows that project alone.
The header reads "‹ Project A" with "R of S slots" at its right (running alone when the slots aren't known); ‹ or Esc goes back to
All projects. Searching shows its matching tasks as a list. From top to bottom:

- **"2 wait on you"**, the oldest wait's age and a chevron: unfolds into the Waits on you rows of this project, answered in the row
  as anywhere. Not there when nothing waits.
- **Working**: each started, unfinished task that doesn't wait on you (one that said ready and still waits for its checks or
  merge is here too), in its list's order, with its time since it started
  (or was reopened). Much longer than the project's usual, the time turns amber: "1 h 22 m · usually 25 m". *Usual* is the median
  time from start to first "ready" of the last 20 tasks done in the past week; with fewer than 5 there is none. *Much longer* is
  over twice it and at least 10 minutes more. A task that already said ready once in this run isn't judged.
- **Next, in order**: the queue as it will start, numbered. The number follows the `position` herdr-task writes on each queued task
  (the higher priority first, else the order it joined the queue). A project of several folders or machines keeps each one's order, merged the same way; "after 1" is said of the
  same folder's queue only, as its slots are. A task held by `--after` has the blocked mark (a lock on the web) and "after A-1"
  ("…, which waits on you", red, as is the rest of its chain) and sits right after what holds it; one whose holder isn't in the queue comes after the numbered ones.
  Scheduled tasks are last, with a calendar and their time ("Mon 9:00"). The first one says why its machine holds it, or
  "starts in ~14 m" (number 1 only): only when it waits for a slot alone, the project has a usual time, and none of the tasks taking the slots has
  run past it. The others say "after 1", "after 2"; the first of another folder's queue says only its machine's hold.
- **Done today N**, folded.

Order is shown only: nothing here reorders the queue. Automations are in All projects; To do tasks are Plan's (below). The
empty view says "Nothing running or queued. Later work is in Plan." The shared rules are `core/project-view.js`.

## Answering in the row

A row under **Answer** opens in place (click, or Enter) with the chat's own card, is answered there, and leaves the list; the
selection moves to the next one. Esc closes it and answers nothing. **Open chat** stays for long conversations.

| Wait | In the row |
|---|---|
| question | the card the chat shows: several questions, multi-select, Other, previews (in the window also keys 1-9) |
| permission | the request and Allow / Deny. **Allow sits on the row itself only when the row shows the whole request** (`rowLine` in `core/asks.js`: a one-line command, a read, a search, a web address). A file change, an MCP call or a command of several lines has to be opened |
| plan | the plan, Approve / Keep planning |
| reply, question | what it asks and a box; Send goes to the worker as a chat message does. A text ending "Suggested answer: …" (or "Recommend: …") has a **Send "…"** chip that sends exactly that |
| review | "SF-56 used all its review rounds (3).", the last round's findings, the worker's words, **One more round** (`herdr-task review-more`), the box and Open chat |
| terminal (no card holds it) | a button that opens the worker's terminal |

The words of a reply, question or review card are, in order: the worker's own waiting text (its `herdr-task ask`, what it
closed its turn with, or what it sent its Assistant with `hc send`, marked "Sent to the Assistant"; the first 1500 characters),
else the row's words, else "It waits for your reply.".

- When a worker and its reviewer both wait, each has its own card (the window: a row each; the web: both under one row).
- The answer goes the way the chat's does (`lib/ask-answer.js` in the window, the `answer` action on the web). The card in the
  chat then says it was answered **in Tasks**, and the usage log records `from: "tasks"` for it, to compare with the terminal and
  the chat. A typed reply is an ordinary message and is not counted there.
- A row answered here stays out for 30 seconds at most: if the task still waits after that, it comes back.

## From the keyboard

In the window (not in the web app):

| Key | On a Mac | On Linux |
|---|---|---|
| The next thing that waits | Cmd+Y | Ctrl+Shift+Y |
| The main button | Cmd+Enter | Ctrl+Enter |

**The next thing that waits** opens the Tasks panel on All projects and the first row of Waits on you, in the order the rows stand
in: a question, permission or plan opens in its row, a ready task opens its Accept card. What opened has the keyboard and a lit
border. The key again closes it, answering nothing, and opens the next one; after the last, or a minute
later, comes the first. With nothing waiting a toast
says so, once however often the key is pressed, and goes when something does; before saying it, the key reads the lists again
when the ones it has show nothing. After an answer or Esc the keyboard goes back to the pane it came from.

**The main button** is Accept, Allow, Approve or Send, and the button shows the key. It works only in the card or dialog that has the
keyboard: a card that comes up by itself never takes it, so click it or go to it with the first key. In the message box
the key keeps its own meaning. A dangerous confirmation (close a space, end a session, delete a project) does nothing on plain
Enter; Cancel and the main key are its two answers from the keyboard.

- **All of what a permission or a plan asks has to have been on screen**, from its top to its end with nothing passed over: a jump
  to the end doesn't count. The card says so until then. In Tasks a long one scrolls with the arrows, Space and Page Up/Down; in
  the chat **Show all** unfolds it and it scrolls with the conversation.
- **A press counts for the card it was meant for.** It does nothing in the first half second after a card appeared or
  changed, while the key is held, and for 0.6 seconds after a main button ran in any card (`core/turn.js`).

## herdr-task

`herdr-task list --json` / `show --json` give each task a **`waits`** array: one entry per open wait (each card an agent holds is one, oldest first),

```json
{"kind": "question", "since": 1799999000000, "title": "Fix the menu", "why": "Scope or green?", "card": true,
 "address": "t1", "ask_id": "t1.1799999000.4242",
 "questions": [{"question": "Scope or green?", "header": "Plan", "options": ["Scope", "Green"]}]}
```

- `kind`: question, permission, plan, trust, reply, review, ready, stopped, provider, attention. `since`: ms. `card`: false when no chat card holds
  it (it waits only in the agent's terminal). `ask_id`, `address`, `questions` only for an agent's ask;
  a permission's or plan's has `request`, `detail` and `cut` (what it asks); a question that takes several has `multi`.
  A `reply`, `question` or `review` wait also carries, when known, `text` (at most 1500 characters), `source`
  ("to the Assistant"), `suggest` and `want`; a `review` also `rounds` (`used`, `of`) and `findings` (the text of the last
  entry of the task's `reviews`, the line given to `herdr-task reviewed --report`).
- The task file still keeps `waits` as the *words* of why it waits (a string, read by the Tasks panel); only the view's `waits` is the list.
- Stamps kept on the task: `created_at` (on add), `first_ready_at` (the first ready; `ready_at` is the latest), `needs_since` and
  `needs_kind` (when it entered Needs you, and what for; cleared when it leaves, by the scheduler's news pass), `answered_at`
  (see [The panel](#the-panel)). The list file also carries `slots`.

## Answering from the command line

An Assistant uses these **only on the person's explicit answer** in its chat
(`templates/assistant.md`); a task's own agent is refused by `answer`.

```sh
herdr-task show HAT-4                                # lists its open waits: what each asks and its options
herdr-task answer HAT-4 --option "Second endpoint"   # a question (again for "pick any"; one per question, in order)
herdr-task answer HAT-4 --other "a third one"        # own words (a card with one question)
herdr-task answer HAT-4 --answers '["Red", "L"]'     # every question, in order, or {"question text": "answer"}
herdr-task answer HAT-4 --ask <id> --allow           # a permission or a plan: --allow always names its card
herdr-task answer HAT-4 --deny "why"                 # deny it, or send a plan back
herdr-task answer HAT-4 --dismiss | --chat-about     # close without an answer / talk it over first
herdr-task answer HAT-4 --ask <id> …                 # which card, when it has several
herdr-task reply HAT-4 "Use the second endpoint"     # words to its live worker (--persons-words: see below)
```

- **The person's word, relayed:** a `reply --persons-words` from the task's space's Assistant reaches the worker as
  `<herdr-answer task="HAT-4" from="person" via="assistant" id="…">` and is kept on the task (the last 5); `show` lists
  it under "relayed answers", and the worker's template takes it as the person's own message only when that id and those
  words are there. The flag is the Assistant's statement that the words are the person's: an answer it picks itself
  goes without it. Anyone else's `reply`, any plain `hc send`, and a `reply` to a task on another machine
  (`--on`: no terminal is known there) go unmarked. The mark rests on the caller's terminal labels: it keeps an agent
  from being talked into something by another session, not from one that sets out to fake its terminal. The worker takes
  each id once, so a copy sent again is no answer. A session that isn't on a task gets your word another way, looked up in the
  chat you wrote it in: [your own yes, passed on](messages.md#your-own-yes-passed-on). A card answered with `answer` needs no
  mark: it reaches the agent as its own question tool's result. Whose words count as yours, for every session:
  [how sessions talk](messages.md#what-an-order-is-worth).

- The answer's JSON is what the chat's card writes (`core/asks.js`, ported in `herdr_task/answers.py`; a test compares them byte for
  byte), written as `end/<id>` then `ans/<id>.json` in `data/chat-asks`, on the terminal's own machine. The card's quiet line reads
  "Answered by the Assistant, on the person's word" (Allowed, Denied, Approved, Dismissed... likewise).
- Each prints one line, and exits 1 with the reason when the card is gone or already answered, the option isn't one of its own, or (`reply`)
  no worker is live or it waits on a card or a dialog (typed words would answer it).
- `--allow` needs `--ask <id>`, so a card that opened after the person said yes is never allowed by it. In `--answers`, words that are
  none of the options go as own words, and the line says "(own words)".
- Another machine's cards that can't be read are reported as unreadable (the wait has `unread`), never as "no card".
- A permission too long to show in full can't be allowed from here, as on the web.
- A question no card holds (`card: false`: a trust dialog, Codex's own question picker, a card past its hook) is answered in the terminal
  or its chat, not here.

## A worker asks: `herdr-task ask`

A task's worker asks with its own verb, never `hc send` to its Assistant:

```sh
herdr-task ask "Keep the old endpoint?" --suggest "Yes, one release more"    # to the person (the default)
herdr-task ask "Which branch do I merge into?" --to assistant                  # to the space's Assistant
herdr-task ask "One Major left, small." --want review-more --suggest "…"      # it used its review rounds
```

- The question is stored on the task: it needs you as `question`, or as `review` with `--want review-more`.
- `--to assistant` sends the Assistant `<herdr-ask task="SF-56" want="review-more">…</herdr-ask>`. For 10 minutes the row says
  "asked the Assistant" and is not in Waits on you; unanswered, it goes there. Except `--want review-more`: only the
  person can say yes to a round, so it is in Waits on you at once, with its One more round button.
- A reply (the card, the chip, the terminal, the Assistant's `hc send`) or `review-more` clears the question. While the worker is
  at work on a turn that began after it asked (hc's `status_ms`), the question is not in Waits on you; if that turn ends with no
  reply (a background job woke it), it is back.
- A task accepted and being merged by its worker reads "Merging"; once the worker is at rest with a question it asked
  since, it is in Waits on you as `reply`. Turns that only talk, as when it turns down another session's message,
  leave it there; the person's words (typed or relayed) or the worker doing work again take it away.
- A review card's answer adds the round itself: "One more round", a yes typed into the box or the suggested chip
  ("Yes, one more") run `herdr-task review-more` (the window, the web, the phone, `herdr-task reply`), which tells the
  worker. Any other words go to the worker as typed, with a line that `ready` still refuses an unreviewed final commit
  (the card says so too); only a round lets it finish.
- The same **One more round** is on the worker's question in its Assistant's chat: it adds the round itself,
  through the card's own path (the window: `lib/review-round.js`; the web and the phone: the service's `review-more`), and
  the line turns calm. On a question without `--want review-more` that button only sends the suggested answer as words.
- Where the task list is read-only (Claude Code's sandbox), `ask` and `status` leave `.herdr/ask.json` in the worktree; the
  scheduler reads it within seconds and deletes it. `.herdr/` is in the worktree's `info/exclude`.

## A turn that was cut off

A turn that its provider cut off (overloaded, rate limited, a dropped connection) is no question for you: the scheduler
tells the agent to carry on after 1, 2, 4 and 8 minutes, for a task's workers and for Assistants. A fifth cut, or an
error that waiting can't fix (signed out, out of allowance), needs you.

A turn cut off by **the computer going to sleep** is carried on a minute after it wakes, however long it slept. It says
so ("The computer went to sleep"), and it uses up none of those tries. Waits count only while the computer is awake, and
so do the 30 minutes before a quiet task counts as stalled.

Nothing is typed while you are writing to that agent: it goes once you have sent or cleared your words. The grey hint in
an empty prompt is not your words.

## Who decides a permission in Codex

Codex asks before a command leaves its sandbox: a package install, a browser, anything that needs the network or writes outside
the folder. Who answers is Codex's own setting; you change it with `/permissions` in Codex, and Skepr only reads it:

| In Codex's `/permissions` | Who decides | What you see |
|---|---|---|
| Ask for approval | you | a card for each request, which waits for you |
| Approve for me | Codex's own reviewer, a second model | nothing: no card, no count, no sound. A refused command goes back to the agent with the reason, and it looks for another way |
| Full Access | nobody: nothing is asked | nothing |

**To have fewer questions**, pick *Approve for me*. Skepr never turns it on for you, and while it is on it allows nothing itself: it
steps aside, and Codex's reviewer says yes or no.

- A switch counts from the agent's next turn, in Codex and in Skepr. Switched off in the middle of a turn, you get cards at
  once; one you leave unanswered still goes to Codex's reviewer until that turn ends.
- **You still get a card** when Skepr can't tell who decides, and for a tool of an app connected to Codex, which can have a reviewer of
  its own. You then answer first; send the card back to the terminal and Codex goes on with its own rules.
- Codex doesn't come back to you after its reviewer's no, or when the reviewer took too long; to let a refused command through once,
  type `/approve` in Codex. One case asks you all the same: a company's managed rule that wants a person for a command. Codex asks
  that in its terminal, so it is a wait without a card (**Answer in the terminal**).
- **Still yours with *Approve for me* on**: questions, plans, folder trust, and a card for a command that
  - accepts, merges or closes a task, sets how it merges or how many review rounds it has, or merges a pull request;
  - answers or speaks for you, gives a review round, or says yes or no for the planner board;
  - uses a secret;
  - types or presses keys in another agent's terminal (`hc send`, `hc keys`), which can answer its question. `herdr-task tell` passes
    a message on without a card;
  - is any other `herdr-task`, `herdr-secret`, `herdr-artifact`, `herdr-app` or `hc` command than the everyday ones (list, show, add,
    start, status, tell, publish, run, read and the like).

  That card waits until you answer it, also while you look at the agent's terminal. Sent back to the terminal it is refused, never
  left to the reviewer; to answer there, switch to *Ask for approval*. Skepr knows these commands by their words: a guard, not a
  lock. A script can hide them, a browser can press the same buttons, and on a machine without `jq` no card can wait.
- A task's worker runs a short list of its own commands without asking anybody (its status, its proof, its browser, its commits, its own
  reviewer, and a secret you gave it, by name), as before.

Claude Code needs none of this: in its auto mode it decides first, and asks Skepr for a card only when it wants you.

For developers: Codex (0.180.0) runs its PermissionRequest hooks before its reviewer, and a hook's input doesn't name the reviewer.
`mods/chat/codex-review.py` reads it from the session's log: the `turn_context` line of the turn that asks and any
`thread_settings_applied` after it must both say `auto_review`. Any doubt is a card.

## How long a card waits

- The hook (`mods/chat/ask-hook.sh`) waits `HERDR_ASK_WAIT` seconds (8 hours by default); the hook's `timeout` in `~/.claude/settings.json` and `~/.codex/hooks.json`
  (and a task worker's own, `launch.ASK_TIMEOUT`) is 30000 s, so the script ends first and says why.
  After the first half hour it looks at the terminal every 3 seconds instead of every 0.3.
- A row whose card is gone says **"Answer in the terminal"** and opens the terminal (the window: the task's terminal view; the web: the task).
- Claude Code and Codex document no maximum for a hook's `timeout`.

## Now and next, later in Plan

Tasks shows now and next: what works, what needs you, what is ready, the queue. **To do** tasks are not committed, so they
are not there: not in the unfolded rest, the groups by status or space, a status chip, the dim line or a project's
view. A pinned one stays under Pinned. They show in Plan (the header's button counts the ones in scope), and a search still
finds them, last, under **Later · in Plan**.

Plan opens on the space you are in, as the scope menu counts it (its project, else its own line, or "No project"; with no
space or nothing of its own, All projects), and follows a space switch until you pick a scope; the menu lists that one
first, marked "· this space". The pick lasts while Plan is open. On the web, `?plan=<scope key>` opens a given scope.

A queued row another task holds has the blocked mark (a lock on the web) and "After SF-56" in the main list, as in the project view. One that waits for
a slot says how many queued tasks start before it: "Full · 2 ahead", "Full · next".

## To do, Queued, Scheduled

| State | What it means | What starts it | How it reads |
|---|---|---|---|
| To do | Not committed: nothing starts it by itself | Start: it runs now, or goes in the queue when it has to wait | `To do`, or `To do · after SF-56 (Start queues it)` |
| Queued | Committed: it waits its turn | The queue, once its `--after` tasks are accepted (Done), a slot is free and the machine has room and is not overloaded ([Settings](settings.md), Hold new tasks when a machine is busy) | `Queued · after SF-56`, or `Queued (3 tasks are running (3 at once))` |
| Scheduled | Committed to a time (`--at`, `--in`) | At that time it joins the queue | `Scheduled (Mon 9:00)` |

`herdr-task add ... --queue` adds a task and starts it at once, so one that has to wait is Queued from the start (not with
`--at` or `--in`). A `start` that has to wait says why (`SF-57 queued: after SF-56`; `--json`: `queued`, `why`). In
`list --json` each To do task has `start_waits`: what Start would wait for now, or null when it would run at once, for a
button's label. A task it comes after on another machine is judged by the last answer (from when the link was set, or the last Start), so
the label may lag; Start itself asks again.

## Priority and the queue

A task may have a priority: `urgent`, `high`, `medium`, `low`, or none (the default; a task list written before this reads as
none). Set it with `herdr-task add --priority high` or `herdr-task edit 4 --priority urgent` (`--priority ""` or `none` takes it
off); `show`, `list` and `--json` say it. An Assistant sets it only on the person's word.

In a folder's queue the higher priority starts first, and two of the same priority start in the order they joined the queue. The rest
still wins over it: a task waits for its `--after` tasks, for a free slot (the running limit), for its machine's room and for it not to be overloaded, and a
scheduled task keeps its time (it joins the queue then). A `start` with a free slot starts at once, whatever waits in the queue.

The Tasks panel and the web app show a small mark before the task's id: one to three bars for low, medium and high, a filled red
square for urgent, nothing for none. `hp portfolio --json` gives each project the highest priority of its tasks that are not done.

The set is the one a shared planner has (itsaplan's), so a link maps one to one. It is written once in herdr-task (`PRIORITIES`, store.py); the rows'
copy in `core/tasks.js` and hp's in `portfolio.py` are held to it by `test/test_task_priority.py`.
