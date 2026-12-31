# Develop

Test tips, ways to try a change and known traps: [Testing](testing.md).

```text
layouts/skepr.json       the layout (two live blocks shipped blank: tasks-thread-term, artifacts-view-body)
mods/<name>/             the 33 mods, installed as they are (names fixed: data/<mod> state follows them)
lib/                     shared modules, one source each; bin/sync-shared copies them into the mods in lib/COPIES
lib/addons.json          the add-ons: mods, blocks, keys, helpers, needs, web plugins (docs/addons.md)
lib/features.json        every feature: its Herdr side, its web side and its shared logic (test/test_repo.py checks all three)
core/                    the logic the mods and the service share (plain JS; copied into mods by bin/sync-shared)
service/                 the always-on service (Bun): the web app's API, background work, tailnet sharing (docs/web.md)
web/                     the web app (React, Vite, Tailwind): src/, plugins/, shared/
web/diagram/             the program that draws the window chat's mermaid blocks (one file, web/dist/mermaid-svg.js, put into mods/chat)
bin/skepr                the installer (install, update, uninstall, doctor); ./install.sh runs it
asr/                     the helper of dictation on this machine, built from TinyASR (docs/dictation.md)
bin/                     herdr-secret, herdr-browser, herdr-browser-view, sync-shared (installed to the app's bin/)
mods/tasks/bin/          herdr-task (entry) and its herdr_task package
mods/tasks/bin/herdr_task/planner/    the planner link (docs/planner.md): one interface, the itsaplan adapter, the pass
mods/tasks/bin/herdr_task/layout.py   where Skepr's data lives, and the move there from ~/.herdr (the one source)
core/paths.js, lib/dirs.js            the same paths for the service, the web app and the window's mods
mods/artifacts/bin/      herdr-artifact
templates/               assistant.md, worker.md, reviewer.md (herdr-core templates); a change to worker.md's Review rule or to
                         reviewer.md goes into herdr_task/templates.py too, its words before into the old ones there
mods/tasks/bin/herdr_task/help.py     the parts of those instructions that are rarely needed (`herdr-task help home|usage|mods`), and what an Assistant is told of an
                         experiment that is on
guard/herdr-app          the window guard (--guard)
keys.json                Skepr's keys, merged into the person's
mods/projects-sidebar/   the Projects add-on's mod (docs/projects/): the window sidebar (main.js, views/, git/, icons/), `hp` (bin/hp with
                         its Python in lib/hp/), the six hooks (hooks/hp-hook.sh), the prompts (prompts/) and its settings
test/                    python tests: repo rules, the installer in throwaway roots, herdr-task
test/projects/           the Projects tests (package `projects`: unit/, integration/, sidebar/ node tests, support/, tools/, fixtures/)
docs/projects/           the Projects spec, visuals (diagrams/) and sidebar contract (09, 09a, 09b, 11, sidebar-contract)
scripts/parity.py        a scratch install against this machine's live Herdr home, file by file
RECIPE.md                the herdr.dev listing (repo topic herdr-layout)
```

