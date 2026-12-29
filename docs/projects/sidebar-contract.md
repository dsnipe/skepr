# Sidebar contract: what the sidebar mod may depend on

Spec: 09b section 9.1 (SB-1, SB-7). The lead icon is ⭐ (in the window the lead's sign, section 24) unless `projects.<slug>.icon` says otherwise; the consumer is `mods/projects-sidebar/lead-icons.js`.

The window of the person draws the lead's icon in `projects-sidebar` (the left panel of Skepr's layout while the Projects add-on is on) from `~/.config/herdr-projects/projects.json`. This page is the whole interface between the data (`projects.json`, `hp`) and the mod: the fields the mod may read, one pure function, the fallback and the golden fixtures both sides run. Nothing else in `projects.json` is part of the contract and the mod must not depend on it.

## 1. What the mod reads

| Field | Use |
|---|---|
| `version` | must be the number `1`; anything else (a string, `true`, `2`, missing) means nothing is drawn |
| `machine` | the file's machine name: qualifies a bare space id (optional) |
| `projects.<slug>.lead` | the space that gets the icon (a string; a project without a usable `lead` is skipped) |
| `projects.<slug>.icon` | the icon (a non-empty string); absent, empty or not a string means `⭐` (the window draws the lead's sign instead of that default, section 24) |
| `projects.<slug>.color` | the colour picked by hand, one of the eight names exactly; anything else is no pick (the hash colour) |

Not read by `leadIcons` (section 8 reads `title`, `members` and the tab form): `status` (a paused project **keeps** its icon), `members`, `links`, `home`, `names`, `policy`, and every other key. Members, home spaces and spaces outside the projects are never marked.

## 2. The helper

```js
leadIcons(jsonText, machine)  // -> { "<canonical lead id>": "<icon>", ... }
```

A pure function: no file, no clock, no network, nothing written. `jsonText` is the text of the file (the caller reads it with `readTextFile`), `machine` is the **local core name** of the machine the window runs on (a string).

1. If `jsonText` is not a string, is longer than **1048576 UTF-16 code units** (1 MiB; what `.length` of a JavaScript string counts, so an icon outside the Basic Multilingual Plane such as 🔧 counts 2), is empty or only whitespace, or is not valid JSON in the sense of `JSON.parse` (`NaN`, `Infinity` and `-Infinity` are **not** JSON) → `{}`. Integers of thousands of digits are outside the contract.
2. If the root is not an object, or `version` is not the number `1` (`1.0` is `1`; `true` and `"1"` are not), or `projects` is not an object → `{}`.
3. For every entry of `projects` in file order: skip it unless it is an object whose `lead` is a non-empty string; canonicalise the lead (section 3); the icon is `icon` when it is a non-empty string, else `⭐`; set `result[canonical lead] = icon`.
4. Return the result. Whatever goes wrong in steps 1-3, the answer is `{}`: the function **never throws**.

Two projects naming the same lead are rejected by `hp validate` and are **not covered** by the contract (the fixtures have no such case; the result is then whichever the implementation meets last).

## 3. Canonical ids

A lead `l` becomes `<machine>/<space id>` (PJ-5):

- `l` contains a `/` → already canonical, kept as it is (`box-east/spc32c2…` stays, a remote lead matches the remote row);
- otherwise (a bare id) → `<m>/<l>` where `m` is the file's `machine` when that is a non-empty string, else the `machine` argument; if both are empty the project is skipped (no guessing).

The mod matches a sidebar row by the same canonical id: a local space `<local core name>/<space id>`, a remote one `<machine>/<space id>`.

## 4. The fallback (ACC-9d)

A missing file, an empty one, broken JSON, a `version` other than 1, a root that is not an object, a `projects` that is not an object, a file larger than 1 MiB, a failed read (`readTextFile` throws or the remote is unreachable): the mod calls `leadIcons` with whatever it has, or not at all, gets `{}` and **draws exactly what it draws today**. It never throws, never writes anything (not `shared.json`, not `projects.json`), re-reads at most once every 5 s (SB-7).

## 5. Golden fixtures

Folder `test/projects/fixtures/sidebar/`. A case is a pair:

- `<case>.json`: the text of a `projects.json`, **as is** (it may be empty or broken on purpose; read it as text, do not parse it in the runner);
- `<case>.expected.json`: `{"machine": "<the machine argument>", "icons": {"<canonical lead id>": "<icon>"}}`, plain JSON.

A runner finds every `*.expected.json` whose name does not start with `header-` (those are section 9), reads the `<case>.json` next to it as text and checks `leadIcons(text, expected.machine)` deep-equals `expected.icons` (key order does not matter). The machine argument is `local-core` in every case but `no-machine-anywhere` (empty) and most files name `mac-a`, so a result that uses the wrong one is caught. One case is not a file: a text over 1 MiB (for example a valid one-project file followed by spaces up to 1048577 UTF-16 code units) must give `{}`, and one of exactly 1048576 must still work; a text of astral characters (2 units each) is over the limit at half as many characters. Build them in the test.

| Case | What it holds |
|---|---|
| `already-canonical-lead` | the lead is already `<machine>/<id>`: stays as written |
| `bare-id-file-machine` | bare id, the file names `machine`: the file wins over the argument |
| `bare-id-no-file-machine` | bare id, no `machine` in the file: the argument is used |
| `broken-syntax` | JSON cut in the middle |
| `version-float` | `version` is `1.0`: that is the number 1, the file is used |
| `version-true` | `version` is `true`: not 1 |
| `lead-not-string` | a lead that is an array, a number or empty is skipped, a valid one next to it stays |
| `icon-not-string` | an `icon` that is a number gives the star |
| `no-machine-anywhere` | no `machine` in the file and an empty machine argument: a bare lead is skipped, a remote one stays (the CLI cannot be asked for an empty machine, so only the helpers run this case) |
| `nan-in-ignored-field` | `NaN` in a field the mod does not read: still not JSON, so `{}` |
| `custom-icon` | `icon` overrides the star |
| `empty-file` | a file of 0 bytes |
| `empty-icon-is-default` | an empty `icon` gives the star (the mod does not run the full validator) |
| `lead-is-link-end` | the lead is also an end of a link (links are not read) |
| `no-projects` | no `projects` key |
| `one-project` | one project, a bare lead id, the file names its machine |
| `paused` | `status: paused` keeps the icon |
| `project-without-lead` | a project without `lead` and a project that is not an object are skipped, the others stay |
| `projects-not-object` | `projects` is an array |
| `remote-lead` | a remote lead `box-east/spc…` next to a local one |
| `root-array` | the root is an array |
| `two-projects` | two projects, one with a custom icon |
| `v2` | `version` 2 |
| `version-missing` | no `version` |
| `version-string` | `version` is the string `"1"` |
| `whitespace-only` | only whitespace |

In this repository the same files run through the Python twin `mods/projects-sidebar/lib/hp/sidebar.py` (`test/projects/unit/test_sidebar.py`) and through `hp sidebar plan --json` (`test/projects/integration/test_sidebar.py`: the `leads` field equals `icons`; T-SB-01). The mod's runner is the `node` test `test/projects/sidebar/lead-icons.test.js` (T-SB-08, T-SB-09), which reads the fixtures by the relative path `../fixtures/sidebar`; the Python suite runs it when `node` is on PATH and skips it with a message otherwise (T-SB-13). If the contract changes, the fixtures change first and the mod follows, in the same commit.

## 6. What `hp doctor` checks

`hp doctor` (`DOC-SIDEBAR`) compares `spaces-chat.icons` with `projects.json`.

## 7. What the mod does

## 8. A tab as the lead, and the project as a group (spec SB-2, SB-3, SB-9, SB-10)

`projects.<slug>.lead` is a bare space id (the form of sections 1-7) **or** the tab endpoint `"tab:<space id>#<tab name>"` (PJ-32); a project needs no lead, at any size (PJ-37). The mod knows both, and groups a project's spaces. Pure code: `parseLead`, `leadIcons`, `leadMarks` in `mods/projects-sidebar/lead-icons.js`, `projectGroups`, `leadTabs` and the folding helpers in `lib/project-groups.js` (no `herdr` import); twins in `mods/projects-sidebar/lib/hp/sidebar.py`: `lead_icons`, `lead_marks`, `project_groups`.

### 8.1 The lead value and the mark

`parseLead(lead, fileMachine, machine)` -> `{ space, tab }` or `null`. A bare id is a space (`tab` is `null`, canonicalised as in section 3). `tab:<space>#<name>`: the text after `tab:` is cut at the first `#`; the space part is canonicalised like a bare id (a `/` in it keeps it); the name is trimmed and NFC-normalised; **no `#`, an empty space or an empty name is `null`** (the project then has no lead: no mark, but it can still be a group through its members). A lead that is not a non-empty string is `null`.

- `leadIcons(jsonText, machine)` is as in section 2 but keyed by the **lead space** for both forms (a tab lead gives the space that holds the tab; `hp sidebar plan --json` `leads` is the same map).
- `leadMarks(jsonText, machine)` -> `{ "<canonical lead space id>": { tab: <name> | null, icon } }`, same checks and fallback (`{}`), for every project with a usable lead whatever its status and whatever the window holds. **A bare lead marks its space's row; a tab lead marks the row of that tab** (`hp sidebar plan --json` `marks`), or of its session once that is known (`leadSeats`).
- `leadSeats(jsonText, machine, keptText)` (`project-lead.js`) -> `{ "<canonical lead space id>": { project, bound } }` for the projects with a tab lead. `keptText` is `.leads.json` of the task store (spec PJ-46), which the mod reads with `projects.json` and never writes. `bound` is `true` only when the project's entry there has the words of its `lead` now; no file, an unreadable one or other words: `false`.
- A project **without** a usable `lead` (a project with no lead yet, any size, PJ-37, SB-10, SB-11) has no mark. A lead-less project is a group with `lead: null`, of one space too (golden fixtures `leadless-*`).

### 8.2 What the view does with a tab mark (not pure: it needs the window's tabs)

`leadTabs(tabs, name)` returns the tabs of a space whose `name` equals the lead tab's name (trimmed, NFC, case-sensitive; **every** match). In `projects-sidebar` (a tab's row exists only for a tab that holds an AI session or an Assistant/chat tab, the mod's inherited rule). **A bound lead** is found by its mark instead (label `herdr.lead=<project>`, `leadIn` in section 9): the icon goes on that session's row in whatever tab, on the space's row when it has none, and nowhere when it is closed. For a lead that is not bound:

1. the lead space has such a tab and the tab has a row under its space: **the icon goes on that row** (the `Coordinator` row), not on the space row; **every** session row of every tab of that name gets it (a lead tab with two agents shows two icons);
2. the space has such a tab but it has **no row of its own** (it holds no AI session, or the space is closed, or the plain list is shown, or its agent is pinned): **the icon goes on the lead space's row** instead (in the plain list that row's avatar slot; the narrow rail shows no icons at all), a visible fallback and never a silent miss;
3. the space has **no tab of that name** (or is not in the window): **no icon anywhere**: the project has no lead until the tab exists (`hp doctor` says the same, DOC-LEAD-TAB). This is the contract's choice, not an observation of the window.

Points 1 and 2 hold only where **no header stands for the lead** (the narrow rail): where the group's header is drawn and the lead tab exists, the header carries the icon and neither the tab's row nor the space's row does (section 9).

### 8.3 The group

```js
projectGroups(jsonText, machine, ids)  // -> { groups, ungrouped, layout }
```

`ids` are the **canonical ids of the window's space rows** in drawing order (the caller builds them with `leadKey`; a row that cannot get one makes the caller draw flat). Fields read besides section 1: `title` (a non-empty string, else the slug) and `members` (a list; entries that are not non-empty strings, or start with `tab:`, are skipped; a `members` that is not a list is empty). Not read: `status`, `links`, `home`, `names`, `policy`, `notes_dir`, `color` (section 20 reads it), and the `spaces-chat` sections (SB-3: nothing here reads `shared.json`).

1. The text is checked as in section 2 steps 1-2; unusable -> **the fallback**: `{ groups: [], ungrouped: <ids>, layout: <every id, in order> }`.
2. For every project in file order: its **spaces** are the lead space (when the lead is usable) and then its members in file order, canonicalised as in section 3, kept only when they are **in `ids`**, **not yet taken by an earlier project** (the first project wins; `hp validate` forbids two, but nothing throws) and not repeated.
3. (With a `window` argument, the spaces counted are the recorded ones: section 18; without one the rule is this.) A project with **none** of them is **not a group** (nothing of it is in the window; SB-65, until then: fewer than two). Otherwise `groups` gets `{ project: <slug>, title, icon, lead: { space, tab } | null, members: [<ids>] }`: `lead` is `null` when the lead space is not in the window or the project has no usable lead (its members are still grouped); `members` are the other spaces in file order (the lead space's own Assistant is not a member entry: it is the lead space's ordinary row). `icon` is the project's icon (default ⭐, for which the view draws the lead's sign, section 24); the view draws it on the header when the header stands for the lead (section 9) and, for a bare-space lead, on its space row as well (8.1).
4. `ungrouped` is every other id, in its original order.
5. `layout` is the order to draw (SB-66): first one `{ group: <slug> }` per group, in the order of each group's first space in `ids`, then `{ id }` for every ungrouped id, in `ids` order.

