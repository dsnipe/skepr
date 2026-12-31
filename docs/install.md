# Install

Skepr 0.1.0 is a layout for the Herdr app plus its mods, helpers and role instructions, and a web app for your tailnet ([Web](web.md)). One script puts them in
place, never overwrites what you made yourself, and keeps a backup of anything it replaces.

## Requirements

- macOS or Linux, the Herdr app 0.1.12 or newer (`herdr-app --version`) with herdr-core 0.1.17 or newer
  (`hc --version`). On Linux the app comes with `curl -fsSL https://releases.herdr.dev/app/install.sh | sh`; the
  installer at `herdr.dev/install.sh` is for another program, Herdr in a terminal, which Skepr doesn't use. Open Herdr
  once first, so it writes its home (`~/.config/herdr-app`).
- python3 3.8 or newer, git, and Claude Code or Codex, installed and signed in.
- bun (the service and the web app; the installer installs it from bun.sh when it's missing, which takes `curl` and
  `unzip`: a plain Ubuntu has no `unzip`, so `sudo apt install unzip` first), and Tailscale for the web app.
- On Linux, systemd for your user starts the service. Without it (a container, say), see
  [Linux without systemd](#linux-without-systemd).
- Optional, per add-on: `gh` (pull requests), node (the task browser in the window),
  `pw-record` and `pw-play` for dictation in the window on Linux (on macOS, Apple's command line
  tools: `xcode-select --install`), an ElevenLabs key for dictation (without one, the window on a Mac can do it itself:
  [dictation.md](dictation.md)) (and [voice calls](experiments.md#voice-calls), an experiment). A restricted key needs
  "User → Read" (elevenlabs.io › Developers › API Keys) for its credits to show under Plan usage in Settings › Machines.

## Install

```bash
git clone https://github.com/dsnipe/skepr && cd skepr
./install.sh --dry-run      # what it would do; nothing is written
./install.sh                # do it
skepr doctor                # check it
```

Then in Herdr, `Ctrl+Shift+L` picks the Skepr layout.

You get the newest **release**: the first `./install.sh` in a fresh clone asks GitHub which one that is and checks it out there
(`git status` then says "HEAD detached", which is right). `./install.sh --channel main` installs the newest work instead, finished or not. A checkout
somebody works in (another branch, changes, commits or branches of its own, a git worktree) is never moved: it goes in as it
is, on channel `main`. So does one another install here already follows `main` from. More: [Releases or main](upgrading.md#releases-or-main).

A fresh clone has no web app built (`web/dist` isn't in git): the installer builds it with Bun (`bun install`,
`bun run build`) whenever it's missing or older than its sources, so nothing to do by hand. A build that fails stops
the install before anything is written.

What goes where:

| What | Where |
|---|---|
| The layout | `~/.config/herdr-app/layouts/skepr.json`. Its left panel is the Projects add-on's `projects-sidebar` while that add-on is on, `spaces-chat` (plain spaces) while it is off ([how](addons.md#how-a-switch-works)). Earlier versions had two layouts: [Upgrading](upgrading.md#two-layouts-become-one) |
| 33 mods (the add-ons, [Add-ons](addons.md)) | `~/.config/herdr-app/mods/<name>/`, one swap per mod so Herdr reloads each once |
| Shared modules, helpers | `~/.config/herdr-app/lib/`, `~/.config/herdr-app/bin/` |
| Keys | merged into `~/.config/herdr-app/keys.json`: free keys and Herdr's own defaults are taken, a key you set is asked about ([Your keys](#your-keys)) |
| Role instructions | `~/.config/herdr-core/templates/{assistant,worker,reviewer}.md`; one you edited is kept, the new one goes beside it as `.new` (take that one over, and later updates change it again; an unneeded `.new` is removed) |
| Helpers on the PATH | links in `~/.local/bin`: `herdr-task`, `herdr-artifact`, `herdr-secret`, `herdr-browser`, `skepr`, and `hp` (the Projects mod's; not in a web-only install) |
| Question cards | hooks in `~/.claude/settings.json` (SessionStart, PermissionRequest) and `~/.codex/hooks.json` (SessionStart, PermissionRequest), and the Projects mod's `hp-hook.sh` (SessionStart, PreToolUse, UserPromptSubmit) in both, after Skepr's; `--no-hooks` leaves them out. Codex asks once to trust a new hook, and needs `hooks = true` in `~/.codex/config.toml` |
| agent-browser (the task browser) | one already on the PATH when it's 0.41.1 up to 0.41.x, else Skepr's own copy in `~/.local/share/skepr/agent-browser/<version>/` and Chrome for Testing (`agent-browser install`, into `~/.agent-browser`). See [The task browser's agent-browser](#the-task-browsers-agent-browser) |
| The background service | one always-on unit (systemd or launchd) that runs whenever you are logged in; it serves the web app and, when Tailscale is running, shares it on your tailnet ([Web](web.md); `skepr web off` stops that) |
| The guard (`--guard`, opt-in) | `~/.local/bin/herdr-app`: refuses to open a window with another HOME, `HERDR_APP_HOME` or core session (it can overwrite every machine's spaces); subcommands pass through |

What it records: `~/.config/herdr-app/data/skepr/installed.json`, a sha256 per file it put there. Running it
again changes only what changed; a file you edited since is kept (the new copy goes beside it as `.new`), except a
mod file Skepr changed too: that one is replaced and yours goes to the backup folder. In a kept layout, a block
Skepr moved to another mod or gave a needed setting, or whose setting still has the value an older Skepr shipped
(`LAYOUT_MOVES`, `LAYOUT_PROPS` in `bin/skepr`), is changed in place, and [Skepr's
look](settings.md#how-the-window-looks) is put in once; a value you picked stays, and the file as it was is in the backup folder. A
block of Skepr's your layout still lacks is named and Skepr's layout goes beside yours as `.new`; remove that file and it isn't
said again. A layout that lacks nothing gets no `.new`, and one that Herdr only wrote anew counts as unchanged.

What it retires: a file Skepr shipped before and no longer ships (or a mod `lib/addons.json` dropped) is removed on
the next update, whether you edited it or not; a changed one is backed up first and the update says where. A one-file
helper copy from an older release that doctor rejects (no current SHEP block) is replaced the same way.

What it backs up: anything it replaces or removes, in `~/.config/herdr-app/.skepr-backup/<time>/`, at the same
path under your home.

Last, it checks the install is whole (what `skepr doctor` checks). When it isn't, the update says `NOT DONE` with
each `✗` reason, and doctor keeps failing until they're fixed.

What it refuses: a mod, layout, lib or bin file by the same name that it didn't install and that differs (your own
mod called `chat`, say). Nothing is written then; it names each one. `--adopt` backs them up and takes them over.

## Your keys

Herdr keeps its default keys and yours in one file, `~/.config/herdr-app/keys.json`. The install and each update merge
Skepr's into it:

- A key that is free, or still has Herdr's default (`Ctrl+Shift+N`, `Alt+1`… on Linux, `Ctrl+V` in a terminal), is
  Skepr's, without a question. One line at the end says how many of Herdr's it took.
- A key you changed or added is changed only with your yes. A **no is remembered**: no later update asks again. Without a
  terminal the key stays, and the next install or update in a terminal asks.
- Some keys differ by system: search is `Cmd+K` on a Mac and `Ctrl+Shift+K` on Linux, the next thing that waits on you
  `Cmd+Y` and `Ctrl+Shift+Y`. Only this system's are put in. `Ctrl+K` is the terminal's on both.
- When Skepr moves a key of its own, an update puts the new one in and takes the old one out, with what stood there before put
  back. If you changed the old one, it stays yours; if the new one is taken by a key of yours, the old one stays too, so that
  nothing is left without a key.
- `⌘,` and `⌘/` stay Herdr's settings and help.
- To keep Herdr's defaults instead: `skepr update --keys keep` (or `./install.sh --keys keep` the first time). It also
  gives back the ones Skepr took, and later updates leave them. To keep just one, set it back in `keys.json`: the next
  update asks before touching it (without a terminal it stays).
- `--keys ours` takes every key Skepr binds, yours too. `skepr uninstall` puts back what each key had before.

Skepr reads Herdr's defaults from the Herdr app itself (on the `PATH`, or where Herdr's installer puts it). If it can't
find them there, every key in use counts as yours, and the install says so.

**An install from before this** that left some of Herdr's defaults in place keeps them: Skepr can't tell whether you said
no or nobody was there to answer. The next update says which, once; `skepr update --keys ours` takes Skepr's on every key it
binds, ones you changed too.

## Codex's shared server

A `codex` you start by hand goes through one background server shared by all its terminals: the chat can't find its
conversation, and hooks may act as the terminal that started the server. Skepr adds `--no-daemon` to every Codex it
starts itself, so those are fine.

**The install asks, once.** When Codex is there and starts that server (its feature `daemon_auto_start`, on by
default), the install or update asks whether to turn it off. It is a Codex setting for the whole computer, outside Herdr
too, and what needs the shared server (remote control, for one) goes without it.

- **Yes:** Skepr runs `codex features disable daemon_auto_start`. `skepr uninstall` turns it on again, if it is still
  off.
- **No:** remembered, and not asked again. You can run the command yourself later.
- **No terminal** (or `--yes`, or a dry run): nothing changes; one line gives the command, and the next run in a terminal
  asks.
- A scratch `--root` never touches your Codex. An older or newer Codex without the feature isn't asked about.

**Skepr never stops a running server or a session.** A server already running is joined by a plain `codex` even with the
feature off. When it suits you: finish what the sessions on it are doing and quit them, run `codex app-server daemon
stop` (it ends every session still on it), then start Codex again (`codex resume` continues a conversation).

**A Codex already on the server.** Its chat says so and offers **Restart to open it here**. Codex can't tell which
conversation is that terminal's, so you pick it from the server's recent ones. Then Skepr quits Codex and opens the
conversation again in the same terminal with `--no-daemon`. It takes about a minute: the server keeps a conversation
open for 60 seconds after its last Codex left, and Codex won't open one that is still open. The button waits while the
agent works, and nothing is pressed when its box has unsent text or it is asking something. If Codex doesn't quit, or
doesn't come back, the chat says so with the command to run; the conversation stays saved.

To avoid all of it without the setting: start it as `codex --no-daemon` (to continue a conversation:
`codex --no-daemon resume <id>`). `skepr doctor` says whether the server is on, and names the Codex chats that run
through it.

## The task browser's agent-browser

Each task's browser runs [agent-browser](https://github.com/vercel-labs/agent-browser). Skepr pins a version
(0.41.1) and works with any newer 0.41.x too: one you already have on the PATH (npm, Homebrew…) is used as it is, unless Skepr has its own copy here.
When there's none, or it's another version, install, `skepr update` and an agent's first `herdr-browser` command
install Skepr's own copy: agent-browser's release binary for this machine (macOS or Linux, x64 or arm64), checked
against the pinned version's checksum, into `~/.local/share/skepr/agent-browser/<version>/`. No npm, no sudo,
nothing global. When Chrome isn't found it runs `agent-browser install` for Chrome for Testing. A new pin in an
update installs the new version and removes the old copy; `skepr uninstall` removes it.

When it can't (offline, no `curl`, a download that isn't the release), the browser view, `herdr-browser` and
`skepr doctor` say why, in full, with the one command that fixes it:

```bash
herdr-browser --install    # install or repair agent-browser and Chrome now, and say what it found
herdr-browser --status     # what's here, as JSON (doctor's line comes from it)
```

A failed try isn't repeated by every command: the next automatic one waits 10 minutes (`--install` tries at once).

### What an agent's browser can reach (macOS)

A task's agent runs `herdr-browser` outside its own sandbox, so on macOS `herdr-browser` puts one around the browser
(`sandbox-exec`), whenever `$HERDR_BROWSER_TASK` is set or its terminal is labelled with a task:

- It reads and writes files only in the task's folder (its worktree, else the task list's folder), that folder's Claude
  scratch folder (`/private/tmp/claude-<uid>/<folder>`, `herdr-browser --name` prints both) and the browser's own
  folders. That covers `file://` pages, frames, links, uploads, screenshots, PDFs, downloads and state files. A
  screenshot or download with no path goes to the scratch folder.
- It never writes `.claude`, `.git`, `.codex`, `.agents` or `.mcp.json`, which the agent's own sandbox protects.
- A download or screenshot can't overwrite the agent's background task output (`<scratch>/<session>/tasks`).
- It can also read your fonts (`~/Library/Fonts`) and the system: `/System`, `/usr`, `/bin`, `/sbin`, `/Library`, `/Applications`, `/opt/homebrew`,
  `/private/etc`, `/private/var/db` (but not `var` or `etc` under `/usr/local` and `/opt/homebrew`). Everything else,
  your home, other disks and temporary folders included, is refused.
- It runs no other program (only Chrome and `ffmpeg`), and `connect`, `batch`, `chat`, `mcp`, `dashboard`, `--config`,
  `--cdp` and `--provider` are refused: they would reach another browser.
- The network is not limited.
- Chrome runs with `--no-sandbox` (macOS doesn't nest sandboxes): the sandbox around it holds it instead.
- Your own `herdr-browser` use is as before. While an agent's browser is open, your commands for that task go to that
  same browser, so they have its limits; `close` it first. A browser you opened is closed when the agent next uses it.
- **Linux is not covered**: there an agent's browser reads and writes anything you can.

A scratch `--root` install downloads nothing (`SKEPR_AGENT_BROWSER=1` asks it to, into that root).

## Without the Herdr window

herdr-core and the web app alone: no Herdr app, its spaces are the service's own ([Web](web.md)). Install herdr-core
(`curl -fsSL https://releases.herdr.dev/core/install.sh | sh`) and Tailscale, signed in, then:

```bash
git clone https://github.com/dsnipe/skepr && cd skepr
./install.sh --web          # the service, the web app, herdr-task and the helpers
skepr doctor                # check it
skepr web status            # where it's served: https://<this machine's tailnet name>/skepr/
```

It shares itself on your tailnet only (`tailscale serve`, never Funnel); to reach it through your own Cloudflare Tunnel
and Access instead, see [Web › Cloudflare](web.md#cloudflare). `skepr update` keeps it web only, and keeps that
choice.

## Linux without systemd

The installer still puts everything in place, but nothing starts the service. The install and `skepr doctor` then print the
one command that does. Run it, and keep it running (in `tmux`, or from whatever starts programs on that machine). After an update,
stop it and start it again: it runs the old version until then. `skepr uninstall` doesn't stop it either.

## Options

```text
./install.sh [--root DIR] [--dry-run] [--adopt] [--guard] [--keys ask|keep|ours] [--no-hooks] [--no-build] [--yes] [--force]
             [--port N] [--https-port N] [--channel releases|main]
./install.sh --web    the web app alone, without the Herdr window
skepr update          the same kind again (layout, or web only), from the checkout it was installed from, at the newest release (on channel main: as it is, git pull it first)
skepr channel         [releases|main] [--root DIR]: what updates follow, and how far behind this install is; with a name, changes it
skepr uninstall       [--root DIR] [--dry-run]: takes out what it installed and puts back what it replaced
skepr doctor          [--root DIR]: checks files, links, shared copies, herdr-task and the programs it needs, agent-browser, one note on `hp doctor` when Projects is on (`projects: N FAIL, N WARN`; never a ✗), which channel is on and how far behind it this install is, and how to update
```

`--port N` moves the service off `127.0.0.1:7788`; `--https-port N` shares the web app on the tailnet's port N instead
of 443, when something else here holds 443 (`skepr web https-port N` changes it later; [Web](web.md)). Updates keep both.

`--root DIR` installs under another folder instead of your home (it mirrors `.config/herdr-app`, `.local/bin`,
`.config/herdr-core/templates`, `.claude`, `.codex`): a scratch try you can look through and diff. It never starts
Herdr there. It starts nothing else either, needs Bun already installed, and builds the web app inside the clone:
`./install.sh --root /tmp/skepr-try`.

## Updating while things run

An update never mixes old and new code in a command that is running. `herdr-task` and `hp` read all of their own code
when they start, so a long command finishes on the version it started with and the next one gets the new one. The
installer swaps each code folder in whole (a mod, and `herdr-task`'s package of a web-only install), the one-file
helpers are replaced in one step, and nothing is left behind to clean up: the old version goes when the last command
using it ends.

## Other machines

Nothing to install by hand. herdr-task copies itself, `herdr-artifact`, `herdr-secret`, `herdr-browser` and the role
instructions to every connected machine (`herdr-task machines sync --check` shows what it would do). While an install
or update replaces one of those, a sync hold (`sync-hold` in `~/.local/state/skepr`) stops every copy to another machine until `skepr doctor`
finds the install whole: the scheduler's sync, `herdr-task machines sync` (it says "held"), herdr-task's and
herdr-artifact's own copy when they run a command there (the copy already there runs instead), and
`herdr-secret install --on`. So a half-done copy never reaches every machine. Turning the Other machines add-on off stops the
sync too.

## What Skepr contacts

Skepr only talks to what you set up yourself. In the background it contacts:

- **Machines you linked** in Herdr (herdr-core's links, `hc machine ls`), over that same link: their spaces, tasks,
  health and artifacts for the sidebar and the web app, the task tick, the tools sync above, and the map of which
  Assistants each machine reaches (`herdr-task machines reach`). It opens no new connection for any of it. A link
  that can't be reached gets an extra try at once when the map refreshes (every 5 minutes, `machines reach --refresh`)
  and when this machine's network changes (Tailscale back on, another Wi-Fi), seen from its own routes alone.
- **GitHub**, through `gh` and git, for your tasks' own repos: their branches, pull requests, checks and merges. For Skepr's own
  releases, a git fetch in the clone you installed from: when you run `./install.sh`, `skepr update`, `skepr doctor` or `skepr channel`, and
  on channel `releases` once a day, to [tell you of a new one](upgrading.md#when-a-release-is-out) (Settings › General turns that off).
- **ElevenLabs**, with your key only (Dictation; Voice calls while you have that [experiment](experiments.md) on): when you use them, its credits now and then.
- **Your devices' push services** (the browser's), when an alert goes to a device you turned alerts on for.
- **This machine's own Tailscale**, to share the web app privately on your tailnet. Never your other peers.

Also: your agents send code and prompts to their own providers, as they always do; Skepr talks to a
[planner](planner.md) only if you connect one; and an agent may offer to report a problem in Skepr as a public GitHub issue,
which is filed only if you say yes.

Nothing goes to Skepr's makers: no telemetry, no analytics. **A fresh install records one thing about you, on your own disk only**: the usage log, a
log of which screens and buttons you use and for how long, never your words. It is on by default and contacts nobody. [What is in it, and how to
see, delete or switch it off](insights.md): the switch is in Settings › General, and the installer says so once.

It never tries ssh to the hosts in your `~/.ssh/config`, nor your Tailscale peers, on its own. Only two things do, and only when you ask: **Add machine** reads your ssh config
to list its hosts and connects to the one you pick, and **Find machines** (Settings › Machines, or `herdr-task machines
find`) lists the hosts it would try, then tries each once (an ssh login in batch mode, no new host keys) when you press
the button, at most once every 10 minutes. It says which have Herdr and aren't linked; it contacts none of them again
unless you link it.

Turning the Other machines add-on off stops the sync, keeps the reach map to this machine (no link followed) and turns
Find machines off. The sidebar, the web app and the task tick still use the machines you linked: to stop those too,
remove the machine in Herdr.

## Where your data lives

Skepr keeps its own data in its own folders, never under Herdr's name (`skepr where` prints every path):

```text
~/.config/skepr/              settings.json (Skepr settings), model-picks.json
~/.local/share/skepr/         tasks/, artifacts/, secrets/ (the vault, owner-only), worktrees/ (new tasks'), tools.json
~/.local/state/skepr/         service/ (the web service's token and log, usage insights), browser/ (task browsers'
                              sign-ins), secret-drop/, cli-check.json, machine-hold.json, migrate.json (the move's journal)
~/.cache/skepr/               safe to delete; CACHEDIR.TAG keeps backups out (macOS: ~/Library/Caches/skepr)
```

The same on Linux and macOS. `SKEPR_HOME=<folder>` puts all four under `<folder>/{config,data,state,cache}`;
otherwise `XDG_CONFIG_HOME`, `XDG_DATA_HOME`, `XDG_STATE_HOME` and `XDG_CACHE_HOME` are honoured. Set them before
installing: the installer writes them into the service's unit so it sees the same folders. A process that doesn't see
them still lands right through the links at the old paths, when the data was moved from one. Task worktrees go to `~/.local/share/skepr/worktrees` unless
`tasks.worktree_root` in the settings file names another folder (a bigger disk); a task keeps the worktree it has.

Herdr's own folders get only code: the mods, layout, `lib/`, `core/`, `bin/` and templates, each file listed in the
install record (`~/.config/herdr-app/data/skepr/installed.json`, a sha256 each), so an update rewrites exactly
those and an uninstall removes exactly those. An install from when Skepr was Shepherdr has its data in `shepherdr`
folders (before 3.1.27 in `~/.herdr`): the installer moves it ([Upgrading](upgrading.md#from-shepherdr-to-skepr)).

### A message that didn't reach another machine

A message to an agent on another machine waits here until that machine confirms it. One that still couldn't go after 6
hours, whose agent has ended, or that may not have arrived, is listed for 7 days on the machine that sent it:

```bash
herdr-task undelivered                       # who it was for, when, why, and the full text (--json for a script)
```

The agent that sent it is told. When nobody is left to tell, you get an alert with how many there are, again once a day until
the list was looked at. Nothing sends them again by itself. They are in `tasks/.unsure.json` (0600: it holds their full text).

### A damaged or lost task list

Each folder's open tasks are one file in `tasks/`, its archived ones another ([below](#archived-tasks)). A list that is empty, cut short, not a task list, not readable, or gone
while it had copies is **not** treated as an empty one: `herdr-task list --all`, every tick, the Tasks panel and the web
app name it, its tasks don't show, and the other lists work as before. Nothing writes over it: the first command that
would change a damaged list moves it to `<list>.json.damaged-<time>` and refuses, and so does every one after until the
list is brought back.

herdr-task keeps copies of each list on this machine, in `tasks/.copies/<list>.json/` (folder 0700, files 0600: they
hold every task's full text; nothing sends them anywhere). A copy is taken only when the list changed and the newest is
at least an hour old, or a task went to the archive or came from it, and the last 20 are kept. So they mostly reach back
about 20 hours in which the list changed (several days, since quiet hours add none; less when many tasks are archived one
by one), and the newest may miss up to the last hour's changes to open tasks. They are gzipped: for 15 MB of
lists that all reach 20 copies, about 60 MB.

```bash
herdr-task restore-list                      # every list, its state and each copy's time (UTC)
herdr-task restore-list <list>               # the newest good copy, for a damaged or lost list (name, task prefix or folder)
herdr-task restore-list <list> --copy 2026-12-22T09   # an older one, by its UTC time as listed
herdr-task restore-list <list> --replace     # over a good list: only with this, and today's is kept beside it
herdr-task restore-list <list> --forget      # you deleted the list on purpose: stop reporting it
herdr-task restore-list <list> --archive     # the list's archived tasks (also with --copy, --replace and --forget)
```

The restored list goes on numbering tasks after the highest id anything still names (the damaged file, task branches,
agents, setup logs); a task added after the copy that left none of those behind can have its id given out again.
With an older copy (`--copy`), a task that was archived or brought back since comes along as an archived one, and the command names it.
Restoring keeps what was there as `<list>.json.damaged-<time>` or `.replaced-<time>`; delete those by hand once you
don't need them. A copy is also a plain gzip file (`gunzip -c`).

A save is flushed to disk before it replaces the list, and one that fails (a full disk, no permission) says so and
leaves the list as it was. A half file left by a herdr-task that was killed mid-write is removed by the tick once it is
an hour old.

### Archived tasks

A list's archived tasks are in a file of their own beside it, `<list>.json.archive`, so that the open ones stay quick
however many are finished. `herdr-task list --archived`, `show`, `unarchive`, `stats`, the panels and the web app read both.
herdr-task moves the archived tasks of an older list there by itself, once: at the first change to the list, or within a
tick. It takes a copy of the list first, and moves nothing when that fails. A task is written to the file it goes to before it leaves the
other, so one stopped half way loses nothing: the next change puts the two together. An archived task whose worktree
is still to be removed stays in the list until it is.

- **Damaged or lost**, the archive is reported like a list, and the open tasks go on as before. Nothing writes over it,
  and newly archived tasks wait in the list until `restore-list <list> --archive` brings it back.
  Its own last 20 copies are in `tasks/.copies/<list>.json.archive/`.
- **An older Skepr** (a window, a web service or a herdr-task not updated yet) sees the open tasks, not the archived ones: `list --archived` is empty there and
  `show` of one says "No task". It harms nothing: what it adds, archives or restores from a copy is taken in by the next newer herdr-task, each
  task once. If it gave a number to a second task, the archived one gets a new number (its `was` says the old one).

```bash
herdr-task archive-files                     # where each list's archived tasks are, and how many
herdr-task archive-files --one               # back into each list's own file, and kept there: before going back to an older Skepr
herdr-task archive-files --own               # a file of their own again
```

## Herdr's window needs a restart

A restart of the window helps in three cases. A card at the bottom right says which one it is, and its **Restart Herdr**
button runs Herdr's own `app.restart` (from a terminal: `herdr-app do app.restart`). Skepr never restarts it by itself.

| The card says | Why |
|---|---|
| **Restart Herdr when it suits you. Skepr was updated…** | Herdr keeps the code each mod had before an update until the window restarts. Everything works; it only takes memory. The update says it in the terminal too. |
| **Herdr's window needs a restart. It has run out of memory.** | All mods together, Skepr's and any others, have 256 MiB. Some views stop drawing or working until you restart. |
| **Herdr's window needs a restart. It has run out of room for background work.** | A window has room for 1024 unfinished pieces of background work, and only a restart empties it. |

A view that can't be drawn meanwhile shows the same words instead of an error. Herdr's own words for no memory are "This view could
not be re-rendered: out of memory", or "did not load" with "out of memory" under it: the cure is the same. The card stays until the
window restarts or you close it.

Agents and chats run in herdr-core, not in the window, so they go on through the restart. What you typed in a chat box
since the window ran out may not have been saved: copy it first (the card says so too). If it runs out of memory again within
a day or so, without updates in between, please open an issue and say how long the window was open and how many chats it showed.

## Uninstall

`skepr uninstall` removes the files it installed that you haven't changed (a mod you changed stays whole), its
keys (putting back any it replaced), links, guard and hooks, puts back what the install replaced, and turns [Codex's
shared server](#codexs-shared-server) on again when the install turned it off. Run it as
`skepr uninstall` or as `./bin/skepr uninstall` in a checkout; a web-only install goes the same way.

What stays:

- your Herdr `data/`, your own mods, files you changed (listed as kept), and Herdr's `keys.json` (without Skepr's keys);
- Skepr's data folders: tasks, worktrees, artifacts, secrets, settings ([Where your data lives](#where-your-data-lives));
- the backups in `~/.config/herdr-app/.skepr-backup/`;
- `~/.agent-browser`, where Chrome for Testing goes when no Chrome is found: your own agent-browser may use it too.

Installing again later finds your data and goes on with it, and with a Skepr layout you had changed.
The uninstall prints where the data, backups, `keys.json` and kept files are. A second run says Skepr isn't installed. An uninstall that stopped part way is finished by running it again; the
`skepr` command may be gone by then, so run `./bin/skepr uninstall` in the checkout you installed from (with the same
`--root`, if you used one). Switch Herdr to another layout first if Skepr's is showing.
