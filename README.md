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

Skepr turns the coding agents you already use into a team, so you don't have to jump between their terminals all day.
You say what you want, an Assistant splits it into tasks, and a separate agent does each one, usually in its own copy of the
code. What needs you comes to one list: questions to answer and finished work to accept.

**In development, already usable.** Skepr 0.1.0 is a layout for the [Herdr app](https://herdr.dev), so you need Herdr first,
on macOS or Linux, with Claude Code or Codex.

[Try it](#try-it) · [What it does](#what-it-does-today) · [Guide](https://dsnipe.github.io/skepr/) · [Documentation](docs/README.md)

## Who does what

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/brand/github/team-dark.svg">
    <img src="assets/brand/github/team-light.svg" width="100%" alt="You set the direction. Project leads plan the work, each space's Assistant coordinates it, a worker does each task and a reviewer can check it. You decide which changes to accept.">
  </picture>
</p>

- **You** say what you want, answer questions and accept the work.
- **A lead** looks after a project of several spaces and hands out work when you ask. It is one space's Assistant, or a
  session of your own. Leads are optional: without one, you talk to the Assistants directly. [How to make a
  project](docs/overview.md#projects-several-spaces-one-lead).
- **An Assistant** runs one space, which is a folder on a machine. It turns your words into tasks and follows them. It is
  told never to write code itself.
- **A worker** does one task. In a git repository it gets its own worktree and branch, so your checkout stays as it is. In a
  plain folder, for research, or with worktrees turned off, it works in the folder itself.
- **A reviewer** reads the worker's change with fresh eyes, and the worker fixes what it finds. Review is off until you
  turn it on in Settings.

## Why it exists

Work on several things with agents and you spend the day switching context: which session asked, what it was about, where
the rest stands. Skepr tries to take that away.

- **One lead over several spaces.** It hands out work across them when you ask and hears how their tasks on its machine are
  going, so you don't have to carry it all in your head.
- **Questions settled from the keyboard.** They wait in one list. In the Herdr window a key opens the next one, you answer
  it, and you are back where you were.
- **A plan you can glance at.** Tasks shows what is being done and what comes next. Plan keeps the work for later, with
  each project's progress this week.
- **Roles that work with each other.** A lead hands work to Assistants and Assistants to workers, without you in the middle.
  Give a session a role of your own, say a designer, and you can tell any agent to pass something to it by that name.

I built Skepr for myself first. It comes from how I worked in startups, and now AI helps me build projects on my own. Then I
thought it could be useful to others, so I try to keep it as flexible as I can. It is still my view of how to work. If you
see it differently, or have an idea or a fix, [open an issue or send a pull request](CONTRIBUTING.md).

## What it does today

<p align="center">
  <a href="docs/overview.md"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/overview/main-dark.png"><img src="docs/overview/main.png" width="100%" alt="Skepr with made-up data: spaces on the left, a chat with the web space's Assistant in the middle, and Tasks on the right with a question to answer, finished work to accept and a stuck task"></picture></a>
  <br>
  <sub>The web app with made-up data. The Herdr window has the same spaces, chats and tasks.</sub>
</p>

- **Many tasks at once.** Up to 10 run in each folder by default. The rest queue, wait for another task, or start at a set
  time.
- **One list of what waits on you.** Questions to answer, work to accept and tasks that got stuck.
- **Proof with the work.** A finished task says in plain words what changed and shows screenshots or command output. When
  you accept it, Skepr merges it, through a pull request if the repository is on GitHub.
- **A plan for later.** Work you haven't started yet, grouped by goal, with progress for each project.
- **Your phone and other machines.** A web app on your private Tailscale network, and every machine you link in Herdr.
- **Work while you're away.** Automations start tasks on a schedule.

There is also a browser for each task, a vault for keys, and voice with an ElevenLabs key. [The overview](docs/overview.md)
shows it all with pictures.

### Pick the agent for each role

| Role | Runs on | What you can set |
|---|---|---|
| Assistant | Claude Code, Codex | model, effort, speed, permissions |
| Worker | Claude Code, Codex; also pi and opencode | the same, and for one task its agent, model and effort |
| Reviewer | Claude Code, Codex; also pi | model, effort, number of rounds, what must be fixed |

Set them once for everything, or differently for each space. A lead uses the settings of the session it runs in.

pi and opencode are not in the Settings menus yet: ask an Assistant to use one for a task. They have
[limits of their own](docs/pi-opencode.md): pi never asks for permission, opencode by default allows
everything its own config doesn't forbid, and you can't set opencode's effort.

## Try it

You need:

- macOS or Linux
- the [Herdr app](https://herdr.dev) 0.1.12 or newer with herdr-core 0.1.17 or newer, opened once
- Python 3.8 or newer, and git
- Claude Code or Codex, installed and signed in

The installer adds [Bun](https://bun.sh) if it is missing, with `curl` and `unzip`. For pull requests you also need `gh`, and for the web app
Tailscale.

```bash
git clone https://github.com/dsnipe/skepr && cd skepr
./install.sh --dry-run    # shows what it would do, writes nothing
./install.sh
skepr doctor              # checks the install
```

Then, in Herdr:

1. Press `Ctrl+Shift+L` and pick the Skepr layout.
2. Press **+** above the list of spaces, then **New space…**, to make a space for a folder.
3. Tell its Assistant what you want done.

The installer backs up what it replaces, and `skepr uninstall` takes Skepr out again. It also adds hooks to your Claude Code
and Codex settings, so their questions can reach you as cards; `--no-hooks` leaves them out. It starts a small background
service that runs whenever you are logged in, shares the web app on your own tailnet if Tailscale is running, and downloads
a browser for tasks if you have none.

To look through the files first, `./install.sh --root /tmp/skepr-try` installs into that folder instead of your home and
starts nothing. It needs Bun already installed, and builds the web app inside the clone.

More: [install](docs/install.md), [update](docs/upgrading.md), [use it without the Herdr window](docs/install.md#without-the-herdr-window).

## Limits and safety

- **The rules are guidance, not a sandbox.** Roles, reviews and the borders between projects are instructions and hooks. An
  agent with a shell can do what you can do, as far as its own CLI's permissions let it.
- **A review is another agent's opinion**, not a proof.
- **You accept every merge by default.** A setting can let Skepr merge on its own. Automations work with
  nobody watching, so turn them on with care.
- **It uses your own agent plans.** Every task is a full agent session, and a review is one more.

**What leaves your machine.** Skepr has no server of its own. Your agents send code and prompts to their providers, as they
always do. Skepr also talks to GitHub for your pull requests and its own releases, to the machines you linked, to ElevenLabs if you add a key, to
your browser's push service if you turn on alerts, and to a [planner](docs/planner.md) if you connect one. An agent may offer
to report a problem in Skepr as a public GitHub issue, and files it only if you say yes.
[What Skepr contacts in the background](docs/install.md#what-skepr-contacts).

## Where it is going

The aim is a team you can shape like a company: departments with their own specialists, and leads who keep them working
together. Planned next are specialist agents for research, design and other work. Today you can do that by hand: give such
work a space of its own, with its own instructions, agent and model.

## Origin and licence

Skepr began as a fork of [Shepherdr](https://github.com/eliasstravik/shepherdr) 3.1.46 by Elias Stravik. Shepherdr gave it its
foundation: the tasks panel, the Assistants, the chat and the web app. Skepr has since gone its own way, with a different
vision: a team of agents that you direct. Thank you, Elias, for the start.

Skepr is a separate project, not affiliated with or endorsed by Shepherdr or Herdr.

[MIT licence](LICENSE), copyright (c) 2026 Elias Stravik and Dmitry Tymchuk. Parts that come from the Herdr app stay under
[Apache 2.0](LICENSE-herdr). [NOTICE](NOTICE) lists them, with the other projects Skepr uses.
