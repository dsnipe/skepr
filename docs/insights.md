# Usage insights

A log of how you use Skepr: which screens and buttons, and for how long. It is there so your own Assistant can suggest better ways
to work when you ask ("How do I use Skepr? Any tips?"). It is an add-on, **on by default**: tips need some history to be any good.

## The promise

- **Kept only on your own machines.** The log is in `~/.local/state/skepr/service/` on the machine where it was written, and Skepr never
  sends it anywhere: not to its makers, not to any server. No analytics library, no telemetry.
- **Never your words, names or paths.** It keeps kinds, ids, counts and times: which screen, for how long, which button, which
  feature, that an error showed. Never a message, a prompt, a title, a secret, a file's name or contents, what you typed, or what a machine,
  a space or a project is called. A task's id is kept as you see it (`SHOP-2`), and its letters come from its folder's name.
- **Read only when you ask.** Your Assistant reads it only when you ask about how you work. It reads it as it reads anything, so what it
  reads then reaches the AI behind it (Claude or Codex). It is told to send it nowhere else. A voice call can't read it.
- **Off is off.** Settings › Window › Add-ons › **Usage insights**, or the command below: nothing more is recorded. An update never turns
  it on again. (One exception: turned on and off again while it was an [experiment](experiments.md), it left no trace, so switch it off once more.) The log so far stays until you delete it.

```bash
herdr-task addons off usage
```

With Skepr's service running, an open window follows the command at once. Without it, the window goes on recording until Herdr starts
again: use the switch in Settings there.

## See it, delete it

It is plain text, one line per event:

```bash
tail -n 20 ~/.local/state/skepr/service/usage.jsonl
```

**Delete**, right under the switch in Settings (in the web app too), removes the log on this computer and on every machine you linked, and
says which it couldn't reach. The command below removes it on one machine:

```bash
rm -f ~/.local/state/skepr/service/usage.jsonl ~/.local/state/skepr/service/usage.1.jsonl
```

With `SKEPR_HOME` or `XDG_STATE_HOME` set the folder is another: `skepr where` prints it.

## What is recorded

Only what Skepr keeps nowhere else, one JSON object per line in `usage.jsonl`:

| kind | When | Fields |
|---|---|---|
| `view` | A screen or tab you leave, with the time you spent on it | `view` (place, task, settings, artifact, search, tab), `space`, `task`, `tab`, `artifact`, `section`, `ms` |
| `act` | A main control pressed (the web app's actions, Accept in the window, a call's actions) | `type`, `task`, a setting's `key` (never its value) |
| `send` | A message you sent | `n` (files attached) |
| `feature` | Dictation, a voice call, Find in a chat, Jump | `type` |
| `error` | An error shown to you (a failed action, an error toast) | `type`, `status` |
| `ask` | An agent's question or permission closed | `type` (permission, question, plan), `ms` waited |

Every line has `at` (ms) and, when known, `from`: `web`, `phone`, `window`, `voice`, `terminal` or `tasks` (an ask answered there). These are
all the fields there are, and each is checked before it is written (`clean()` in `core/usage.js`):

| Field | What gets through |
|---|---|
| `view`, `section`, `type`, `key` | One token of letters, digits and `. _ -`, at most 60. Nothing with a space or a slash. A machine's setting loses the machine's name |
| `space` | Herdr's id for it (`sp` and hex digits), without the machine's name before it. Never its name |
| `tab` | Herdr's id for it (`tb` and hex digits), or one of the web app's own: `chat`, `tasks`, `files` and so on |
| `task` | An id like `SHOP-2`, without the machine's name before it |
| `artifact` | The random last four characters of its id: the rest is made of its title |
| `ms`, `n`, `status`, `at` | Whole numbers |

Anything else is dropped. A log begun by a version before this one can have a machine's name or an artifact's title words in its older ids: Delete
clears it.

What Skepr already keeps is read where it lives, not copied: tasks and their timings (`herdr-task list --all
--json`), Autopilot's wakes (`~/.local/share/skepr/tasks/.autopilot.json`) and when you wrote to agents (their own logs). The
Assistant reads where each is with `herdr-task help usage`, once you ask.

## Kept on each task

Not the usage log above: herdr-task's own task list, always on, counts only (never a word of a log or file).
`herdr-task show <id> --json` and `list --json` carry them.

