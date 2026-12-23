# 09. Specification: herdr-projects v1

Test plan: `10-test-plan.md`.

## Contents
The spec is split into three files; section numbering is continuous.

| Section | File |
|---|---|
| 0. How to read, terms, cross-cutting decisions | this file |
| 1. Goals, non-goals, anti-goals | this file |
| 2. `projects.json` v1 format | this file |
| 3. The `hp` CLI | this file |
| 4. Determining "who is calling" and the `allowed` rules | this file |
| 5. Hooks (SessionStart, PreToolUse, UserPromptSubmit) | [09a-spec-hooks-news.md](09a-spec-hooks-news.md) |
| 6. The news loop for lead | [09a-spec-hooks-news.md](09a-spec-hooks-news.md) |
| 7. Install, doctor, update | [09b-spec-install-prompts-ui.md](09b-spec-install-prompts-ui.md) |
| 8. The `lead.md` and `member.md` prompts | [09b-spec-install-prompts-ui.md](09b-spec-install-prompts-ui.md) |
| 9. Sidebar | [09b-spec-install-prompts-ui.md](09b-spec-install-prompts-ui.md) |
| 10. Risks, dependencies on Shepherdr internals, known limits | [09b-spec-install-prompts-ui.md](09b-spec-install-prompts-ui.md) |

## 0. How to read

**Requirement ids.** Every verifiable requirement is marked `[XXX-n]` (for example `[PJ-3]`, `[HK-PT-4]`). `10-test-plan.md` refers to these same ids; at the end of the plan there is a traceability table "requirement → test cases", which a script checks (section 9 of the plan).