The [user guide](https://dsnipe.github.io/skepr/)'s site is the branch `gh-pages`: built files only, its root is the site.
A push to it publishes at once.
So it needs the maintainer's yes and a [leak check](#the-leak-check) first.

[Dictation on this machine](dictation.md): the helper, its files and how it is published.

## Rules

- Edit `lib/<file>` or `core/<file>`, never a mod's copy, then run `bin/sync-shared`; `bin/sync-shared --check` must pass.
- Changing a mod right in an installed home (`~/.config/herdr-app`): `herdr-task help mods` first, as each save there reloads
  the running app. The brief of a task in that folder, or in one around it (`~`), says so.
- An agent's prompt keeps what it needs every day. A part it rarely needs is a topic in `help.py`, and the prompt keeps one
  line saying when to run it, with the person's own words quoted ("How are my projects doing?"): in trials with a small
  model a line that only named the subject was passed over.
- A new mod: add it to an add-on in `lib/addons.json` (the tests fail otherwise), write its `mod.json` before or
  with `main.js`, and list it in `lib/COPIES` for each shared module it imports.
- Nothing personal: no absolute home paths (use `home()`, `appHome()`, `$HOME`), no machine or account names, no
  live terminal or artifact ids in the layout. `test/test_repo.py` checks.
- Version: `VERSION` in `bin/skepr`, the top of `CHANGELOG.md`, `RECIPE.md` and the README say the same.

## Licences and notices

NOTICE lists what came from others; add to it when you copy code in, and mark a changed file in its first lines.
THIRD-PARTY-NOTICES is written by `bun web/notices.ts`: run it after a change to the packages of the web app or of web/diagram (a build that
meets an unlisted one fails). It needs a `node_modules` it can write into: in a worktree without one, install, or make a real
`node_modules` folder of links, not one link to another checkout. A package packed inside another's prebuilt files needs its text in `licenses/`.

## Machines in the task store

herdr-task keeps one mark per machine it ran on in `<tasks>/.remote/`, named after it, and sidecars beside it
(`<machine>.secret`: which herdr-secret went there). Anything that lists that folder to reach the machines takes its
names through `remoteMachines` (core/paths.js): the window's inbox (lib/inbox.js) and tick (mods/tabs-tasks/tick.js),
and the service (service/host.ts, service/jobs.ts). A new sidecar goes into that rule. The inbox asks the machines at
the same time and shows each machine's rows as it answers; still one read at a time, so the next read of every
machine waits for the slowest one. Tests:
`core/paths-machines.test.js`, `service/inbox-machines.test.ts`.

## Reading a task list

A list is two files (`archive_file.py`): `<list>.json` with the open tasks and `<list>.json.archive` with the archived ones, which
is read only when something asks for it. So `s.data["tasks"]` and `read_list(p)` don't hold the archived tasks. Code that needs them uses
`s.find(id)` or `s.archived()` on an open list, `task_in(p, n)` or `read_whole(p)` for a file, and never does so in a pass that runs
every few seconds. In JavaScript `taskLists` and `panelLists` (core/tasklists.js) give every list with all its tasks.
Anything else that opens these files must know both. Tests: `test/test_task_archive_file.py`, `core/tasklists.test.js`.

## One chat open in several places

The window's chat (`mods/chat`) of one agent can be open more than once: its own tab, its task's window, another window, and more
tabs made with the props `{ terminal, copy: true }` (in the code: `this.extra`). `mods/chat/one-draft.js` holds what they share, one `Talk` per
draft (the agent's first address, `herdr.chat.origin`):

- **The draft** is shared in memory at each key and kept in `data/chat-drafts/<key>.json`. Another window shares only the file: it is
  read again when a chat comes on screen, and written with `writeTextFile`'s `expected`, so what two windows wrote is joined.
- **A held message** (and a waiting model switch) is a file, `data/chat-held/<key>/<id>.json`. Whoever makes `<id>.taken` first sends
  it, then removes both. One left taken by a window that went away returns to the draft once it is 5 minutes old and a chat looks again
  (shown, or its agent free): nobody can say whether it went, so it is never sent again by itself. Anything new that sends on its own goes through `taking()`.
- **Closing in the middle of a send**: a message already being typed into the terminal still goes, as its waits (`nap()`) no longer
  depend on the closed chat. If it fails, however late, it returns to the draft (`backToDraft()`), and so does a half-typed line lifted
  out of the terminal. If its `hc send` hasn't begun after a minute, it returns to the draft and is never sent. While the chat is open,
  a failed message is only a bubble in memory: a crash of the window loses it.
- **One copy speaks** (`speaks()`): the agent's own chat, else the first copy. It alone plays sounds and shows notices; any copy the
  person looks at counts as reading.
- **A copy is only a view**: it never sets `herdr.chat` (closing that pane ends the agent), restarts the agent behind the agent's own
  pane (`homePane()`), leaves waiting questions alone when it closes, and stays to read when the agent ends. Out of sight it rests
  (`resting()`): it starts no programs until it is drawn on screen again.

Tests: `service/chat-copies.test.ts`.

## The lead's pinned tab

The small tab at the far left of a project's spaces is a real Herdr tab with a chat copy in it (props `{ terminal, copy: true, lead: <project> }`).

- **Who leads where** is told by the left panel, the only reader of the projects' file: shared `projects-sidebar.lead-places`
  (`mods/projects-sidebar/lead-places.js`, [contract](projects/sidebar-contract.md) section 24). `lib/lead-tab.js` answers every question about it
  (`leadTabOf`, `showLeadHere`, `pinnedLead`, `onlyLeadView`): ask it, don't look for the tab yourself.
- **The tab bar keeps it** (`mods/tabs-tasks/lead-keeper.js`): `plan()` is pure and says the steps, `LeadKeeper.look()` runs them at a
  draw, one at a time, with no timer of its own but a one-off wake. It is last in Herdr's order, so Alt+1 to Alt+9 don't shift, and
  drawn first. It is known by its pane's name (`lead-tab:<project>@<machine>`), which every window sees: of two, the one with the older pane id stays.
  `<machine>` is the computer that made it. Two computers can show one space and know different projects, so a window takes away and moves
  only its own computer's, and adds none where another's stands. The chat's props say the computer too (`machine`): `terminal` is an
  address there, and on another computer it names some other session. A chat that knows neither the lead nor that address as its own
  shows a notice and no box.
- **Never the lead's own**: like any copy it doesn't take `herdr.chat`. Anything that ends the sessions of a tab or a space must skip
  the panes with `copy` in their props, as `terminalsIn` (`core/spaces.js`), `service/saved-spaces.ts` and herdr-task's `backups.py` do.
- The chat finds a new lead by itself (`followLead` in `mods/chat/main.js`), so a change of lead makes no new tab.

Tests: `service/lead-tab.test.ts`, `test/projects/sidebar/lead-places.test.js`.

## One layout, whose left panel follows an add-on

The layout's node `spaces` holds one of two blocks: `projects-sidebar` (`"view": "lists"`), as shipped, while the Projects add-on is
on, and `spaces-chat` while it is off. A layout's own `options` can't do that: they change values, not which mod a block shows.

- **Two places set it**, with the same two blocks (`test_one_layout.py` compares them): `bin/skepr` (`PANELS`, `panel_follows`) at an
  install, and `mods/tabs-tasks/left-panel.js` in the open window. It edits that one block in the layout's file, which Herdr reads
  again at once; it doesn't use `layout.set`, which would write the clicked sizes into the file. It is in the tab bar's mod since that one always
  draws. Any other content in that node is the person's own: neither touches it.
- **For the installer both blocks are Skepr's**: `layout_bytes` compares them as one, so a flip is no change of the person's.
- **What only one of the panels does must not be needed by the rest of the window.** `left-panel.js` forgets the leads that the panel with
  projects told, and the voice buttons' call starts in `voice-start.js`, not in a panel.
- **Up to SF-232 there were two layouts**, `skepr` and `skepr-projects`. `one_layout_begin`, `one_layout_keys` and `one_layout_end`
  put them together: the record's `joining` says how far that is, and `one_layout` that it is done. The old one goes last, when Herdr
  shows the new one (`show_one`). While it waits for that, the person has both, and the next run merges
  nothing (`one_layout_again`): the old one is carried again whole while Herdr shows it or when it was never carried to its end (`joining.carried`),
  else Skepr stays as it is. A change since in the one that goes is told by the copy the last run left (`joining.base`). An install from before the rename has both under its old names and goes the same way.

Tests: `test/test_one_layout.py` (every start, and a stop before each write), `service/left-panel.test.ts`.

## Working on an experiment

A feature that isn't ready goes into `main` as an [experiment](experiments.md): off, and shown nowhere, until a command turns it on. So it is
developed and tried beside the rest, without a long branch and without holding a release up.

- **Small parts into `main`, behind the mark.** Mark the add-on in the first pull request ([how](experiments.md#how-one-is-made)), then
  add to it piece by piece. Each part leaves everything as it was for whoever has it off: no word, no pixel, no background work, no changed
  template.
- **Test it both ways.** Its own tests turn it on (`"experiments": ["insights"]` in Everywhere's settings, or shared
  `addons.experiments`). `test/test_experiments.py` and `service/experiments.test.ts` hold what must be true of every one while it is off,
  and after on and off again: add the places a new one could show in.
- **Try it on your own install** with `skepr experiments on <id>`. It is the build everybody gets.
- **No changelog entry** for a change inside it; one when it becomes a normal add-on.
- **What it shares with the rest is not in it.** A change to a list, a panel or herdr-task that others use too is an ordinary change, with its
  own tests and entry.
- **A try whose worth is unknown stays out of `main`**: in its own branch, or a prototype beside the code. If it is liked, it is made anew
  as an experiment, in small parts; the try's code isn't merged.

## The look, and how an update puts it into a layout

The look has no switch: the layouts have its values as their own, and the mods draw only it.

- In `layouts/skepr.json`: sizes, `gap`, `padding`, `divider`, `background`, `border`, `focus`, `radius`, `corners` and
  the look of the tab block's `content.pane` and its header. `status` (the bottom row) is `hidden`; `work-edge` and `work-bottom`
  are the sheet's margins, and `work-sheet` is the row that holds the first. Node ids, mod names and key contexts hold people's
  state: never rename one for the look. Tests: `test/test_look.py`.
- A session's state in a word and a colour comes from `core/session-state.js` only (`sessionWord` for one session, `itemWord` for an
  inbox item, `groupWord` for several), and `lib/state-mark.js` draws it. Give it the session's own `terminals()` record: Herdr's
  `agents()`, `panes()` and tab states have no `error`, and without the record a waiting session is "Needs you". Tests:
  `core/session-state.test.js`, `service/window-look.test.ts`, `test/projects/sidebar/words-view.test.js`.
- Both left panels (`mods/projects-sidebar`, `mods/spaces-chat`) take which sessions a space has from `core/session-list.js` and
  draw a row's parts with `lib/session-row.js`: a change there is a change to both. Tests: `test/projects/sidebar/team-view.test.js`,
  `service/spaces-rows.test.ts`.
- A session's role comes from `core/roles.js` only (`roleOf`; `whoIs` adds what it is on), and `lib/who-name.js` draws the two in the
  left panel and the tabs. Who leads is in the projects' file, which only the left panel reads: it puts the leads' addresses in
  shared `projects-sidebar.leads` (`LEADS`) when they change, for the tabs and the pane headers. Without that panel nobody
  tells them, so there is no Lead (after a change of layout what it told last can stay until Herdr restarts). A role the person gave
  is the terminal's label `herdr.own-role` (`OWN`; `mods/menu-tasks/role.js` writes it, `mods/coordinator/restart.sh` carries it to
  the terminal that takes over); `builtInRole` says who can't have one. herdr-task tells a
  session the same role (`who.py`): a change of the rule goes into both and into `core/roles.cases.json`, which both test. Tests: `core/roles.test.js`, `service/window-look.test.ts`, `test/projects/sidebar/roles-view.test.js`.
- The web app draws the same words and roles from its snapshot (`web/src/who.tsx`; tests: `service/who-web.test.ts`). A phone keeps
  a look of its own.
- Round `corners` are cut only over one plain colour with nothing rounded, framed or shadowed inside; keep a mod's own
  background square there.

**An installed layout** (all in `bin/skepr`; tests: `test/test_look_carry.py`):

- One the person never changed is replaced. Herdr writes a layout anew when it saves a size, so `layout_bytes` compares what a
  layout says, not its bytes, and `SHIPPED_LAYOUTS` has the sha of every layout Skepr shipped before that comparison: a match is Skepr's own. A layout
  shipped later needs no line there.
- One the person changed gets the look once (`look_plan`, marked as done in the install record's `look`), a copy of the file first.
  `LOOK_BLOCKS` are the blocks it needs, with the block each goes into (`look_blocks` finds the place). `LOOK` lists each value with
  what Skepr shipped there before: only a value still like that is changed, any other is the person's and stays, and the update
  names it. A node is found by its id, and must be there exactly once.
- Where that isn't safe nothing of the look goes in; the update and `skepr doctor` say why (`look_notes`), and Skepr's layout is
  beside theirs as `.new`.
- A block of Skepr's that a changed layout still lacks (`layout_lacks`: neither its id nor what it shows is there) is never put
  back, since the person may have taken it out: the update names it and leaves the `.new` until they remove it. The record's
  `blocks` holds the ids shipped last, so a block they had and took out is not asked about, and `lacks` the ones asked about now. A layout that lacks nothing gets no `.new`.
- A block whose mod Skepr no longer ships gets a line in `LAYOUT_DROPS`.
- `calm_look` was the switch some versions had for this look. `switch_out` takes it out of a layout; its saved value in Herdr's
  `settings.json` is only read there, and does nothing afterwards.

## A chat's polls

A followed chat starts its programs for a reason (`core/chat-poll.js`).

- The window's chat looks for the agent (`hc get`) and its log when Herdr's facts of the terminal change (state, process,
  turn, title, keep flag), when a new log appears beside the one it follows, and otherwise every 16 s (4 s for a while
  after a change, and while there is no log yet or the terminal isn't live). It reads a log of this machine when the
  folder watch names that file or a helper's beside it, and otherwise every 4 s while the agent works, 12 s while it is
  idle. One touch every 5 s marks every open chat for the ask hook. Another machine's chat is read on every pass.
- The web app's reader has no folder watch: it reads every second while the agent works or its terminal draws, else
  every 4 s, and looks for the log as the window does (without `hc get`).

Tests: `core/chat-poll.test.js`, `service/chat-poll-window.test.ts`.

## Herdr's host tasks

Herdr (0.1.21) counts every unfinished `cx.spawn`, `cx.sleep`, timer and call of the whole window and refuses the next one of any mod at
1024 ("exceeded the per-runtime outstanding host task limit"); only a restart clears it. A closed view's go with it. A `cx.spawn(async …)`
counts until its promise settles, and it never does when Herdr stops the script (over 500 ms of clock time, which a few ms of work can take
with the display off: no catch, no finally) or when it waits for something a view closed since had begun. One every second is 1024 in
17 minutes. So what comes again and again goes through `lib/repeat.js`, never through `cx.timer.every` or a `cx.spawn` in a timer:

- `every(cx, ms, job)`: a timer that skips its turn while the last one still runs (for at most a minute).
- `go(cx, job)`: background work that a timer, a loop or a drawing starts. It holds no place itself, only its calls do.
- `within(cx, ms, wait, late)`: a time limit. `Promise.race` with a `cx.sleep` keeps the sleep counted after the answer.
- `first(cx, ms, waits, late)`: the same for whichever of several answers first.

Once it is used up, `lib/host-full.js` says it: one card for the window (shared `host.full`, drawn by `mods/toasts`
and cleared when that mod starts), the same words wherever an error is shown (`errorText`, `plainError`, `toast`), and in
a view that can't start (`guardStart(View)`, `lib/host-full-view.js`, after each mod's class; a new mod calls it too). Nothing on that way may
start a host task, and nor may a module at its top without catching the refusal (`lib/dirs.js`). Tests:
`service/host-full.test.ts`.

`cx.spawn` stays for one loop that lives as long as its view and for what a press starts. A `readTextFile` has no time limit in Herdr.

`service/host-tasks.test.ts` keeps every mod with a timer level; add a new one to its list.

### The window's memory

All mods share one engine with 256 MiB. When a mod's file changes, its open copies load the new code, but the old module, with everything
its top level holds, stays until the window restarts (Herdr begins a new engine by itself only when a mod changes or fails to load with
little left). From about 170 MiB of live memory on, the engine no longer looks for objects that refer to each other, so those stay too.
For a mod's author:

- **What a module holds at its top is held once for every version of the mod loaded since the window started**, and once per mod for a
  shared module. Keep there what a view needs, not a whole answer and not its raw text beside the parsed one: a digest tells whether it
  changed (`lib/list-all.js`).
- **Never race a promise that can stay open for hours** (`nextCommand()`, `watchFolder()`) in a loop, with `Promise.race` or a
  `then` each turn: every turn leaves its reactions on it. `within` and `first` leave one, however often they are asked.
- **In what runs again and again, leave no ring**: a closure that names itself (`const walk = (n) => n.kids.forEach(walk)` inside a draw) or
  a list of closures that hold the list. Put the function at the module's top, pass it to itself, or empty the list.
- **Only a restart gives it back**, so an install that changed mods under an open window advises one: `bin/skepr` (`advise_restart`) writes
  `data/skepr/restart.json`, and `mods/toasts` shows the card while that is newer than its engine (`lib/restart-advice.js`).
- **Out of memory** goes the way of the host tasks above, with one difference: `guardStart` throws it on when a view starts, because
  Herdr then loads every mod into a new engine. 256 KiB are kept back for saying it (`globalThis.skeprSpare`). Skepr doesn't warn before it happens: Herdr tells a mod nothing about memory, and finding
  out by allocating could itself use up the rest.

Tests: `service/window-memory.test.ts`, `service/host-full.test.ts`.

### A module outlives its view

Herdr keeps a mod's module memory while the mod's files are unchanged, and a view it lets go takes its timers and calls with it: they never
answer. Making the view anew (a layout change) then finds the module as it was left. So a module holds no "started" or "asking" flag that
only the old view would clear:

- Work done once for the window (the tab bar's inbox, web bridge and service watch): every view calls `holder(cx, name, took)`
  (`lib/repeat.js`), starts its own timers, and does the work only while it is the holder. Another view takes over 5 s after the holder's
  last turn.
- A question asked once: keep when it was asked, and ask again after a time (`lib/dirs.js`, `Once`).

Tests: `service/view-anew.test.ts`.

## One read of all tasks

In the window, the chats' news lines, the inbox's waiting list and Plan's "what a Start would wait for" read
`herdr-task list --all --json` through `lib/list-all.js` (`readAll(machine)`): one read per machine at most every
7.5 s; callers that ask while one runs get that one. (The new-task form, `mods/task-new`, reads it once on its own
when it opens.)

- herdr-app runs a module once per source file, so the copies of one mod share its memory and two mods don't. They meet
  in `<app home>/data/list-all/` (`here.json`, `m-<machine>.json`: the last read with its start and end, mode 0600)
  behind a lock per machine, held by the reader's `python3` script.
- A chat asks every 500 ms and is answered from memory until the read is 7.5 s old, so a change shows within about 8 s plus the read itself, as before.
  `readAll(machine, { after: Date.now() })` after an action never takes a read that started before it.
- A failed read keeps the last good list and is not tried again for 7.5 s after it failed; each machine has its own lock and files.
- A new window reader of the lists' statuses calls `readAll`, never `list --all` itself. The Tasks and Jump panels read
  the raw files instead (`core/tasklists.js`), which have no computed `status`, `why` or `live`.
- A task comes without the fields no window reader needs (`LIST_DROP`: brief, reviews, usage, logs), which were most of the
  text. A reader that comes to need one takes it out of that list.
- Tests: `service/list-all.test.ts`, `service/window-memory.test.ts`.

## Quiet and the turn summary

- `herdr_task/activity.py` reads a running task's session log each tick (no screen reading). No tool call or result for
  3 minutes awake: the task keeps `quiet: {since, slept}`, and its Working row says "Quiet 3 m" (core `quietMins`).
  The clock is sleep-aware: wall time that the awake clock (macOS CLOCK_UPTIME_RAW, stopped in sleep; not `time.monotonic()`, which counts from the process's start on some Pythons) did not see is `slept` and is taken off.
  Every tick is a process of its own, so the wall and monotonic marks and each task's slept time are kept in
  `.activity.state` beside the task lists. It sees only the sleep of the machine that runs herdr-task. A Ready or Done
  task is read again only when its agent's log (its mtime and size, kept in `.activity.state`) changed since it was last read (the turn ends after `ready`).
- A turn's end line (Claude Code's `turn_duration`, Codex's `task_complete`) makes the task keep
  `turn: {at, ms, tools, errors}`; a task not at work says it in its header: "4 m 10 s, 12 tools, 1 error"
  (core `turnWords`; window: mods/chat/panel.js, web: the task header), not while the task still runs (its agent may be
  asking something). Choices: a tool call still waiting for its result (a long test run) counts as quiet, and a turn
  longer than the 4 MB log tail counts the tools and errors of the part it can read. Tests: `test/test_activity.py`, `core/quiet.test.js`.

## Time limits

Nothing herdr-task runs waits for ever. `base.run()` (and so `hc_json()`, `git()`, `gh()`) gives every program a limit,
kills it with everything it started when the limit passes, and raises `TimedOut`:

| Command | Limit |
| --- | --- |
| a local `hc` call (ls, get, label, send, read, keys, kill, status, machine ls) | 20 s, then the core is asked whether it is there (5 s; for `vm/t3` that machine's too) |
| `hc run`, `hc file write` | 120 s |
| `hc exec` with `--timeout N` | N + 30 s; without one: none (what runs there has its own limits) |
| `hc wait`, `hc attach`, `hc machine login`, herdr-task itself | none |
| `git` push, fetch, pull, clone, ls-remote, merge, rebase, worktree, checkout, commit, reset, clean, cherry-pick | 10 min (network, hooks) |
| `gh pr` / `issue` merge, create, edit, comment | 120 s |
| everything else (`git`, `gh`, `herdr-app`, `ps`, `lsof`) | 30 s |

**A limit says only that no answer came.** A frozen core carries out every send, run, label and kill it was given once it
wakes, though their `hc` was killed long ago; a core that is well holds a send behind a person's unfinished draft for a
minute and more, and drops it when its `hc` is killed. A tick can also be killed (its own 2 minutes) at any point. So
nothing here may be recorded only after the fact. There are two places for it, and new code goes through them:

- **What is typed: `sent.send()`** (`news_send`, `plain_send` and `send_or_hold` use it; never `run(["hc", "send", …])`).
  A send without an answer is kept as a note (`.unsure.json` in the store) with the labels that belong to it, and counts as
  said. The next round (`sent.settle()`) writes those labels, or holds the words again when they were never typed: the
  core was restarted since, or a draft was in the way when it woke. The agent itself says which (`arrived()`: its session
  log back to the moment of the send; its screen). A look that can't say (a log not read back that far, a screen minutes
  later) is not "not there": a restarted core or a draft that was seen in the way decides then. A send held
  behind a draft raises `NotTaken` or says False: nothing was typed. The note of a send stays until its sender has saved
  that it went, so what a killed one had typed is not typed again by the next. A pass that sends saves at once and then calls
  `sent.done(<address>)`: a note left longer would swallow the same words said again on purpose (a second "carry on").
  Several processes may settle one note at once (the tick, the scheduler, any command that sends) and a look takes seconds,
  so what a look found is written only while the note is as it was (`_put(…, was=…)`), and a line is held again under the
  lock of the held lines and its note's id (`_hold()`).
- **A line for an agent on another machine (`vm/t3`) is handed over: `far.py`.** `sent.send()` takes it there, so callers
  do nothing special (`tell-assistant` by way of a third machine calls `far.hand()` itself). It is written down with an id
  (the same `.unsure.json`, state `out`), then given to that machine's own herdr-task (`herdr-task _take <json>` through
  `hc exec`), which types it by the rules above. No answer, or `waiting` with its reason: every round (`hand_on()`, after the
  held lines) gives it again, same id, the lines for one agent in their order. A machine that took the whole 40 s, or is too
  old, rests 1 minute, later up to 5. Only `typed` ends it. Nothing here reads that agent's log or screen, and a direct
  `hc send vm/…` fails the tests.
  - There, `$HERDR_TASK_STORE/.taken/<id>` is both the id's lock and its journal: `typing` is on disk before `hc` is asked,
    `typed` after. A typed id is never typed again. One left at `typing` is settled first by that machine's own core, log and
    screen. Ids are kept 7 days after they were last handed over; a sender gives up after 6 hours.
  - The answer to a command is "held" with the reason (`news.held_words()`). A line that waited and then can't go (6 hours,
    its agent ended), or may be missing, stays as a note in state `lost` for 7 days from then, and `herdr-task undelivered`
    (`--json`) lists it: who, when, why and the full text. Telling somebody never drops it: the agent that sent it gets
    `<herdr-news event="undelivered">`; the person, when a pass or a window sent it or that agent has ended, an alert that is
    only a count and names the command (a push shows 80 letters, `WATCH_BODY`), again once a day until somebody ran it. Only
    age drops a `lost` note, and age never drops one still handed over. The file is readable by its owner alone.
  - An agent's message comes there as `<hc from="<machine>/<terminal>">`, as over the link; news and tell-assistant come bare.
  - **Versions.** A herdr-task there that doesn't know `_take` gets this one's copy, as `--on` gives it, and then the line. Where
    no copy may go (a machine with its own install, copies on hold, a machine behind another) the line waits and says "too
    old … update it there".
- **What is started: `launch()`, inside `attempt()`.** The start is on the task (`starting`, with what it changed) before
  `hc run`, and the terminal carries its id (label `herdr.start`). `settle_start()` asks `hc` for that label before anything
  else is done with the task: found, the agent is the task's; not found, the task is as it was and may start. A start
  that fails puts back everything its command changed of the task (`attempt()`; a command that changes it earlier hands
  over the copy, `as_found()`); a queued one leaves the queue and the task says why. The terminal it takes over from (a
  backup, a resume) is on the task as `ending` until it is gone.
- **A worktree being made** is `making`: one cut short is cleared away and made again, three times, then the task says so.
  Files someone put there (an ignored one such as `.env` too; not a wholly ignored folder a hook installed) are moved aside (`<worktree>.unfinished`) and a branch with commits is kept. `setup_due` says
  that "Before the agent starts" is still to run there; it goes once an agent started after it.

`unfinished_pass()` settles all of it first in every tick and scheduler round.

- **A timeout is never "no terminals".** `TimedOut` goes up through every caller: a command ends with the reason; a tick
  skips what didn't answer and goes on. A finished task whose agents can't be asked keeps its worktree. `gh` timing out
  reads as GitHub unreachable, never as "no pull request". A new caller must not turn `TimedOut` into an empty answer.
- **A machine whose link is down says nothing of its terminals.** `hc` answers that at once with exit code 5, not with a
  timeout (3 is "no such terminal", 4 "no such machine"), and `hc ls` leaves that machine's terminals out. Ask about one
  terminal with `base.terminal()`, which raises `Unreachable` (a `TimedOut`) then; `hc_json("get", …)` gives None for both.
  Lines for an agent there wait until that machine answers (`far.py`).
- **One hang never stops the rest.** A list (in the tick and the scheduler), a task's repository (a slow `git status`),
  a space (its news) that doesn't answer is skipped until the next round. A busy list is skipped by every pass the
  same way. The tick still exits 1 when `hc` itself hung, so the health answer says it is overdue.
- **An automation's run** and what it heard are on disk in one file (`heard` in the list, until `.seen.json` has it), its
  task queued, before that task starts.
- Once a local `hc` call (or `gh`) has not answered, the next ones in that process fail at once for 60 s (`NotAsked`: it
  wasn't even tried), so a tick ends after one wait, not one per task.
- **A held task list:** a change waits 25 s, then fails with "is busy"; a read never waits. A tick skips a busy list.
  What nobody would run again (after-accept, setup-failed, `_track`, merge-run, a reply that went) and taking the list back
  after slow work (`Store.released()`) wait 10 min. A change that waited for the lock gives `hc` only what is left of 28 s.
  A start still holds the list through `git worktree add` and its fetch: with a slow hook or remote, other changes to
  that list fail after 25 s with "is busy" and are run again.
- **The tick itself** (`service/jobs.ts`, `mods/tabs-tasks/tick.js`): 2 minutes, then killed; the next round runs. A queued
  start whose `git worktree add` runs a checkout hook for over 2 minutes is killed with the tick (the scheduler's own
  round has no such limit): start such a task with `herdr-task start`, or make the hook quicker. A browser that doesn't
  close in 30 s is left alone for 10 minutes, and one other machine that doesn't answer ends that tick's asking. The
  service's `/api/health` gives `tick: {last, overdue}` (overdue: none finished for 3 min); `skepr web status` and
  `doctor` show it. The service does not restart itself.
- Not covered: a process killed in the instant between `hc`'s answer to a send and its note types that line once more, for
  an agent on this machine. For one on another machine two instants are left, both only when neither that agent's log nor its
  screen can say: its herdr-task killed between the note and `hc`'s answer (the line counts as typed, and the sender hears that it may
  not have arrived), and its core frozen with the line and then restarted (it is typed again).
- Tests: `test/test_hang_points.py` runs each scenario once healthy, then once more for every outside call and every way
  that call can fail (frozen, restarted, behind a draft, killed before or after, refused, a busy list, a half-made
  worktree), and compares
  how it ends. No healthy pass may leave a note of what it sent, and every
  pass that sends has a scenario; `HANG_POINTS=1` stops at all of them (9 minutes) and prints how many. A new pass or command that types or starts
  something gets a scenario there. A line for another machine (`OtherMachine`) runs that machine's herdr-task for real, on a
  store and core of its own: it is stopped at every call on both sides, and the link breaks, goes down or never answers.
  `test/test_handed_over.py` has the rest of `far.py`. `test/test_time_limits.py` (`HERDR_TASK_HC_LIMIT`, `HERDR_TASK_LOCK_WAIT` shorten the
  waits), `service/jobs-tick.test.ts`.

## Agents after a restart

herdr-core opens a kept terminal again after a reboot, but only a program that announced how (OSC 7577) runs there
again. Codex does; Claude Code doesn't and leaves a plain shell. So each tick (`revive.py`) keeps on the terminal
(label `herdr.resume`) how to start its agent again, and types that into the new shell.

- `revive.py`: Assistants and tasks' agents. `comeback.py`: a project's lead that is a session of the person's, and any Claude Code
  they opened in a kept terminal (`"own": true` in the record). A Codex is herdr-core's: an own one is never touched,
  an Assistant's or a task's only when it isn't back after `CORE_MS`.
- Most own sessions were typed into a shell, so the terminal's process says nothing about how they ended. Its Claude Code
  gone while the shell stays, for `GONE_MS`: the person quit it, and the record is closed (`ended`, `why`) for good.
- Nothing is typed until the new shell shows a prompt with nothing after it (`prompt_word()`), and never in a shell already
  typed in (`used()`; what herdr-core's `restore_screen` puts back above its divider doesn't count). Anything else on the
  screen (a slow start-up's words, a question, a prompt of a kind it doesn't know) only waits, for `PROMPT_MS` at most: just after a reboot it says nothing about the person.
- A lead's record says so (`"lead": true`): with `projects.json` damaged at the reboot, nothing is decided for good about it.
- `AT_ONCE` agents are on their way up at a time: Assistants, leads, tasks' agents, the person's own.
- `projects.py` reads the Projects add-on's files: where each project's lead was picked, and whether the leads' news loop still beats (`loop_pass`, NEWS-37).
- `leads.py` says which session that is: the label `herdr.lead=<project>` on its terminal and an entry in `.leads.json` of the
  task store ([PJ-46](projects/09-spec.md)). Only it writes them, from the records the tick already read (it asks `hc` again only when
  the entry names a terminal that isn't among them); hp, the sidebar and the service read. `restart.sh` takes the label to the
  terminal that takes over, with `herdr.lead.from=<the old one>`. Tests: `test/test_leads.py`.
- In steady state the pass starts no program per own session. Tests: `test/test_comeback.py`; the rest is `Revive` in
  `test/test_herdr_task.py`. A rehearsal of a real reboot: `hc server stop` and `start` in a throwaway `HC_SESSION` with a `HOME`
  of its own and a stand-in `claude`, never the live session.

## Usage limits and the pause

- The plan numbers come from what each CLI already left on its machine, never from its sign-in (no Keychain, no
  credentials file, no request of our own). Claude Code hands `rate_limits` to its status
  line: a Claude task worker starts with `herdr-task _statusline --then <the person's own command>` as its status line
  (`launch.own_argv`; their settings.json is not changed), which keeps them in `~/.cache/skepr/claude-limits.json`.
  Assistants, chats and agent tabs Skepr starts feed it too: their command carries `_statusline --own` in
  `--settings` (`core/agents.js METER_LINE`, `cleanCommand`, `mods/coordinator/restart.sh`), which runs the person's own
  status line.
  Codex writes its own into `$CODEX_HOME/sessions`. So the numbers are as old as the last turn there, and a Claude
  session Skepr didn't start (a terminal, the desktop app) doesn't move them. Each window keeps when its number was last true
  (the same number again counts only from a session with a new API answer). How old it may be before the pill says so is
  below; a read that failed or a refilled period shows no number.
- Shown in Plan usage (a machine's details). In a chat's box, one pill and its popup (`core/machines.js planMeter` says
  what both show; `planPart` and `mods/chat-models/plan-popup.js`, `PlanPill`). The pill: a ring and the limit closest to
  its end, 5h or 7d, its percent only from 80; before that "Used up until …" (7d, then 5h) and "Tasks paused until …"
  (at the read's `pause_at`, which is `machine.PAUSE_AT`), both until the refill however old the number is. A number over
  15 minutes old gets a clock, over a day the pill says only "Plan"; a failed read hides it. The popup has both limits
  with a bar, when each refills, a sentence on what follows and "Machine details".
- In a chat's box, a ring for how full the agent's context window is (`core/agents.js contextFill`; `ringPart`,
  `ContextRing`). Claude's log never says the window's size: it counts as 1M, except older model ids without `[1m]` (200k).
- At 90% of the 5-hour window (`machine.PAUSE_AT`) new tasks on that CLI wait in the queue, and the tick asks its
  working task agents to finish their step, commit and end their turn (`herdr_task/pause.py`). The task keeps
  `limit_pause` and reads "Paused for the usage limit until 14:20"; a minute after the reset the agent is told to go on.
  The weekly window never pauses anything. A working Codex takes messages only between turns, so it hears it late.
- Tests: `test/test_usage_limits.py`, `core/tasks-pause.test.js`, `core/machines.test.js`.

## Where data lives

- Skepr's data is in its own folders ([Install](install.md), Where your data lives). Never write a `~/.herdr/...`
  path in new code: Python reads `layout.Where().path(kind)` (herdr-task: `base.WHERE`), the service `where()` from
  `service/paths.ts`, a mod `dirs()` from `lib/dirs.js`, a one-file helper (herdr-secret, herdr-artifact) its SHEP
  block (`bin/sync-shared` writes it from `layout.py`). A script run on another machine starts with `SH` (core/paths.js
  or layout.py) and uses `$SHEP_TASKS`, `$SHEP_SETTINGS`, ...: right on a machine moved or not yet.
- A new kind of data: add it to `KINDS` in `layout.py` and `core/paths.js` (test/test_layout.py checks they agree),
  then `bin/sync-shared`.
- Tests never touch the real folders: herdr-task moves nothing when `HERDR_TASK_STORE`, `HERDR_TASK_SETTINGS` or
  `SKEPR_NO_MIGRATE` is set; `test/test_layout.py` builds throwaway homes (`layout.migrate(home=..., env={})`).
  `skepr --root <scratch>` ignores `SKEPR_HOME` and `XDG_*`.

## herdr-task's bytecode

- The entry (`mods/tasks/bin/herdr-task`) keeps `herdr_task`'s compiled modules in `bytecode/herdr-task` under
  Skepr's cache folder (macOS: `~/Library/Caches/skepr`), never in the mod folder. The folder rule is a copy of
  `layout.roots`, kept equal by `test/test_herdr_task_bytecode.py`. Unlike `bin/hp`, `sys.pycache_prefix` is set only
  while one of those modules loads: the standard library keeps its own caches, so a cache that can't be written (an
  agent's sandbox, a full disk) costs only what herdr-task cost before.
- An entry is current by the source's size, modification and change time and file number (not Python's size and second
  alone), so an update that keeps modification times still runs the new code. Each copy (installed, a branch's) has its
  own entries by path. Entries of removed copies stay until the folder is deleted, which is always safe.
- With `PYTHONPYCACHEPREFIX` set (the test runner) herdr-task leaves bytecode to Python as before: it reads that folder
  and writes nothing. `PYTHONDONTWRITEBYTECODE` is honoured. The copy `--on` sends to another machine is one zipapp and
  compiles from memory every run (a machine installed from source caches like this one).
- `herdr-task _statusline` (`herdr_task/statusline.py`) runs before the command line is imported; keep it and
  `machine.py`'s top imports light. `urllib` is imported only where a request is made.

## Prototypes

`docs/prototypes/<subject>/` holds the drawing a change is built from ([the list](prototypes/README.md)):

- Only the last **accepted** prototype of a subject. A newer accepted one replaces the files in the same place; drafts and
  directions that were not chosen stay out.
- Sources only (`.figcraft`), never exports: an HTML export is many megabytes and would stay in the history for ever.
- The folder's README says what it shows, when it was accepted and how to open it, with a few small pictures.
- The repository is public: invented names only. The leak check reads the text inside a `.figcraft`, not its thumbnail:
  look at that yourself.

## Keys

`keys.json` holds what every system gets; its sections `macos` and `linux` hold one system's own, laid over that by `our_keys`
(Herdr's file never gets those two names). A key removed or moved there is taken out of people's files by `drop_moved_keys`.

`merge_keys` in `bin/skepr` puts `keys.json` into the person's (`our_keys` is where its keys are read; [what the person
sees](install.md#your-keys)). Herdr writes its defaults into the same file as the person's keys and doesn't mark them, so
`herdr_defaults` reads them out of the app's program: it embeds the whole default `keys.json` of this system, and those of
earlier releases. `$SKEPR_HERDR_APP` names another program to read (the tests give a made-up one, `test/test_keys.py`;
`test/home_guard.py` points every other test at none). The record's `kept_keys` holds what stays the person's.

## Changelog

A change a user notices adds one small file, `changes/<task id>.md`, in the same branch: one file a change, so tasks
running side by side never conflict. The first line is the kind, then one to three plain sentences for a user: what they
can do now, or what no longer goes wrong. No file names, internals or task talk.

```
fix
A program that hangs no longer stops the task queue.
```

| Kind | For |
|---|---|
| `feature` | something new, and a behaviour that changed or was removed |
| `faster` | an optimisation |
| `fix` | a bug that reached an installed version |

Only these go in. Not publishing work (rename, licences, cleaning personal data, CI, README, the public AGENTS.md, push
checks), tests, refactoring, inner docs, a change inside an [experiment](experiments.md) that is off by default, or a bug that never
reached an installed version: the done summary then says
"no changelog entry: why". A rename is told in the release's intro, not as an entry.

A release may have a summary of its own in `changes/first-release.md`, as the first one did (first line `summary`, an intro,
then `###` areas with `-` items). Its `Speed` and `Fixes` areas also take the pending `faster` and `fix` entries.

```bash
python3 test/tools/changelog.py                  # check the files and show them as they will look
python3 test/tools/changelog.py release 1.2.3    # fold them into CHANGELOG.md under that version, and remove them
```

The release command changes only `CHANGELOG.md` and `changes/`: it never bumps a version, commits or tags.

## Releases

Only with the maintainer's yes. Every running Skepr on channel `releases` shows a card within a day or so of the tag, with the first
lines of that version's `CHANGELOG.md` section as plain text. Users on channel `releases` ([Upgrading](upgrading.md#releases-or-main)) get a tag `vX.Y.Z` on GitHub the moment
it is pushed, so the tag comes last. `follow` and `releases` in `bin/skepr` decide, `test/test_channels.py` tests them:

- the newest is the highest number, not the latest date;
- a tag counts only when it is exactly `vX.Y.Z` **and** `VERSION` in its `bin/skepr` says `X.Y.Z`. A pre-release (`v1.2.0-rc1`), a forgotten
  version bump and another product's tag move nobody;
- a GitHub release page is for people: Skepr reads tags only;
- a tag deleted on GitHub stops being offered. Who has that version keeps it until a higher number comes. Never move a tag: make the next number.

**From `main`:**

1. In a pull request: the version in `bin/skepr`, `package.json`, `RECIPE.md`, the README and `docs/install.md` (`test/test_install.py` and `test/test_repo.py` name it too), and
   `python3 test/tools/changelog.py release X.Y.Z`.
2. After the merge, wait for the Check run of that commit on `main` to be green, macOS included.
3. Tag that commit and push only the tag:

   ```bash
   git fetch origin
   git tag -a vX.Y.Z -m "Skepr X.Y.Z" <the merge's commit>
   git push origin vX.Y.Z
   ```
4. In a scratch folder: a fresh clone, `./install.sh --root <scratch>` says it goes to that release.

### The card that says a release is out

`bin/skepr release check --if-due` (run by `service/release.ts`) asks with the update's own steps (`ask_origin`,
`next_release`), and writes `release.json` beside the service; the card (`core/release.js`) only reads it. A scratch root
asks nobody unless `SKEPR_CHECK_UPDATES=1`, and the service under test unless `SKEPR_RELEASE_CHECK=1`.

**An update started from the card must outlive the service it restarts**, so it is never the service's child. `skepr release
update` starts `skepr release run` as a job of its own and returns:

- macOS: a one-shot launchd job `dev.skepr.update` (`update.plist` beside the service, not in `LaunchAgents`, so it never
  starts again at login). `launchctl bootout` of the service doesn't touch another job.
- Linux: `systemd-run --user --collect --unit=skepr-update`. A plain child, even in a new session, stays in the service's
  cgroup and is killed with it. Where `systemd-run` fails inside a unit, no update starts and the card says why.
- A scratch root, or no systemd: a process in a session of its own. `SKEPR_UPDATE_LAUNCH` (`detached`, `launchd`,
  `systemd`) picks one.

The job's PATH is the service unit's plus the usual places: a window opened from the Dock hands on only the system's folders.
The job holds `update.lock`, runs `skepr update --yes` and then `skepr doctor` (an update ends with 0 even when it says `NOT DONE`), and writes its step and a beat every 5 s to `update.json`, the log to
`update.log`. The new service and the window read the same file, so the card goes on across the restart; a beat older than a
minute reads as stopped half way.

### A fix for a release, without main's newer work

Example: `1.2.0` is out, `main` has unfinished work, and `1.2.0` needs a fix.

1. Fix it on `main` first, as always (or right after, when `main` no longer has that code). `1.3.0` comes from `main`: a fix that is only on
   the release's branch would be lost with it.
2. Make the release's branch from its tag, once per `X.Y`, and a branch for the fix from that:

   ```bash
   git fetch origin tag v1.2.0
   git push origin 'v1.2.0^{commit}:refs/heads/release/1.2'
   git fetch origin release/1.2
   git switch -c fix/short-name origin/release/1.2
   git cherry-pick -x <the fix's commit on main>
   ```
3. On the same branch the version `1.2.1` and its changelog, as in step 1 above. `changes/` there holds only the fix's own file.
4. Open the pull request into the release's branch: `gh pr create --base release/1.2`. Merge when `check` is green.
5. Wait for the run of the merged commit on `release/1.2` (Linux and macOS), then tag **that** commit `v1.2.1` and push the tag.
6. Bring the `1.2.1` part of `CHANGELOG.md` to `main` in a pull request, and remove the fix's file from `changes/` there.

**What the Check workflow does for this.** `check.yml` starts by itself for `main` and `release/**`, on a pull request into them and on
a push to them. So step 4's pull request runs the Linux jobs and skips macOS, the push after the merge runs macOS too, and `check` expects
just that. Making the release's branch (step 2) is a push as well, so it starts a run of its own.

- GitHub reads the workflow from the branch itself: a release's branch has these lines only when `main` had them at its tag. A branch from an
  older tag gets them as its first commit. `test/test_ci.py` holds them.
- Still the maintainer's step, on GitHub: rulesets for `release/**` like `main` (a pull request, the check `check`, no force push, no
  deletion), and one for tags `v*`: only the maintainer makes them, nobody moves or deletes them.

### Version numbers

Nothing in Skepr takes a higher number of its own version for newer, except the releases channel, and that compares release tags with the
installed *release*. Elsewhere a version is shown, or compared for being the same (Serve from sends an install again when version or build differ;
the tools sync goes by content). `version_tuple` in `bin/skepr` otherwise compares only Herdr's and herdr-core's numbers. An install that is no release (3.1.46 from a
commit) moves to a release that contains its commit, whatever the number. So the first release may be lower than 3.1.46. What stays higher
for good is a number once released: a later release must be above every earlier one. Never push the upstream project's tags.

## Checks

Quick, fine on any machine (seconds):

```bash
bin/sync-shared --check
# the fork's Python tests (every test/test_*.py, in parallel; see "The fork's suite" below)
python3 test/tools/run_fork.py
find mods lib core -name '*.js' -print0 | xargs -0 -P 6 -n 1 sh -c 'node --input-type=module --check < "$0" || { echo "node --check failed: $0"; exit 1; }'
python3 test/tools/run_bun.py service core web && bunx tsc --noEmit -p . && (cd web && bunx vite build)   # the service and the web app
```

`run_bun.py` runs `bun test --parallel=4`. A failed run is run once more and that result
counts; it says which happened, and the 1-minute load at the start and at the end.

- The time limit of one test is 5 s on a calm machine and grows with the load per core (the larger of the 1- and 5-minute
  load), at most 60 s. A hung test still fails.
- The second run takes only the files that failed, each in its own process. bun's JUnit report names them; it leaves out a
  file that could not be imported, so a test file found here and missing there runs again too. Everything runs again (one
  file at a time) when that can't be trusted: no report, another number of files than bun ran, an error outside any test
  that no left-out file accounts for, or more failures in bun's count than the report and those files hold.

### Tests on a loaded machine

A check must say whether the code is broken, not whether the Mac is busy, so no test judges by milliseconds of wall-clock
time.

- A speed guard counts the work: fields read, calls made, renders, runs (`service/tasks-panel-perf.test.ts`,
  `tasks-render`, `tasks-archived`). Where counting can't say it, processor time (`time.process_time`, Python) with a wide
  margin over today's figure. Show that the slow way, put back in a copy, fails it.
- "It didn't wait" is shown by a fact, not a duration: the slow thing has not finished yet (a gate file or event the test
  opens afterwards), no call was made, no waiting lock was taken. The hang outlasts the test's own limit.
- A wait that ends early on success stretches with the load: `patience` (times a loop's count or a product's test limit) and
  `testLimit(ms)` (a test's own limit) from `test/limit.ts`, `sat` (at most 4) for a limit the test sits out in full; a bare number there is below the run's limit on a busy machine.
- A test that renders the window's Tasks view calls `unhurried(Tasks)` (`test/limit.ts`): the view goes by the clock while
  it draws, and a slow render otherwise turns it lean and re-reads Herdr's lists.

### The fork's suite (test/tools/run_fork.py)

Not `discover -s test` (it also runs the Projects tests, minutes: see Projects below). The runner takes every
`test/test_*.py`, gives each unit (a test class; single tests of the slowest ones) a throwaway HOME, a PATH without `hc`
and `herdr-app` and the system `python3`, runs them in parallel and the timing-sensitive ones afterwards, one at a time.

```bash
python3 test/tools/run_fork.py --bg      # "running, log at …" at once; then:
python3 test/tools/run_fork.py --wait    # up to 9 minutes: the result, or "still running" (exit 3: run it again)
python3 test/tools/run_fork.py --times   # also print the slowest tests (all of them in <log>.times.csv)
```

- Exit 0 only when nothing fails that the base doesn't: "N new failures: …, M known". The base is where the branch left
  `main` (`--base`); its result comes from the cache, else from a run on a `git archive` of it. A test the base run gave
  no result for is never known. On `main` itself nothing is compared (it says so).
- A clean tree's result is kept in `<common git dir>/herdr-checks/<tree>.json` and reused (`--again` runs anew). A dirty
  tree is never kept. Results from a sandbox without terminals are kept apart from a plain shell's.
- One suite of this repo at a time: it refuses while another run_fork, run_parallel or unittest run of this repo (any of its
  worktrees; its folder from `lsof`, so an unreadable folder, as in a sandbox, doesn't block) goes on (`--force` overrides). Another project's test run is not waited for, and
  merge-run's check does not wait for it either. `-j` is min(4, cores - 1); at a 1-minute load above 60 it starts with at most 2
  workers instead of waiting (`-j 2` by hand for a machine you want to keep free).
- Merges (`herdr-task merge-run`): a branch that overlaps what landed since only on `lib/COPIES` or the copies `bin/sync-shared`
  writes (`mods/<mod>/<file>`, `mods/<mod>/core/<file>`) still gets the light check; a copy counts as its source, so an overlap
  on `core/x.js` (or an edit of its copy) or on any real file stays a full check. The merge line says why it went light.
- Warm bytecode: the runner and `run_light.py` set `PYTHONPYCACHEPREFIX` to `<common git dir>/herdr-checks/pycache` for
  what they run, and first precompile there `herdr_task`, `test/`, `mods/projects-sidebar` and the standard library (a
  few seconds once, then a fraction of one). Units only read it (`PYTHONDONTWRITEBYTECODE=1`), nothing is written in the
  tree, and entries of folders that are gone (old worktrees, base copies) are dropped. It is safe to delete.
- The command the runner replaces, still fine for one module (the variable reads the runner's cache):
  `env HOME=<scratch> PATH=/usr/bin:/bin:/opt/homebrew/bin PYTHONPATH=<checkout>/test PYTHONPYCACHEPREFIX=<common git dir>/herdr-checks/pycache PYTHONDONTWRITEBYTECODE=1 python3 -m unittest <modules>`.
- herdr-task's command test runs only where `CI` is set (it changes HOME).

The web app against your live data: `bun service/main.ts` (stop the installed service first: it holds port 7788),
then open the tailnet link. Never on a changed `HOME` or `HERDR_APP_HOME`.

`.github/workflows/check.yml` is the same check on GitHub's runners, with macOS only on a push (to `main` or a release branch) and by hand
([CI on GitHub](#ci-on-github)).
`herdr-app check <mod folder>` needs the window's runtime and runs a mod's `init()` for real (it can reach the live app): only on a
person's machine, and never for `skepr-settings` (its init pushes settings to other machines).

### Merging an accepted task

Accept fast-forwards a task whose branch already holds `main`. Otherwise, in a folder with a merge check
(`tasks.merge_check`, [Settings](settings.md)), its agent runs `herdr-task merge-run <task>`
(`mods/tasks/bin/herdr_task/mergerun.py`), which:

1. takes every accepted task waiting to merge in the folder, oldest Accept first (another task only as it was accepted:
   clean, at the commit it said ready at), and rebases them one after another onto `main`; one that conflicts stays behind
   for its own agent;
2. runs one check on the result:

   | What it finds | Check |
   | --- | --- |
   | `main` hasn't moved since the branch was tested | none |
   | clean rebase, and nothing that landed before it touches a file it touches | light: `python3 test/tools/run_light.py`, seconds |
   | the same file on both sides, commits since it said ready, or Settings say Full | full: the merge check |

3. fast-forwards `main` to it and marks the tasks done. A batch whose check fails is tried again one task at a time, and a
   task whose check failed stays out of other batches until its branch changes.

It rebases and checks in a worktree of its own, so the task's worktree stays on its branch; new commits there stop the
merge, and a worktree with anything that didn't merge is kept. A branch with merge commits is never rebased (that would
drop what they changed): it lands as it is, or goes back to its agent to merge `main` in first. `merge-run` runs checks
from the branch outside the agent's sandbox, so it is not one of the commands a worker runs without asking.

The merge check is set per folder. This repository's own (also run `bash -n` on any script the task changed):

```bash
python3 test/tools/run_fork.py && python3 test/projects/tools/run_parallel.py && node --test test/projects/sidebar/*.test.js && bin/sync-shared --check && find mods lib core -name '*.js' -print0 | xargs -0 -P 6 -n 1 sh -c 'node --input-type=module --check < "$0" || { echo "node --check failed: $0"; exit 1; }' && bun install && bun web/build-plugins.ts && python3 test/tools/run_bun.py service core web && bunx tsc --noEmit -p . && (cd web && bunx vite build)
```

Each check run's start, end, kind and result are kept for `herdr-task stats` ([Task metrics](insights.md#task-metrics)).

`herdr-task show` and the done news say which check ran and why. After a light merge, the scheduler runs the full merge
check on `main` once no merge waits (`HERDR_MERGE_BASE` names the last green `main`, which `run_fork.py` compares
failures with); a failure is news to the space's Assistant with the merges since then. The check takes a while, so
`merge-run` waits 9 minutes and, run again, keeps waiting for the same run.

### Projects (docs/projects/)

The Projects add-on's tests are their own tier: `test/projects` is a Python package (`projects`) that imports `home_guard` first, so
all of it runs on a throwaway HOME. GitHub runs them on Linux, on each pull request into, and each push of, `main` or a release branch
([CI on GitHub](#ci-on-github)); these commands run them here, the check before a merge made without a pull request. Run **one suite at a time** and look at
the load first (`uptime`): a second suite, or a load far above 30, makes the timing tests flake (a hook's 3 s limit,
fake delays of 0.5 s; they run alone, in the runner's serial lane).

```bash
uptime                                                            # load first; no other test run (ps -axo command | grep -E 'unittest|run_parallel')
python3 test/projects/tools/run_parallel.py --fast                # the edit loop: about 20 s
python3 test/projects/tools/run_parallel.py                       # the full tier, before a merge: 2.5-3 min, "Ran N tests ... (discover finds N)"
python3 test/projects/tools/run_parallel.py --real                # every hp and hook call a process, once per phase: about 4 min
python3 test/projects/tools/run_parallel.py projects.integration.test_note   # a selector: a module, class or test
python3 test/projects/tools/check_trace.py                        # every spec requirement has a test case in the test plan
node --test test/projects/sidebar/*.test.js                       # the sidebar's node tests (node 22.7 or newer)
bin/sync-shared --check
TMPDIR=/tmp python3 test/projects/tools/run_parallel.py           # once with a short TMPDIR as well (the paths in a hook's text depend on it)
```

The fast tier leaves out the tests that wait for real or need a process (`test/projects/support/tiers.py`: `@full_only`, `@real_process`);
the full tier is the one that counts, and must end with the same N for "Ran" and "discover finds". `python3 -m unittest discover -s test`
also runs these tests, one process, several minutes: use the runner for them and `test/tools/run_fork.py` for the fork's own.
Python tests of the fork itself are unchanged: the first block above.

## CI on GitHub

`.github/workflows/check.yml` runs in parallel jobs on standard runners (free for a public repository; a private one
pays by the minute, and its Linux runner has 2 cores):

| When | Runs | `check` passes when |
| --- | --- | --- |
| a pull request to `main` or `release/**` | the Linux jobs | they all succeed and `macos` is skipped |
| a push to `main` or `release/**` (each merge) | the Linux jobs and `macos` | they all succeed |
| started by hand (`workflow_dispatch`), on any branch | the Linux jobs and `macos` | they all succeed |

A task with a pull request waits for the first of these; macOS is checked after the merge
([How tasks merge](#how-tasks-merge-after-the-first-push)).

| Job | Runs on | What |
| --- | --- | --- |
| `leaks` | Linux | `test/tools/leak_check.py` with a pinned gitleaks: files, new commits, pull request title and body |
| `js` | Linux | sync-shared, JavaScript, TypeScript helpers, JSON and shell parse, sidebar node tests, bun tests, `tsc`, web build |
| `python` | Linux, twice | `run_fork.py --shard 1/2` and `2/2`: half the tests each, one per core at once |
| `projects` | Linux | `run_parallel.py`, `check_trace.py` |
| `installer` | Linux | `test/tools/ci_install.sh`: dry run, install, doctor, uninstall into a throwaway root |
| `macos` | macOS, twice, not on a pull request | `bash -n` with bash 3.2, `run_fork.py --shard 1/2` and `2/2` with Python 3.9 |
| `check` | Linux | passes only when the result of every job above is `success`, except `macos` on a pull request, which must be `skipped` (`test/tools/ci_gate.py`): **the one a branch rule requires** |

The `macos` job is there because Linux can't show bash 3.2, Python 3.9, BSD tools or `sandbox-exec`. It doesn't run
on pull requests: GitHub often had no macOS runner free for 15 minutes and more, and every merge waited for it.

**Start macOS by hand before a merge** when a change could break only there:

- a shell script (`*.sh`, `bin/herdr-browser`, `guard/herdr-app`);
- the installer (`install.sh`, `test/tools/ci_install.sh`), or what it copies and where;
- the sandbox (`sandbox-exec`, what a command may read or write);
- Python that 3.9 may not take (`match`, `X | Y` in a type, a newer library call), or that calls a macOS or BSD tool.

Push the branch (a task's `herdr-task ready` does), then `gh workflow run check.yml --ref <branch>`, or on GitHub:
**Actions** › **Check** › **Run workflow**. It runs every job; its leak check reads every commit since the upstream
project's, not only the branch's. Read the result on the run's page (`gh run watch <run id>`) before you press Accept:
don't count on the pull request to wait for it.

**Runs of a push are never dropped.** A pull request's newer push cancels its older run; each run of a push or by hand
has a concurrency group of its own (`github.run_id`), so none is cancelled or replaced. (With one group for `main`,
GitHub kept one run waiting and cancelled it when the next merge came: that commit was never checked.) Five merges in
ten minutes are five whole runs side by side, each with its own result. A public repository on the free plan runs at
most 20 jobs at once, 5 of them on macOS: each run has two `macos` jobs, so from the third run side by side some wait
their turn (waiting in the queue is not counted against a job's time limit).

**Run the macOS job again** (only the jobs that failed): `gh run rerun <run id> --failed`, or on the run's page
**Re-run jobs** › **Re-run failed jobs**. Find the run with `gh run list --workflow check.yml --branch main`.

**A job that got no runner.** When GitHub has no macOS runner free, it gives up after about 15 minutes: the run's page
shows the job as cancelled, with no steps, saying "The job was not acquired by Runner of type hosted even after multiple attempts". That is
not a test failure, but nothing was tested, so `check` is red and its log names the job and the result it got (GitHub hands `check`
"abandoned" where the page shows cancelled, and the log says "GitHub gave it no machine: run it again"). herdr-task runs the
failed jobs again by itself, which also runs `check` again: on `main` while it watches it after a merge, and on a Ready task's pull
request. It tries three times, 10, 30 and 60 minutes after each miss, and calls nobody meanwhile (`nomachine.py`). By hand: **Re-run jobs** › **Re-run failed jobs** on the run's page, or
`gh run rerun <run id> --failed`. If `macos` gets no runner again, wait and repeat. A later merge's run checks the same
code too, so a newer green run on `main` settles it.

On `main` this run ends as `failure`, like a failed test, but it is no `main` went red news. herdr-task tells it apart by the
job's annotation (the sentence above; a job someone cancelled, or one over its time limit, has another) and takes `check` for red
only because of it when `check` is the one other red job and was made last, after every other job had ended. It starts nothing while a newer commit's run
goes on or is about to (that result decides), nor again what a person cancelled. After the last try the Assistant gets one quiet line (`main-no-machine`); a pull request then shows **Checks not starting**. When GitHub gives no jobs or refuses the
rerun, the news says that `main` went red, as for a real failure: until a push run on `main` is green again it reports nothing
more, a real failure in a later merge included. Then look for `macos: "abandoned"` or `"cancelled"` in the
log, or a `macos` job with no steps on the page: nothing was tested. Find the run with `gh run list --branch main --event push`, and rerun it (a run
started by hand doesn't clear that news: herdr-task reads push runs only).

**Known failures.** `test/known-failures/` lists tests that already fail on `main`: `darwin-fork.txt` (the `macos`
job), `linux-fork.txt` and `linux-projects.txt`. A listed test doesn't fail the run; any other failure does. The Linux
lists are empty: fix what fails on Linux, or list it with its reason. `run_fork.py` names listed tests that didn't
fail, so the lists shrink.

**How long it takes.** The first run (2026-12-23): `macos` 7 min 20 s, `projects` 3 min 23 s, `js` 1 min 13 s,
`installer` 29 s, and `python` 18 min as one job with one test at a time (1070 s for 1781 tests). The tests spend most
of their time starting processes, so `python` is split in two runners. Expected for each half: 5 to 10 minutes (half
of 1070 s, less whatever running them side by side saves); not measured yet. A shard takes every second test by name,
needs `--known`, and keeps no result. The limit stays 20 minutes.

**The macOS job's time.** It runs on a push to `main` or a release branch and by hand, never on a pull request. Its
tests are nearly all of its time: as one job it took 27 to 37 minutes (2503 tests, two at a time on the runner's 3
cores, 2026-12-30), too close to its limit of 40. It now runs in two halves like `python`, `macOS (1/2)` and `(2/2)`,
which took 17 and 18 minutes (the first run of the two, 2026-12-30). The limit is 35 minutes, about twice that. When a half
comes near 25 minutes, make room again: the slowest files are `test_hang_points`, `test_install`, `test_planner` and
`test_herdr_task` (`run_fork.py --times` on a Mac). Running it again is under *Run the macOS job again* above.

**Linux differs from the Mac.** An `ubuntu:24.04` container with Python 3.12, node 22, bun and git, run as an
ordinary user on a copy of the checkout (`git archive`; never a mount of your home), shows most of these before a push;
it has your machine's processor (arm64 on a new Mac) and fewer tools than the runner.

- `ctypes.util.find_library` starts `ldconfig` on Linux, with no `HOME`, which `test/home_guard.py` refuses. Load the
  C library with `ctypes.CDLL(None)`: it starts nothing;
- one argument of a program is at most 128 KiB (macOS has no limit per argument);
- the tests that need `bwrap`, `/proc` or the library check (with `gcc`) run only there, and a test's program in such
  a branch still needs a throwaway `HOME` (`test/home_guard.py`);
- the macOS-only test (`herdr-browser`'s `sandbox-exec` confinement) skips, the media tests skip without `ffmpeg`,
  and Python is 3.12, not 3.9.

A red Python job prints each new failure's traceback after the summary (`run_fork.py --known`, long ones cut); the
Projects job and bun print their failures whole. The log is public: keep tests to throwaway homes and invented names.

### The leak check

`leak_check.py` prints file, line and rule, never the value: CI logs are public. Its built-in rules (home paths, e-mail
addresses, tailnet names, private IP addresses, commit e-mails) are safe to publish; invented test values are allowed in
the script. Your own words (names of machines, servers, clients, projects) go in
`~/.config/shepherdr-private/forbidden.txt`, one a line, outside the repository and never in CI.

CI finds a leak only after it is public, so the check that protects is the one before a push. Turn it on once per clone,
before the first push:

```bash
python3 test/tools/leak_check.py --install
```

It copies `leak_check.py` and the hook into the clone's hooks folder, which all its worktrees share, so a checked-out
branch can't weaken the check: run it again after the script changes (the hook says when its copy differs). It replaces
only a hook it wrote that nobody changed since, and refuses when `core.hooksPath` is set.

Every push is checked for all the commits the remote lacks, a new branch and a tag included: gitleaks, then the rules, both
in contents, file names, ref names, commit messages and tag messages, and the rules in authors, committers and taggers. Upstream's commits up to 3.1.46
pass by their ids (some of its old annotated tags name a person's e-mail and are refused: don't push those). Refused
outright: `--mirror`, `--all`, `--branches`, a shallow clone, and any branch or tag that holds the private history. It
needs gitleaks, for everyone.

| Clone | Told by | Words file |
| --- | --- | --- |
| The owner's | **any** of: a words file named, the folder `~/.config/shepherdr-private`, `git config leakcheck.private true` (`--install` records it), a commit of the private history | required |
| A contributor's | none of those | not used: general rules only, and the hook says so |

One mark is enough, so a wrong guess asks a contributor for a list (and refuses), never pushes without one. A fresh clone
of the public repository on a new machine of the owner's carries none: put the folder there before `--install`.

What still gets through:

- `git push --no-verify` skips the whole check. So do `git send-pack`, another clone without the hook, an upload on
  GitHub's site and its API.
- A later `core.hooksPath`: git then reads another folder, and nothing says so.
- Pictures, video and other binary files (only their names are read: look at them; a `.figcraft` is a zip, so its
  text is read, its thumbnail is not), and a pull request's title, body and
  comments, which herdr-task writes from the task's title and from `ready`'s summary and details (CI reads the title and
  body as they were when the run started, and never the comments).
- What gitleaks is told to ignore by `.gitleaksignore`, `.gitleaks.toml` or a `gitleaks:allow` comment in the tree.
- A copy of private work that shares no commit with the private history (a squash, cherry-picks): only the rules above
  catch what it holds.

A contributor whose commits carry an ordinary e-mail address turns `leaks` red: ask them for GitHub's noreply address.

A pull request from a stranger can change the checker itself: read changes to `test/tools/` and `.github/` before you
accept one.

### GitHub settings (before the repository is public)

- Settings › Actions › General › **Approval for running fork pull request workflows from contributors**: *Require
  approval for all external contributors* (at least *first-time contributors*).
- Same page, **Workflow permissions**: read repository contents; "Allow GitHub Actions to create and approve pull
  requests" off.
- Settings › Rules › Rulesets, on `main`: require a pull request and the status check `check`. Without a required check,
  herdr-task waits for every check.
- Code security: secret scanning and push protection on.
- Your account, Settings › Emails: "Keep my email addresses private" and "Block command line pushes that expose my
  email".

### How tasks merge after the first push

From herdr-task's pull request path (`commands.py` `finalize` and `merge_now`, `github.py`). No setting changes now.

**Before it works:** make the GitHub repository the remote named `origin` (herdr-task pushes to `origin` when there is
one) and set `git config user.email` to GitHub's noreply address.

**Then:**

1. `herdr-task ready` pushes the branch and opens the pull request at once. The task shows Working until the checks
   pass and GitHub says it can merge; a red check goes back to the agent.
2. Accept runs `gh pr merge --squash`. Nothing is rebased or checked on the Mac: `merge-run`, the light check and the
   background check on `main` only run for a merge without a pull request.
3. Settings: `tasks.merge_check` can stay as it is, as the fallback for a merge without a pull request (`gh` signed out,
   no access). `tasks.merge_check_light` and *Merge check after a clean rebase* then have nothing to do. Agents still run
   the quick checks above before `ready`.
4. **Two runs per merge**, both on GitHub: the pull request's (Linux), and the push to `main` (Linux and macOS). The
   second is where macOS is checked, and catches two pull requests that pass alone and fail together (or require
   branches to be up to date, and they queue). herdr-task watches `main` for 3 hours after a merge and tells the space's
   Assistant if it goes red ([no macOS runner](#ci-on-github) is run again instead).

**When GitHub is down.** `ready` can't open the pull request: the task says "Couldn't reach GitHub" and is not merged
locally in its place; run `ready` again later. An open one can't be merged until GitHub answers. When only Actions is
down, the checks sit queued ("Checks not starting") and the required check holds the merge: wait, or run the
`merge_check` command by hand and merge with a ruleset bypass.

## Comparing with your live install

`scripts/parity.py` only reads. It lists every mod, lib, bin, layout, template, helper link and key that differs between
a scratch install and your live `~/.config/herdr-app`:

```bash
./install.sh --root /tmp/shep-try --yes          # into a scratch root holding a fresh Herdr home
python3 scripts/parity.py /tmp/shep-try
```

Never point `--root` at the real home for a try, and never start Herdr or herdr-task with a changed `HOME` or
`HERDR_APP_HOME`: a window or scheduler on another home can overwrite every machine's spaces.

## The herdr.dev listing

The repo root is the listed layout folder: `layouts/skepr.json`, `mods/`, `RECIPE.md`, `preview.png`, `keys.json`.
herdr.dev lists public repositories with the topic `herdr-layout`; the listing's name is the recipe's title and its
blurb the first paragraph (cut at about 500 characters).

`preview.png` is the real Herdr window with made-up data (1600×1000, the gallery's 16:10), drawn in a container by
`docs/overview/make-pictures/window.py` ([how](overview.md#how-the-pictures-are-made)). Renew it together with the
overview's main picture. `test/test_repo.py` holds that both files of the listing exist and that the blurb fits.