- **Findings by level:** each review round's `found` ({blocker, major, minor}), from `herdr-task reviewed --blockers N
  --majors N --minors N`, when the worker gives them.
- **Tokens:** `usage` = {input, cache_write, cache_read, output, turns, by, logs, at}, summed when the task says ready and
  when it ends, from the session logs of its own agents, those left by a `/clear` included. The logs age out: a later
  pass that finds fewer tokens keeps the sum it had. `turns` are model replies, `logs` how many files were read. A
  Claude Code session's own subagents count (its workflows' agents too); Codex subagents and agents started as hc children do not (its reviewer's are kept apart, below).
  Codex's cached input is under `cache_read` and what it wrote to the cache under `cache_write`, neither in `input`.
- **Tokens by model:** `usage.by` is the same sums split per (`agent`: main or subagent, `model`: the exact id the
  log has, `speed`, `tier`, `geo`): {input, cache_write, cache_write_5m, cache_write_1h, cache_read, output, turns}.
  What a log does not say is null; `cache_write` less the 5m and 1h parts is of unknown lifetime (Codex). Claude
  Code's `<synthetic>` notes are no model reply and count nowhere. No prices or money.
- **Reviewers' tokens:** `reviewer_usage` = the same fields (`by` too) plus `counted`, never added into `usage`. A reviewer is
  an hc child labelled `herdr.role=reviewer`; hc still lists it once ended, and its `herdr.resume` label names its exact
  session log (kept in `reviewer_logs`, noted at each `reviewed` and at ready and done). `counted` is true only when
  every reviewer hc lists has its log, each `reviewed` found a new one and there is at least one per review round (those
  from before a reopen too); else (no label, hc
  restarted or the terminal removed before it was noted, a reviewer asked twice in one terminal) the sum may fall short
  and stats leave it out. Helpers labelled `helper` are not counted.
- **Readies:** `readies` = [{at, round}], one per ready with the review rounds used then (the newest 20);
  `first_ready_at` keeps the first.

## Task metrics

`herdr-task stats` says how your tasks go, on **this machine and the ones it links to**, by project (`--by folder|model|agent|week`), for the
last 7 days (`--since 30d`, `90d` or a date; `--folder`, `--project` to narrow; `--by model` counts "sonnet" and "claude-sonnet-5-5" as one). It reads herdr-task's own lists
(archived tasks too), `projects.json` for which project a space or folder belongs to, merge-run's check runs (below), and no agent's log.

**Other machines:** it asks the machines this one links to over herdr-core (`hc machine ls`), never any other host, and
never with the Other machines add-on off; a link that is down is not contacted. Each runs `stats --feed` on itself (as
`herdr-task --on <machine>` does, so herdr-task is kept current there) and sends back its rows (titles, never prompts or
messages), check runs and ask times. The rows are merged here and the medians taken over all of them; a task on two
machines counts once, projects follow this machine's `projects.json` (its spaces written as `<machine>/<space>`, else
folders), hours and weeks are this machine's time zone. `--here`: this machine alone, and so is `--folder` (a folder
here). If a machine does not answer, the totals are marked incomplete and say which was left out.

| Number | What it is |
|---|---|
| done | Tasks done in the window, and per week |
| queue | Joined the queue to started |
| work | Started to the first ready |
| rework | First ready to the last one |
| waits on you | The last ready to accepted, for tasks whose last ready is in the window; also split by when that ready was |
| lead time | Created to done |

**Merge checks** (checks before merge): `merge-run` appends one line per check run to `.merge/runs.jsonl` beside the
task lists: start and end (the check itself, not the setup or a wait for another test run), light or full, passed or
not, the tasks in it, folder and space. The full check on the base after light merges is kept apart (`base`). A check
that never ran (a tool missing, another test run still going) is not a run: with none ever kept, stats says "no run times
yet" (none in the window: "no runs before a merge in this time"). Runs are not tasks: one run can check several tasks, one task several
runs.

Times are n, median, 3 in 4 and 9 in 10; a task missing a time is left out of that number. **One percentile rule**
(`stats.percentile`): linear between the ordered values at position (n-1)×q from zero, so with the 441st and 442nd of
490 values at 20 and 22 minutes, 9 in 10 is 20.2 minutes, shown rounded up to 21. **One time zone**: that of the
machine running stats, named in the output; waits are split into day [08:00, 20:00), evening [20:00, 23:00) and night
[23:00, 08:00) by the local time of the last ready. Then: review rounds per
task, rounds added, sent back, reopened, needed attention, ended without ever being ready, findings by level per
round, tokens (output, and context read) and, apart, the reviewers' tokens (a task whose reviewers aren't all counted
is said, never summed). A removed task is gone from the lists and counts nowhere. Findings and tokens are as under
"Kept on each task" above.

`--insights 7|30|90` is what the Insights tab ([an experiment](experiments.md#insights)) draws, as JSON: the projects, the changes worth a look, the period's tasks
(titles only), `models` (per header project, "" for all: every pair of models by exact model id, on the projects both
worked in and on all; tasks with no recorded model are counted as `unknown`) and `pipeline` (merge checks' run times
by day or week and each stage's median; empty with no runs). `--split 2026-12-05` (with `--of <project>`) is Before &
after: two equal runs of whole days inside the period, before that date and from it on.

`--json` gives the same: `{machine, since, until, by, machines, complete, note?, tz, percentiles, groups: [group], total: group, asks}`
(`machines`: `{name, here, answered, tasks, done, tokens}` for each that answered, `tasks` those done or ready in the
window, `tokens` the done ones with token counts; `{name, here, answered: false, error}` for each that did not, and
then `complete` is false; `tz` the zone name, `percentiles` the rule in words), a group being `{name,
done, per_week, waits_by_time: {day, evening, night: {n, median, p75, p90}}, time: {queue, work, rework, waits, lead: {n, median, p75, p90}} (ms), rounds: {"0": tasks, …},
rounds_added, sent_back, reopened, attention, never_ready, findings: {"round": {rounds, blocker, major, minor}},
tokens: {n, input, cache_write, cache_read, output, turns, split_n, models}, reviewer_tokens: {the same},
reviewers_counted}` (`models`: the `usage.by` rows summed over the tasks that have them, `split_n` of the `n`; older tasks
are in the sums only). `reviewer_tokens.n` counts the done tasks whose reviewers are all in it; `reviewers_counted`
(also at the top) is false when any done task's are not, with `reviewers_note` saying how many. A row has
`reviewer_tokens` (null when not counted) and `reviewers_counted`. `total` also has `checks`, and so does each group except by model or
agent: `{n, median, p75, p90, failed, tasks, light: {…}, full: {…}, base: {…}}` (`n` the runs before a merge, times in
ms; `note` with no runs before a merge). `checks_since` is when the first run kept started, so a view knows whether an earlier period
is covered; `--rows` adds `check_runs`, the window's raw runs. `asks` is the usage log's asks in the window (only
`at`, `type` and `ms` read): `{by_type, by_hour, by_weekday: {key: {count, ms}}}`, or `{}` with no log. `--rows`
adds `rows`, one per task in the window (ref, folder, project, machine, agent, model, model_id (the exact id that wrote most of the main agent's output), effort, the times, state,
rounds, counts, findings, tokens, reviewer tokens, title; no prompt, no message), so a view can take its own medians (the merge of machines is done already).

`herdr-task stats --artifact` (no `--folder` or `--project`) publishes these as one **Insights** artifact (done per week per project, waits per week,
review rounds, tokens this week, what changed against the four weeks before, the tables), updated in place each time
(`--id <id>` picks another). It shows counts, project names and task refs, and the titles of the 5 slowest tasks.
Weekly only when you ask your Assistant: it sets up an automation.

## Size and rights

At 2 MB the log becomes `usage.1.jsonl` and a new one starts; the one before that goes. So a machine keeps about 4 MB at most, and the oldest
lines go first. There is no limit by age. The folder is open to your own user only (0700), and so are the files (0600). Delete leaves an
empty `usage.deleted`, whose time keeps a late batch from bringing older events back.

## Your other machines and the web app

Each machine keeps its own log: the window, the web app's service and voice calls write to the machine they run on. Nothing
copies it to another. Over your own link between machines (herdr-core's), only three things touch it:

- your Assistant, reading another machine's log when you ask about that one too (`hc exec --on <machine>`);
- **Delete**, which removes it on each;
- `herdr-task stats`, which asks each machine for the times its questions waited: `at`, `type` and `ms` of the `ask` lines, nothing else.

The web app sends its events to your own Skepr service, over the same connection as everything else in it: your tailnet, or your own
address behind Cloudflare Access when you set one up. The service writes them on its machine. No page shows the log.

## How it works

- `core/usage.js`: what may be kept (`clean()`), the file names, the size cap and the shell lines that append and delete.
- `lib/usage.js`: the window's writer (`note()`), and the space and tab shown with the time on each (the tab bar).
- `service/usage.ts`: the service's writer: the web app's events (`POST /api/action { type: "usage" }`, from
  `web/src/usage.ts`, every 30 s), a voice call's sends and actions, closed asks; and Delete for every machine.
- `core/usage.test.js` holds what gets through, field by field. `test/test_usage.py` holds that nothing in these files can call the
  network, and has the list of every place that writes an event with what it hands over.
- The switch is Everywhere's `off` with `usage` in it, as any add-on's. Before there were [experiments](experiments.md) its id was
  `insights`: an `off` with that still holds. The installer adds `usage` beside it, and switching the log off writes both, since a linked
  machine with an older Skepr knows only `insights`.
