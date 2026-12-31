# Experiments

An experiment is a feature that is still being worked out. It is in every Skepr, since what is tried is what ships, but it is
**off, and shown nowhere, until you turn it on**: no line in Skepr settings, no button, tab, menu line or key, nothing in the web
app, and no Assistant brings it up. Settings doesn't say that there are any. The one way in is this command, on any machine with
Skepr:

```bash
skepr experiments                     # what there is, and what is on
skepr experiments on insights
skepr experiments off insights        # what it kept stays
```

It works at once, in an open window and web app too, and holds everywhere, as an add-on's switch does: it is kept in
Everywhere's settings, so updates leave it alone and your other machines get it the same way (each needs a Skepr that knows
experiments). Without a running Skepr service an open window shows it after Herdr's next start, and the command says so. While one
is on, it has a switch in Settings › General like any add-on; switched off there, it leaves the list.

**Off means off.** Nothing of it runs in the background, wakes an agent or records anything. What you wrote or gathered with
it stays (heartbeats, schedules, logs, the tab's place) and is there when it is on again.

| Id | Name | What it is |
|---|---|---|
| `autopilot` | Autopilot | An Assistant works on its own between your messages |
| `calls` | Voice calls | Call Skepr and talk instead of typing |
| `insights` | Insights | A tab beside Tasks: how the work goes |

[Usage log](insights.md), the log of how you use Skepr, is not one: it is an ordinary add-on, on by default, and
`skepr experiments on usage` says so. The Insights tab counts what the task lists already hold and never reads that log.

Coming from a version where these were on, they are off after the update. The installer names once what was on or
in your layout, and the command that brings it back.

## Autopilot

A space's Assistant works on its own between your messages, toward what you wrote in its heartbeat. While it is on:

- **The Autopilot switch in the Assistant's header** turns it on or off in that space; *Write a heartbeat* opens the space's Autopilot
  page in Settings. The settings for every space never turn one on.
- **Settings › Autopilot** has Heartbeat, Schedule and Events, for every space or a space's own: each space works toward its own
  goal, at its own pace.
- Its Assistant answers a worker's question or choice itself, and accepts or merges only if the heartbeat you wrote says so. An
  answer it picks itself never goes as your word ([how sessions talk](messages.md)).
- It may start a **To do** task, which nothing else starts by itself.
- Phones can get its updates (Alerts on the web).

Automations, which start tasks on a schedule or an event, are not part of it: they work with every experiment off. The two
share a machine's scheduler (herdr-task), which with Autopilot off runs only for automations and planned tasks.

Where it is kept: `autopilot` (`{ every, events, heartbeat }`) in `~/.config/skepr/settings.json`; which spaces are on, and its wakes, in
`~/.local/share/skepr/tasks/.autopilot.json`. A schedule and events from before Settings kept them (that file's `everywhere`)
and the heartbeat file `~/.config/herdr-core/autopilot/everywhere.md` are what Everywhere inherits until it's set.
`autopilot.resolve()` gives the effective value, and `herdr-task autopilot show` lists which parts are the space's own. A switch
flipped from another machine is handed to herdr-task on the space's own machine, which keeps it and wakes it. The service asks
herdr-task for it only once what that answers from changed, and every 5 minutes. The Assistant's settings block has a line for it,
which points at `herdr-task help autopilot` for how to act on a wake.

## Voice calls

Call Skepr (ElevenLabs, with your own key) and talk: it sends to any space's Assistant or task's agent, says their replies and
what needs you, and opens things on your screen. [How a call works](web.md#native-on-both-sides). While it is on:

- the voice button beside Search in the sidebar, and on a phone at the end of the bottom bar (a phone's wake word starts a
  call too);
- **Ctrl+Shift+Space** in a chat. The chat binds it itself, only while Voice calls are on, so it is in no `keys.json`: off, the
  key is Herdr's or another mod's again. A key you bound to `chat.call` yourself stays yours and does nothing while off.

It needs Chat only: it works with Dictation switched off. Turned off during a call, the call ends; after an update that
turns it off, the call in the window ends and the service starts again on the new code once no web call is on.

**Dictation is not part of it**: the mic in the chat box stays, under its own switch (Settings › General). The ElevenLabs
credits under Plan usage show while either is on. Dictation on this computer needs no key ([dictation.md](dictation.md)). A linked machine with an older Skepr, where Voice still holds the call,
keeps it until it is updated.

## Insights

**Insights** is a tab beside Tasks in the window (not in the web app yet). Its first screen, **What to check**, shows up to
two changes from the period before (more review rounds, slower merge checks, …), then Done out of ended tasks, the median
lead time and the daytime wait, then the projects: **Activity** (tasks) or **Tokens**. Tokens are fresh tokens (input,
output and cache writes) per ended task against the average of all of them; 1.3× and up is marked, from 10 tasks. There
is no money anywhere. Where usage is missing or a machine did not answer, shares and ratios are a dash. The numbers are
`herdr-task stats --insights`, for this machine and the linked ones; opened from Tasks or the Plan it takes their
project. A project's row, a review or wait finding and the Done and daytime wait figures open a screen of their own: the
project's shares and token types, review rounds beside the period before, waits by time of day, and tasks closed before
Ready. **Show in Tasks** there lists those tasks in Tasks, without acting on any.

The second screen, **Compare**, puts two things side by side and says how they differ, never why. **Projects**: fresh
tokens per task, done, ready, times, review rounds and the daytime wait of two of them over the same dates.
**Models**: the tasks of two models, by default only in projects both worked in; a task whose model was not recorded is
left out and said. **Before & after**: pick a merged task or a date, and read the days before it against the days from
it on. Where merge checks left run times, **Pipeline** shows how long they took over the period and stage by stage.

**All stats** lists every topic, and
the **⋯** menu has how each number is counted, how much data is behind them, **Export JSON** and **Share as artifact**:
both hold totals per project, never a task's text.

It opens from its word in the tab bar and from **⋯** in Tasks; Herdr's command palette has no entry for it, since a mod's palette
can't ask whether an experiment is on.

What each number is: [Task metrics](insights.md#task-metrics). In a narrow window the tab moves into **More**.

## How one is made

An experiment is an add-on in [`lib/addons.json`](../lib/addons.json) with `"switch": true, "experiment": true`. Its id also goes into
`EXPERIMENTS` in `lib/addons.js`, `service/window.ts`, `mods/tasks/bin/herdr_task/base.py` and `bin/skepr`: whoever asks before a file
is read must take it for off, never for on. `test/test_experiments.py` checks that they agree.

- **The switch.** The ones on are in Everywhere's `experiments` (beside `off`, which has the add-ons switched off), in shared
  state `addons.experiments`. Ask as for any add-on: `on("insights")` in the window, `addon_off("insights")` in herdr-task,
  `offList()` in the service. A list that can't be read means off.
- **Hide it whole.** Each button, page, search line, menu line, key, web plugin (its `web` list), help topic, doctor line and voice
  tool asks. Don't put its key into `keys.json` or an entry into a `mod.json`: those can't ask (a mod binds its own key while it is on, as the chat does the call's).
- **What an Assistant knows.** Nothing in `templates/`. While it is on, the settings block (`herdr_task/assistant_settings.py`) has one line
  that says when to run `herdr-task help <topic>`, and the topic has the rest. When it goes off, a running Assistant is told once.
- **A block in the layout**, floating or not, isn't in `layouts/skepr.json`: a block runs even while another tab shows. The installer (`TRIED` in
  `bin/skepr`) and the open window (`mods/tabs-tasks/experiment-blocks.js`) put it in when the experiment is on and take it out when it
  is off, wherever the person has it, and change nothing else in the file. Its place is kept in `data/skepr/blocks.json`; one the
  person took out while it was on stays out. The installer takes a layout with and without it as the same one.
- **Docs.** This page only, or one linked from here.

**It becomes a normal add-on** once it is worked out and the maintainer says so:

1. Take `"experiment"` out of `lib/addons.json` and its id out of the four lists. It is on for everybody then, but for whoever has its id
   in `off`. Such an entry can be older than the experiment, so the installer takes it out in that version. For `insights` it
   means the usage log, off under both its ids for older linked machines: what reads and writes the old one
   (`off_in()` in `herdr_task/base.py`, `herdr_task/addons.py`, `lib/addons.js`, `service/window.ts`, `usage_log_settings()` in
   `bin/skepr`) goes in that version too.
2. Its block goes into `layouts/skepr.json`, and into `LAYOUT_ADDS` in `bin/skepr` for the layouts people changed.
3. The words an Assistant always needs go into its template; its part of this page moves to the docs, its pictures too.
4. It gets its changelog entry: for a user it is new now.

An experiment that isn't worth it is taken out whole, with its id in the lists. How to work on one:
[Develop](develop.md#working-on-an-experiment).