Order caveat (not covered by the fixtures): the projects are walked in the order the language gives them. Python keeps the file's order; JavaScript puts integer-like slugs ("2026") first. Only "first project wins" for a space named twice (forbidden by `hp validate`) and the order of the groups can differ, and only for such slugs. Likewise `trim` removes a slightly different set of exotic whitespace characters in JS and Python.

Never throws, never writes. A non-list `ids` counts as empty; entries that are not non-empty strings are dropped.

**What the view does with it** (`views/spaces.js`): the rows are cut into blocks (a row and the worktree rows hanging from it move together; `indexSpaceRows`), the block ids go in, and the layout is drawn: a block that belongs to no project, a group as the heading (section 9) and then the lead space's block and the members' blocks beside the project's line (section 20). Where a project stands above them, the words "No project" (`no-project-<machine|local>`, not a button) come before the first space of no project; under `machine_tags` that includes another machine's spaces after a project of this one. The sidebar also says where the walk keys go (SB-66) in the shared `sidebar.stops`, `{ main: [stop], all: [stop] }`, stop = `{ space, tab, pane?, address?, lead?, own?, home?, covers? }`, at most once a second and when it changed; the tab bar's `space-next`, `space-prev`, `session-next` and `session-prev` step through it (`lib/walk.js`, pure, copied into both mods; `mods/tabs-tasks/walk-go.js`). `lists.js` draws a space's sessions by the same `spaceSessions`, so what is seen and what is walked don't differ. Tests: `test/projects/sidebar/no-project-view.test.js`, `walk.test.js`. The structure is worked out per machine section, so a project spanning machines shows, in each section, the spaces that are there (a header in each, SB-65). Folding: `parseFolded` and `toggleFolded` (a list of slugs, saved under `projects.folded`) are pure; a folded group draws only its heading, which says what waits inside (section 23). The narrow rail has no headings, only the line beside the numbers (section 20); every fallback draws the rows without projects.

### 8.4 Golden fixtures

- `test/projects/fixtures/sidebar/tab-lead` and `tab-lead-malformed` (the pair format of section 5): `leadIcons` / `lead_icons` / `hp sidebar plan --json` `leads` give the lead **space**.
- Folder `test/projects/fixtures/sidebar-structure/` (a sibling folder, because the section 5 runners take every `*.expected.json` of `sidebar/` as an icons case, except `header-*`, section 9): `<case>.json` is a `projects.json` as it is, `<case>.expected.json` is `{ machine, ids, groups, ungrouped, layout, marks }`. The node test `test/projects/sidebar/project-groups.test.js` and `test/projects/unit/test_sidebar_structure.py` check `projectGroups` / `project_groups` and `leadMarks` / `lead_marks` against every pair; `hp sidebar plan --json` prints `marks` and `structure` (computed with every space the file names taken as present: the CLI cannot see the window; `test/projects/integration/test_sidebar_structure.py` checks that every golden group is in it and `marks` are equal). Cases: `one-project` (bare lead), `real-shape` (tab lead + two members), `two-projects`, `paused`, `remote-member`, `tab-lead-remote`, `member-missing`, `lead-missing`, `only-one-space-left` (a group of one), `space-in-two-projects`, `space-in-two-projects-second-left-alone`, `empty-members`, `one-space-with-lead-tab`, `one-space-no-lead`, `nothing-in-window`, `bare-id-no-file-machine`, `tolerant-members`, `skipped-projects`, `window-ids-junk`, `tab-name-normalised`, `tab-lead-malformed` and the bad inputs (`broken-syntax`, `empty-file`, `whitespace-only`, `version-2`, `version-true`, `root-array`, `projects-not-object`, `no-projects`, `nan-in-field`). The size limit is built in the tests. Whether a lead tab exists in the window and has a row (8.2) is view logic and is not in the fixtures; `leadTabs` is tested on its own.

If the contract changes, the fixtures change first and both sides follow in the same commit.

## 9. The header row holds the lead's button: what waits on the person, and the lead's day-old news (spec SB-2, SB-9, SB-12, SB-13, SB-14)

The person's choice (variant A): the group's header row (8.3) holds the button of the project's lead; a click beside it folds. Pure code: `mods/projects-sidebar/project-header.js` (no `herdr` import, nothing throws or writes): `headerModel`, `windowSessions`, `inboxSlugs`, `inboxCount`. The view only draws what `headerModel` returns.

### 9.1 The header model

```js
headerModel({ group, space, data, stale, bound })
// -> { project, title, icon, lead, state, stale?, open, session, focused, lost? }
```

`group` is one entry of `projectGroups().groups`, `space` the lead space's `SpaceInfo` (or nothing when it is not in the window), `data` the window as Herdr reports it: `{ agents: agents(), terminals: terminals(), panes: panes(), slots: shared("coordinator.slots"), tab: focused()?.tab }`, `stale` true when the oldest digest of 9.2 is over 24 h old, `bound` the one of `leadSeats` (section 8.1; only `true` counts).

`windowSessions(space, data)` lists a space's AI sessions as the rows under it do: the sessions of each tab by `tabSessions` (section 23; a settled tab counts too, unlike in the lists), each with `lead` (the project its mark names, or `null`), `task` (a task's agent) and, for one behind its chat with others in its tab, its chat's `pane`. **The lead's session** is the first one, in tab order, that

- for a bound tab lead: has the mark `herdr.lead=<project>`, runs, and is not an Assistant (PJ-46), whatever its tab;
- for a tab lead that is not bound: sits in a tab of that name (`leadTabs`) and is not an Assistant (WHO-16);
- for a bare-space lead: is an Assistant (live, label `herdr.role=coordinator` or template `assistant`/`coordinator`).

