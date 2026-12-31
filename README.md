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

Skepr turns the coding agents you already use into a team, right in the [Herdr desktop app](https://herdr.dev). You say
what you want, an Assistant splits it into tasks, separate agents do them, and what needs you comes to one list.

**In development, already usable.** Skepr 0.1.0 is a layout for Herdr, on macOS or Linux, with Claude Code or Codex.

[Why it exists](#why-it-exists) · [Try it](#try-it) · [Guide](https://dsnipe.github.io/skepr/) · [Documentation](docs/README.md)

## Why it exists

Work on several things with agents and you keep switching context. Skepr tries to take that away:

- **One lead over several spaces** hands out work when you ask and hears how the tasks on its machine go, so you don't
  carry it all in your head.
- **One list of what waits on you**, settled from the keyboard: `Cmd+Y` (`Ctrl+Shift+Y` on Linux) opens the next one.
- **A plan to glance at:** Tasks shows what runs and comes next, Plan keeps what is for later.
- **Roles that work together** pass work and reports on without you in the middle.

I built Skepr for myself first. It comes from how I worked in startups, and now AI helps me build projects on my own. Then I
thought it could be useful to others, so I try to keep it as flexible as I can. It is still my view of how to work.

## How a day goes

1. **Tell** a space's Assistant, or the project's lead, what you want.
2. **It becomes tasks**, each with its own agent, usually in its own copy of the code.
3. **They work side by side**, up to 10 in a folder by default.
4. **You answer** what comes up.
5. **You accept** finished work, with its proof, and Skepr merges it.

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

- **Lead** (optional): looks after a [project of several spaces](docs/overview.md#projects-several-spaces-one-lead).
- **Assistant**: runs one space, a folder on a machine. Told never to write code.
- **Worker**: does one task.
- **Reviewer**: reads the change with fresh eyes. Off until you turn it on.
- **Your own**, such as a designer: name a session, then tell an agent to pass it something by that name.

## What else it does

- **Automations**: tasks on a schedule or an event.
- **Other machines** linked in Herdr, and your phone through the web app on your private Tailscale network.
- **Agent, model and effort** [per role and space](docs/settings.md#which-agent-runs-each-role); workers also on
  [pi or opencode](docs/pi-opencode.md).
- **A browser for each task, a vault for keys**, dictation with an ElevenLabs key.

## Try it

You need the Herdr desktop app 0.1.12+ (herdr-core 0.1.17+), opened once, Python 3.8+, git, and Claude Code or Codex,
signed in. Pull requests need `gh`; the web app needs Tailscale.

```bash
git clone https://github.com/dsnipe/skepr && cd skepr
./install.sh --dry-run    # shows what it would do, writes nothing
./install.sh
skepr doctor              # checks the install
```

Then, in Herdr: press `Ctrl+Shift+L` and pick the Skepr layout, press **+** above the list of spaces, then **New
space…**, and tell its Assistant what you want.

The installer backs up what it replaces, adds hooks to Claude Code and Codex (`--no-hooks` leaves them out), starts a
background service, shares the web app on your tailnet if Tailscale runs, and downloads Bun and a task browser if missing.
`skepr uninstall` takes Skepr out. [Details, options and a scratch try](docs/install.md).

## Good to know

- **The rules are guidance, not a sandbox.** Roles, reviews and project borders are instructions and hooks. An agent with a
  shell can do what you can do, as far as its own CLI's permissions let it. pi never asks for permission, and opencode by default allows
  [what its own config doesn't forbid](docs/pi-opencode.md).
- **You accept every merge by default.** A setting can let Skepr merge on its own. Automations work with nobody watching,
  so turn them on with care.
- **Not always a copy.** In a plain folder, for research or with worktrees off, an agent works in your folder itself.
- **A review is another agent's opinion**, not a proof.
- **It uses your own agent plans.** Every task is a full agent session, and a review is one more.
- **What leaves your machine:** no Skepr server, no telemetry. Agents send code to their providers; Skepr talks to GitHub,
  linked machines and [what you add](docs/install.md#what-skepr-contacts).

## Make it yours, take part

Settings can differ per space, and [add-ons](docs/addons.md) switch off. Have a different view, an idea or a fix?
[Open an issue or send a pull request](CONTRIBUTING.md).

## Origin and licence

Skepr began as a fork of [Shepherdr](https://github.com/eliasstravik/shepherdr) 3.1.46 by Elias Stravik. Shepherdr gave it its
foundation: the tasks panel, the Assistants, the chat and the web app. Skepr has since gone its own way, with a different
vision: a team of agents that you direct. Thank you, Elias, for the start.

Skepr is a separate project, not affiliated with or endorsed by Shepherdr or Herdr.

[MIT licence](LICENSE), copyright (c) 2026 Elias Stravik and Dmitry Tymchuk. Parts that come from the Herdr app stay under
[Apache 2.0](LICENSE-herdr). [NOTICE](NOTICE) lists them, with the other projects Skepr uses.
