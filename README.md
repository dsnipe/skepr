<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/brand/github/header-dark.svg">
    <img src="assets/brand/github/header-light.svg" width="320" alt="Skepr">
  </picture>
  <br>
  <sub>for <a href="https://herdr.dev">Herdr</a></sub>
  &nbsp;
  <a href="https://github.com/dsnipe/skepr/actions/workflows/check.yml?query=branch%3Amain"><img src="https://github.com/dsnipe/skepr/actions/workflows/check.yml/badge.svg?branch=main" height="20" align="middle" alt="Status of the Check workflow on main"></a>
</p>

<h3 align="center">A crew of agents. You're the skipper.</h3>

<p align="center">
  <a href="assets/skepr-launch.mp4"><picture><source media="(prefers-color-scheme: dark)" srcset="assets/skepr-launch-night.webp"><img src="assets/skepr-launch.webp" width="72%" alt="You ask your lead to add a checkout to a shop, the lead splits the work, agents build it side by side and a reviewer checks it. One question reaches you, you accept the finished work, and the whole crew sails on: a crew of agents, and you're the skipper."></picture></a>
  <br>
  <sub>Watch it as a video: <a href="assets/skepr-launch.mp4">day</a> or <a href="assets/skepr-launch-night.mp4">night</a> (20 seconds, no sound)</sub>
</p>

Skepr turns the coding agents you already use into a team, right in the [Herdr app](https://herdr.dev). You say what you
want, agents do the work, and what needs you comes to one list.

**In development, already usable.** Skepr 0.1.0 is a layout for Herdr. You need Herdr, macOS or Linux, and Claude Code or
Codex.

[Why it exists](#why-it-exists) · [Try it](#try-it) · [Guide](https://dsnipe.github.io/skepr/) · [Documentation](docs/README.md)

## Why it exists

Work on several things with agents and you spend the day switching context. Skepr tries to take that away.

- **One lead over several spaces.** It hands out work when you ask and hears how the tasks on its machine are going, so
  you don't have to carry it all in your head.
- **Questions settled from the keyboard.** In the Herdr window a key opens the next thing that waits, then puts you back.
- **A plan you can glance at.** What is being done, what comes next, and each project's progress this week.
- **Roles that work together.** They hand work and reports to each other, so you don't carry messages.

I built Skepr for myself first. It comes from how I worked in startups, and now AI helps me build projects on my own. Then I
thought it could be useful to others, so I try to keep it as flexible as I can. It is still my view of how to work.

## How a day goes

1. **You say what you want** to a space's Assistant, or to the project's lead.
2. **It becomes tasks**, each with its own agent, in a git repository with its own worktree and branch.
3. **They work side by side**, up to 10 in a folder by default. The rest wait their turn.
4. **You answer what comes up**: questions, finished work and stuck tasks, all in one list.
5. **You accept.** The task says what changed and shows proof, and Skepr merges it.

<p align="center">
  <a href="docs/overview.md"><picture><source media="(prefers-color-scheme: dark)" srcset="preview.png"><img src="docs/overview/window-light.png" width="100%" alt="The Herdr window with Skepr and made-up data: a project of two spaces on the left, the chat with its lead in the middle, and Tasks on the right with a question to answer and finished work to accept"></picture></a>
  <br>
  <sub>The Herdr window with made-up data. A <a href="docs/web.md">web app</a> shows the same work on your phone.</sub>
</p>

## The team

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/brand/github/team-dark.svg">
    <img src="assets/brand/github/team-light.svg" width="100%" alt="You set the direction. Project leads plan the work, each space's Assistant coordinates it, a worker does each task and a reviewer can check it. You decide which changes to accept.">
  </picture>
</p>

- **You** set the direction, answer and accept.
- **A lead** (optional) looks after a [project of several spaces](docs/overview.md#projects-several-spaces-one-lead).
- **An Assistant** runs one space, a folder on a machine, and is told never to write code.
- **A worker** does one task.
- **A reviewer** reads the change with fresh eyes. Off until you turn it on in Settings.
- **Roles of your own**, such as a designer: name a session, and any agent can pass it things by that name.

## What else it does

- **Automations** start tasks on a schedule or an event.
- **Other machines** you link in Herdr show up in the same window; your phone reaches it over your private Tailscale network.
- **Your choice of agent**, model and effort [per role and space](docs/settings.md#which-agent-runs-each-role). A worker can
  also run on [pi or opencode](docs/pi-opencode.md).
- **A browser for each task, a vault for keys**, and dictation with an ElevenLabs key.

## Try it

You need the Herdr app 0.1.12 or newer (herdr-core 0.1.17 or newer), opened once, Python 3.8 or newer, git, and Claude Code
or Codex, signed in. Pull requests need `gh`; the web app needs Tailscale.

```bash
git clone https://github.com/dsnipe/skepr && cd skepr
./install.sh --dry-run    # shows what it would do, writes nothing
./install.sh
skepr doctor              # checks the install
```

Then, in Herdr:

1. Press `Ctrl+Shift+L` and pick the Skepr layout.
2. Press **+** above the list of spaces, then **New space…**.
3. Tell its Assistant what you want done.

The installer backs up what it replaces, adds hooks to Claude Code and Codex (`--no-hooks` leaves them out), starts a background service, shares the web
app on your tailnet if Tailscale is running, and downloads Bun and a task browser if missing. `skepr uninstall` takes
Skepr out. [What it touches, its options and a scratch try](docs/install.md).

## Good to know

- **The rules are guidance, not a sandbox.** Roles, reviews and the borders between projects are instructions and hooks. An
  agent with a shell can do what you can do, as far as its own CLI's permissions let it. pi never asks for permission, and
  opencode by default [allows what its own config doesn't forbid](docs/pi-opencode.md).
- **You accept every merge by default.** A setting can let Skepr merge on its own. Automations work with nobody watching, so
  turn them on with care.
- **A review is another agent's opinion**, not a proof.
- **It uses your own agent plans.** Every task is a full agent session, and a review is one more.
- **What leaves your machine:** Skepr has no server and sends no telemetry. Your agents send code to their providers, and
  Skepr talks to GitHub, the machines you link and what you add ([the full list](docs/install.md#what-skepr-contacts)).

## Make it yours, take part

Each space can have its own settings, and [add-ons](docs/addons.md) switch off what you don't need. Specialist agents for
research, design and other work are planned. If you see things differently, or have an idea or a fix,
[open an issue or send a pull request](CONTRIBUTING.md).

## Origin and licence

Skepr began as a fork of [Shepherdr](https://github.com/eliasstravik/shepherdr) 3.1.46 by Elias Stravik. Shepherdr gave it its
foundation: the tasks panel, the Assistants, the chat and the web app. Skepr has since gone its own way, with a different
vision: a team of agents that you direct. Thank you, Elias, for the start.

Skepr is a separate project, not affiliated with or endorsed by Shepherdr or Herdr.

[MIT licence](LICENSE), copyright (c) 2026 Elias Stravik and Dmitry Tymchuk. Parts that come from the Herdr app stay under
[Apache 2.0](LICENSE-herdr). [NOTICE](NOTICE) lists them, with the other projects Skepr uses.