**Terms.**
- **Assistant** — a space's agent (in Shepherdr: "coordinator"; we do not use that word in our texts).
- **lead** (project lead) — the space's Assistant that is appointed head of a project, **or** a **tab**: the person's own Claude session in a named tab of a space (the "lead tab"; PJ-32). With a tab lead, the space that holds the tab is the project's *lead space* and its Assistant is an implicit member (PJ-33). Not to be confused with "lead machine's home Assistant" from `assistant.md`.
- **member** — a member space of a project (its Assistant, tabs and workers).
- **home** — spaces that see everything (the user's home Assistant, `~`). **Optional**: the rules, hooks, `doctor` and tests work with no home Assistant running and with several (`[ALW-4]`).
- **tab** — a tab inside a space (example: `Deployer` in `apricot-infra`). Addressed by name; the terminal id changes after a restart.
- **caller / actor** — the terminal from which a command is run or from which a message came, reduced to the form "machine, space, tab, kind".
- **soft boundary** — protection against mistakes and noise, not against an attacker: an agent with a shell gets around it (`sh -c`, python, `hc exec`, reading files). Nowhere, including prompts and refusal messages, do we promise more. `[GEN-1]`

**Cross-cutting decisions (apply in all sections).**
- `[GEN-2]` Shepherdr files are not edited.
- `[GEN-3]` Everything of ours lives in the repository and is installed by `shepherdr install` to `~/.config/herdr-app/mods/projects-sidebar/`; its state and logs go to `~/.local/share/herdr-projects/` (below, `DATA`); user data (`projects.json`) goes to `$HOME/.config/herdr-projects/` (below, `CONF`). In the Herdr/Claude/Codex configs we only append our own entries.
- `[GEN-4]` The `HP_HOME` variable (and the `--root` key of `shepherdr install`) replaces `$HOME` in all paths. This way tests run in a clean sandbox and do not touch the live system.
- `[GEN-5]` Implementation: Python 3 (standard library only, no new dependencies) for `hp`, POSIX `sh` for thin hook wrappers; the installer is `bin/shepherdr`. Rationale: Shepherdr (`herdr-task`) is also Python, Shepherdr hooks are `sh`; dependencies are unacceptable for an add-on. The one exception is Shepherdr's own `herdr_task.directory` (the sibling mod `tasks`, a standard-library module itself): the adapter imports it, lazily, to read the Assistants directory from the cached reach map (WHO-19); `hp` never imports it from anywhere but beside itself.
- `[GEN-6]` Hooks and `hp` follow the **fail-open** principle: on any error of their own (missing file, broken JSON, `hc` timeout, exception) the hook does not block the agent's work, writes the reason to `DATA/log/hp.log` and exits with code 0. Exception: a direct, explicit violation of a rule that could be parsed unambiguously (4.5, 5.2). Reason: the anti-goal "rules block legitimate work".
- `[GEN-7]` Texts that an agent reads (refusals, roles, digests) are in English, like the Shepherdr templates; the agent answers the user in the user's language.
- `[GEN-8]` Disabling: if `"projects"` (the add-on id; no other name is accepted) is in `everywhere.off` in `~/.config/shepherdr/settings.json` (the `addon_off` convention), all hooks and the news loop silently exit with code 0 and empty output, and `hp doctor` prints "disabled by the user". The check is inside `hp`, not in the wrapper.
- `[GEN-9]` All file writes are atomic (temporary file in the same directory, `fsync`, `rename`). All reads tolerate a partially written file (broken JSON = "no data", not a crash).

## 1. Goals, non-goals, anti-goals

### 1.1 Goals
1. A project = a group of spaces (lead + member) with explicit rules "who may write to whom". `[GOAL-1]`
2. Lead listens only to its own members; a member knows only its own lead, its own boundaries and explicit exceptions; other projects are not shown to it. `[GOAL-2]`
3. Home sees everyone and may write to everyone. Home is optional: nothing requires a home Assistant to be running. `[GOAL-3]`
4. Exceptions are data (`links`), including tabs (`Deployer`). `[GOAL-4]`
5. Lead has a quality prompt `lead.md`; the role does not disappear after `/compact` and is not duplicated. `[GOAL-5]`
6. Every refusal explains the reason and how to open an exception. `[GOAL-6]`
7. Installation on a fresh Herdr+Shepherdr with one command, idempotent, with `uninstall` and `doctor`; `shepherdr update` does not silently break the installation. `[GOAL-7]`

### 1.2 Non-goals
- Real isolation (OS accounts, containers). `[NG-1]`
- Automatic checking or fixing of completed tasks. `[NG-2]`
- Edits to Shepherdr files. `[NG-3]`
- There is no project editor panel; projects are changed with `hp project` (3.8), the sidebar menu, or by hand. Changes to the web app (`web/plugins/places`) — we do not do them, only the icon is there. `[NG-4]`
- Encryption and authentication of messages (we check the `<herdr-assistant>` tag by cross-checking, but do not sign it). `[NG-5]`

### 1.3 Anti-goals (failure, even if it "works")
- `[AG-1]` A rule blocks legitimate work (Deployer cannot write to its own space's Assistant or to the lead).
- `[AG-2]` A Shepherdr update silently breaks the installation.
- `[AG-3]` An agent gets two roles (two lead prompts, lead and member roles at once) or the role disappeared after compact.
- `[AG-4]` A refusal without an explanation.
- `[AG-5]` The installer changes other people's entries in configs (Shepherdr hooks, other mods) or leaves junk after `uninstall`.
- `[AG-6]` The news loop floods lead with repeats or silently dies.

## 2. `projects.json` v1 format

### 2.1 Location and permissions
- Main file: `CONF/projects.json` (by default `$HOME/.config/herdr-projects/projects.json`); the path is overridden by `HP_PROJECTS` or `--projects`. `[PJ-1]`
- The file belongs to the user. The installer **does not create or change** it if it exists; if it is absent, it is not created; `hp project new` makes one. `hp` writes to it **only through `hp project`** (section 3.8), on a plan the caller confirms, with a backup in `DATA/backups/` and a line in `DATA/log/project.log` (PC-13, PC-14). `[PJ-2]`
- A write by `hp project` keeps every other project, every unknown field and the order of the keys; it writes JSON with two-space indentation and a final newline, so the **first** write may re-indent a hand-written file (the backup holds the original bytes). A new `lead` key goes after `title` and `status`. `[PJ-42]`
- `[PJ-43]` **`folders`**. An optional top-level object `{"<space id>": "<folder>"}` next to `names`: keys are space ids as everywhere (`E-SPACEREF`), values are strings (`E-TYPE`; the empty string is a machine's home). It is a known field (no `W-UNKNOWN-FIELD`); a file without it loads and means "no folder recorded". Every `hp project` write that changes the file records the current name and folder of each space of the touched project (PC-28), `repair` also of every open space of the projects it looks at (PC-29), and a write drops the `names` and `folders` entries of ids that no project (lead, member, link end) and no `home` names any more. A folder the window does not give is not recorded. An older `hp` reads a file with `folders` and says `W-UNKNOWN-FIELD` "kept, ignored" (harmless); the sidebar mod ignores unknown keys. `Model.folders` holds it.
- `[PJ-44]` **What a recorded space id is now** (drawn in `diagrams/14-space-identity`). One rule in one pure module, `lib/hp/identity.py` (`resolve`), used by `hp project show|list|add|remove|new|repair`, `hp status` and `hp doctor`; a read changes nothing. A recorded id R of machine M is **live** when M's list of spaces has R; **unknown** when the list could not be read (`herdr-app ls` did not answer), is empty (judged on `herdr-app ls` itself: the Assistants directory alone never makes a list, so a window still loading is "cannot tell" even when some Assistant is listed, or when it lists only another machine's spaces), or R is on another machine the list does not show (the words "cannot tell" and "away"; never "closed", nothing else is judged for R); otherwise the live spaces of M whose name equals the name recorded for R (NFC, trimmed, case kept) **and** whose folder equals the folder recorded for R are the candidates, minus the ones another project or `home` holds as lead or member (the project that names R itself may hold it): exactly one is **reopened as C**, none is **closed** (a match held by another project says so), several are **ambiguous**, and one candidate that two dead ids both match **by name and folder** is ambiguous for both (a live space stands for at most one dead id); a name-only offer (no folder recorded) never counts against a match by name and folder, it just loses its offer. **Without a recorded folder an id is never "reopened"**: it is closed, and the one same-name open space is only offered in the repair plan, labelled "same name, folder not recorded", for the person to confirm. The golden cases are `test/projects/fixtures/space-identity/<case>.json` with `<case>.expected.json` (plain JSON, so the sidebar mod's JavaScript runs the same files; the hooks, `hp peers`, the news loop and the doctor use the rule (WHO-18..WHO-21, NEWS-33..NEWS-35), the sidebar uses the same rule (SB-44); the rule takes the machine list of `hc ls` as an optional argument (WHO-20)). There is no quiet write-back: the file changes only through an explicit `hp project` write or `repair`.
- `[PJ-45]` **`color`, a project's own colour** (the automatic colour stays the stateless hash; nothing writes a colour but the person's own pick). An optional field of a project: one of the eight names of the sidebar's palette (`lib/hp/schema.py` `COLORS`, in the index order of `project-colour.js` `COLOURS`: olive, teal, cyan, blue, indigo, violet, pink, copper). Without it the project has the **automatic colour**: FNV-1a (32 bit) of its slug, modulo 8 (`schema.auto_color`, the same as the sidebar's, contract section 20); with it, that colour wins wherever the sidebar draws the project's colour (SB-55). It is project data, not a sidebar setting: SB-19 keeps `sidebar.json` true-or-false. `Project.color` holds it (`None` without), `schema.color_of(project)` gives `(name, picked)`. **An older `hp`** reads a file with `color` as `W-UNKNOWN-FIELD` "kept, ignored" and loads it (as `folders`, PJ-43), and its writes keep the field (a write keeps every unknown field, as said above); an older sidebar ignores it and draws the hash colour. The web app's Tasks view draws the picked colour too.
- UTF-8 encoding, one JSON object, arbitrary whitespace; unknown fields are **preserved** when `hp` rewrites the file and give a `W-UNKNOWN-FIELD` warning, but not an error (forward compatibility within one major version). `[PJ-3]`

### 2.2 Identifiers
- **spaceRef**: the string `"<space id>"` (a local space, for example `spb757738aa67e5ea8971a86d16a2d7916`) or `"<machine>/<space id>"` (for example `box-east/spc32c2f70bd86e38ed47ade35f4a253a9`). Regex: `^([A-Za-z0-9._-]+/)?sp[0-9a-f]+$`. The space id format `sp` + exactly 32 lowercase hex digits comes from the fixtures. Remote spaces are `<machine>/<space id>` in `herdr-app ls`, `coordinator.slots` and `coordinator.seen.remote`, where `<machine>` is the **link name on this machine** (`box-east`) and the id has the same shape as a local one; **labels hold the bare id**. The regex matches every id seen, no relaxation is needed; the `PJ-ID-*` test keeps the regex as one constant. `[PJ-4]`
- **Normalization**: a spaceRef without a machine = "the file's machine" (top-level field `machine`, 2.3). `hp` reduces everything to the canonical form `<machine>/<space id>` on load; comparison is only by canonical form. `[PJ-5]`
- **endpoint** (the ends of a `links` rule): `"space:<spaceRef>"` (the space's Assistant and its workers) or `"tab:<spaceRef>#<tab name>"`. Parsing: the prefix up to the first `:`; for `tab:` we split on the **first** `#` (a space id does not contain `#`). The tab name is compared exactly (after trimming whitespace at the edges, case-sensitive, Unicode NFC); an empty name is an error. If a space has several tabs with this name, the rule applies to all of them. `[PJ-6]`
- Tab names: the labels hold only the bare tab **id** (`herdr.tab`); the tab **name** comes from `herdr-app ls` (tab id → name; also space id → name, folder, machine), which is the primary source. `hc ls` `where` (`<space name> / <tab name>`) agrees with it in every live case and is the medium-confidence fallback (WHO-5). Ids are never stored in `projects.json` (tab ids are stable for the life of a tab, but names are what rules use). `herdr-app ls` needs the Herdr window to be open: when it fails the tab name is unknown (WHO-14).

### 2.3 Schema (fields, types, required-ness, defaults)

Top level:

| Field | Type | Required | Default | Rules |
|---|---|---|---|---|
| `version` | integer | yes | — | Equals `1`. Greater than 1 → code 5 (2.5). Missing or not an integer → error `E-VERSION`. `[PJ-7]` |
| `machine` | string | no | this machine's name: locally the **core name** from `hc server status` (`core.name`, e.g. `dev-personal-macbook-pro`; the same value Shepherdr puts in `machine="…"` of `<herdr-assistant>` and in `assistants --json`); override `HP_MACHINE` | The name of the machine to which spaceRefs without a prefix belong. A machine's own core name differs from the name another machine uses for it (`east-agent` vs the link name `box-east`), and a remote `herdr-task` cannot learn the link name. Two different questions, kept apart: *which machine owns the bare ids in the file* is answered by the file's `machine`, else `HP_MACHINE`, else the core name; *which machine am I* (WHO-3, HK-UP-4) is answered by `HP_MACHINE`, else the core name, and on a remote machine **both** its `HP_MACHINE` link name and its own core name mean "me" (a tag carrying its own core name arrives from this machine). `machine` stays the Mac's name in a copy of the file used elsewhere (the file's bare ids are the Mac's spaces; the remote's link name would make them point at the remote) and the link name goes only into `HP_MACHINE`. `[PJ-8]` |
| `projects` | object | yes | — | Key = project slug `^[a-z0-9][a-z0-9-]{0,39}$`. May be `{}`. `[PJ-9]` |
| `home` | array of spaceRef | no | `[]` | Spaces that see everyone. May be empty, may name spaces that have no running Assistant, may name several (ALW-4). `[PJ-10]` |
| `policy` | object | no | see below | Default switches. `[PJ-11]` |
| `names` | object spaceRef → string | no | `{}` | The name Herdr gave each space when `hp project` last wrote the project (for a human, and one of the two keys of the identity rule, PJ-44). `[PJ-12]` |
| `folders` | object spaceRef → string | no | `{}` | **The folder Herdr gave each space when `hp project` last wrote the project** (`""` is the machine's home): the second key, with the name, by which a space that was closed and opened again is recognised (PJ-44). Written by every `hp project` write and by `repair`, never by a hook, the loop or the installer. Validated like `names` (`E-TYPE`, `E-SPACEREF`); optional, an older file loads. `[PJ-43]` |
| `enforcement` | `"observe"` \| `"block"` | no | `"observe"` | What the two blocking hooks (the send check, PreToolUse, and the receive filter, UserPromptSubmit) do with a refusal. `observe`: each hook computes its decision exactly as before, **blocks and drops nothing**, and appends every would-be refusal to `DATA/log/would-block.jsonl` (HK-ENF-1..3); `block`: refuses and drops as before (and logs what it did). Another string: `E-ENUM`; not a string: `E-TYPE`. A file without the key observes. `hp doctor` shows the mode and the log's counts (`DOC-ENFORCE`, DOC-14) and `hp enforcement` lists the events (CLI-29). Nothing is removed by this setting: the rules, `allowed`, `links`, `home` and the policies stay exactly as they are. `[PJ-41]` |

`policy` (all fields optional):

| Field | Type | Default | Meaning |
|---|---|---|---|
| `member_to_home` | `"deny"` \| `"allow"` | `"deny"` | Whether a member/lead may write to home without an explicit link. |
| `unknown_caller` | `"allow"` \| `"deny"` | `"allow"` | What hooks do when the sender could not be determined (fail-open). |
| `worker_as_space` | boolean | `true` | A worker (label `herdr.task.space`) gets the rights of its space. |
| `news_interval_s` | integer 15..3600 | `60` | Polling period of the news loop (6.2). |
| `news_min_gap_s` | integer 0..3600 | `120` | Minimum gap between digests to one lead. |
| `reply_window_s` | integer 0..604800 | `10800` (3 hours) | For how many seconds after an accepted incoming message the sender remains a permitted reply addressee (4.4, rule 8). |

Project (the value in `projects.<slug>`):

| Field | Type | Required | Default | Rules |
|---|---|---|---|---|
| `title` | string | no | slug | Human-readable name. `[PJ-13]` |
| `status` | `"active"` \| `"paused"` | no | `"active"` | `paused`: the rules stay in force, the news loop sends nothing, `hp doctor` shows "paused". `[PJ-14]` |
| `lead` | spaceRef, or `"tab:<spaceRef>#<tab name>"` | **no, at any size** (PJ-37, PJ-40; the old `E-NO-LEAD` is withdrawn) | — | The lead space (its Assistant is the lead), or a tab endpoint (the person's session in that tab is the lead, PJ-32). Either way the *lead space* cannot be in `members` or in `home`, cannot be lead space or member of another project. Absent in a project that has no lead yet (its spaces are in `members`, PJ-37, PJ-40). `[PJ-15]` |
| `members` | array of spaceRef | no | `[]` | Members. No repeats; a space is a member of at most one project; not `home`. `[PJ-16]` |
| `links` | array of link | no | `[]` | Explicit exceptions (below). `[PJ-17]` |
| `policy` | object | no | `{}` | Per-project switches. Only `news_nudge` (boolean, default `true`): `false` stops the quiet nudge to an idle lead tab (NEWS-26..NEWS-29 in `09a`). Not an object, or `news_nudge` not a boolean: `E-TYPE` ("must be a boolean"); another key: `W-UNKNOWN-FIELD`. Read for a tab lead only; accepted and ignored for a bare-space lead. Not to be confused with the file's top-level `policy` (the table above). `[PJ-39]` |
| `notes_dir` | string: an absolute path, `/…` or `~` / `~/…` | no | none | **Where the lead keeps `CONTRACTS.md` and `DECISIONS.md`**. Not set: the tab lead creates **no** files for contracts or decisions and its block does not mention them. Set: the lead block gets a "Notes" section naming the folder and the restart line names the files; the folder is created by the lead with the first note, never by `hp`. `~` is expanded with the user's home (`HP_HOME` in tests), a trailing `/` is dropped. Not a string: `E-TYPE`; relative, empty or `~user/…`: `E-PATH`; inside the folder of one of the project's spaces: only the warning `W-NOTES-DIR` from `hp validate` (the person may choose it, the advice is a place outside every member's repository). Used by the **tab lead block** only; the bare-space `lead.md` is unchanged. `[PJ-36]` |
| `color` | one of `"olive"`, `"teal"`, `"cyan"`, `"blue"`, `"indigo"`, `"violet"`, `"pink"`, `"copper"` | no | none: the automatic colour | **The project's colour, picked by hand**. Another string (`"red"`, `"Violet"`): `E-ENUM`; not a string: `E-TYPE`. Written only by `hp project set <project> color <name>` (PC-10) and the sidebar's Colour… (SB-56), which runs it; `--unset` removes it. `[PJ-45]` |
| `icon` | string (1 emoji grapheme) | no | `"⭐"` | The lead's icon in the sidebar: drawn by `projects-sidebar` from this field (SB-7), and set once in the menu for the web app and the stock sidebar (`spaces-chat.icons`, SB-1). `[PJ-18]` |

link:

| Field | Type | Required | Default | Rules |
|---|---|---|---|---|
| `from` | endpoint | yes | — | Who writes. The space in `from` must belong to this project (lead or member). `[PJ-19]` |
| `to` | endpoint | yes | — | To whom. May be any space (including from another project or home): this is how a cross-project exception is defined. `[PJ-20]` |
| `bidirectional` | boolean | no | `false` | `true` — the rule applies in the reverse direction too. `[PJ-21]` |
| `note` | string | no | `""` | Explanation; goes into refusal texts and into the tab's role. `[PJ-22]` |

Rules `from == to` and duplicate links give the warning `W-LINK-REDUNDANT`, not an error. A rule that repeats a built-in one (member ↔ lead) is also a warning (with a tab lead: a link between the lead tab and a member's `space:` endpoint). `[PJ-23]`

### 2.3a The lead as a tab
A lead is a space's Assistant, or the person's own Claude session in a plain tab (labels `herdr.space` and `herdr.tab` only, no Assistant labels) of a space; the space's Assistant is then just one more agent there. The model supports both forms; a project has exactly one.
- `[PJ-32]` `projects.<slug>.lead` is either a bare spaceRef (**as before**: that space's Assistant is the lead) or the tab endpoint `"tab:<spaceRef>#<tab name>"` with the syntax and matching of PJ-6 (the tab name is compared exactly after trimming, NFC, case-sensitive; if several tabs or terminals match, **all** of them are the lead). On load the project gets `lead` = the canonical id of the tab's space (the **lead space**, used by every place that used the lead space before) and `lead_tab` = the normalized name; a bare lead has no `lead_tab`. The tab is never stored by id (PJ-6).
- `[PJ-33]` **The lead space's Assistant is an implicit member**: role `member`, listed by `hp peers`, allowed to write to the lead tab and to be written to by it (own-space rule, ALW-5), and it gets the member block with one sentence saying the lead is the tab in its own space (HK-SS-14). Its workers and other tabs are members' tabs and workers as usual. Only the tab named in `lead` is the lead; every other tab of the lead space is a plain tab of a member.
- `[PJ-34]` Validation, with the existing codes and message style: a malformed endpoint or an empty tab name is `E-ENDPOINT` at `projects.<slug>.lead`; a bad space id in it is `E-SPACEREF`; the lead space listed in the same project's `members`, or the lead space of two projects (also one bare and one tab lead, also two tab leads in one space), is `E-DUP-MEMBER`; a `lead` that is not a string is `E-TYPE`; the old `space:<id>` form is not accepted for `lead` (`E-SPACEREF`). All problems are reported in one pass (PJ-25). A link whose `from` is the lead tab belongs to its project (`E-LINK-FROM` is not raised).
- `[PJ-35]` Wherever the model, `names`, `hp validate`, `DOC-NAMES`, the news loop and the sidebar plan used the lead space they still do: they read it from `lead` of either form. `names` keys are space ids as before. **Changing** a space lead to a tab lead is one edit of `lead`; the way back is the old value.

### 2.3b A project needs no lead
A project can have no lead, whatever its size: a **group** of spaces and nothing more, with no lead until one is set.
- `[PJ-37]` `lead` is **optional for every project**. The spaces of a project without a lead are listed in `members` (at least one; none at all is valid with `W-NO-MEMBERS` as before). A `lead` that is present but wrong keeps its own error (`E-TYPE`, `E-SPACEREF`, `E-ENDPOINT`). A space still has one role (`E-DUP-MEMBER` with `home` or another project). The same member listed twice is a duplicate error only. A lead is added with `hp project lead` or by putting `lead` in `projects.json`; `hp doctor` says so (DOC-9).
- `[PJ-38]` A project **without a lead is inert** (any size): its spaces have role `none` and no project (`role_of`, `resolve-caller`; `Model.leadless_project_of(space)` names the project), so each behaves like a space outside every project: all of table 4.4 treats it as such (it may message other outsiders and home, a project's member is refused as for any outsider, `deny:d` / `deny:b`; spaces of the same lead-less project are outsiders to each other, so they may message each other), it gets **no role block** (HK-SS-16), the news loop does **nothing** for it (NEWS-25), `hp doctor` needs no loop for it, and `hp peers` says so (CLI-25). `links` in such a project still apply as written (an explicit allow by the person, rule 7); they are never needed to message inside the group.
- `[PJ-40]` What a lead-less project still **is**: a group the person sees. The sidebar draws its header and its spaces indented when it has **two or more** spaces in the window (that is, two or more **recorded** spaces with one open, SB-45), in the order of `members`, with **no star and no lead row** (SB-11); a lead-less project of one space is not a group (SB-10). `hp status` lists its spaces and their tasks (CLI-26), `hp validate` accepts it, `names` and `status: paused` work as for any project (a paused one stays a group). `hp doctor` shows one INFO per such project of two or more spaces (DOC-9); a one-space project stays silent. Adding a lead later changes nothing else: the project then behaves as any project with a lead.

### 2.4 Validation rules and error codes
`hp validate` (and loading in any command) returns a list of problems: level `error`/`warning`, code, JSON path (`projects.apricot.members[1]`), human-readable message. Any `error` makes the file unusable (behavior — 2.5).

| Code | Level | Condition |
|---|---|---|
| `E-EMPTY` | error | file is empty (0 bytes or only whitespace) |
| `E-SYNTAX` | error | not JSON or the root is not an object |
| `E-VERSION` | error | no `version`, not an integer, `< 1` |
| `E-TYPE` | error | field of the wrong type |
| `E-REQUIRED` | error | required field missing (never `lead`, PJ-37) |
| `E-PATH` | error | `notes_dir` is not an absolute path (`/…`, `~`, `~/…`) (PJ-36) |
| `W-NOTES-DIR` | warning | `notes_dir` is inside the folder of one of the project's spaces; `hp validate` only, it needs Herdr's folders (PJ-36) |
| `E-SLUG` | error | project key does not match the regex |
| `E-SPACEREF` | error | spaceRef does not match the regex |
| `E-ENDPOINT` | error | endpoint is not `space:`/`tab:`, empty tab name; a `lead` that starts with `tab:` and is malformed (PJ-34) |
| `E-DUP-MEMBER` | error | a space occurs in two roles/projects (lead+member, two projects, project+home; with a tab lead the lead space counts) |
| `E-LINK-FROM` | error | the link's `from` is outside the project |
| `E-ENUM` | error | invalid value of `status`/`policy.*` |
| `E-RANGE` | error | number outside the allowed range |
| `W-UNKNOWN-FIELD` | warning | unknown field |
| `W-LINK-REDUNDANT` | warning | duplicate link or repeat of a built-in rule |
| `W-NO-MEMBERS` | warning | the project has no members |
| `W-NAME-MISMATCH` | warning | `names[id]` differs from the name from `assistants --json` (`doctor` only) |

`[PJ-24]` All codes of the table are implemented, each with a path and a message. `[PJ-25]` The validator collects **all** problems in one pass (does not stop at the first).

### 2.5 Behavior with an empty, broken and unsupported file
- `[PJ-26]` File missing: `hp allowed|peers|resolve-caller` work in "no projects" mode: everything is allowed, role `none`; `hp validate` and `doctor` report "no file" (a warning, code 0 for hooks). This is not an error: a fresh installation without projects is harmless.
- `[PJ-27]` File empty or not JSON (`E-EMPTY`, `E-SYNTAX`): for hooks — fail-open (GEN-6), an entry in `DATA/log/hp.log` with the path and the line number of the error; for `hp allowed/peers` exit code 4 and the message "projects.json is broken: <code> <path> <message>. Rules are NOT applied until it is fixed"; `doctor` — `FAIL`.
- `[PJ-28]` File with `error` problems (but valid JSON): the same as `PJ-27`; applying the file partially is forbidden (the rules are either all or none).
- `[PJ-29]` `version` greater than the supported one (for example 2): code 5, message "projects.json is version 2, this herdr-projects understands 1. Update Shepherdr (shepherdr update)"; hooks fail-open.
- `[PJ-30]` Versioning: `version` is an integer, changed only on incompatible changes. Adding optional fields does not change the version.

### 2.6 Examples
These examples are the test fixtures `test/projects/fixtures/projects/*.json`. `[PJ-31]`

**Star** (lead + two members, no links):
```json
{
  "version": 1,
  "machine": "dev-personal-macbook-pro",
  "projects": {
    "apricot": {
      "title": "Apricot",
      "lead": "spb757738aa67e5ea8971a86d16a2d7916",
      "members": ["sp21d8c906a47eac49bd1ce8a5d87ad1e3", "spa4fa50783d10bbccd99e428b2863d422"]
    }
  },
  "home": ["sp240082c4c59b859a152d6740e49deb54"],
  "names": {
    "spb757738aa67e5ea8971a86d16a2d7916": "Amber",
    "sp21d8c906a47eac49bd1ce8a5d87ad1e3": "apricot-site",
    "spa4fa50783d10bbccd99e428b2863d422": "apricot-infra",
    "sp240082c4c59b859a152d6740e49deb54": "Log Relay"
  }
}
```

**links with tabs** (Deployer writes to the lead; a tab may always message the Assistant of its own space, so the first link below is allowed anyway and is kept only to make the intent visible):
```json
{
  "version": 1,
  "projects": {
    "apricot": {
      "lead": "spb757738aa67e5ea8971a86d16a2d7916",
      "members": ["sp21d8c906a47eac49bd1ce8a5d87ad1e3", "spa4fa50783d10bbccd99e428b2863d422"],
      "links": [
        { "from": "tab:spa4fa50783d10bbccd99e428b2863d422#Deployer",
          "to":   "space:spa4fa50783d10bbccd99e428b2863d422" },
        { "from": "tab:spa4fa50783d10bbccd99e428b2863d422#Deployer",
          "to":   "space:spb757738aa67e5ea8971a86d16a2d7916",
          "note": "Deployer reports deploy results to the project lead" }
      ]
    }
  }
}
```

**paused**:
```json
{ "version": 1,
  "projects": { "apricot": { "status": "paused",
    "lead": "spb757738aa67e5ea8971a86d16a2d7916",
    "members": ["sp21d8c906a47eac49bd1ce8a5d87ad1e3"] } } }
```

**home and an empty set of projects**:
```json
{ "version": 1, "projects": {}, "home": ["sp240082c4c59b859a152d6740e49deb54"] }
```

**Tab lead** (the lead is the person's own session in the tab `Coordinator` of `apricot-site`, `apricot-infra` and `Amber` are members, `apricot-site`'s Assistant is an implicit member; fixture `tab-lead.json`):
```json
{
  "version": 1,
  "machine": "dev-personal-macbook-pro",
  "projects": {
    "apricot": {
      "title": "Apricot",
      "lead": "tab:sp21d8c906a47eac49bd1ce8a5d87ad1e3#Coordinator",
      "members": ["spa4fa50783d10bbccd99e428b2863d422", "spb757738aa67e5ea8971a86d16a2d7916"]
    }
  },
  "names": {
    "spb757738aa67e5ea8971a86d16a2d7916": "Amber",
    "sp21d8c906a47eac49bd1ce8a5d87ad1e3": "apricot-site",
    "spa4fa50783d10bbccd99e428b2863d422": "apricot-infra"
  }
}
```
A lead space on another machine is `"tab:box-east/spc32c2f70bd86e38ed47ade35f4a253a9#Coordinator"` (`tab-lead-remote.json`).

**Remote machine** (a member on `box-east`; a bidirectional link between projects):
```json
{
  "version": 1,
  "machine": "dev-personal-macbook-pro",
  "projects": {
    "apricot": {
      "lead": "spb757738aa67e5ea8971a86d16a2d7916",
      "members": ["box-east/spc32c2f70bd86e38ed47ade35f4a253a9"],
      "links": [
        { "from": "space:box-east/spc32c2f70bd86e38ed47ade35f4a253a9",
          "to": "space:box-east/spa31beb30eef6668a646e77d35b7a480b", "bidirectional": true }
      ]
    }
  }
}
```

## 3. The `hp` CLI

### 3.1 General rules
- The executable is the `bin/hp` of the installed code (Python): `<app home>/mods/projects-sidebar/bin/hp`. Every place that names it (the role blocks' `{{hp_path}}`, the command `hp news --ensure` starts the loop with, the "run: ..." lines of `doctor` and of the other commands, the sidebar's call) writes the **absolute path found from where that code is installed** (as `PROMPTS_DIR` is): never from PATH, so never the `~/.local/bin/hp` link the installer makes. The path follows the code when the tree is moved. The tests set `HP_BIN` (as they set `HP_PROMPTS`) to a stand-in path of a known length (a test-only variable), because the size of a block depends on it; `test_hp_path.py` runs without it. The name `herdr-projects` / `hp` is ours; `doctor` checks what is on an agent's PATH that it is ours (`DOC-PATH`, `RISK-16`). `[CLI-1]`
- Common flags: `--json` (machine output as one JSON document on stdout, diagnostics on stderr), `--projects PATH`, `--home DIR` (same as `HP_HOME`), `--terminal ID` (instead of `$HC_TERMINAL_ID`, for tests and diagnostics), `--help`. `[CLI-2]`
- Exit codes (a single table): `[CLI-3]`

| Code | Meaning |
|---|---|
| 0 | success / allowed |
| 1 | forbidden (`allowed`), or warnings found (`doctor`, `validate`) |
| 2 | usage error (arguments) |
| 3 | sender not determined or ambiguous (`resolve-caller`; `allowed --strict`) |
| 4 | `projects.json` missing (where it is required) / empty / broken / with errors |
| 5 | `projects.json` version not supported |
| 6 | environment: no `hc`/`herdr-app`/`herdr-task`, call timeout (an unreadable tool output shape or any unexpected error also gives 6, never a traceback; 5 s per call by default, 15 s for the Assistants directory (`machines.directory()`), 30 s for the news loop's task lists (`commands.list_groups`); `HP_TIMEOUT` overrides all of them, in seconds) |
| 7 | `doctor`: there are critical problems (FAIL) |

- `--json` output is stable and versioned by the field `"schema": 1` at the root. Text output for humans is not a contract. `[CLI-4]`
- All external calls go through one adapter module. Herdr's tools (`hc get`, `hc ls`, `herdr-app ls`) are subprocesses that tests replace with the variables `HP_HC` and `HP_HERDR_APP` (paths to executables). Shepherdr's own (the Assistants directory, the machines list, the task lists, `tell-assistant`, the nudge) are **imported** from `herdr_task` (`Adapter._imported`: the call runs in a daemon thread and is given up on at its limit, a late answer dropped, because an import cannot be killed as a subprocess was); tests put a stand-in `herdr_task` package first on the path. The results of the Assistants directory and `hc ls` are cached for `10 s` in `DATA/state/cache/` (hooks are called often; a hook no longer asks `assistants --json` at all, it reads the cached reach map, WHO-22); `--no-cache` disables this. `hp peers` needs the Assistants list: when the Assistants directory cannot be read it exits 6 and says so, instead of answering "nobody". `[CLI-5]`

### 3.2 `hp resolve-caller`
`hp resolve-caller [--terminal ID] [--json]` — who is calling (section 4). `[CLI-6]`

Text output (one line + candidates in case of ambiguity):
```
t1cf  assistant  machine=dev-personal-macbook-pro space=spa4fa50783d10bbccd99e428b2863d422 (apricot-infra) tab="Infra Assistant"  project=apricot role=member  source=labels
```
`--json`:
```json
{"schema":1,"terminal":"t1cf","kind":"assistant","machine":"dev-personal-macbook-pro",
 "space":"dev-personal-macbook-pro/spa4fa50783d10bbccd99e428b2863d422","space_name":"apricot-infra",
 "tab":"Infra Assistant","project":"apricot","role":"member",
 "source":"labels","confidence":"high","ambiguous":false,"candidates":[]}
```
Fields: `kind` ∈ `assistant|worker|tab|person|unknown`; `role` ∈ `lead|member|home|none|unknown`; `source` ∈ `override|labels|herdr-app|hc-ls|cwd`; `confidence` ∈ `high|medium|low`. `[CLI-7]`

Codes: 0 determined (including `kind=person` without `HC_TERMINAL_ID` and `role=none` for a space outside projects); 3 not determined/ambiguous (the output still contains `candidates`); 4/5 — by the file (if the file is needed for the `role` field; without the file `role=none`, code 0); 6 environment. `[CLI-8]`

### 3.3 `hp allowed`
`hp allowed <from> <to> [--strict] [--json] [--explain]` — may `from` write to `to`. `[CLI-9]`
- `<from>` and `<to>`: an endpoint (`space:…`, `tab:…#…`), or a terminal address `t1cf` (reduced via 4.2), or `-` for `<from>` = the current caller (`resolve-caller`).
- Text output: `allowed: member→lead (rule: builtin member-lead, project apricot)` or the refusal text (3.7) on stdout; code 0/1.
- `--json`: `{"schema":1,"allowed":true,"rule":"builtin:member-lead","project":"apricot","from":{…},"to":{…},"reason":"…","hint":"…"}`; for a refusal `reason` and `hint` are non-empty. `[CLI-10]`
- Unknown sender: without `--strict` — `policy.unknown_caller` decides (allow by default, code 0, `rule: "unknown-caller"`, a warning on stderr); with `--strict` — code 3. "Unknown" is rule 2's own test: kind unknown, ambiguous, or `confidence=low` (so also a tab whose name could not be found, WHO-14); `hp peers` answers such a caller with code 3 and no list. `[CLI-11]`
- Unknown recipient (the address was not found in `assistants --json`): `allowed` for spaces outside projects depends on table 4.4; when it cannot be determined — `rule: "unknown-target"`, allow + a log entry. `[CLI-12]`
- `--explain` prints the chain of rules checked (for debugging). `[CLI-13]`

### 3.4 `hp peers`
`hp peers [--terminal ID] [--json]` — "whom may I talk to". `[CLI-14]`
```
You are: lead of project "apricot" (space Amber)
You may message:
  t1cf   apricot-infra   member     (builtin:member-lead)
  t18h   apricot-site    member     (builtin:member-lead)
You may reply to:
  t1bn   tab "Deployer" in apricot-infra  (reply, for 3 h after its message)
Replies are allowed to anyone who wrote to you recently and may be answered.
```
- `[CLI-25]` A space of a project without a lead, of any size (PJ-37, PJ-40): the first line (for an Assistant or a worker; a tab says `You are: tab "<name>" in <space>` as always) is `You are: space <name> of project "<slug>": this project has no lead yet; nothing is restricted` ("restricted" by the project: the space is an outsider, so it is refused by a project with a lead like any outsider); the list is the one of a space outside every project (JSON: `you.role` is `none`). - `[CLI-28]` After the list, when a space of the caller's own project (a project with a lead) has no Assistant running (DOC-13), one line `No Assistant running for: <names>` (names as in the rest of the output, in file order); `--json` has `no_assistant: [names]` (empty when none). Callers outside a project, and of a project without a lead, get no line. The line is a hint: if the Assistants or `herdr-app ls` cannot be read it is left out.
- With a tab lead (CLI-24) a member's list names the **lead tab's terminal address(es)** (each agent terminal of the tab, shells left out; a tab that does not exist in `herdr-app ls` is not listed) as a `tab "<name>" in <space>` row with the rule `builtin:member-lead`, followed by the line `The lead is a tab: message it with hc send <terminal> "<your space name>: ..." (tell-assistant cannot address a tab).` (not for the lead tab itself); the lead tab's own list holds the members' Assistants, the lead space's Assistant among them, as `member` rows. A text line for the lead tab in `resolve-caller` reads `kind=tab … role=lead`; `hp allowed` calls it `lead` in its `allowed: member→lead` line. **A lead tab that cannot be resolved is never a silent "(nobody)"**: when the caller belongs to a tab-led project and no lead is listed, one line follows the list, `The lead of project "<slug>" is tab "<name>" in <space>, but no live terminal was found: <why>.`, where why is one of: Herdr's window did not answer, the lead space is not open, the space has no tab of that name, or the tab holds only a shell (the addresses are named). Nothing is added to the list (a shell is never offered as the lead), so the boundary is the same; `Resolver.lead_tab_state` says which. Tests: `test_peers_lead_missing.py`.
- `[CLI-31]` `hp resolve-caller`, `hp allowed` and `hp peers` judge a terminal in a reopened space as the recorded member, lead or home (WHO-18): the line shows `space=<recorded id> (<live name>)` and `reopened-as=<live id>`, `--json` has `live_space`; a peer row of a reopened member names its recorded space and project and the address of its live terminal; the "No Assistant running for" line (CLI-28) does not name a reopened member whose Assistant runs (WHO-20).
- Recipients are only those to whom `allowed` gives permission **right now**: Assistants found in the Assistants directory, tabs from links (the terminal address if the tab is alive — only if the link is directed from the sender to it) and, in a separate block "You may reply to", recent senders (rule 8). `peers` is built by calling `allowed` for each candidate, not by separate logic. For a project member: lead, explicit links; other projects and their members are **not shown or named** (goal GOAL-2). `[CLI-15]`
- For home: all Assistants. For `role=none`: all Assistants outside projects + home (see 4.4).
- `--json`: the root object `{"schema":1,"you":{…actor…},"peers":[…],"replies":[…]}` (CLI-4 needs a root object); `peers` and `replies` are arrays of `{"address","machine","space","space_name","kind","tab","rule","project"}` (`tab` is `null` for an Assistant), sorted by `space_name`, then `address`. The "You may reply to" block is the `replies` array: recent senders (rule 8) that are not already in `peers`. `[CLI-16]` `[CLI-24]`
- Code 0; 3 if the sender is not determined (output: "cannot tell who you are; ask the person").

### 3.5 `hp note`
`hp note <terminal> [--source startup|resume|clear|compact|fork] [--format text|claude|codex]` — the role that must be inserted into the terminal's context. Called by the SessionStart hook (5.1). `[CLI-17]`
- Output: the role text (section 5.1.4) or an **empty string** if there is no role (foreign terminal, `GEN-8`, no project). Always code 0 (GEN-6); errors go to the log. `[CLI-18]`
- `--format claude` — the Claude hook JSON (5.1.2); `--format codex` — the Codex format (5.1.3); `text` — text only.

### 3.6 `hp doctor`, other
- `hp doctor [--json] [--all] [--machine NAME]` — self-check (7.8); `--machine` is accepted and ignored. Codes: 0 all OK; 1 there are warnings; 7 there is a FAIL. `[CLI-19]` The text prints the FAIL and WARN rows only and one summary line ("0 FAIL, 1 WARN, 6 INFO, 15 OK; --all shows the rest"); `--all` prints every row in the old format (summary without the hint); `--json` is unchanged in shape (an array of `{code, level, message}`) and always has every row, — `--all` changes nothing there. Exit codes do not depend on what is printed. `[CLI-27]`
- `hp enforcement [--json] [--since DATE]` — what the send check and the receive filter refused, or in `observe` mode would have refused, newest first (CLI-29, HK-ENF-4). Read-only; works without a usable `projects.json` (the mode is then "unknown", or the default when the file is missing). `--since` takes a day (`2026-12-06`) or a UTC time; anything else is a usage error (code 2). Text: the mode, the date observing began (HK-ENF-5), the two counts, then one entry per event (time, "would block"/"blocked", send/incoming, sender → target with names and terminals, the rule, the first two lines of the refusal text), and one sentence on how to switch the mode. `--json`: `{"schema":1,"enforcement":"observe|block|null","observing_since":"YYYY-MM-DD|null","since":…,"counts":{"blocks":n,"drops":m},"events":[…],"switch":"…"}`. Code 0. `[CLI-29]`
- `hp project list|show|new|add|remove|rename|delete|lead|set|pause|resume|repair|undo` — create and change projects by names, with a plan, a backup, a log and a guard (section 3.8). `[CLI-30]`
- `hp status [PROJECT] [--json]` — where the tasks of a project stand, per space; every project without a name (a project is named by its id or its title; an unknown name is a usage error, code 2). Read-only. `[CLI-26]` **Cheap**: one `herdr-task list --folder <folder> --json` per folder of the project's spaces on this machine (never `--all`), asked at the same time, each with its own limit (8 s, `HP_TIMEOUT` overrides); a call that fails, is too slow or answers with another shape makes that **space** "unknown (timed out | not answered | unexpected answer)", never the command (exit 0); a space of another machine is "unknown (another machine)", a space with no known folder "unknown (no folder known)" (this includes a Herdr that did not answer when the folders were asked for); if this machine's name cannot be learned every space is "unknown (not answered)" and the command still exits 0. Per space: the counts of tasks `needs-you`, `ready`, `working`, `failed` (the status values `needs`, `ready`, `working`, `failed` of `herdr-task list`) and the first three such tasks (needs-you first, then failed, ready, working) as `<ref> <status> <title cut at 50 characters>`. Per project: the title and status, the lead ("none yet" for a project without one, PJ-40) and, with a lead, the news state: events not yet sent (space lead) and digests waiting in the lead tab's inbox (tab lead), or "paused with the project". Names, not ids (the file's `names`, then Herdr's, like `hp peers`). Any caller may run it; it sends nothing and writes nothing. `--json`: `{"schema":1,"projects":[{slug,title,status,lead:{kind,space,name,tab}|null,news:{paused,events_waiting,digests_in_inbox}|null,spaces:[{space,name,role:lead|member|space,state:ok|unknown,reason,counts:{needs,ready,working,failed},tasks:[{ref,status,title}]}]}]}`.
- `hp portfolio [--json] [--publish [--folder DIR] [--id ID]] [--out DIR]` — what waits on the person, one row per project. A command beside `hp status`, not a change of it: `hp status --json` keeps every field it had (CLI-26), and this one needs what status leaves out (the times of the tasks, the done ones, the spaces of no project). Read-only like status, and as cheap: one `herdr-task list --folder <folder>` per folder (the same import, `status.read_folders` with a reducer of its own), never `--all`, asked at the same time, each under its own limit; a space that does not answer is "unknown (…)" for that space only and counts as not read, never the command (exit 0); a space of another machine is "away", a closed one as `hp status` says it (PC-27). It reads no other source than `hp status` does and writes nothing: not `projects.json`, not a task, no file of its own (only `--publish` writes: the artifact, through herdr-artifact, and the id above). `[CLI-32]` **Per project** (sorted by what waits on the person: needs-you + ready, most first, then the oldest wait, then the id): its spaces (state as in CLI-26), `counts` `{needs_you, ready, working, done_week}` (`needs_you` = tasks with status `needs` or `failed`; `done_week` = tasks with status `done` whose `done_at` (else `accepted_at`) is within the last 7 days of the run's clock, `HP_NOW` in tests; archived tasks are not listed by herdr-task and so not counted), `oldest_wait_s` (the longest wait among the waiting tasks that have a known time, else `null`), `waiting` (every needs-you, failed or ready task: `{ref, status, title (cut at 50), age_s, space, machine}`, blocked and failed first, then ready, the oldest first, one with no known age after the ones that have one) and `priority` (the highest priority, `urgent`, `high`, `medium` or `low`, of its tasks that are not done; `null` when none has one; herdr-task's `--priority`). **The age** of a ready task is the time since `ready_at`; of a task that needs the person the time since `attention_at` (what Herdr found) or `progress.paused_at` (the first look at it while it waited); a blocked agent with neither has `age_s: null` and the artifact says "age unknown": never a made-up age. **No project**: `loose` is one more row (same fields, `spaces` instead of project fields) of this machine's open spaces that no project holds as lead or member (the home spaces among them), **a folder's tasks are counted once** (spaces that share a folder share its task list: the first space in file order, projects by id and leads before members, then the loose ones, takes the folder; a space whose folders are all taken shows its counts as 0 with the reason "its folder is counted with another space", state ok); `null` when this machine's spaces are not known. `--json`: `{"schema":1,"generated_at","machine","projects":[{slug,title,status,priority,spaces:[{space,name,role,state,reason,reopened_as,counts}],counts,oldest_wait_s,waiting:[…],unknown_spaces}],"loose":{spaces,counts,oldest_wait_s,waiting,unknown_spaces}|null,"totals":{needs_you,ready,working,done_week}}`; text: one line per project and the tasks that wait under it. **`--publish`** turns the same data into a Shepherdr recipe (`hp/portfoliorecipe.py`: a summary line, a stats row, one table with a row per project and "No project" last, one text block of Markdown lists of what waits (eight tasks at most under a project, then "and N more"), a callout when nothing waits or a space was not read; no picture, nothing to press) and publishes ONE artifact titled "Portfolio" through `herdr-artifact` (`HP_ARTIFACT` replaces it, as `HP_HC` does `hc`): the first run makes it, every later run adds a version to the artifact of that title in the folder (which one: `--id`; else, with no `--folder`, the one an earlier run on this machine made, whose id hp keeps in `DATA/state/portfolio.json` (`{"id": …}`, written only by `--publish` without `--folder` or `--id`), so there is one artifact wherever hp runs; else the one titled Portfolio in the folder (`--folder`, default where hp runs); else a new one. An artifact of that title in another folder is never taken. The title a task's agent gets, "<ref>: Portfolio", counts as the same title, so an automation's tasks do not make one artifact per run; an existing one is published without a new title, so it keeps its own, with the task ref in front when a task's agent publishes). `--out DIR` writes `DIR/recipe.json` and publishes nothing. What `herdr-artifact` warns about (its check) is printed and is `published.warnings` in `--json`. A `herdr-artifact` that is missing, fails or times out (120 s, `HP_PUBLISH_TIMEOUT` replaces it, a number above 0) is code 6 with its words; hp has written nothing else (a timed-out publish may still finish on herdr-artifact's side). Any caller may run it; it sends nothing. hp creates no automation: the person's Assistant is asked to add `herdr-task auto add` for it.
- Additional commands needed for the other parts to work: `hp validate` (2.4; codes 0/1/4/5), `hp hook <session-start|pre-tool-use|user-prompt-submit>` (input JSON from stdin, section 5), `hp news [--once|--loop|--ensure]` (section 6), `hp sidebar plan [--json] [--projects PATH]` (9.1: the lead icons and the one-time menu instruction as data; read-only; also the project structure, field `structure`, and the waiting news of tab leads, field `news`, SB-13). The layout `shepherdr-projects` is shipped with Shepherdr. `[CLI-21]`

### 3.7 Refusal texts (general template)
Every refusal text is in English (GEN-7), consists of four parts and is never empty. `[CLI-22]`
```
herdr-projects: blocked. <who> may not message <whom>.
Why: <reason according to the rule>.
You can message: <short list from hp peers, 1-5 addressees; without other projects' names for a member>.
To open an exception: ask the person to add this to projects.<slug>.links in <path to projects.json>:
  {"from": "<endpoint>", "to": "<endpoint>"}
This is a guard against mistakes, not a security boundary.
```
Content rules: `[CLI-23]`
- "Who/whom" name the space and the tab by human names (from `names`/`assistants --json`), the id in parentheses.
- If the sender is a member, the name of the recipient's space from another project is **not disclosed** if the recipient is outside the sender's project and outside home: we write "another project's Assistant" (goal GOAL-2: a member does not know other projects). For home and its own project we name the names.
- The JSON fragment for the exception is substituted ready-made (copy-paste), `<slug>` is the sender's project; for a sender without a project — "ask the person to add the sender to a project or to `home`".
- For a tab: the message names `tab:<space>#<name>` in the fragment.

Three reference texts (used as golden files of the tests):

1. Member → another project:
```
herdr-projects: blocked. Assistant "apricot-site" may not message another project's Assistant.
Why: members of project "apricot" talk to their lead ("Amber") and to links listed for them; that Assistant is outside the project.
You can message: Amber (t1v).
To open an exception: ask the person to add this to projects.apricot.links in ~/.config/herdr-projects/projects.json:
  {"from": "space:sp21d8c906a47eac49bd1ce8a5d87ad1e3", "to": "space:<target space id>"}
This is a guard against mistakes, not a security boundary.
```
2. A tab without a link (`Deployer` without links) → the lead (its own space's Assistant is open):
```
herdr-projects: blocked. Tab "Deployer" (apricot-infra) may not message Assistant "Amber".
Why: a tab without a link may message only the Assistant of its own space; anything else needs a link.
You can message: apricot-infra (t1cf).
To open an exception: ask the person to add this to projects.apricot.links in ~/.config/herdr-projects/projects.json:
  {"from": "tab:spa4fa50783d10bbccd99e428b2863d422#Deployer", "to": "space:spb757738aa67e5ea8971a86d16a2d7916"}
```
3. The recipient is in another project, for lead: `Why: leads talk to their own members; "Amber" has no link to another project.`

### 3.8 `hp project`: create and change projects by names

Rules: a project may have no lead at any size and the lead is added by hand, so this command provides it; setting up must not mean hand-editing JSON: every argument is a **name** (a space's name, a tab's name, a project's title or id), never a space id; the command refuses to run from a member's Assistant or a task worker (only the person's own plain tabs and callers outside projects may write). Nothing here creates a space, a tab or an Assistant, and nothing writes to Herdr or Shepherdr.

`hp project list|show <project>` (read) and `hp project new|add|remove|rename|delete|lead|set|undo` (write). Common flags as in CLI-2; the writing commands also take `--yes` and `--dry-run`.

- `[PC-1]` **Reading.** `list` prints one row per project (id, title, status, the lead in words, number of spaces) or "no projects"; `show <project>` prints the card: title and id, status, the lead (`the Assistant of <space>`, `your session, the tab "<tab>" in <space>`, or `none yet` with the command that sets it), the members by name, the icon, `notes_dir` and policy when set, and a space of this machine that Herdr does not list now as "(closed)" (PC-24, PC-27; an id of another machine stays "(not in the window now)"; only when Herdr answers). Names, never ids; `--json` has the same fields (`"schema": 1`). A project is found by id or title, then in any letter case; an unknown one is code 2 and lists the ids; a name that two projects answer to (one's id, another's title) is code 2 "is ambiguous" and lists both, never a guess. `new` and `rename` therefore refuse an id or title that is another project's id or title in any letter case. Both commands are open to every caller and write nothing (no backup, no log).
- `[PC-2]` **Spaces by name.** A name is matched as written (NFC, trimmed), then ignoring letter case, against every space Herdr lists (`herdr-app ls`, then the Assistants directory; both unavailable: code 6, nothing written). One match: that space. Several: an error "the name "X" is ambiguous" listing each with its folder, never a guess. None: `No space called "X". Did you mean A or B? Spaces not in a project: C, D.` (the close names; the spaces that are in no project, at most eight). A space id (`sp…`) is accepted only as a fallback when it equals a listed space. A space of another machine is written `<machine>/<id>`, a local one as a bare id.
- `[PC-3]` **Tabs by name.** `lead --tab "<space name>#<tab name>"`: the space by PC-2, then the tab among that space's tabs (same matching; unknown: `No tab called "X" in S. Did you mean … Tabs of S: …`; two tabs of one space with the same name, exactly or in any letter case, are "ambiguous": refused, rename one in Herdr first). Without a `#` the usage error (code 2) shows an example. A tab that does not exist now is refused (the lead is found by tab name, so a typo would make no lead).
- `[PC-4]` **`new <name> --space <space name> [--space …] [--id <id>]`.** The title is the name as typed; the id is made from it (ASCII, lower case, `-` between words, at most 40 characters). A title that gives no id (no a-z or 0-9, for example only non-Latin letters) is refused with the hint to pass `--id`; an `--id` must match the id shape of SLUG_RE and is checked against the other projects like a made one. An id or title already used is refused. At least one `--space`; a space named twice is refused. The project has **no lead**; one space gets the note "a project of one space does nothing yet; add a second space to see it in the sidebar" (PJ-40) and is still written. A space that is already a member of another project **moves** (PC-5). With no `projects.json` yet the file is created (`{"version": 1, "projects": {…}}`).
- `[PC-5]` **`add <project> <space name>`** appends the space to the members (already in: "Nothing to do"). A space that is a member of **another** project moves: the plan says "moves X out of P" and both edits are one write. A space that is the **lead space** of another project (a space lead, or the space of a tab lead) is refused ("change that project's lead first"), and a `home` space is refused.
- `[PC-6]` **`remove <project> <space name>`** takes a member out. The lead space of the project is refused ("name another lead first", with the command, or `--none`); a space that is not in the project is refused. A project may end up with no members (W-NO-MEMBERS, as before).
- `[PC-7]` **`rename <project> <new title>`** changes the title only; the id stays. A title another project has is refused.
- `[PC-8]` **`delete <project>`** removes the project's entry and nothing else: spaces, tabs, Assistants and the `home` list are never touched; the plan says "nothing in the spaces changes".
- `[PC-9]` **`lead <project> --tab <space>#<tab> | --space <space name> | --none`** (exactly one). `--tab` writes `"tab:<space id>#<tab name>"` (PJ-32) with the tab's name as Herdr spells it (NFC and trimmed, as a lead is read, PJ-32); `--space` writes the space id; `--none` removes `lead`. The new lead's space leaves `members` if it was there (a lead space is not also a member, E-DUP-MEMBER; with a tab lead its Assistant is the implicit member, PJ-33). The **old** lead's space, when it differs from the new lead's space, becomes a member, so no space ever leaves a project by a lead change (`--none` included). The same lead again is "Nothing to do"; a space that is in another project, or is a home space, is refused (add it to this project first).
- `[PC-10]` **`set <project> <key> <value> | --unset`** for `notes_dir` (an absolute path, `/…` or `~/…`), `icon` (non-empty text), `status` (`active` or `paused`: the pause of PJ-14; `pause` and `resume` are the same in one word, PC-23) `policy.news_nudge` (true or false; also yes/no/on/off/1/0) and `color` (one of the eight names of PJ-45, trimmed and in any case, written in lower case; another name is refused with the list). Another key is refused and the message lists these five. `--unset` removes the key (the default applies; for `color` the automatic colour, and the plan says "to the automatic colour"); an emptied `policy` object is removed. `hp project show` prints the line `Colour:  <name> (picked)` or `(automatic)` and its `--json` has `color` (the colour in force) and `color_picked`.
- `[PC-11]` **Plan, then write.** Every writing command prints `Plan: <what>`, the notes (moves, "stays as a member"), what the project will have (lead and members by name), and the **changes to `projects.json` as a short diff** (hunks with one line of context). It writes only with `--yes`, or when stdin is a terminal and the person answers `y` to "Write this change? [y/N]"; otherwise it prints "Nothing written. Run it again with --yes …" and exits 0. **The plan comes first:** with the interactive question the plan and the diff are printed **before** the prompt is shown (with `--json` they and the prompt go to stderr, so stdout stays one JSON document), and after a `y` only the "Written" lines follow. `--dry-run` never writes, even with `--yes`. A change that leaves the file as it is prints "Nothing to do" (exit 0, no backup, no log line). `--json`: `{"command","plan":[…],"diff":[…],"changed","written","backup","notes":[…]}`.
- `[PC-12]` **Validated before it is written.** The new text goes through the same validator as `hp validate` (2.4); an error means "this change would make projects.json invalid (<code> <path> <message>): nothing was written", code 2, the file untouched and no backup. A file that is already broken (codes 4 and 5 of CLI-3) stops every command except `undo`.
- `[PC-13]` **Backups.** Before each write the old bytes go to `DATA/backups/projects.json.<UTC>-<n>` (the file did not exist: none). The newest 20 are kept.
- `[PC-14]` **Log.** One JSON line per write is appended to `DATA/log/project.log`: `ts`, `who` (`person`, `tab "<tab>" in <space>`, `assistant of <space>`, `unknown`), `command` (the words after `hp project`), `before` and `after` (sha-256 of the file bytes, `null` when absent), `backup` (its file name) and `undid` (an undo's backup). A plan that was not written leaves no line. A log that cannot be written never undoes the write: a warning on stderr, exit 0.
- `[PC-15]` **`undo`** restores the newest backup that differs from the file now (a backup equal to it, for example after a hand revert, is skipped and, once the undo is written, dropped, so the next `undo` goes one more change back and never redoes), after a plan and a `--yes` like any write. The backup is **used up** (so a second `undo` goes one more change back; none left: "nothing to undo", code 2) and the file it replaced is kept (numbered like backups, so two undos in one second never overwrite each other) in `backups/undone/` (the newest 20). It works on a broken file and is logged (`undid`). The plan names the command that made the backup ("undo the last change (add shop-data to Shop)").
- `[PC-16]` **Atomic and safe.** The write is a temporary file in the same folder and a rename (GEN-9); the file's permission bits are kept (a new file is `0600`). When the file changed between reading it and writing it, nothing is written ("changed while this was planned"). A write that fails after its backup was made takes the backup back, so no stray copy is left for an `undo` to meet first.
- `[PC-17]` **The guard.** A writing command first resolves the caller as the hooks do (`resolve-caller`, WHO-1..). It refuses (**exit 1**, one line `hp project: refused: you are the Assistant of <space>, a space of project "<title>"; project changes are the person's: ask the person to run this (or to confirm it in their own session)`, nothing else written, `--dry-run` included) when the caller is the **Assistant of a member space** (a lead-less project's spaces count as members) or a **task worker** of a space of a project. It lets through: a person outside Herdr, **any plain tab** (the person's own sessions run in plain tabs, also in member spaces, and cannot be told from an agent in a tab), the lead tab, a space lead's Assistant, and callers outside every project. Reading commands are never guarded. While `projects.json` is broken (codes 4 and 5) no role applies and there is nothing to judge the caller by: every command stops at the broken file except `undo` (PC-15), which is then open to every caller. A soft check, not a lock (the boundary of GOAL-2): it does not depend on the PreToolUse hook, and `--terminal` and `HP_AS` (for tests and diagnostics, WHO-2) make it judge another caller, so an agent that sets them gets past it like one that edits the file by hand.
- `[PC-18]` **An unknown caller** (WHO-10: unresolved, ambiguous, low confidence) is let through and one line goes to `unknown-caller.jsonl` (WHO-11); the log line of PC-14 says `unknown`.
- `[PC-19]` **After a change.** A change to membership or a lead (new, add, remove, delete, lead, undo) prints "The roles refresh on each terminal's next prompt: nothing needs a restart." (HK-RR-*); when the new lead is a tab it adds "The lead is a tab: the person may need to open that tab's session once so it gets the lead role." Other changes (rename, set) print neither.
- `[PC-20]` **Exit codes.** 0 written, plan only, nothing to do, or a read; 1 refused by the guard; 2 usage or refused request (unknown or ambiguous name, invalid result, nothing to undo, the file changed meanwhile); 4 / 5 the file is broken or too new; 6 Herdr (`herdr-app`, `hc`) does not answer. Errors are on stderr, never a traceback.
- `[PC-21]` **Names are refreshed.** A write by `new`, `add`, `remove` or `lead` sets `names` for every space of the changed project to the name Herdr gives it now (so `DOC-NAMES` has nothing to say after it). **Every write that changes the file does the same, and records `folders` too (PC-28).**
- `[PC-22]` **The lead blocks say how.** `lead.md` and `lead-tab.md` carry one line: change the project only with `{{hp_path}} project …` (`--dry-run` first), never edit `projects.json` by hand; `lead.md` adds "ask the person to run or confirm it" (a member Assistant is refused), `lead-tab.md` "only when the person says so" (a tab lead is the person's own session). The block ceilings of HK-SS-2 hold (see PR-24).
- `[PC-23]` **`pause <project>` and `resume <project>`** (for the sidebar's menu, SB-16) write `status` `paused` or `active` (PJ-14): the same change as `set <project> status …` (PC-10, which stays) in words of its own, under every rule of a write (plan, `--yes`, validation, backup, log, undo, guard). The plan is `Plan: pause Shop` / `Plan: resume Shop` and one note: pausing, "the lead gets no news until it is resumed, and news that waits now is dropped; the rules and the roles stay as they are"; resuming, "the lead gets news again, of what changes from now on" (both are NEWS-13: an undo of a pause does not bring the dropped news back); a project without a lead, "the project has no lead, so there is no news to stop" ("to start"). Already so: "Nothing to do" (exit 0, no backup, no log line). They name no space and change no lead or member, so they ask Herdr for no space list (they work with the window closed) and print neither the "will have" line nor the roles line. After `--` a title that starts with `-` is still a name (as for every argument).
- `[PC-24]` **Closed spaces**. A project stores space ids (`lead`, `members`, the two ends of every link), and Herdr gives a space that is closed and opened again with the same name and folder a **new id**, so the project keeps a dead one. An id is *closed* when it belongs to **this machine** and `herdr-app ls` does not list it **and `herdr-app ls` answered** (a list built from the Assistants directory alone is not whole, so nothing is judged from it, and an answer that lists no space at all is not a list either (`Resolver.spaces_complete`); an id of another machine is never called closed, this machine's window says nothing about it). A closed id's *twin* is the **one** open space whose name equals the name recorded for that id in `names` (compared after trimming and NFC, **not** ignoring case) and, when the closed space's folder is known, whose folder is the same (the rule of PJ-44 applies: the folder is recorded in `folders`, PJ-43, and an id with no recorded folder is never matched by name alone at read time). One twin is a candidate for repair. **No recorded name, no open space of that name, several, another closed entry that wants the same open space, or an open space that another project or `home` holds** is reported with that reason and never changed (nothing is guessed). Pure code: `stale.find_stale` in `lib/hp/stale.py`; the reading commands (PC-27, DOC-20) call it with the list of the window.
- `[PC-25]` **`repair [<project>]`** puts the twin where a closed id stood, everywhere the file mentions the id **in that project**: the lead (a bare space and a tab lead, which keeps its tab name), the place among the members (a twin that is already a member makes the closed entry simply go; a lead space is never also a member), both ends of every link, and `names` (the closed id's entry goes, unless another project still names that id; the twin's entry gets the name Herdr gives it now, PC-21). Without a project it looks at every project; a project with nothing closed is left byte for byte. Everything else is a write as PC-11..PC-17 say it (plan and diff first, `--yes`, `--dry-run`, validation, backup, log line, `undo`, the guard); the plan names each entry it replaces and each it leaves with the reason of PC-24 ("stays as it is: no open space is called ..."); with nothing to replace it is "Nothing to do" (code 0, no backup, no log line). When `herdr-app ls` does not answer it is **code 6** and nothing is changed (PC-24: without the window's list nothing can be called closed). As for PC-29 and PJ-44, the twin is the match of the one rule of PJ-44 (name **and** recorded folder; a name-only twin only when no folder was recorded, labelled in the plan), and repair records the folders of the open spaces, has the explicit `--space`/`--as` form and is code 6 also when the window lists no space. Repair never runs by itself. `[PC-25]`
- `[PC-26]` **`add` and `remove` cope with a closed entry.** `add <project> <name>`: when the project holds **exactly one** closed lead or member entry whose recorded name is the name of the space being added, the plan **replaces** that entry by the space (PC-25's swap, also when the space is already a member: then the closed entry just goes) and says "replaces the closed entry ..."; it never adds a duplicate beside it. Two or more such closed entries cannot be told apart: the space is added as before and the plan says the closed ones stay. `remove <project> <name>`: an open space of the project is removed as before; otherwise the name may be the name recorded for a **closed** lead-or-member entry of the project (or its id), and the plan says "(a closed space)"; two closed entries of that name are refused ("cannot be told apart"); a closed lead is refused like an open one (name another lead first); a name that nothing in the project has is the old refusal. An open space in the window with that name that is not in the project does not hide the closed entry. Both use the rule of PJ-44, so they agree with `show` and the doctor on "reopened" and "closed".
- `[PC-27]` **`show` and `status` say "closed".** `hp project show` writes "<name> (closed; reopened as <name>)" for a closed id whose twin exists (PC-24; exactly one open space has the name) and "<name> (closed)" for one without; **The words are PC-30's (reopened / closed / ambiguous / away / cannot tell) and "reopened" needs the recorded folder;** "(not in the window now)" stays only for an id of another machine. The JSON has `gone` (the names) and `reopened` (closed name -> the open space's name). `hp status` shows such a space as `closed` or `closed, reopened as <name>` instead of "unknown (no folder known)" (JSON: `state` `closed`, `reopened_as`). While `herdr-app ls` does not answer neither command says "closed" about anything.
- `[PC-28]` **Writes record folders and drop garbage** (PJ-43). Every `hp project` write that changes the file (`new`, `add`, `remove`, `rename`, `delete`, `lead`, `set`, `repair`, and `pause`/`resume` where the window is not asked) sets `names` **and `folders`** for every space of the touched project that the window lists now (the name and folder Herdr gives it; the key stays in the form the file already uses for the id, else the id without the machine), and then drops the `names` and `folders` entries of every id that no project (lead, member, link end) and no `home` names; an emptied table goes. A folder the window does not give is not recorded. `undo` restores the backup as it was.
- `[PC-29]` **`repair` records folders, and has an explicit form** (PJ-44). `repair [<project>]` (PC-25) also records the name and folder of every open space of the projects it looks at, so a file without `folders` is not "Nothing to do" (the plan says "record the names and folders of the open spaces") and a second run is; a twin that PJ-44 calls reopened is swapped as before, a twin found by name alone (no folder recorded) is swapped too but the plan labels it "same name, folder not recorded". **`repair <project> --space <recorded name> --as <open space name>`** is the form for a space that was renamed, moved or is ambiguous: `--space` names a closed (or ambiguous) entry of that project by the name recorded for it (or its id), `--as` the open space of the same machine by its name (or its id, for two namesakes); the two go together and need the project (usage error, code 2); an entry that is not closed, an unknown or ambiguous open space, an open space another project or `home` holds, or one of another machine are refused (code 2, nothing written); an entry on another machine is "away" and cannot be repaired from here. The plan says "(chosen by you)" and names a changed name or folder; guard, backup, log (the command words include `--space` and `--as`), `--dry-run` and `undo` are PC-25's. Both forms are **code 6 and nothing written** when `herdr-app ls` did not answer or the window lists no space at all.
- `[PC-30]` **Three words everywhere** (PJ-44; `show`, `list`, `status`, `new`, `add`, `remove` agree with the doctor). A recorded space that is not open reads **"reopened as <name>; not written yet: hp project repair <project>"** (name and folder agree), **"closed"** (with "a space of that name is open, but its folder was never recorded: hp project repair <project>" when there is the name-only offer), **"ambiguous: N open spaces are called <name>"**, **"away: another machine"** for a space the window does not show, and **"cannot tell"** (one line "Herdr did not answer, so nothing can be told about these spaces" in `show`; never "closed") while the list did not answer. `show --json`: `gone` (names that are closed, reopened or ambiguous) and `reopened` (name -> the open space's name, PJ-44 only); `list`: a count after the spaces ("2 spaces (1 reopened, 1 closed)"), `--json` `not_open` ({word: n}); `status`: `state` is `reopened` (`reopened_as`), `closed`, `ambiguous`, `away` or `unknown`, `reason` says why. `add` of an open space replaces the one closed entry whose recorded name is the space's (PC-26; a name-only match counts here because the person named the space, and the plan says it) and `remove` takes a reopened or closed member out by its recorded name, so neither adds a duplicate or says "not in the project"; `new` with a space that another project's closed entry was reopened as adds a plan line "project <title> still names its old id (hp project repair <project>)".

## 4. Who is calling and the `allowed` rules

### 4.1 Actor model
Actor = `{machine, space, tab?, terminal, kind}`; `kind`: `assistant` (a space's Assistant, a terminal behind the chat or in the Assistant tab), `worker` (a worker started by an Assistant, label `herdr.task.space`), `tab` (any other terminal in a tab), `person` (no `HC_TERMINAL_ID`: the user's ordinary shell outside Herdr), `unknown`. `[WHO-1]`

### 4.2 Order of sources (the first unambiguous one wins)
1. **Override**: `--terminal`, `HP_AS=<spaceRef>` (diagnostics and tests), then `$HC_TERMINAL_ID`. Neither → `kind=person`, code 0, rights are not restricted. `[WHO-2]`
2. **Labels** `hc get <terminal>` → `labels` (fixtures `terminal-labels.json`, `herdr-app-ls.json`). Every interactive terminal carries `herdr.space` and `herdr.tab` (a bare space id and a bare tab **id**, not names), including the Assistants and the Deployer terminals. An Assistant additionally carries `herdr.role=coordinator`, `herdr.coordinator.space` and `herdr.coordinator.tab`. A worker carries `herdr.task`, `herdr.task.space` and `herdr.coordinator=<tab id of its Assistant>` and **no** `herdr.space`/`herdr.tab`, so the question "which label wins" does not arise. The machine is taken from the context (local; on a remote machine, where terminal ids are bare, from `HP_MACHINE`, and its own core name also means "me") or from the prefix of the terminal address (`box-east/t1`; the label itself is bare). The tab **name** comes from `herdr-app ls` by the tab id. Confidence `high` for an Assistant or worker, and for a tab whose name is known; a tab whose name is unknown is `low` (WHO-14). `[WHO-3]`
3. **Terminal without place labels** (not observed on the live system: even the chat-backed agent in the Home tab has `herdr.space`/`herdr.tab`; kept as a defensive fallback): if there is a `herdr.chat` label but no place labels — we look up the terminal via `herdr-app ls` (pane → tab → space). Confidence `high` if exactly one space was found. `[WHO-4]`
4. **`hc ls` field `where`** (`<space name> / <tab name>`): matching by name via `assistants --json` (`space_name`) and `names`. Confidence `medium`; names are not unique → ambiguity is possible. `[WHO-5]`
5. **cwd** (`cwd` from `hc ls` or `$PWD`): the longest prefix among the `folder` values from `assistants --json` and the space folders in `~/.config/shepherdr/settings.json`. Confidence `low`; the actor kind is `unknown` (tab and role cannot be told apart by cwd). `[WHO-6]`
- The Deployer terminals `t1bn` (agent) and `t1fr` (shell) carry only `herdr.space` + `herdr.tab`; `herdr-app ls` maps that tab id to the name `"Deployer"`, so source 2 gives `tab="Deployer"` after one lookup. The variant "tab without place labels" does not occur; its fixture is kept only as an optional defensive test (source 4).
- `[WHO-14]` **`herdr-app ls` unavailable** (window closed, command failed, timeout): the labels still give space and tab id. If `hc ls` `where` supplies the tab name (source 4) the actor is a normal `kind=tab` with `confidence=medium`. Otherwise the actor is `kind=tab`, **tab name unknown**, `confidence=low` (code 0 from `resolve-caller`, `tab` empty; low, so that hooks stay fail-open), and because hooks deny only at `confidence ≥ medium` (HK-PT-11) the decision is `unknown-caller` (allow + log, reason `tab-name-unknown`; with `policy.unknown_caller=deny` it is the "cannot tell who you are" refusal of WHO-11), **not** rule 11: refusing a possibly linked Deployer because a lookup failed would be the anti-goal AG-1. Assistants and workers do not need a tab name and are unaffected.
### 4.3 Determining `kind`, role and project
- A terminal with `herdr.coordinator.*` labels (together with `herdr.role=coordinator`) or found in `assistants --json` by `address`/`target` → `assistant`. The label `herdr.task.space` → `worker`. Otherwise a terminal in a space's tab → `tab` (the tab name is required; without a name → `unknown`, except as WHO-14). A plain shell in an Assistant's tab (for example `t1t0`) has the Assistant's `herdr.space`/`herdr.tab` but no coordinator labels and is not in `assistants --json`: it is `kind=tab`, tab name = the Assistant tab's name, no link: it may message only its own space's Assistant. A chat-backed agent that is not an Assistant (the Home tab agent: `herdr.chat.origin`, no `herdr.role`) is likewise `kind=tab`. An Assistant's template is `herdr-assistant-<id>` (one-off) or `assistant`/`coordinator`; never read the template file to learn an Assistant (some one-off files are absent on disk). `[WHO-7]`
- Role: a space from `lead` → `lead`, from `members` → `member`, from `home` → `home`, otherwise `none` (a space outside projects). The project is determined by the space. `[WHO-8]`
- `[WHO-16]` **The lead tab**: a terminal is the lead of project P when it is **not an Assistant**, its `herdr.space` is P's lead space and its tab name (from `herdr-app ls` by the tab id, WHO-3; `hc ls` `where` as the medium-confidence fallback, WHO-14) equals P's `lead_tab` (trimmed, NFC, case-sensitive). `resolve-caller` then reports `kind=tab`, `role=lead`, `project=P`; the Assistant of the lead space is `role=member`; any other tab of the lead space is `role=member` too (a tab with its space's role, as before). `allowed`'s `tab:` endpoint and `hp peers` judge the lead tab the same way. `hp doctor` warns when the tab does not exist (DOC-5).
- `[WHO-17]` Every terminal of a matching tab is the lead, a plain shell included (nothing reads a shell's hooks). A terminal whose tab name cannot be read at all (`herdr-app ls` and `hc ls` both fail: confidence `low`, WHO-14) is **not** the lead: it is unidentified, so SessionStart gives it no block, the news inbox stays undelivered and PreToolUse lets its sends through with a log line (fail-open, HK-PT-11). A lead tab that is gone from the window leaves the project **without** a lead until a tab with that name exists; nothing else changes.
- `[WHO-18]` **A space that was closed and opened again keeps its role** . Herdr gives a space that is closed and opened again a NEW id, so a terminal in it would be an outsider to a file that records the old id. `Resolver._actor` applies the alias **once**: when the terminal's live space is not an id the file names (a lead, a member, a link end or a `home` space) and some recorded id **of the same machine** has the same recorded name as that space, and the rule of PJ-44 says that recorded id was **reopened as exactly this space** (name and recorded folder agree, nothing else holds it), the actor's `space` is the **recorded** id and `live_space` is where the terminal really is. Everything after that works unchanged because it compares recorded ids: `Model.role_of`, `role_of_tab` (the lead tab), the decision table and links, `home`, the role blocks, the role refresh, the send check and the receive filter. `space_name` stays the live name; `hp resolve-caller` prints `reopened-as=<live id>` and `--json` has `live_space` (only then). An Assistant row of `herdr-task assistants` is aliased the same way (`engine.assistant_actor(model, entry, resolver)`, used by `hp peers` and by the send check's recipient). A `home` space is aliased the same way (the rule sees it as an id of the file) **when its name and folder are recorded**: no `hp project` write records them for a `home` space today (PC-28 covers a project's spaces), so a reopened home space is aliased only if they were written by hand; without a recorded folder it never aliases (PJ-44). Nothing is written to `projects.json`.
- `[WHO-19]` **The cost gate**. The alias adds **no outside call** to a hook. Case 1: the live space is an id the file names; case 2: no recorded id has the space's name; both look at nothing but the file. Case 3: some recorded id has that name, and only then the rule runs, on the `herdr-app ls` answer the actor already needed for its space and tab names (one call per run in every case: `Resolver._app` holds it); it never asks the Assistants directory (slow, and it lags behind the window) and asks `hc ls` (cached 10 s like every `hc ls`) **only** when the file names a space of another machine. There is **no** 10-second cache for `herdr-app ls`: that call is already made once per run and a cache would age the tab lists every reader uses. A call cut by the hook's deadline leaves the id "cannot tell" (WHO-21).
- `[WHO-20]` **The other direction**. `Resolver.live_of(recorded)` is the live space a recorded id stands for (itself when open or when the file does not name it; the space it was reopened as; itself again for closed, ambiguous, away and cannot tell) and `Resolver.recorded_of(live, name)` is the alias of WHO-18. `folders_of`, `space_name_of`, `terminals_of`, `agent_terminals_of` and `tabs_of_space` take a recorded id and answer for the live space, **the role blocks print the live id of the lead and of each member** (`note.build_block(..., live_of=resolver.live_of)`: the `tell-assistant <id>` an agent copies must reach the space; a block already handed out keeps the old id until the next change of `projects.json` or a new session, and `hp peers` has the live addresses), so `hp peers`, the lead tab's terminals, `DOC-LEAD-TAB`, the "No Assistant running for" line (CLI-28), `DOC-NAMES` (DOC-23), `hp status` and the news loop (NEWS-33) need no second rule. **The machine list**: the rule (PJ-44) takes `{machine: connected?}` from `hc ls` when the file names a space of another machine (`Resolver.machines_for`; `hc ls` is never asked otherwise): a space of a **connected** machine is judged like a local one when the window lists at least one space of that machine (none: "cannot tell"), one of a machine that is not connected, or that `hc ls` does not name or cannot be read, is "away". `hp project show|list|add|remove|repair`, `hp status` and the doctor ask it the same way.
- `[WHO-22]` **The Assistants directory a hook sees**. A hook (`hp hook`, `hp note`) reads the directory for role judging (`Resolver._in_assistants`, `_is_assistant_terminal`, `_space_name`), the receive filter (engine candidates) and the send check (`pretool_recipient`) with `herdr_task.directory.read()`: the reach map Shepherdr's scheduler keeps in the task store (`.reach.json`), from the file, with **no subprocess, no `herdr-task assistants`, no probe and no import of `herdr_task.machines`** (the module imports `herdr_task.layout` and nothing else; `hp` adds the sibling mod's folder, or its `herdr-task` zipapp, to `sys.path` only when a hook first needs it). **Freshness is the price:** the map is as old as the scheduler's last refresh (every 5 minutes while the scheduler runs, older when it does not), and the hook takes it as it is, whatever its age (hours too: it is never refused for age and never refreshed). So a hook can be **behind in both directions**: an Assistant that appeared since is missing (a role judged `medium` where it would be `high`, a send to it judged as to an unknown target, which passes with a log entry), and one that was closed or moved is still listed (a send to it is judged as before). **No usable map** (missing, empty, unreadable, not JSON, not a reach map, or no `herdr_task` beside `hp`, as on a fresh machine or an older Shepherdr) is an unknown directory, exactly as when the old call failed: `confidence` medium, the send is `unknown-target`, a role refresh built without the directory is undecided (HK-RR-13: nothing is handed over and nothing is remembered, an Assistant is never read as a tab for want of the map), nothing blocks and nothing is guessed. Everything that is not a hook reads `machines.directory()` by import (`hp resolve-caller`, `allowed`, `peers`, `status`, `doctor`, the news loop). `herdr_task.directory` is the one non-standard-library import `hp` makes (GEN-5). A trace row of a hook run names the read `reach map`.
- `[WHO-21]` **What each state does in a hook**: **live**: as before. **reopened**: the recorded role (WHO-18). **closed**: a terminal cannot be in a closed space; nothing changes. **ambiguous** (two open spaces of the recorded name and folder): the candidates are outsiders (role `none`), no block, the rules as for any outsider. **unknown, "cannot tell"** (`herdr-app ls` did not answer or lists no space of this machine) for a recorded id with the caller's name: the caller is **unidentified** (confidence `low`): SessionStart emits nothing, the role refresh is undecided and retried in 60 s with the old state kept (HK-RR-13), the send check and the receive filter let it through as for any unidentified caller (WHO-11, logged). **away** (the id's machine is not connected) never makes a local terminal unidentified: it is a different machine's space.
- A worker with `policy.worker_as_space=true` (the default) inherits the **rights** of its space (like an Assistant) in `allowed`; with `false` — a **known actor without rights**: rule 2 (unknown sender) does not apply to it, the decision is made by rule 11 (`deny:a`) until there is a link. The worker does **not** get a role prompt in either case (HK-SS-13). `[WHO-9]`

### 4.4 Decision table `allowed(from → to)`
The rules are applied top to bottom, the first matching one decides. The numbering below is the order of checking (11 rules). "Recipient-Assistant" is the space's Assistant; messages to workers/tabs of one's own space are addressed as `to=space:<the same space>`. `[ALW-1]`

| # | Condition | Decision | Rule identifier |
|---|---|---|---|
| 1 | sender is `person` | allowed | `person` |
| 2 | sender is unknown (`unknown`, ambiguous, `confidence=low`) | `policy.unknown_caller` (allow by default) | `unknown-caller` |
| 3 | `no projects defined` / file missing | allowed | `no-projects` |
| 4 | sender is in `home` (Assistant or worker) | allowed to everyone | `home` |
| 5 | sender and recipient are the same space, sender is `assistant`, or a `worker` with `worker_as_space=true` (a worker with `false` skips this rule and is decided by rule 11) | allowed (own workers, own tabs) | `own-space` |
| 6 | sender `member` ↔ `lead` of its own project (both directions, both Assistants; with a tab lead (ALW-5): the members' Assistants and workers → the lead tab, and the lead tab → a member's Assistant or worker) | allowed | `builtin:member-lead` |
| 7 | there is a `link` with `from` = sender (exact match: `space:` for an Assistant/worker, `tab:…#name` for a tab) and `to` = recipient; or `bidirectional` in the reverse direction | allowed | `link:<project>#<n>` |
| 7 | (second check) sender is a `tab` and the recipient is the Assistant of **the same space** | allowed | `own-space` |
| 8 | **reply**: the recipient recently (within `policy.reply_window_s`) sent the sender a message that passed the receive filter (an entry in `DATA/state/inbox/`, 5.3.5), and `recipient → sender` is allowed | allowed (one may reply even if one may not start the conversation oneself: member → home, lead → tab Deployer). "`recipient → sender` is allowed" is computed **by rules 1-7 only** (without rule 8, otherwise the rule would refer to itself) | `reply` |
| 9 | the recipient is in `home`: `policy.member_to_home` = `allow` | allowed | `to-home` |
| 10 | sender `role=none` (outside projects) → recipient `role=none` or `home` | allowed (projects do not interfere with what did not join them) | `unassigned` |
| 11 | otherwise | **forbidden**, reason: (a) the sender is a tab (or a worker with `worker_as_space=false`) without a link to that recipient (a tab may always message its own space's Assistant), (b) the recipient is in another project/outside a project, (c) the recipient is home without permission and without a recent message from it, (d) a sender outside projects writes to a project, (e) sender and recipient are in the same project but there is no link (member → member, lead → tab) | `deny:<a-e>` |

Notes: `[ALW-2]`
- An unidentifiable **recipient** (`hp allowed` with a terminal address that `hc get`/`hc ls`/cwd cannot place, CLI-12) is allowed with rule `unknown-target` and a log line; it is checked right after rule 3, is not a numbered rule, and shows up in `--explain` as a second entry numbered 3.
- `[ALW-3]` Rule 8 depends on the inbox journal, which only the receive filter maintains. `UserPromptSubmit` fires with the full `<herdr-assistant …>` text for an **idle** Claude Code session (what `hc send` does). A message queued mid-turn in Claude Code 2.1.328 runs the hook when it is queued, so the inbox sees it too; where the hook does not run (Codex run-time is unproven, HK-UP-7) the inbox misses the message and rule 8 fails closed (a refusal with the `bidirectional` hint). Fallback: if there is no journal, a member/tab replies only by explicit links, so for a dialog the examples in 2.6 need `bidirectional: true` (otherwise lead will not answer Deployer). Rule 8 (reply) makes directed links suitable for a dialog: Deployer writes to lead by a link (rule 7), lead replies to Deployer by rule 8; a member replies to home, which wrote to it (home → member is allowed by rule 4, and member → home by rule 8). Without an entry in the inbox (the window expired or there was no message), lead cannot start a conversation with a tab itself unless there is `bidirectional`. The inbox entry is maintained only by the receive filter (HK-UP-9); if writing fails, rule 8 does not fire (a refusal, not a permission, but the user sees the way out: a `bidirectional` link).
- `[ALW-4]` **Home is optional**. `home` may be absent, `[]`, name spaces without a running Assistant, or name several spaces. Every decision of the table must be well defined and every check must pass in each case: rules 4, 8 (reply from home), 9 and 10 simply never fire when no home Assistant exists; no refusal text, `hp peers` output, `doctor` check (`DOC-4`) or news path may require, name or warn about a missing home Assistant. With no home Assistant running, `<herdr-overview>` is delivered to nobody and that is not an error.
- `[ALW-7]` **The table decides; `enforcement` applies.** Every decision of this table (and the forged-tag and forged-space checks) is computed in every mode. With `enforcement: observe` (the default, PJ-41) the hooks that use it refuse and drop nothing and only log (HK-ENF-1); `hp allowed` and `hp peers` are unaffected and keep answering as if blocking (they are advice and debugging, not a hook).
- Rule 6 does not require the project to be `active`: `paused` turns off only the news (`PJ-14`).
- A tab without a link MAY message the Assistant of its own space and **nothing else** (not the lead, not another tab, not another space's Assistant, not home). It is checked right after rule 7 (so a matching link still shows as `link:<project>#<n>`), shows up in `--explain` as a second entry numbered 7 (`tab-own-assistant`) and has the rule identifier `own-space`. Any other target needs a link (rule 7) or a reply (rule 8). A Deployer → `space:infra` link is therefore redundant (harmless; no warning is raised for it).
- `[ALW-5]` **A tab lead**: the star is unchanged. The lead tab and every member talk in **both directions** (rule 6; the lead space's Assistant → the lead tab by rule 5 "own-space", the lead tab → that Assistant by rule 6 like any member, as `hp peers` shows); members do not talk to each other, nor to a tab, without a link; nobody outside the project reaches the lead tab (`deny:d` for a sender outside projects, `deny:b` for another project's member, who is told only "another project's Assistant"). Members' Assistants reach the lead tab with `hc send <terminal>` (`tell-assistant` does not address a tab); the lead tab reaches members with `herdr-task tell-assistant <member space>` as before. Links with the lead tab as `from` or `to` work like any tab link (rule 7).
- `[ALW-6]` The lead tab is judged **as a lead, not as a tab**: its refusals use the lead wording (`deny:e` "a lead starts conversations only with its members…", `deny:b`), not the "a tab without a link" one, and the refusal texts name a lead as `the tab "<name>" in <space>` (`Tab "<name>" (<space>)` as a party). The exception hint for it is the usual `{"from": "tab:<space>#<name>", …}` fragment.
- Rule 7 with `to=tab:…`: the addressee is a tab; `tell-assistant` does not address a tab (`cmdread.py`, `cmd_peers`), so such links apply only to `hc send` by the tab's terminal address.
- A member cannot write to another member of its project without a link (rule 11, reason `deny:e`) — everything goes through lead.
- Receiving: the receive filter (5.3) accepts an incoming message if `from → me` is allowed **or** `me → from` (the recipient could itself write to the sender, so the sender is entitled to write to it as well).
- Lead of project A → lead of project B: forbidden without a link.

### 4.5 Ambiguity and unknown sender
- `[WHO-15]` In an incoming `<herdr-assistant>` tag the `space` attribute is the sender's space **name** from the Assistants directory and is **empty** whenever the sender is not an Assistant (a Deployer tab, the Home agent, a worker); a sender is therefore identified only by `from`, never by `space`. The `machine` attribute is the sender's own core name, not the link name.
- `[WHO-10]` If there are several candidates but the `allowed` decision is the same for all of them (for example, two terminals with the same tab name both in one space), that decision is taken. Otherwise the actor is `unknown`, `ambiguous=true`, code 3 from `resolve-caller`.
- `[WHO-11]` Unknown sender in hooks: `policy.unknown_caller=allow` → let through, a line in `DATA/log/unknown-caller.jsonl` (`ts`, terminal, command, reason, candidates); `doctor` shows the count for 24 hours and warns when `>0`. With `deny` — a refusal with the text "cannot tell who you are" and a way to fix it (`HP_AS`, a link).
- `[WHO-12]` Labels pointing to a space that is not in `assistants --json` (deleted / another machine unreachable / a remote machine without the chat mod, which has no Assistants): `kind` is determined by the labels, the space by `herdr-app ls`, `confidence=medium`, the role by the file. This lowering to `medium` applies to an Assistant or a worker; an ordinary tab keeps `high` whenever its name is known (WHO-3, WHO-14), so a Deployer in a space that has an Assistant is never downgraded.
- `[WHO-13]` The same input gives the same result (no randomness, no dependence on the order of `hc ls` output: candidates are sorted).