| Field | Value |
|---|---|
| `icon` | the group's icon; `null` when there is no lead to stand for: no usable lead, its space not in the window, or (a tab lead) no tab of that name in it, or its session is closed (`lost`) |
| `lead` | the kind of the group's lead, `"tab"` or `"space"`; `null` when `group.lead` is `null`: no usable lead, or its space is not among the group's spaces here (not in the window, or in another machine's section). A lead tab that is not found is still `"tab"` |
| `state` | the session's `working`, `blocked`, `done` or `idle`, word for word (a session without a pane, parked behind its chat, reads `idle` instead of `done` once the chat has shown that turn: `detachedStatus`, shared `chat.seen`); **anything else is `null` and nothing is drawn** (an unknown word, no session, a terminal that is not live): never a guessed one. `done` is what the heading's button says as "ready" |
| `stale` | `true`, and only then present, when `lead` is `"tab"` (also when the tab itself is not found) and its oldest digest has waited over 24 h: the Lead button's warning mark. News that waits for less is not said anywhere: it reaches the lead with its next message |
| `open` | what the Lead button opens: `{pane}` (`pane.focus`) for a session in a pane; else `{space, tab}` (`space.select`, `tab.select`) for a detached session or a lead tab without one; for a bare-space lead without an Assistant session its chat slot's tab, else `{space}`; `null`: nothing to open |
| `session` | the address of the lead's session, or `null` |
| `lost` | `true`, and only then present: the lead is bound and no live terminal has its mark (`terminals()` not empty), so the project has no lead until the person picks one. `icon`, `state`, `open` and `session` are `null`; the view draws the button "No lead" (`project-lead-<slug>`), which opens the picker of section 15. A marked terminal with no agent in it is not lost: `open` is its tab |
| `focused` | that session has the focus: the button's text is bright |

A second session beside the lead (or, while it is not bound, a second tab of that name) has its own row; the session of a tab lead has none, the heading stands for it (section 23).

`leadOpen(space, { project, home }, data, viewOf)` says whether the lead is what is open in the space on screen: its shown tab holds a view of the project's lead (`viewOf(pane)`, `leadViewOf` of `lead-tab.js`) or, with `home` (`leadIn`'s answer, in the lead's own space), is the lead's tab, and no other session of that space has the focus.

**What the view does with it** (`projectHeader`, `views/spaces.js`; `sessionRows`, `views/lists.js`): the heading and its Lead button, section 23. A click on the button opens the lead's pinned tab when the space on screen is one of the project's (section 24), else `open`; a click anywhere else on the heading folds. The lead takes its place in the next-agent order at the heading when that is its only row (a tab lead always, unless it is pinned; an Assistant that leads while the project is folded). Pins, the Agents tab, the narrow rail and every fallback of section 4 do not depend on it.

### 9.2 The lead inbox: the second file the mod reads

`~/.local/share/herdr-projects/state/news/lead-inbox/<slug>.json` on this machine (NEWS-21, `mods/projects-sidebar/lib/hp/leadinbox.py`), read with `readTextFile`, together with `projects.json` (so at most every 5 s) and never written:

```json
{"next": 3, "digests": [{"id": 1, "ts": "2026-11-22T10:00:00Z", "text": "<hp-news …>…</hp-news>"}], "nudge": {"count": 1, "last": "2026-11-22T10:20:00Z"}}
```

- `inboxSlugs(jsonText, machine)` -> the projects whose lead is a usable **tab** and whose slug is a safe file name (`^[a-z0-9][a-z0-9-]{0,39}$`, what hp accepts); no other file is ever asked for.
- `inboxCount(text)` -> the number of `digests`. **0, which is "no news"**, for a missing or unreadable file, a text over 1 MiB, broken JSON, `digests` that is not a list, or **any** entry that is not `{id: whole number, ts: string, text: string}`, or a first `ts` that is not `YYYY-MM-DDTHH:MM:SSZ`: the same reading as the lead's hook (one wrong entry makes the file "no data"). `next` and `nudge` are not read. Not covered: other spellings of the time and numbers written as `1.0`, which hp never writes.

The Python twins are `sidebar.inbox_slugs` and `sidebar.inbox_count` (the latter counts what `leadinbox.parse` reads); `hp sidebar plan --json` prints them as `news`: `{slug: count}`, only counts above 0. The header model has no twin: the CLI cannot see the window.

### 9.3 Golden fixtures

`test/projects/fixtures/sidebar/header-*.json` with `.expected.json`: a case is `{ projects, inbox: {slug: text or null}, window: { spaces, agents, terminals, panes, slots, tab } }`, the window in the shapes of `herdr.d.ts`; expected is `{ machine, headers: [the model of every group, in order], news: {slug: count} }`. `test/projects/sidebar/project-header.test.js` runs all of it; `test/projects/unit/test_sidebar_header.py` and `test/projects/integration/test_sidebar_header.py` run `news` (and check the count against `LeadInbox` itself). `test/projects/sidebar/header-view.test.js` draws the real views from the same cases on stand-ins for `herdr` and `gpui` (`test/projects/sidebar/fake/`): what a click runs, which rows are there, how many stars. Cases: a tab lead working, blocked, idle, done, with an unreadable state, detached, ended, with two sessions, with none, with the Assistant in the tab, not found; the lead space not in the window; a bare-space lead with a pane, a chat, only a slot, no Assistant; no lead; a one-space project; a remote lead in a pane and detached; two projects; junk window data; the inbox shapes and the slugs.

If the contract changes, the fixtures change first and both sides follow in the same commit.

### 9.4 What waits on the person (SB-13)

`mods/projects-sidebar/waits.js` counts per project the rows that `waits-list.js` (`lib/`, shared with the Tasks panel)
makes: `holdingItems()` over `inbox.js`'s items, `waitsRows()` over every task not archived, placed by `core/tasks.js`
`place()` with the live agents. A row's project is the Tasks panel's (`project-load.js` `projectOf`: its space, else its
folder). The rows are worked out every 2 s and on a change of the task files, not at a draw. Task lists: this computer's
as the panel reads them; another machine's from the cached `herdr-task list --all --json` that the tab bar's engine read
(`data/list-all/m-<machine>.json`), so nothing new is asked of a machine. A row answered in the panel a moment ago leaves
both (shared `tasks.answered`). The click on the number sets `tasks.view`, `tasks.scope` and `tasks.scopereq`
(`{ at, waits }`), selects the Tasks panel and shows it.

## 10. The settings file (spec SB-19, DOC-17, INS-35)

`~/.config/herdr-projects/sidebar.json` (next to `projects.json`: the folder beside Herdr's app folder), a file of the person's: read by the mod with `readTextFile` at the same moments as `projects.json` (at most every 5 s), judged by `hp doctor`, written by neither and never by the installer. One JSON object, every key optional:

```json
{"combined": true, "machine_tags": false, "project_scope": false}
```

| Key | Kind | Default | What it does |
|---|---|---|---|
| `combined` | `true` / `false` | `true` | in a block showing both lists: Spaces and Agents under tabs; `false`: spaces above agents |
| `machine_tags` | `true` / `false` | `false` | with two or more machines: a dim tag with the machine's name after a space of another machine, no machine header row (SB-57, section 22); one machine only: nothing changes |
| `project_scope` | `true` / `false` | `false` | the strip of project chips above the spaces, a pick folds the other projects (SB-52, section 21). Also a switch, Settings › General › **Strip of projects**, kept in shared `projects.strip`: of the file and the switch the one changed last counts (`strip.js`; the file is never written) |

`readSettings(text) -> { settings, problems }` (`mods/projects-sidebar/settings.js`, pure; its keys are `DEFAULTS`) and its twin `sidebar.read_settings(text)` (its keys are `sidebar.SETTINGS`; both twins know the same keys and defaults, checked by `test_sidebar_settings.py`, so `hp doctor` never calls a key of the mod "not a setting"):

- `null` (no file): the defaults, no problem;
- empty, not JSON, not an object, over 1 MiB (UTF-16 units): the defaults and one problem;
- a **retired** key, `flat_projects` or `show_lead_tab_in_space` (settings of the look before SF-196): passed over whatever its value, no problem, so a file that still has one is fine;
- an unknown key (a name every object inherits too), or a value of the wrong kind: that key keeps its default, the others apply, one problem each, with the key's name;
- never throws; the result never shares the defaults.

The mod writes a new problem once to the console and draws with what it has; `hp doctor` shows one WARN row (DOC-17). Golden fixtures: `test/projects/fixtures/sidebar-settings/*.json` (`{"text": …}`) with `.expected.json` (`{"settings": …, "problems": […]}`), run by `test/projects/sidebar/settings.test.js` and `test/projects/unit/test_sidebar_settings.py`.

## 11. The project menu (spec SB-16, SB-17, SB-18)

Pure code: `mods/projects-sidebar/project-menu.js` (no `herdr` import, nothing throws). The view is `views/project-menu.js`: the popup, the status card and the plan card are this mod opened again (`main.js` `view`: `project-menu`, `project-status`, `project-plan`), and `MenuRunner` is started by the sidebar's own copy (`views/spaces.js` `init`).

| Function | Gives |
|---|---|
| `projectStatus(jsonText, slug)` | `"paused"`, else `"active"` (any other value, no such project, an unusable file) |
| `menuItems({open, lead, stale, rail})`, `menuHeight(items)` | (SB-79) the entries, each with an `icon` (`"lead"`: the lead's sign; else a file of `icons/`): first `open` ("Open the lead", `hint: "Alt+0"`, `disabled` with the reason when there is no `open` to go to) or `lead` ("Choose a lead…", when `lead`, the `leadEntry` answer, says "Set lead…" or "Choose a lead…", or there is neither a lead entry nor `open`), `add` ("Add a space…"), `status`, a separator, `rename` ("Rename"; "Rename…" with `rail: true`, the narrow strip), `settings` ("Project settings…"), `repair` (only with `stale`, section 14), a separator, `delete`; and the popup's height |
| `hpWrite(action, project, how, args)` | **the only place that builds the words of `hp project`**: `["project", action, "--json", "--dry-run" or "--yes", "--", title]` for `pause` and `resume`, and `["project", "undo", "--json", <flag>, "--id", "--", id]` for `undo` (the project by its id, PC-38; `undo` without a project is allowed and takes back the last change of any, PC-15; the window always names one); `[…, "--", title, newTitle]` for `rename` (`args.title`; `--naming` stands before `--json` when `args.naming`, SB-75); `["project", "new", "--from-space", "--json", <flag>, "--space=<name>", "--", title]` for `make` (`args.space`: the space's name, or its id when another space has that name); for `add` and `remove` (`args.space`, one space, or `args.spaces`, a list, `[…, "--", title, ...spaces]`; `args.next`, `{kind: "none"}` or `{kind: "space", space}`, is `--next-none` or `--next-space=<word>` for who leads next, PC-37, and a plan without that word answers `next_lead` and `card: null`, SB-76) and `[…, "--space=<name>", …, "--", name]` for `new` (`args.spaces`, a list; `project` is the new project's name); `how` is `"plan"` or `"write"`; a name that is missing, not text, blank or with a control character, an empty list, or any other action is `null` and nothing runs; `colour` builds `["project", "set", "--json", <flag>, "--", title, "color", <name>]` for `args.colour` one of the eight names and `["project", "set", "--json", <flag>, "--unset", "--", title, "color"]` for `args.colour: null` (another name, another type or no `args`: `null`) |
| `hpNext()`, `undos(result)` | `["project","undo","--next","--json"]` and what it said: `{next: {<id>: words}, changes: {<id>: identity}, deleted: {id, title, name, at} or null}`; anything but a clean answer is `null`: the sidebar keeps what it knew and asks again on its next tick |
| `newItems(deleted, now)` | the entries of the "+" menu (SB-73), with icons: "New space…" (`hint`: "Ctrl+Shift+N", drawn dim at the right), "New project…", and, for a project deleted less than a day ago (`deleted.at`), a separator and "Bring back <title>" (SB-81) |
| `atOnce(action)` | does it apply without the card? `pause`, `resume`, `colour`, `rename` and `make` (SB-75) |
| `toMake(spaces, projectsText, id, coreName)`, `takenName(name, own, projectsText)`, `isHomeSpace(projectsText, machine, canonical)`, `titlesOf(projectsText)` | SB-75: `{title, space}` of a project made from the space (the title with a number while a project has it in any case), or `null`; "There is already a <title>." or `null`; whether a space is a `home` space; `{id: title}` |
| `colourItems(slug, picked)` | (SB-56) the colours of Project settings: `{ id: "auto", label: "Automatic (<the hash colour of slug>)", colour, current }`, a separator, then `{ id: <name>, label: "Olive" …, colour: <name>, current }` for the eight; `current` is the pick (`picked`, one of the eight), else Automatic |
| `hpStatus(project)`, `hpCall(appHome, argv)` | `["status", "--", title]`; the program: `env -u HC_TERMINAL_ID <appHome>/mods/projects-sidebar/bin/hp …` (`hpCall(appHome, argv)`, the mod's own folder) |
| `freshJobs(list, now)` | the requests of the shared value `projects-sidebar.menu` that may run: `{action, project, args?, at}` (every change but Pause and Resume also `shown`, the card the person saw, or `direct: true` from the New project dialog's Create, which writes with no card, or `ifAsked: true` from the Add and Remove dialogs, New project's Add these spaces to it, and a space's menu, where the runner shows the card only when hp says it asks; also `join`, `takeout` and `newwith` from a space's menu, and `{action: "later", project}`, the "Not now" of section 15.1), at most 10 s old, of a known action whose words `hpWrite` can build |
| `resultToast(action, project, result, args)` | the toast: a written change says what changed in one line ("Renamed Shop to Store", "Created Docs", "Added notes to Shop", "Took notes out of Shop", "News to Shop's lead is off", "Shop is violet now"; no state colour, SB-70), the body the line of hp's `card.toast` (SB-69; the news switch's own words), with `action: {name: "projects-sidebar.undo", label: "Undo", project, change}` (`project`: the `id` in hp's answer, `change`: its identity; without both there is no button), 12 s, a delete 30 s; an undo says "Undone" or "Brought back <title>" (`args.brought`) (the view turns the name into `…undo-<token>`) |
| `spaceWord(spaces, id, coreName)` | SB-76: `{name, word}` (`word`: the name, or the full id when another space has it), `{wait: true}` while this computer's name is not known then, or `null` |
| `planCard(action, result)`, `samePlan(shown, now)` | (PC-39: also `ask: false`, `lists` and `next`, the question who leads next) the card of a plan, from the `card` hp put in its `--json` answer (SB-69; an undo's SB-71): `title` (a question), `rows` (`[label, text]`: Starts, Changes, Stops, Stays, Goes; of an undo Back, Goes, Stays), `note` (one dim line), `details` (under "Details": `projects.json`, its diff, "A backup is kept.", hp's other notes), `apply` (the button, or `null`), `error`, `danger` (delete only); with nothing to do the headline and hp's notes, no button. `samePlan`: the same title, rows, note, details, button, Now and After lists and next-lead choices |
| `statusCard(project, result)` | the card of `hp status`: its lines as printed, or the error |

A `result` is what `exec` gives (`{code, stdout, stderr}`); `code: -1` is "could not be run, or no answer in time". From hp the menu reads: the exit code, the **last line of stderr** of a failure (without `hp project: `, `hp: `, `herdr-projects: `; at most 200 characters), and of `hp project … --json` the fields `plan` (strings, the first starting with `Plan: `), `diff` (strings), `changed`, `written` (PC-11) and `card` (SB-69: `{title, button, rows, note, toast, danger?}`, `{toast}` for pause and resume; made by `lib/hp/words.py`, the only source of those words). Nothing else.

**The name in the heading** (SB-75). `views/spaces.js` `startNaming(slug, {title, made})` is called by the runner for a request `{action: "name", project}` (the menu's Rename) and after `make` succeeds; the heading is then `namingRow`: its dot and an input, the problem under it. `commitName` judges (`checkName`, `takenName`) and leaves a `rename` request (`args.naming` for the making's own name, which then shows no toast of its own). "Make it a project" comes from `mods/menu-tasks` (the space menu's entry, `core/menus.js` `spaceMenu({project: true})`), which leaves `{action: "make", args: {space: <window id>}}` in the shared value and runs `projects-sidebar.menu`. The toast's Undo of a making is kept as `{made: id}` under its token and takes back without a card while `undo --next` still says "make it a project" for it.

**A space's menu** (SB-76). `views/spaces.js` `projectEntries(w)` gives `core/menus.js` `spaceMenu` its `project`, `others` or `member`; `mods/menu-tasks` leaves `{action: "join" | "newwith" | "takeout", project, args: {id}}` in the shared value, its popup `projects` (`projects-menu.js`) being the submenu. The runner (`place`, `decide`) asks for the plan and writes at once when it says `ask: false`, else opens the card.

**The flow.** Add a space… (`project-add`) opens a dialog (section 12) that only chooses names, and Take out is on each space in Project settings (section 11a); then, as above, the change is written at once or opens the plan card of the change (New project… writes at once unless a lead is concerned or the window cannot tell, SB-24), with `project` and `args` in its props; the card's button leaves the request, as for an undo. An entry that writes at once leaves a request and runs the command `projects-sidebar.menu`; the sidebar's copy takes the requests (the shared value becomes `[]`, so a second sidebar finds none), runs them one after another and shows one toast each. A toast's Undo button (the command `projects-sidebar.undo-<token>`, `{project, change}` under the token in the shared value `projects-sidebar.undos`) and the "+" menu's "Bring back" (`direct: true`) undo at once; but a toast's button whose `change` is no longer `undo --next`'s newest of that project opens the plan card of an undo instead (SB-81), which runs the dry run; its button leaves the request with the card that was shown; the runner asks for the plan again and writes only when `samePlan`, else it opens the card again with "The plan changed while the card was open: look again".

### 11a. Project settings (spec SB-80)

`views/project-settings.js` `ProjectSettings`, the overlay `project-settings` (`openSettings`, a modal dialog 480 x 720 with no frame of Herdr's), props `{ view, project (slug), title, machine }`. It reads `projects.json` and `.leads.json` while it is open (every 300 ms; who leads is `leadNow`, section 15), closes when the project is gone, and draws: the **Name** field (`checkName`, `takenName` under it; Enter, leaving it or Done sends `rename`), the **Colour** swatches `settings-colour-<name>` (the one in force ringed) and `settings-colour-auto`, the **Spaces** rows `settings-space-<id>` with `settings-takeout-<id>` (`spaceChoices` mode `remove`, closed ones too) and `settings-add` (opens `project-add`), the **Lead** field `settings-lead` (`leadEntry`; opens `project-lead`, or a toast says why not), the switch `settings-news-switch` "News to the lead" (only with a lead; `pause` or `resume`; off: `NEWS_OFF`), `settings-delete` and `settings-done`; Esc closes. It writes nothing itself: each change is a request for the runner of section 11 (`ifAsked` for Take out, so a lead or a last space still gets the card).

**Golden fixtures.** `test/projects/fixtures/sidebar-menu/*.json` with `.expected.json`, by `kind`: `menu`, `argv`, `status-argv`, `toast`, `card`, `status` and, `colours` (`colourItems`). `test/projects/sidebar/project-menu.test.js` runs all of them; `test/projects/integration/test_sidebar_menu.py` runs every `argv` and `status-argv` on the real `hp` (the invented space names of the `new`, `add` and `remove` goldens are mapped to the fake Herdr's real ones) and clicks the real views with the real `hp` behind them (`test/projects/support/menu_e2e.mjs`). A case of kind `argv` and `toast` may carry `args`; `card` and `toast` cases of the four new actions are there too. `test/projects/sidebar/menu-view.test.js` draws the views on stand-ins with a scripted hp.

## 12. The pickers, the typed names and the New project dialog (spec SB-20..SB-24)

Pure code: `mods/projects-sidebar/project-pick.js` (no `herdr` import, nothing throws, nothing it is given is changed). The views are `views/project-dialogs.js` (the dialogs `project-rename` (the narrow strip only, SB-75), `project-add` (Add a space…, tick boxes, SB-76),  `project-new`, and the plan card's opener). The dialogs choose names only: `hpWrite` and, for every change but a new project no lead is concerned in, the plan card (section 11) do the rest. `views/machine-states.js` reads `hc machine ls --json` for the dialog.

| Function | Gives |
|---|---|
| `spaceChoices({mode, project, spaces, projectsText, machine})` | `{rows, empty}`: `mode` is `"new"`, `"add"` or `"remove"` (anything else: `{rows: [], empty: "Nothing to choose"}`); `project` the slug (Add, Remove); `spaces` the window's `spaces()`; `projectsText` the text of `projects.json` or `null`; `machine` this machine's core name. A **row** is `{id, name, in, note, pickable, ref, key, machine, folder}` (`ref`: the word `hp` is given, the name or the space's full id when two share it; `key`: its full id or `null`): `name` is trimmed and NFC, `in` the title of the other project that holds the space (or `null`), `note` the reason it moves or cannot be taken, `pickable` whether a click may take it. Window order; of `new`, the free spaces first, then those a project holds. |
| `projectNamed(projectsText, typed, machine)` | the project that has the typed name, compared as hp does (`schema.fold_name`): `{slug, title, spaces (a Set of full ids), lead (boolean)}` or `null` |
| `takenFrom(projectsText, keys, machine, into)` | what taking the spaces `keys` does to the projects that hold them (but `into`): `{emptied: [titles left without a space], ask}`; `ask`: one of them has a lead, or this machine's name is not known, so the card comes first |
| `withAway(rows, away)` | `away` is `{machine: word}`: that machine's rows cannot be taken, say "add it later" and carry `away`; a machine with no row gets one line of its own |
| `filterChoices(rows, query)` | the rows whose name or `in` holds every word of the query (any letter case); no query keeps them all; not rows: `[]` |
| `checkName(text, current)` | `{name, problem}`: `name` trimmed and NFC, `null` with a problem: `"Type a name"` (not text, or nothing to see in it: no letter, digit, punctuation or symbol), `"Use one line of text"` (a control character or a line break inside), `"That is the name already"` (equal to `current` after the same clean-up; a change of letter case is a change) |
| `checkNew(text, chosen)` | `{name, spaces, problem}`: `checkName`'s problem first, else `"Choose at least one space"`; `spaces` the non-empty names of `chosen`; `name` `null` with any problem |

**Which spaces, and what the row says** (`spaceChoices`). All three offer the spaces of every machine with a non-blank name (SB-76); every row has `ref`, `key`, `machine` and `folder`. Who holds a space is read as the groups of section 8 do (`canonical`, `parseLead`): the first project that names it as its lead (a space lead, or the space of a tab lead) or as a member holds it; a `home` space is held by none and is marked. `add`: the project's own spaces are left out; `remove`: only the project's own are offered; `new`: every space, where a member's note reads "the last one in <title>" when the project has no other, and two spaces of one name stay pickable (given by full id). Notes, in this order of precedence: two or more spaces with the same name (ignoring case and edges, spaces of all machines) → given by full id; while this machine's name is unknown, `"another space has this name"`, not pickable; a name with a control character → `"the name has a control character"`, not pickable (`hpWrite` refuses it); `remove` and the project's lead space → `"the lead's space"`, pickable (the card asks who leads next, PC-37); a home space → `"a home space"`, not pickable (PC-5); the lead's space of **another** project → `"leads <title>"`, pickable (the same); a member of another project → `"moves out of <title>"`, pickable (PC-5; the card repeats it from hp's own plan, and says when that project goes with its last space, PC-36). `empty` (only with no rows): `add` or `remove` with no file (`projectsText` `null`) → `"There is no projects.json yet"`, an unusable one → `"projects.json could not be read"`, an unknown project → `"No such project"` (a name every object inherits is no project); this machine's name not known (`machine` unset or empty: the sidebar has not heard it from Herdr yet; the "+" can be used before) → `"This machine's name is not known yet"`, since no space of the window could be matched to the file; `new` never needs the file (a missing or broken one, or an unknown machine name, means no notes: hp makes the file or refuses, and its plan says what moves); no spaces → `"There are no spaces in this window"`; `add` with every space already in the project → `"Every space is in this project already"`; `remove` with none of the project's spaces in the window → `"This project has no space in this window"`.

**The New project dialog** (SB-24). `views/project-dialogs.js` `NewProjectDialog`: the name field, "What belongs in it" with the number chosen, one row per space (`new-space-<id>`), the line under it (`dialog-said`), Cancel and Create project (`dialog-go`). A taken name draws `dialog-taken` and `dialog-add-to` and turns Create off. Create leaves the request `{action: "new" | "add", project, args: {spaces}}` for the runner of section 11 (`new` with `direct: true`, `add` with `ifAsked: true`, so that hp says whether it asks), or, when `takenFrom` or the target project asks, opens the plan card. It opens from the "+" menu (section 11, `newItems`) with `machine` = this machine's core name.

**Add a folder…** (SB-78). `views/new-folder.js` `Folder`, under the list and outside what scrolls: the row `add-folder`, then the Machine choice (`folder-machine`, two or more reachable machines, New space's order), the field, its one line (`folder-note`) and, outside git, `folder-repo`. The folder is asked with `core/newspace.js` `FOLDER_STATE` on its machine: `dir`, `closed`, `missing`, `denied` or `file`. Create makes it (`mkdir -p`, `NEW_REPO`) and leaves the shared request `newspace.createreq` `{folder, machine, icon, at, then: {action, project, args, ask}}`; the tab bar (`coordinator.js` `makeSpaceAsked`) makes the space, with the Assistant of Skepr settings, and puts the job `{…then, space}` in `projects-sidebar.menu`. The runner (`withSpace`) waits for the space to show in `spaces()` (15 s), adds its word to `args.spaces`, and writes or opens the card as above. New space's Project field is the same request with `then: {action: "join", project}`, run as a space menu's "Add to a project"; the sidebar publishes the titles it offers in the shared value `projects-sidebar.titles` (`null` while the Projects add-on is off).

**Golden fixtures.** `test/projects/fixtures/sidebar-pick/*.json` with `.expected.json`, by `kind`: `choices` (`mode`, `project`, `machine`, `spaces`, `projects` as an object, a string or `null`), `filter` (`rows`, `query`; expected `ids`), `name` (`text`, `current`) and `new` (`text`, `chosen`). `test/projects/sidebar/project-pick.test.js` runs all of them. There is no Python twin: the CLI never offers spaces for a picker. `test/projects/sidebar/menu-view.test.js` draws the dialogs and the "+" on the stand-ins; `test/projects/integration/test_sidebar_menu.py` clicks them with the real `hp` behind them.

## 13. Pinned sessions keep their project (spec SB-25, SB-26, SB-27)

Herdr has no pinned *space*: only a session (terminal) is pinned, and the mod keeps the list of pinned addresses in its own store (`views/agents.js` `pins`). The combined Spaces view draws the pinned sessions in the Pinned group above every space. Pure code: `lib/project-groups.js` (no `herdr` import, nothing throws, nothing it is given is changed).

| Function | Gives |
|---|---|
| `pinMarks(groups, pins)` | `{ tags, above }`. `groups` is `projectGroups(...).groups` (section 8); `pins` is `[{ address, space, lead? }]`, `space` the session's canonical space id, `lead: true` the session a project's header stands for (section 9, `session`). `tags` maps each pinned `address` to `{ project, title, icon }` of the group that holds its space (the lead space or a member), or to `null` (not in a group, or `lead: true`); `title` is the id when the project has none, `icon` `⭐` when it has none. `above` maps a canonical space id to the number of its pinned sessions, only for a tagged session. An entry that is not an object, or has no text `address` or `space`, is ignored; an address seen twice counts once; anything unusable gives `{ tags: {}, above: {} }` |
| `pinTagText(tag)` | the text of the tag: `<icon> <title>`, the title cut to 16 characters (by code point, not by UTF-16 unit; a combining mark or a joined emoji can be cut inside) with `…` as its 16th. The view uses it for a project with an icon of its own; else it draws the lead's sign and `pinTagTitle(tag)`, the cut title alone |

**The views.** `views/spaces.js` `pinInfo()` builds `groups` from every machine's rows (the same `structureFor` as the group drawing, so a tag and a mark never disagree with the groups drawn), finds each group's header session with `headerModel` and calls `pinMarks`; `views/lists.js` says which sessions are pinned (`pinnedSessions`) on every render of the combined view and gives the Pinned group's rows `pinTag`; `views/agents.js` `agentName` draws the tag (id `pin-tag-<address>`, never wrapping, the tooltip `Project <title>`) between the session's name and its space's name; `views/spaces.js` `pinMark` draws the mark (id `pin-mark-<space id>`) after a group space's name. The Agents tab by project gives its pinned rows the tag too (section 25). Narrow rail, Agents tab by state, no `projects.json`, a broken one: no `pinnedSessions`, an empty result, nothing is drawn. A pinned detached session (section 23) is drawn in the Pinned group and not again under its space.

**Golden fixtures.** `test/projects/fixtures/sidebar-pins/<case>.json` (the text of a `projects.json`) with `<case>.expected.json` (`machine`, `ids`, `pins`, `tags`, `above`); `test/projects/sidebar/pin-marks.test.js` runs them with `projectGroups` and `pinMarks`. JS only: `hp sidebar plan` does not draw pins, so Python has no half of this section. The views are run on stand-ins from `test/projects/fixtures/sidebar-pins-view/shop.json` by `test/projects/sidebar/pin-view.test.js`.

## 14. Closed spaces: Repair… and the closed rows of Project settings (spec SB-28, SB-29, PC-24..PC-27)

A space that is closed and opened again has a new id, so a project can name an id the window no longer has. The mod never decides what to do about it; it only shows the entry and runs `hp project repair`.

**`closedEntries(projectsText, project, spaces, machine)`** (`project-pick.js`, pure, never throws) returns `[{ id, name, roles, twins }]` in the order lead, members, links. `id` is canonical (`<machine>/<id>`); only ids of this machine count (another machine's window is not ours to judge); an id is closed when no space of `spaces` (the window's, the ones without a `machine`) has it. Nothing is returned while `machine` is not known, the window has no space at all, the file is unusable or the project is unknown. `name` is the name recorded for the id in `names` (trimmed, NFC; a bare id and a prefixed one are the same key), `null` when none; `roles` is some of `lead`, `member`, `link`; `twins` is how many open spaces of the window have that name (1 is the one `hp project repair` would put in its place). It is the same rule as `mods/projects-sidebar/lib/hp/stale.py`; hp has the last word (the plan card shows what it will do, and `hp` also judges the folder and the other projects, which the mod does not know).

**The menu.** `menuItems({ open, lead, stale })` adds `{ id: "repair", label: "Repair…" }` after Project settings… when `stale === true`; `views/spaces.js` passes `closedEntries(...).length > 0`. The popup is one row taller. The entry opens the plan card of `hp project repair --json --dry-run -- <title>` (`hpWrite("repair", title, "plan")`; `args` are ignored), its button runs the same with `--yes` after the same-plan check of section 11. Titles and words: the card is hp's (SB-69: "Repair <title>?", Changes and Stays; "Repair the project" only for a card with no plan), button "Repair", toast "Repaired <title>". A plan that replaces nothing has no button.

**The closed rows.** `spaceChoices({ mode: "remove", … })` (Project settings' Spaces) adds rows after the window's, one for each closed **lead or member** entry (not a link-only id): `{ id: <canonical id>, name: <recorded name, or the id without its machine>, in: null, note, pickable, closed: true }`. The view draws `<name> (closed)`. `note`/`pickable`: a closed lead "the lead's space" (pickable: the card asks who leads next, SB-76); two closed entries with one name "another closed entry has this name" (not pickable); a closed entry whose name a pickable open row has "an open space has this name" (not pickable). A click goes to the plan card of `remove` with `args.space` = `name`; `hp project remove` takes a closed entry by that name (PC-26). Rows of the other modes never have `closed`.

**Golden fixtures.** `test/projects/fixtures/sidebar-menu/`: `menu-stale*` (the entry and the height; not offered for another machine's id, an empty window, an unknown machine), `argv-repair-*`, `card-repair*`, `toast-repair-*`; `test/projects/fixtures/sidebar-pick/`: `choices-remove-closed*`, `choices-add-closed-not-offered` and a new `kind`, `closed` (`project`, `machine`, `spaces`, `projects`; expected `entries`), `closed-entries*`. The argv goldens of `repair` also run on the real `hp` (`test/projects/integration/test_sidebar_menu.py`, class `Words`).

## 15. Make lead… (spec SB-30..SB-33)

Pure code in `project-pick.js` (`leadChoices`, `leadEntry`) and `project-menu.js` (`menuItems`, `hpWrite`, `resultToast`, `planCard`); the dialog is `views/project-dialogs.js` `LeadDialog` (the overlay `project-lead`, props `{ view, project (slug), title, machine }`, opened by `openLeadPick`). Nothing throws and nothing it is given is changed.

| Function | Gives |
|---|---|
| `leadEntry({project, spaces, projectsText, machine, bound, session})` | `{label, disabled}`: `label` is `"Set lead…"` for a project with no lead, `"Choose a lead…"` for a bound lead whose session is closed (`session` empty), else `"Make lead…"`; `disabled` is `null` or the reason, in this order: no file → `"There is no projects.json yet"`, unusable → `"projects.json could not be read"`, an unknown project → `"No such project"`, `machine` not text → `"This machine's name is not known yet"`, a lead whose space is on another machine (its canonical id does not start with `<machine>/`) → `"The lead is on another machine"`, a lead whose space is not among this machine's named spaces of the window → `"The lead's space is not in this window"`, a tab lead that is not bound and whose tab is not among the space's tab names → `"The lead's tab is not in this window"`, none of the project's spaces in the window → `"This project has no space in this window"`. Junk gives the first. |
| `leadChoices({project, spaces, projectsText, machine, data, bound, session})` | `{rows, current, empty}`: the project's spaces (its lead's space and its members that are not `tab:` refs) that this machine's window holds and names, in window order, each as a `space` row followed by one `tab` row per **named** tab (name trimmed, NFC); a tab in which `data` (as for 9.1) shows several sessions of the person's (no Assistant, no task's agent) has one `session` row for each instead, labelled by what each is called (role and what it is on, else its program; two of one name by their place, `Claude Code (2)`), never by its address; a last `none` row only when the project has a lead. `current`: the label of the lead now (`"<space>'s Assistant"`, `"tab <name> in <space>"` or the session's) or `null`; for a bound lead it is the row that holds `session`, so none when that is closed. `empty`: the same reasons as `leadEntry`, or `null`. |
| row | `{id, kind, space, tab, label, note, pickable, current}`: `id` is `space:<id>`, `tab:<id>#<name>`, `session:<terminal>` (with `terminal`) or `none`; `space` and `tab` the names hp is given (`null` for `none`, `tab` `null` for `space`); `label` `"<space>'s Assistant"`, `"tab <name> in <space>"`, `"<session's name> in tab <name>, <space>"` or `"No lead"`; `note` and `pickable` as in section 12: `"the lead now"` (not pickable, `current` true), `"another space has this name"` (the space and its tabs, ignoring case and counted over **every** space of the window, remote ones too, as hp's `Spaces.find` does; `spaceChoices` counts the same way), `"the name has a control character"` (the space, its tabs; or the tab; also in `spaceChoices`: `hpWrite` refuses such a name), `"another tab in this space has this name"` (both tabs), `"a # in the space's name would be read as the end of another space's name"` (the tabs of a space whose name has a `#` after the name of exactly one other space: hp's `find_tab_lead` would stop at the shorter name; a name two spaces share is skipped by hp), and for `none` `"the spaces stay a group"` (pickable). `filterChoices` matches the words against `label` when a row has one. |

`menuItems` takes `lead`, the `leadEntry` answer (SB-79): its first entry is "Choose a lead…" when that says `"Set lead…"` or `"Choose a lead…"`; the menu has no other lead entry, and the lead is changed in Project settings (section 11a). Choosing a disabled entry closes the popup and shows a toast `{title: "<label> is not available", body: reason, level: "info", timeout: 8000}`.

`hpWrite("lead", project, how, args)`: `args` is `{kind: "space", space}` → `["project","lead","--json",<how>,"--space=<space>","--","<project>"]`, `{kind: "tab", space, tab}` → `"--tab=<space>#<tab>"`, `{kind: "session", terminal, space, tab}` → `"--session=<terminal>"` (the terminal has to look like an address), `{kind: "none"}` → `"--none"`; anything else (no `args`, not an object, an unknown or missing `kind`, a name that is not one line of text) gives `null`. Other keys of `args` (`was`) are ignored. `resultToast("lead", …, args)`: written → `"<space>'s Assistant now leads <project>"` / `"Tab <tab> in <space> now leads <project>"` / `"The session you picked in tab <tab>, <space> now leads <project>"` / `"<project> has no lead now"` (without usable `args`: `"The lead of <project> changed"`), body the line of hp's `card.toast` (SB-69), else the undo hint; nothing to do, refused and no answer as for the other actions ("change the lead of <project>"). `planCard("lead", result)`: the card of every action (SB-69), made by hp: "Make <who> the lead?" with what starts, changes or stops, and who may then write to whom (SB-83), the button `"Make lead"` (`"Remove lead"` for `none`, "Remove the lead of <project>?"); with no plan the title is "Change the lead". `samePlan` compares the rows, so a lead that changed while the card was open shows the card again.

**Golden fixtures.** `test/projects/fixtures/sidebar-pick/lead-choices-*` (kind `lead-choices`) and `lead-entry-*` (kind `lead-entry`; both take `project`, `machine`, `spaces` with `tabs`, `projects`), `test/projects/fixtures/sidebar-menu/menu-lead-*` (kind `menu` with `lead`), `argv-lead-*`, `toast-lead-*` and `card-lead-*` (with `args`). The `argv` goldens also run on the real `hp` (T-SB-40).

`leadNow({project, spaces, projectsText, keptText, machine, data})` (SF-252) → `{bound: true, session}` for a project led by a session that is noted in `.leads.json` (`keptText`; `session`: its address, `null` when closed), else `null`: what `leadEntry` and `leadChoices` take as `bound` and `session`, worked out from the files as they are now, so that an open page and the picker opened from it follow a change. `farFromLead(projectsText, project, machine, keys)` → how many of the spaces `keys` are on another machine than the lead (the Add dialog's line, NEWS-19).

### 15.1 "Add a lead" on the heading (spec SB-82)

| Function | Gives |
|---|---|
| `leadOffered({project, spaces, projectsText, machine, gone})` | `true` when the project has no lead, `leadEntry` says "Set lead…" and is not disabled, and the project records two or more spaces without the `gone` closed ones. Junk: `false` |
| `offerItems({project, spaces, projectsText, machine})` | the entries of its menu: `space:<id>` for the Assistant of each space here (six at most, with the `args` for `hpWrite("lead")`; `disabled` with the picker's reason), `pick` ("A session of your own…", or "Another Assistant or a session…" when some are left out), a separator, `later` ("Not now", `quiet`) |

The view: `views/spaces.js` `offersLead` and `offerButton` (`project-offer-<slug>`), the popup `project-lead-offer` (`LeadOffer` in `views/project-menu.js`, opened by `openLeadOffer`, `OFFER_WIDTH` wide). An Assistant opens the plan card of `lead`, `pick` the picker, and `later` leaves `{action: "later", project}` for the runner of section 11, whose list adds the slug to `localStorage` `projects.no-lead-offer` (a JSON list of slugs, per window like `projects.folded`); a project just made takes its slug out of it. Tests: `test/projects/sidebar/lead-offer.test.js`.

## 16. Delete project… (spec SB-34..SB-38)

Pure code in `project-menu.js` (`menuItems`, `hpWrite`, `resultToast`, `planCard`); the view is `views/project-menu.js` (`PlanCard`) and `button(…, danger)` in `views/project-dialogs.js`. Nothing throws and nothing it is given is changed.

| Function | Gives |
|---|---|
| `menuItems(…)` | the entries of section 11 (and 14), then **a separator and `{ id: "delete", label: "Delete project…" }`**, always (even for a paused project, with or without a lead); `menuHeight` counts it like any row |
| `hpWrite("delete", project, how)` | `["project","delete","--json","--dry-run"|"--yes","--",<project>]`; `args` is ignored; a project that is not one line of text gives `null` (a title that starts with "-" stays a name after "--") |
| `planCard("delete", result)` | as for every action (SB-69: "Delete Shop?", Stays, Goes, `apply`: **"Delete project"**), and, **when hp says the plan changes something**, `danger: true` (the words are in the goldens `card-delete*`). Without a plan (a refusal, no such project, no answer, "nothing to do") the card has no `apply`, no `danger` and hp's one line; its title is "Delete the project". The `danger` key exists **only** on this card |
| `resultToast("delete", project, result)` | written: `{title: "Deleted <project>", body: the card's `toast` (or ""), level: "success" (no state colour, SB-70), timeout: 30000, action: {name: "projects-sidebar.undo", label: "Undo", project}}`; nothing to do, refused, failed and no answer as for the other actions ("delete <project>") |

`danger` is read only by the view: the card's button is drawn red (`t.blocked ?? t.ansi1`, white text), Cancel gets the lit look, and **`Enter` does nothing on a card with `danger`** (`PlanCard.enter`); the button's click, or Cmd+Enter (Ctrl+Enter on Linux, `lib/main-key.js`), runs `press`, which leaves the request `{action: "delete", project, shown: <card>}` once. The runner (`MenuRunner.one`) asks hp for the plan again and writes only when `samePlan`. The dialog of a delete card is 520 x 500, with no frame of Herdr's: the card draws its own, as tall as what it says (SB-74).

**Golden fixtures.** `test/projects/fixtures/sidebar-menu/argv-delete-*`, `card-delete*`, `toast-delete-*`, and the `menu-*` cases (their `items` and `height` have the new entry). The `argv` goldens run on the real `hp` (T-SB-46); `card-delete-refused` carries the stderr of the real guard and a test compares it with the real hp's.

## 17. Dragging a project's header (spec SB-40..SB-43)

A project is not a thing Herdr knows: section 8 draws a project's spaces gathered under a header, the projects in the order of their first spaces in Herdr's list and above every space of no project. So a project's place among the projects **is** the order of its spaces, and dragging the header moves those spaces with Herdr's own `space.move {id, index}` (the command a space drag runs; `index` is the 1-based place the space ends in, counted in the window's whole list of spaces). Nothing is written to `projects.json` and `hp` is not run. Pure code: `mods/projects-sidebar/project-drag.js` (no `herdr` import, nothing throws, nothing it is given is changed).

| Function | Gives |
|---|---|
| `planMoves(order, group, anchor, side)` | `{ final, steps }` or `null`. `order`: every space id in Herdr's order (no duplicate); `group`: the ids to gather; `anchor`: an id outside the group; `side`: `"before"` or `"after"`. `final` is the order with the group directly beside the anchor in the order it had; `steps` are the fewest `{ id, index }` that give it, to be run one after the other (the longest run already in the right order stays; on a tie the group's own spaces are the ones that move; each moved space goes directly after its predecessor in `final`). No step when nothing changes. |
| `projectDrop({ order, layout, groups, blocks, project, over })` | `{ steps, final, item, side }` or `null`. `layout`, `groups`: `projectGroups(...)` of one machine's rows (section 8); `blocks`: `{ <block id>: [ids of its rows] }` (a row and the worktree rows that hang from it); `over`: any space id of the row under the pointer. |

**The drop rule.** Only projects move among themselves (SB-66): the row under the pointer belongs to a project (its header and its rows), or to a space of no project, which stands for the last project. A drop **never lands inside a project**: the dragged one goes before the other when that one stands above it, after it when below. The gap is the one beside it among the projects without the dragged one. In Herdr's order the project's spaces are put **directly after the last space of the project above the gap that still stands before the first row of the project below it** (a worktree hangs from its main row and its own place does not count; with no project above, directly before the first row of the first one). So after the steps `projectGroups` gives the old layout with the project in that gap, whatever order the other items' spaces have. A drop on the project itself (its header or one of its rows, or a row of no project when it is already the last) gives `item: null` and no step; an `over` that is not in `layout` (another machine's row, an unknown id) gives `null`. The project's spaces are those `projectGroups` lists, that is the **live** ones: a closed member is not in the window and is not moved.

**Machines.** Each machine's rows have their own `layout` and so their own header; the view only takes rows of the dragged header's own machine as targets (Herdr moves spaces within a machine), and the other machines' spaces are in `order` but never move. The `index` follows the space drag's own convention (the place in the window's whole list); whether Herdr counts a remote machine's spaces in it is not checked here (L-37.2 looks at it with two machines).

**A space's row** (`dropAt`): dragged within its block (a project's rows, or the rows of no project) it moves as ever. A row of no project over a project's row, heading or closed row is put at the top of No project, where its line is drawn; a project's row over one of no project has no line and does not move.

**The view** (`views/spaces.js`): a left press on a header starts `dragProject`; the pointer over any other row (or another project's header) of the same machine sets the target and draws the accent line (`project-drop-line`, in a wrapper `project-drop-<n>` around the whole item) above or below it; the release over a row or a header runs `projectDrop` again on the rows of that moment and runs its steps one after the other (the first failure stops them); a release over nothing cancels. A press that never leaves the header stays a click (SB-16). The chevron and the "…" stop the press and start no drag; a release over one of them (or over a header's chevron, whatever header) ends the drag as a drop on that header. The rows for the drop are kept per machine (a project on two machines is a group on each, with the same slug) and the drop uses the dragged header's own machine's.

**Golden fixtures.** `test/projects/fixtures/sidebar-drag/<case>.json` (the text of a `projects.json`) with `<case>.expected.json` (`machine`, `ids` the rows in drawn order, `order` every space in Herdr's order, optional `trees` for worktree blocks, `project`, `over`, `expected`: `{ side, item, final, steps }` or `null`); `test/projects/sidebar/project-drag.test.js` runs them with `projectGroups` and `projectDrop`. JS only: `hp sidebar plan` does not draw drags. The view is run on stand-ins by `test/projects/sidebar/project-drag-view.test.js`.

## 18. Closed and reopened spaces in the group (spec SB-44..SB-49)

The mod works out what each recorded id means **itself**, from `projects.json` and the window; it runs no `hp` for it.

### 18.1 The rule

`lib/space-identity.js` (pure; like `lib/project-groups.js`, copied into the mod by `bin/sync-shared`) is the twin of `mods/projects-sidebar/lib/hp/identity.py` (PJ-44). `resolve({recorded, names, folders, live, local, complete, holders, machines, openIds})` gives `{<recorded id>: {state, live, candidates, target, basis, reason, holder}}`, the keys and values of the Python `Resolution.to_dict()`; `norm` and `aliases` (`{open id: recorded id}` for reopened ones) are twins too. **An exception to the twin rule:** `identity.word` (the word a person reads for a state, used by `hp` through `stale.py`) has no JavaScript twin: the window never shows that word; `test/projects/unit/test_identity.py` (T-ID-22) still tests the Python one. `fileInputs(root, machine)` builds `recorded`, `holders`, `names` and `folders` from the parsed file (leads, members that are not `tab:` refs, link ends; a lead or member holds; `home` is recorded and held as `""`); `sidebar.file_inputs` is its twin. Goldens: `test/projects/fixtures/space-identity/`, one format for both runners. `norm` strips the characters Python's `strip()` strips, not JavaScript's `trim()`.

### 18.2 The window

`{rows: [[<canonical id>, <name>, <folder>]], complete: <bool>, machines?: {<remote machine>: <connected>}}`. The view builds it from `spaces()` and `machines()` (no call leaves the window): `complete` is true when the layout of this machine (`name: null`) is neither `loading` nor `unavailable` and a space of this machine is listed; a remote machine is connected when its layout is `ready`. A space the sidebar has not drawn yet (`ordered()` holds a new one back for at most 1.5 s) is left out unless the file records it under that id. A window that is not an object with a list `rows` is no window; a row without a text id is dropped; a name or folder that is not text is empty.

### 18.3 The group

`projectGroups(jsonText, machine, ids, window)` (twin: `project_groups`). Without a window: section 8.3 as it was. With one, for every project in file order, the recorded spaces (lead, then members) are resolved:

- live or reopened: the **open** id is the recorded one or its match; it is kept when it is in `ids` and not taken by an earlier project, once;
- closed, ambiguous or unknown: the recorded id is kept as a **dead** entry when its machine is the machine of one of `ids` (the section being drawn) and it is not taken.

A group needs one kept open space and two kept entries in all. `groups[]` has the fields of 8.3 (`lead` and `members` are **open** ids) and, only when not empty, `dead: [{id, name, state, role}]` (`id` recorded; `name` recorded, trimmed and NFC, or `null`; `role` `lead` or `member`) and `reopened: {<open id>: <recorded id>}`. Dead ids are taken like open ones (the first project wins); `layout` and `ungrouped` speak of `ids` only.

`goneSummary(group)` -> `{rows: [{id, label}], text, lead}`: `rows` the closed and ambiguous entries, `label` `"<name or id without machine> · <state>"`; `text` `"N spaces, M closed[, K ambiguous]"` (a part with 0 is left out; N = open + all dead, unknown included) or `null` without a row; `lead` `"lead closed"` / `"lead ambiguous"` or `null`. `windowAliases(jsonText, machine, window)` -> `{open id: recorded id}` for the whole file; `recordedSpaces(jsonText, machine)` -> the `Set` of recorded ids. None throws.

### 18.4 What the view does

- **Dim rows** (`views/spaces.js` `goneRow`): after the group's open rows, indented like them, id `gone-<slug>-<recorded id>`, dim; not drawn when folded; a click runs `openPlan("repair", {project: <title>})` (section 14's card). During a project drag the row stands for its group, like the header.
- **Header**: `goneSummary().lead` after the state mark's place; `text` in place of the folded number. A dead lead gives `lead: null`, so section 9's model is that of a project without a lead.
- **Reopened rows**: the tooltip `"<name>\nreopened, not saved yet"` on the row and its name, wherever the space is drawn (the narrow rail has no names), except on a space the file records under its own id. `leadMark` looks a row's own id up and then the recorded id it was reopened as.
- **Pins** (section 13) use the groups, so they follow open ids with no change. **Drag** (section 17) sees open ids only.
- **Pickers** (sections 12, 14): `spaceChoices` treats an open space reopened from an entry **of this project** as held by it: `remove` lists it as an ordinary row (a lead with its note) and leaves its recorded id out of the `(closed)` rows; `add` does not offer it. When another closed entry has the same name, the row and that entry cannot be taken ("another closed entry has this name", "an open space has this name"). One reopened from **another** project's entry has in `add` and `new` `in: <title>` and `note: "reopened space of <title>: it will read closed there"` and can be taken. A reopened `home` id changes nothing. `leadChoices` and `leadEntry` are unchanged.
- **Repair…**: the menu's `stale` is true when `closedEntries` (unchanged: this machine, link ends too) is not empty, or the group has a `goneSummary` row or a `reopened` entry (which includes a connected machine's section).
- **Cost**: the aliases and each section's structure are kept while the file's text and the window (ids, names, folders, machines) stay the same.

### 18.5 `hp sidebar plan --json`

`spaces: {<recorded id>: {state, live}}` from `Resolver.identity()` on the model `hp` loads (SB-48); `{}` when there is none. `structure` stays the structure with every named space present.

**Goldens.** `test/projects/fixtures/sidebar-structure/id-*`: `<case>.expected.json` has one more input, `window`; both runners pass it; the CLI's `structure` test skips them (it has no window). `test/projects/fixtures/sidebar-pick/choices-remove-reopened`, `choices-remove-reopened-with-a-closed-namesake`, `choices-remove-reopened-lead-with-a-closed-namesake`, `choices-new-reopened-says-whose`, `choices-add-reopened-not-offered`, `choices-remove-same-name-without-a-folder-stays-closed`, `closed-entries-reopened-and-ambiguous`.

## 19. The add-on switched off (spec SB-50)

The mod imports its copy of `lib/addons.js` (`addons.js`, listed in `lib/COPIES`; never edit the copy) and asks `on("projects")` at each draw. While it is false, `views/spaces.js` gives the rest of the views empty lead marks and an empty file text, so everything built from `projects.json` is absent (section 8: "drawn exactly as before"), and the "+" makes a new space at once (no menu, SB-73). The mod's own saved state (folded projects) is kept for when the switch is on again.

## 20. The project's colour and its line (spec SB-51)

**The colour** (`mods/projects-sidebar/project-colour.js`, pure: no `herdr` import, nothing throws):

```js
fnv1a(text)              // -> FNV-1a 32 bit of the UTF-8 bytes of text (a lone surrogate counts as U+FFFD), an unsigned integer
projectColour(id, text) // -> { index, name, hue, dark, light, picked } | null; the pick of `text` (a projects.json text, optional) wins,
                         //    else index = fnv1a(id) % 8; null when id is not a non-empty string
colourHex(id, dark, text) // -> "#rrggbb" of that colour in the dark (true) or light theme, or null
pickedColours(text)      // -> { <slug>: <name> } (frozen): every project whose `color` is one of the eight names exactly (PJ-45); {} for an
                         //    unusable file (section 2's checks); the last text's answer is kept, so a view may ask on every draw
pickedColour(text, id)   // -> that project's picked name, or null
COLOUR_NAMES             // the eight names, in index order (hp's schema.COLORS is the same list)
lineColour(hex, dark)    // -> the project's line: that colour at 45 % (dark) or 40 % (light)
quietFill(foreground)    // -> the grey behind the Lead button, or null
COLOURS                  // the eight, in index order, frozen
```

| Index | Name | Hue | Dark (L 0.74, C 0.12) | Light (L 0.55, C 0.13) |
|---|---|---|---|---|
| 0 | olive | 115° | `#a8b455` | `#707900` |
| 1 | teal | 185° | `#31c3b5` | `#00897b` |
| 2 | cyan | 220° | `#39bcdf` | `#0081a5` |
| 3 | blue | 255° | `#75aef5` | `#3772bb` |
| 4 | indigo | 280° | `#9ca2f5` | `#6466bb` |
| 5 | violet | 308° | `#c096e5` | `#875aab` |
| 6 | pink | 345° | `#e08bbc` | `#a54f83` |
| 7 | copper | 50° | `#e79363` | `#ac571d` |

The id is the project's slug in `projects.json`; the hash is over its UTF-8 bytes, so the web app or another machine gets the same colour from the same id, with no state. Contrast (WCAG 1.4.11, 3 : 1): dark 7.3 to 8.2 : 1 on the chrome `#17171a`; light 4.0 to 4.8 : 1 on the chrome `#f6f6f7`. Golden: `test/projects/fixtures/project-colour/ids.json` (`{ colours: { <id>: { hash, index, name } } }`, computed by a separate Python implementation; the example ids `project-a`..`project-h` get eight different colours), run by `test/projects/sidebar/project-colour.test.js`.

**A colour picked by hand** (spec PJ-45, SB-55, SB-56). `projects.<slug>.color`, one of the eight names, wins over the hash: every caller that draws a project's colour passes the `projects.json` text as the third argument of `colourHex` (`views/spaces.js`: the heading's square, the project's line; the chips of the scope strip take it from the same function). The hash stays the automatic colour; nothing writes a colour but `hp project set <project> color <name>` and the swatches of Project settings (section 11a), which run it. Golden: `test/projects/fixtures/project-colour/picked.json` (`{ cases: [{ name, projects: <text>, picked, colours: { <id>: { name, index, picked } } }] }`, computed by `mods/projects-sidebar/lib/hp/schema.py` `COLORS` / `auto_color`), run by `project-colour.test.js` and `test/projects/unit/test_project_color.py`; the latter also checks `auto_color` on `ids.json` and that `COLORS` is the palette of `project-colour.js`. The web app's Tasks view draws the picked colour too.

**Which spaces belong to a project** (SF-226; `projectBlock`, `looseBlock`, `strip` and `blockGap` in `views/spaces.js`), not while the add-on is off (section 19). Every project with an open space is drawn this way, of one space too (SB-65, which removed the square a lone space had and `soloProjects`); the rail has only the last-named line:

- An open project is one wrapper `project-body-<slug>` with its heading, its rows and the line `project-line-<slug>`: 2 px, at 11 px from the left (under the centre of the heading's square), from just under the heading to 6 px above the end, in the project's colour at 45 % (dark) or 40 % (light) (`lineColour` in `project-colour.js`). A folded project has the wrapper and no line. A heading has no margin of its own.
- Every row of a project (spaces, closed spaces' dim rows, sessions) starts 15 px further right. The strip left of it (`strip-space-<id>`, `strip-gone-…`, `strip-ag-<address>`, `strip-tab-…`) is part of the row: a click, a right click, a space's drag and a project's drag do what they do on the row. A worktree keeps its further 14 px.
- A space of no project stands at the left edge with no mark, below every project, under the words "No project" (10 px above them, 24 px high, 11 px dim; SB-66).
- Gaps above a block, by what stands above it: after an open project 8 px. Else, with nothing above, 6 px before a heading and none before a space; else 8 px before an open heading, 6 before a folded one and none before a space. With `machine_tags` what stands above carries over from machine to machine; under a machine's header it starts anew. The words and the dashed line of the scope keep their own margins.
- In the narrow rail a soft 2 px line (`project-line-<first space id>`) runs beside each project's numbers; the numbers count the list as drawn (the projects first, then the rest, across machines), and a 1 px line (`no-project-rail-<machine|local>`) stands before the numbers of no project. It is drawn with the project scope on or off (SB-65). A right click on a number opens the space's menu (`mods/menu-tasks`), and for a project's space its props carry `heading: { space, project }`, drawn as a first line above the rows, "shop-api · Project A" (the space's name is cut first).
- The theme is dark unless Herdr's `settings().dark` is `false` (as every mod's `ui.js` reads it).
- Tests: `test/projects/sidebar/project-line-view.test.js`.


## 21. The project scope: the chip strip (spec SB-52)

On only while `project_scope` is `true`, or Settings' switch says so (section 10), the add-on is on (section 19) and `projects.json` is usable; else nothing of this section is drawn and the keys do nothing.

**The pure part** (`mods/projects-sidebar/project-scope.js`; no import, no file, no clock, never throws):

```js
stripChips({ projects, scope, width, recent })   // -> [{ kind: "all", picked }, { kind: "named" | "ring", project, title, name | letter, count, picked }, …, { kind: "more", count, hidden }]
scopePlan(layout, scope, moment)                // -> [{ item, folded? }, …, { line: [block ids], open }, …]
scopeOf(saved, projects)  picked(current, project)  keyTarget(n, projects)  ringLetters(projects)  touchRecent(recent, project)
parseRecent(text)  menuProjects(projects, filter)  lineText(title, names)  chipName(title)  namedWidth(title, count)  ringWidth(count)
```

- `projects`: `[{ project, title, blocked }]` in the sidebar's order (each machine's, this computer first); `blocked`: its sessions that wait.
- Sizes (`SIZES`): strip 26, sides 8, gap 4, chip 20, "All" 32, ring 20 (+14 with a count), "+N ▾" 40, a named chip 28 + 5.67 a character
  (+18 with a count); usable width = the sidebar's width − 16. Rules in SB-52: names; else rings but the picked; else rings by priority
  (waiting, recent, order) and "+N", a waiting one never hidden; in a strip too narrow for the picked chip's name beside the waiting rings
  and "+N", the picked chip is a ring too (drawn as picked).
- `scopePlan`: no scope: the layout as it is (the person's own folds). A scope: the picked group first (open,
  unless flipped for the moment), every other group folded (unless flipped), then one line of the other blocks, open only for the
  moment (`moment = { flipped: [slugs], line }`, reset at every change of scope).
- `ringLetters`: per project the first of its word starts, then its other letters, that is not another project's first; upper case.

**The view** (`views/spaces.js`, `views/lists.js`, `views/ui.js`):

- `lists.js`: the strip (`scope-strip`) after the tab bar, on the Spaces tab and on the Agents tab in both its orders (section 25), or once
  after the spaces' header with `combined: false`; none on the rail. It sets `spaces.waitingOf(w)` (a space's waiting rows) and `spaces.hiddenWaiting(w)` (adds a folded-away
  space's waiting sessions to the next-agent order).
- Ids: `scope-chip-all`, `scope-chip-<slug>`, `scope-ring-<slug>`, `scope-more` (in a popover `scope-more-menu` with `scope-more-list` and
  rows `scope-menu-<slug>`; Enter in its filter picks the project when only one is left), `scope-line`, `scope-avatar-all`, `scope-avatar-<slug>`, `scope-rail-line`. Tooltips: the full title and
  "Ctrl+Alt+n" for the first nine.
- `projectRows` draws a machine's items in `scopePlan`'s order (also a machine with no project: all its spaces go into the line); a project drag is off
  under a scope (no drop line, a label press starts none), and so is a space row's drag (a click still selects the space); a folded label is a folded
  heading (section 23) and the line shows its number (`CountPill`); `resized` redraws on any width change then (the chips go by what fits); a scope-folded label's chevron calls `flipForNow`; the line is `scopeLine`.
  `railAvatars` and `railRows` draw the rail (a project's numbers have its line beside them, section 20).
- State in `localStorage`: `lists.scope` (the slug, `""` for All) and `lists.scope.recent` (a JSON list, at most 20); the person's own folds
  stay in `projects.folded`, untouched by the scope.
- Commands: `projects-sidebar.scope-0` … `scope-9` through the mod's `nextCommand()` loop (`MenuRunner`'s `onOther`); `keys.json` binds
  `ctrl-alt-0` … `ctrl-alt-9` to them in `layout:skepr` (listed in `lib/addons.json` under the add-on `projects`), whether the
  setting is on or not; off, the command does nothing. `core/keys.js` names them for the Keybinds list ("Show every project", "Show only
  project n", group Spaces).

Goldens: `test/projects/fixtures/project-scope/strips.txt` (the pure strips) and `test/projects/fixtures/sidebar-scope-view/strips.txt` (the strips as
the view draws them), 2, 5 and 12 projects, 268 and 391 px, nothing picked and Project A picked; `UPDATE_GOLDEN=1` writes them again.

## 22. Machines as a small tag (spec SB-57)

On only while `machine_tags` is `true` (section 10) and the sidebar knows another machine than this computer (a space of it is open, or `hc machine ls` lists it); with one machine nothing of this section is drawn. It works with `project_scope` on or off; nothing else is switched on by it.

- **No header row.** The 26 px row of a machine (its icon, name, state, "+", dot and chevron) is not drawn, on this computer and on the others, in the wide sidebar and on the 76 px rail (the rail draws avatars and numbers only). The rows keep their order: this computer's first, then each other machine's in name order, each machine's projects and dashed line as before (a project on two machines is a group on each).
- **The tag.** After the name of a space of another machine (not a worktree row under its main space, on the same machine): the machine's name as it is in `hc machine ls`, 11 px (`TEXT.caption`), dim, at most 96 px, the name cut with "…" before the reason; element id `machine-tag-<space id>`. The space's name is cut at 104 px instead of 150 px to make room. A space of this computer has no tag. **The same tag stands after a project's label and after the dashed line of a scope when they are another machine's** (a project on two machines is a group on each, and the header no longer tells them apart; ids `project-tag-<project>-<machine>`, `scope-line-tag-<machine>`).
- **A machine that is not connected** (asleep, connecting, … and one `hc machine ls` does not list, as the old header judged it): its spaces keep a dim look, a worktree row too: the name is dim and the tag says why, "vm-2 · asleep".
- **Gone with the header:** the fold (`machines.folded` in the mod store is not read while tags are on, and is not written or cleared, so it applies again when the setting is off) and the "+" (a space on another machine is made through New space, whose Machine choice is there with two or more machines). This sidebar's header never had a menu; the machine's rename and order menu belongs to spaces-chat, which the window does not show while the Projects add-on is on, so nothing is lost here.
- **A machine with no open space** is one 28 px dim line after all the rows (nothing on the rail): "vm-2 · asleep" (or its other state), "vm-2 · Loading…", or, when it is connected and empty, "+ New space on vm-2" (a click opens New space aimed at it, as the old "New space there" did). This computer's own placeholder stays where it was ("Loading…", "+ New space").
- **Not changed:** the web app, the plain left panel (Projects off), the brand block, Search, voice, the chip strip, colours, the "Needs you" block.

Golden: `test/projects/fixtures/sidebar-machine-tags-view/<case>.txt` (the list's rows as words, one per case: tags with the scope, plain, off with the scope, off plain, asleep, connecting, an unlisted machine, a project on two machines open and folded, the rail); `UPDATE_GOLDEN=1` writes them again.

## 23. Which sessions the lists show (spec SB-58)

Herdr's `agents()` holds only agents in a terminal pane. A chat session (an Assistant's too) and a task worker have no pane, so both lists also read `terminals()`.

| Function (`core/session-list.js`, pure; `project-header.js` passes them on) | Gives |
|---|---|
| `detachedByTab(terminals, panes)` | tab id -> its detached agents, a list: one for each chat pane there that shows one (label `herdr.chat`), in pane order, so a lead's chat beside the Assistant's gives both; without any, the one tied by the label `herdr.coordinator.tab` or `herdr.tab` (with the machine's prefix); only an agent program without a `parent`; a live one wins over a finished one, which is there only alone |
| `tabSessions(tab, mine, paneAt, detached)` | the rows of one tab, in pane order: its `agents()` as `{ a }` and, unless the tab is settled, its detached ones as `{ term }`: those in a chat pane there, or, in a tab without any other, the one a label ties. With several in the tab a `{ term }` has `pane`, its chat pane, which a click opens |

**The Agents tab** (`views/agents.js` `sessions`) walks every space's tabs with `tabSessions`, keeps a detached one only while it is `live`, and gives it the shape of an `agents()` entry (`pane: null`, status by `detachedStatus`). Under each entry stand its live child agents, from an index by `parent` built once per render (another machine's bare parent is read as that machine's terminal: always for a task's terminal, else when that terminal is in the list); a terminal that is itself an entry is not repeated as a child. A live terminal with the label `herdr.task` that no entry holds (its parent is not listed; a reviewer or helper too) is an entry: under the space of `herdr.task.space`, else in the last group "Other task workers"; without a tab its click runs `terminal.peek`. The tab has no number. How the rows stand: section 25. `setAgentOrder` gets only the addresses of `agents()`.

The view is run on stand-ins by `test/projects/sidebar/agents-tab.test.js` and `agents-project.test.js`.

**Words for states.** Every state mark of both lists, a space's line, the rail and a project's header is a word of `core/session-state.js` drawn by `state-mark.js`: no tint, no red bar, no coloured title. A row's program icon is there only while the pointer is on it. No row shows a session's address. A project's number (heading, scope line) and its dot (chip, ring, menu, rail) are red for what asks or is stuck and green for tasks to accept, those only when nothing asks. A folded project's word leaves out the questions its red number counts, never an error. Tests: `test/projects/sidebar/words-view.test.js`.

**A project's heading** (SF-191, `projectHeader` and `leadButton` in `views/spaces.js`): the dot in the project's colour (`project-dot-<slug>`), the name, the chevron (only folded, or under the pointer), what waits (`project-waits-<slug>`, "2 waiting" or "1 ready", a click opens Tasks; `project-state-<slug>`, a session's word when folded), and at the right the button `project-lead-<slug>`, only with a lead in the window ("No lead" when its session is closed, section 9; with no lead and two or more spaces the grey "Add a lead", `project-offer-<slug>`, section 15.1). The button alone opens the lead; a click elsewhere on the heading folds. Inside it: the lead's own word (`project-lead-state-<slug>`), the warning mark for news over a day old (`project-stale-<slug>`; no count of waiting news), the lead's sign (14 px) and "Lead"; while the lead is open the heading is lit (below), the button has no ground of its own and "working" is left out. The number leaves out the lead's question when its button says it and, open, the questions the rows below say; tasks to accept stay. Below 230 px there is no sign, and with something waiting by the name the lead's word is its dot alone; with a word of the lead's, the number by the name is the digits alone. A folded heading says no number of spaces. On the strip's chips and rings, the "+N" menu and the rail's avatars a dot replaces the number (`<id>-dot`): red for what asks or is stuck, a session's error included, green for tasks to accept; the dashed line keeps its number. Tests: `test/projects/sidebar/heading-view.test.js`.

A session's row says its role, bolder, then what it is on (`core/roles.js`, drawn by `who-name.js`): Lead for the session `leadIn` of `project-header.js` finds (the header's own rule), Assistant, Worker and Reviewer by label. The lead's row then has no icon. The leads' addresses (for an Assistant that has not started, its tab's id) go to shared `projects-sidebar.leads` when they change, for the tab bar and the pane headers. Tests: `test/projects/sidebar/roles-view.test.js`.

**The Spaces list** (`views/spaces.js`, in the combined view; not the rail, not `combined: false`). `listed(w)` says whether a space's sessions have rows: always for the open one (`active`), for another only when its arrow opened it. The rest is one line, `lineTitle`:

| Part | Element | Rule |
|---|---|---|
| name | `space-name-<id>` | the text's colour when the space is open, or something in it waits or is ready; else grey |
| arrow | `space-arrow-<id>` | another space with more than one session (`summary`'s total: its rows, so neither its tasks' workers and reviewers without a tab nor the pinned ones); it alone opens and closes, a press on it starts no drag, a release over it is the row's |
| who | `space-who-<id>` | the session whose word the line shows, its first one without a word, nobody when the word counts several or is that of a worker or reviewer with no row; its role, else what it is on. Cut first; not there beside a word below 230 px |
| word | `space-state-<id>` | `groupWord` of its sessions and of its workers and reviewers with no row; when one session with a row says it, how long is in its tooltip. On a listed space only theirs, and only without a project's heading (below) |

- What the arrows opened is `spaces.opened` in `localStorage`. A project's, a machine's and the project filter's folds hold also around the open space.
- The sessions of a line stay in `setAgentOrder` at their place (`passed`), so the next-agent keys walk every session, listed or not.
- With `machine_tags`, the name of a space whose machine is away is grey whatever its sessions said last; its tag has the reason, a worktree's row the reason alone (`space-away-<id>`).
- Sessions are indented, a worktree 14 px more with its branch icon. The lead's icon is on the space's row only when no word there says "Lead".
- Tests: `test/projects/sidebar/spaces-view.test.js`.

**The panel without projects** (`mods/spaces-chat/sessions.js`, SF-194) shows the same from the same code: `core/session-list.js` (which sessions, what hangs under them, a task's word, how long) and `session-row.js` (a row's right end, the arrow), with `core/session-state.js`, `core/roles.js`, `state-mark.js` and `who-name.js`. It has no projects and no Agents tab; what its inbox holds for a space and no session there says joins the space's line. Tests: `service/spaces-rows.test.ts`.

**The sessions under a space** (`sessionRows` in `views/lists.js`, SF-190, SF-214):

| Row | Element | Rule |
|---|---|---|
| a session in a tab | `ag-<address>`, `tab-<tab>` | in the tabs' order; a worker or reviewer in a tab of its own is that tab's session |
| lead | none under a heading | `leadsAside()`: the project's heading is its row, open and folded. It keeps `ag-<address>` as "Assistant · Lead" and, pinned, above the spaces |
| worker, reviewer without a tab | none | also not under a pinned session, where other sub-agents stay; the Agents tab has them all. `Agents.team` finds them (under the space's sessions, the pinned ones and the lead without a row too, by `parent`, or, when their parent isn't listed, by `herdr.task.space`), and `summary`'s `says` holds their words, marked `hidden` |

- A worker's word is its session's, or, when that says nothing, its task's (`Agents.taskSays`, from `shared("inbox.tasks")`): asked with `herdr-task ask`, at Claude's folder question, quiet or stopped is red, ready to accept is green (a planner's or a board's question isn't in that list: the project's number alone has it). Its own question or error goes first, and one at work again isn't ready. The same in the Agents tab, in both its orders.
- All of them count on the space's line, and in a folded project's word (there not what a task says beside the project's number, which counts it). In an open space, what a hidden one says is said once: in the number by the project's name when it is a question or a task's; else in `project-state-<slug>`; without a project's heading, in `space-state-<id>`. A click on that word runs `terminal.peek` on the first session that says it (`openHidden`). Work is not said there.
- Below 230 px a session's red word stands on a second line under its name (`two-<address>`, the row 42 px instead of 26), in the Agents tab too. In a folded heading that narrow `project-state-<slug>` is a dot too when a number or the lead's word stands beside it, and at any width when both do; its tooltip has the word.
- While the row of an Assistant that leads stands below its heading, the row alone says its word, at any width: the Lead button has only the dot of what waits or is ready, with the word in its tooltip. In every other case (a tab lead always) the button says it.
- Tests: `test/projects/sidebar/team-view.test.js`.

**The lit row** (SF-224, `leadShown()` in `views/spaces.js`, worked out once a draw from `leadOpen`, section 9). One row of the list is lit:

| Open on screen | Lit | Beside it |
|---|---|---|
| the lead of a project with a heading, in any of its spaces | `project-<slug>` | `space-here-<id>`: a bar 2 by 16 px in the muted grey at the panel's left edge, 11 px left of the project's line; the space's name is bright. Folded: no bar, `project-open-<slug>` says the space's name after the arrow, and it is the first to be cut |
| the same, the lead pinned | the heading, not its pinned row | the same |
| an Assistant that leads, in its own space | its row; folded, the heading | the name when folded |
| another session, also one beside the lead in its tab that has the focus | that session's row, else its space's; in a folded project none | |
| a lead's view whose project has no heading here | the space's row | |

- With `combined: false` each of the two lists has its own lit row. The Agents tab lights the lead's row, there and under the tabs, also while the lead is open in a pinned tab. The narrow rail lights the space's number.
- **The way back.** `openSpace(id)` runs `space.select` and, when that space shows its lead's tab, `tab.select` on `tabBefore`: the tab the person was on there before (`noteTab`, in memory, noted at a draw and when the window's lists changed), else the Assistant's, else the first of its own. A press on a space's row, its strip or its number in the rail goes through it.
- Tests: `test/projects/sidebar/lead-row-view.test.js`.

**The collapsed panel in a normal Mac window**: the window's buttons fill the top row, so Skepr's mark stands in the row with the `+`, left of it (`railMark` in `rail-mark.js`, shared with `spaces-chat`); a click opens the panel. In full screen and on other systems the top row has it. Tests: `team-view.test.js`, `service/rail-mark.test.ts`.

## 24. The lead's sign, and who leads where (spec SB-61)

**The sign** (`lib/lead-sign.js`, `leadSign(size)`: 14 or 16 px drawings in `mods/workspace-chrome-skepr`) stands wherever the view would draw the default `⭐`. `ownIcons(jsonText, machine)` (`lead-icons.js`) -> `{ spaces, projects }` says which icons a project chose itself; those stay. The pure functions, `hp sidebar plan` and the web app's channel keep `⭐` as the default: they can only show an emoji.

**Who leads where.** `leadPlacesOf({ text, machine, window, spaces, boundTo, data })` (`lead-places.js`, pure) gives what the tab bar needs for the lead's pinned tab; `views/spaces.js` `publishLeadPlaces` puts it into shared `projects-sidebar.lead-places` when it changes, never from a draw:

```js
{ machine, leads: { <project>: { title, dark, light, address, space, tab, assistant, away? } }, spaces: { <window space id>: <project> }, titles: { <window space id>: <title> } }
```

`titles` names every project's open spaces, led or not: the search (mods/jump) finds and tells sessions apart by it.

| Field | Value |
|---|---|
| `machine` | this computer's core name. The tab bar writes it into the names of the tabs it makes and takes away only those: another computer may show the same space and know other projects |
| `address` | the lead's session (section 9, `session`), or `null` while it is not known: an Assistant that has not started, a lead starting again |
| `space`, `tab` | the lead's own space and tab, as the window names them |
| `assistant` | `true`: the space's Assistant leads, so its own space gets no pinned tab |
| `away` | `true`, and only then present: the lead's machine is not connected. Nothing about it is known, so its tabs stay |
| `dark`, `light` | the project's colour (section 20) |
| `spaces` | every open space of a project with an entry, the lead's own too |

- A project without a lead, with a closed one (`lost`), or whose lead's tab is not found has no entry, and neither have its spaces.
- **Nothing is told while it isn't known**: `projects.json` could not be read, this computer's name or lists are not there yet. The tab bar then leaves every tab as it is. The add-on switched off (section 19) tells no leads and no spaces, with `machine`.
- It is worked out after the window's lists changed or the file was read, at most once a draw, and else every 5 s.
- The lead of a space on another machine has that machine's prefix in `address`, `space` and `tab`, as in the window's own lists.

What the tab bar does with it: [develop.md](../develop.md#the-leads-pinned-tab). Tests: `test/projects/sidebar/lead-places.test.js`, `service/lead-tab.test.ts`; the sign in the lists: `pin-view.test.js`, `heading-view.test.js`.

## 25. The Agents tab by project and by state (spec SB-63, SB-64)

**The pure part** (`mods/projects-sidebar/agents-view.js`; no `herdr` import, no file, no clock, never throws):

```js
agentRows({ items, nodes, pins, scope, elseOpen, filter, step, folded, now })  // -> { rows, order, counts: { red, green, quiet }, filter, total }
stateRows({ items, nodes, pins, scope, elseOpen, folded, quietShut, held, places, now })  // -> the same, and nobody, places
endable(nodes, address, pins, now)   // the node that may be ended as quiet, or null
stampWords(changed, said, met, now)   longFor(stamp, now)   saidFor(stamp, now)
nextFilter(filter, counts)   readFolds(text)   writeFolds(folded)
```

- `items`: `views/spaces.js` `outline()`: the spaces of `ordered()` in the layout of `structureFor()` (section 8), a machine after the other, whatever is
  folded in Spaces. `nodes`: the sessions of section 23 with what they say (`says`) and everyone's live children under them.
- A session is in the space that lists its tab. A lost worker is in its task's space (after the Assistant's own workers), without one in "Other task workers";
  anything whose space isn't drawn (yet) is in "Other sessions". So each session has one place and none is lost. A new space is held back from both tabs
  for at most 1.5 s, until its git is known (`ordered()`).
- A quiet session leaves its place only with everything under it. One whose time nobody knows is never quiet.
- `order` is every session from top to bottom, whatever is folded, filtered or outside the picked project; `setAgentOrder` gets those with a pane.

**Since when** (`localStorage` `changed`, address -> `{ w: the word, at, n: the turn, u, first }`): the time belongs to the word. A changed word begins when its source says:
the question of a card by the seconds in its id, a task's word by `at` in shared `inbox.tasks`, any other by Herdr's `status_ms`; seen
changing in this window without a newer source: now. `u: true`: nobody knows, no time is shown;
with `first` (a session just met) the source's time is taken when it comes. "ready" that becomes idle in the same turn keeps its
time (somebody looked). The stamps of an older version (`{ s, at }`, Herdr's state) keep their time where that state can be the word.

**The view** (`views/agents-rows.js`, drawn by `views/agents.js`; `views/lists.js` gives it `place`: the outline, the scope, the open lead, the pin tags, closed tasks):

| Element | What |
|---|---|
| `agents-counts`, `agents-count-waiting`, `-ready`, `-working` | the line of counts; the picked one on the selected ground |
| `agents-project-<slug>` (`-<machine>`) | a heading; a click folds, but not under a filter |
| `ag-<address>` | a session of a space's tabs or a lost worker; the Assistant's is its space's row |
| `agents-space-<id>` | the row of a space with no Assistant, or whose Assistant the filter leaves out |
| `sub-<address>` | a live child |
| `agents-section-pinned`, `-orphans`, `-other`, `-quiet` | the groups of no project |
| `agents-else` | "Everything else" |
| `agents-fold-<id>` | the arrow of a row that folds, drawn when folded or under the pointer |

- Rows are 26 px, 42 with a second line, headings 30; a step is 14 px. The machine's name is cut first, then the role, the space's name last.
- Folds in `localStorage` `agents.folded` (a JSON list, at most 300): `p:<slug>`, `s:<space id>`, a pinned session's address, `pinned`, `orphans`, `other`, and `open:quiet` while
  the quiet ones are open. The pinned rows above the Spaces list fold apart from these, with `spaces:` before the id. The filter and "Everything else" are kept in memory only.
- The order picked is shared `agents.sort`: `project` or `priority` ("By state"); unset or anything else reads as `project` and is left as it is.
- `projects-sidebar.agents-filter` comes through the mod's `nextCommand()` loop, as section 21's; by state it only opens the tab (the headings count there). `core/keys.js` names it, group Agents.
**By state** (`stateRows`): every session, a sub-agent too, is one row `{ kind: "state", node, space, colour, pinned }`, drawn by `stateRow`: the project's square (or
its empty place), who it is (a reviewer with its worker's subject), the space (below 230 px only beside a role alone) and the time; a question or an error on a second
line with the time and the space. Sections `agents-section-state-red` ("Waiting", longest first), `-state-green` ("Ready"), `-state-quiet` ("Working") and `-state-none`
("Quiet"), the last three newest first, a row without a time last; in "Everything else" their ids end in `-else`. Quiet is open while the person holds it open (fold id
`open:state-quiet`, kept) or while nobody works, waits or is ready (a press then closes it for as long as that lasts, in memory only); then the line "Nobody is at work"
stands above. `held` (the row under the pointer, those on screen) stay in the section and at the place `places` of the last draw give; the places are forgotten when the
order, the pick or the tab changes.

**End session…** (`end-session.js`, pure: `endPlan`, `planKey`, `endQuestion`, `refusal`). Only a row of "Quiet for a day or more" (`agents-section-quiet`) has it: with a tab,
the tab's menu with `end` (core/menus.js `tabMenu`), where it stands in Close tab's place; without one, `quietMenu`: Open, Pin to the top, Copy link, End session….
The panel works out the question's words and the plan when the row is pressed, by the same check (`checkNow`, `refusal`) it takes again after the answer: a press on a row that may no longer be ended opens nothing. `mods/menu-tasks` puts `{ address, at, plan, name }` in shared `projects-sidebar.end`
and opens `confirm-chat` (Enter does nothing, Esc cancels), whose button runs `projects-sidebar.end`. The panel takes the box once (`MenuRunner`'s loop, `Agents.endAsked`),
drops one older than 5 minutes, and looks again: the session live, it and everything under it quiet for a day, not pinned, not on screen, and the same plan. Else a toast says why
and nothing happens. Then `hc kill <address>` (a failure: a red toast, nothing else), and what the plan says:

| Plan | When | After the kill |
|---|---|---|
| `kill` | no pane of its own in a tab | nothing more |
| `pane` | its tab also holds another pane or session | `herdr-app do pane.close` for its own pane |
| `tab` | the tab holds it alone | `herdr-app do tab.close --confirmed true` |
| `space` | that is the space's last tab (a view of a lead doesn't count) | `herdr-app do space.close --confirmed true`; the question says so and there is no second one |

Something opened in the tab between the question and the end keeps the tab: only the session's own pane goes. A tab opened in
the space meanwhile keeps the space: only the session's tab goes. A tab left as its space's only one is not closed (that would close
a space nobody asked about); a toast says it stayed. What ends with a session is
every live sub-agent under it, those with a row of their own too (`node.down`): one pinned, at work or waiting, and it is not offered. `projects-sidebar.pin` with shared `projects-sidebar.pin` is "Pin to the top".

- "task closed" is `WaitsFeed.closed(address, task)` (`waits.js`): a map by key, made when the lists are read, never in a draw.
- A draw reads each live list once (`inRender()`), calls no program and opens no file.

Tests: `test/projects/sidebar/agents-view.test.js` (pure), `agents-project.test.js` and `agents-state.test.js` (the views), `end-session.test.js`,
`fake/agents-world.js` (the window of thirty agents).

## 26. The web app's space list (spec SB-67)

One rule for the window and the web app: `lib/project-groups.js` and `lib/space-identity.js` (`bin/sync-shared` copies them into the mod; `web/plugins/places` imports them). The web side is `web/plugins/places/projects.ts` (no React) and the drawing in `client.tsx`.

- The source is the snapshot's `projects`, the text of the main machine's `projects.json`; `service/main.ts` gives `""` with the add-on off.
- `projectGroups` is asked **once for all machines**, so a project is one group. `ids` are `<machine>/<space id>`, this machine's name being the file's `machine`, else the snapshot's `host`. A worktree space follows the main space of its repository on the same machine.
- The window argument of section 18 gets every space's name and folder; it is complete when a space of this machine is listed, and a machine that is not connected makes its spaces unknown, not closed. The web list draws no closed rows.
- `leadOf(lead)` finds where Lead goes: the tab whose role is Lead, else the space's Assistant when it leads, else the tab of the recorded name, else there is no button.
- Order drawn: Pinned, the projects (`layout` order, which is the order of their first space in the list), the person's sections, No project, then one line per machine. `Alt` + arrows walk the same order.

Tests: `web/plugins/places/list.test.tsx`.
