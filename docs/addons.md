# Add-ons

Everything in Skepr is an add-on made of Herdr mods. [`lib/addons.json`](../lib/addons.json) is the list: each
add-on's mods, the layout blocks it fills, its keys, helpers, role instructions and what it needs. The installer
installs all of them (one layout listing gives everything); Settings switches the ones
marked below off and on again, at once and on every machine: most on General, Reactions on Agents (Emoji reactions), Other
machines on Machines and Web on Phone & web (`off` under `everywhere` in `~/.config/skepr/settings.json`).

| Add-on | Switch | What it is | Off means |
|---|---|---|---|
| Core | always on | The layout: left panel with plain spaces (spaces-chat; the Projects add-on's takes its place while that is on), tab bar (tabs-tasks), pane header (pane-chat), sidebar foot, toasts, menus and dialogs, Skepr settings | — |
| Tasks | always on | The Tasks panel, the Plan window ([the planner link](planner.md#the-plan-window)), the **New task** form (`task-new`), a task's view (files, changes, pull request), the Accept card, `herdr-task`, worker.md and reviewer.md | — |
| Assistants | always on | An Assistant per space (coordinator, assistant.md), task news. Needs Tasks | — |
| Chat | always on | Agents as a chat, model choice, opened images, the window of a message's file links (`file-links`) | — |
| Questions and permissions | always on | Question and permission cards from Claude Code and Codex hooks. Needs Chat | — |
| Secrets | always on | `herdr-secret`, the masked card, Settings → Secrets | — |
| Keyboard | always on | Jump (Cmd+K on a Mac, Ctrl+Shift+K on Linux), the keys list (Ctrl+Shift+?) | — |
| Artifacts | yes | Agents' reports and draft screens beside the chat, `herdr-artifact` | No Artifacts button in the tab bar |
| Dictation (its id is still `voice`) | yes | Speak instead of typing: the mic in a chat's box, Ctrl+Shift+D; Enter sends what you said, Esc drops it. ElevenLabs speech to text, or on this computer in the window on a Mac ([dictation.md](dictation.md)). Needs Chat | No mic button; its key does nothing |
| Reactions | yes | React to a message with an emoji. Needs Chat | No smiley on messages. Its switch, **Emoji reactions**, turns the agents' own off with it |
| Task browser | yes | Each task's agent has its own browser (`herdr-browser`). You see it when the agent asks you in ("Open browser" under its question: a sign-in, a captcha), or from the task's menu while it runs ("Watch its browser"). Needs Tasks | Workers aren't given a browser |
| Other machines | yes | Keeps herdr-task, its helpers and the role instructions the same on every connected machine, and maps their Assistants. Needs Tasks | Nothing is sent to other machines; the reach map stays on this machine and Find machines is off ([what Skepr contacts](install.md#what-skepr-contacts)) |
| Projects | yes | Projects of several spaces with a lead, who may message whom ([how sessions talk](messages.md)), and a news digest for the lead ([docs/projects/](projects/09-spec.md)). Needs Assistants and Chat. Adds `hp` on PATH, six hooks (session start, pre-tool-use and prompt submit, for Claude Code and for Codex), the left panel `projects-sidebar` and the keys Alt+0 and Ctrl+Alt+0 to 9 | The left panel shows plain spaces, and the keys list leaves its keys out; the hooks and the news loop do nothing |
| Usage log | yes, on by default | A log of which screens and buttons you use and for how long, for your Assistant's tips when you ask. Kept only on your own machines, never sent anywhere, never your words ([what is in it, how to see and delete it](insights.md)) | Nothing more is recorded; the log so far stays until you press Delete… beside the switch |
| Web | yes | The web app on your tailnet ([web.md](web.md)) | The web app stops and isn't shared; the service keeps its background work |

An add-on can't be turned on while one it needs is off, nor off while an add-on that needs it is on: its line in
Settings says which.

Features that are still being worked out are add-ons too, but off and shown nowhere until a command turns them on:
[Experiments](experiments.md) has what there is (among them [voice calls](experiments.md#voice-calls), which were part of Voice up to 0.1.0), how one is marked and how it becomes a normal add-on.

## How a switch works

- The window's mods read shared `addons.off` through `lib/addons.js` (`on("voice")`), so a flip shows at once.
  `tabs-tasks` loads it from `~/.config/skepr/settings.json` when Herdr starts.
- The left panel follows Projects: `tabs-tasks` changes the one block `spaces` in `layouts/skepr.json`, and Herdr draws it at
  once. Its width and place stay, and what each panel keeps (sections, pins, tags) is there when it is back. A block of your own
  there is left alone ([Develop](develop.md#one-layout-whose-left-panel-follows-an-add-on)).
- herdr-task reads Everywhere's `off` (`addon_off()` in `herdr_task/base.py`) for its background work: the
  task browsers, the sync to other machines. `tell-assistant`, `assistants` and `skepr doctor` say when one they need is off. `herdr-task addons` lists the switches; `herdr-task addons on
  machines` turns one on (through the service when it runs, so the window follows at once).
- An off add-on's keys stay in `keys.json` and do nothing, so turning it back on needs no merge.
- The web app leaves an off add-on's plugins out (its `web` list in `lib/addons.json`); a page open at the flip
  starts again without them.
