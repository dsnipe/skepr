# Usage insights

An [experiment](experiments.md): `skepr experiments on usage` turns it on. It keeps a private log of how you use Skepr, so your own Assistant can look at it and suggest better
ways to work when you ask ("How do I use Skepr? Any tips?").

## The promise

- **Yours alone.** The log stays on your own machines, in `~/.local/state/skepr/service/`. It is never sent to Skepr's
  makers, to any server or to anyone else. No analytics library, no telemetry. The only hop is the web app handing
  its events to your own Skepr service, the same one it already talks to, which writes them on its machine.
- **Never your words.** It keeps kinds, ids, counts and times: which screen, for how long, which button, which
  feature, that an error showed. Never a message, a secret, a file's contents or what you typed.
- **Read only when you ask.** Your Assistant reads it only when you ask about how you work, and never sends it on.
- **Off is off, and it starts off.** Until you turn it on nothing is recorded, and once off (`skepr experiments off usage`, or its
  switch in Settings › Window › Add-ons) nothing more is. The log so far stays. Delete, right under the switch, removes it on this
  computer and on your other machines.

It is your own data on your own disk, like your shell history, and tips need some history to be any good: turn it on a while before
you ask for them.

## What is recorded

Only what Skepr keeps nowhere else, one JSON object per line in `usage.jsonl`:

| kind | When | Fields |
|---|---|---|
| `view` | A screen or tab you leave, with the time you spent on it | `view` (place, task, settings, artifact, search, tab), `space`, `task`, `tab`, `artifact`, `section`, `ms` |
| `act` | A main control pressed (the web app's actions, Accept in the window, a call's actions) | `type`, `task`, a setting's `key` (never its value) |
| `send` | A message you sent | `from`, `n` (files attached) |
| `feature` | Dictation, a voice call, Find in a chat, Jump | `type` |
| `error` | An error shown to you (a failed action, an error toast) | `type`, `status` |
| `ask` | An agent's question or permission closed | `type` (permission, question, plan), `ms` waited, `from: terminal` when answered there |

Every line has `at` (ms) and, when known, `from`: `web`, `phone`, `window`, `voice` or `terminal`. Anything else is
dropped before it is written (`core/usage.js`).

What Skepr already keeps is read where it lives, not copied: tasks and their timings (`herdr-task list --all
--json`), Autopilot's wakes (`~/.local/share/skepr/tasks/.autopilot.json`) and when you wrote to agents (their own logs). The
Assistant reads where each is with `herdr-task help insights`, once you ask.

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

`--insights 7|30|90` is what the Insights tab ([an experiment too](experiments.md#insights)) draws, as JSON: the projects, the changes worth a look, the period's tasks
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

## Size

At 2 MB the log becomes `usage.1.jsonl` and a new one starts; the one before that goes. At most about 4 MB per
machine. Delete leaves an empty `usage.deleted`, whose time keeps a late batch from bringing older events back.

## Each machine its own

The window, the web app's service and voice calls each write to the machine they run on. Your Assistant reads another
machine's log over your own machines' link (`hc exec --on <machine>`), only when you ask.

## How it works

- `core/usage.js`: what may be kept (`clean()`), the file names, the size cap and the shell lines that append and delete.
- `lib/usage.js`: the window's writer (`note()`), and the space and tab shown with the time on each (the tab bar).
- `service/usage.ts`: the service's writer: the web app's events (`POST /api/action { type: "usage" }`, from
  `web/src/usage.ts`, every 30 s), a voice call's sends and actions, closed asks; and Delete for every machine.
- `test/test_usage.py` checks that nothing in these files can call the network.
