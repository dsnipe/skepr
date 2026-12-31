# Upgrading

## Updating

```bash
skepr update
skepr doctor
```

It takes the newest release. On channel `main` (see below) pull first: `git pull --ff-only` in the folder you installed from.
`skepr doctor` says which channel is on, how far behind it you are, and the exact commands. On channel `releases` Skepr also [tells you](#when-a-release-is-out) when there is a newer release.

A web-only install (`./install.sh --web`) updates the same way: `skepr update` reads what was installed and
updates web only. `skepr doctor` says how this install updates. The web app is rebuilt when it's out of date.

Only files Skepr put there and you haven't changed are replaced; yours stay, with the new copy beside them as
`.new`. Put that copy in place of yours, and the file is Skepr's again: the next update changes it and leaves no `.new`.
A web-only install keeps only the role instructions you edited this way. A mod file you changed that Skepr changed too is the exception: your copy could stop the new mod from
loading, so Skepr's goes in and yours goes to the backup folder (the update says where). A layout that Herdr only wrote anew, saving your
sizes, counts as unchanged. A layout you changed is kept too, but a block Skepr moved to another mod, or gave a setting it now needs (the lists view of the
Projects sidebar; the one-row sidebar footer), or a
setting that still has the value an older Skepr shipped (the footer's 97 px), is
changed in your copy in place, only those settings, and the update says so; a value you picked stays. That happens on every update while your copy
differs, so a missing view comes back as lists: to keep the plain list there, set `"view": "spaces"`. [Skepr's
look](settings.md#how-the-window-looks) goes into your copy once, by the first update that has it: your sizes, blocks, their order and the values
you set yourself stay, and what can't go in safely the update and `skepr doctor` say. When your copy
lacks a block that Skepr's has, the update names it and puts Skepr's layout beside yours as `.new`: copy in what you want and
remove the `.new`, and it isn't said again. A layout that lacks nothing gets no `.new`. Before a layout is changed, the file as
it was goes to the backup folder, and the update says where. Each mod is swapped in one step, so Herdr reloads it once. Agents keep running in herdr-core. When mods changed while Herdr's
window was open, the update and a card in the window advise you to [restart the window](install.md#herdrs-window-needs-a-restart)
at a time that suits you: until then it holds the old version in memory beside the new one. Until
`skepr doctor` passes, the sync to other machines waits (a sync hold: `sync-hold` in `~/.local/state/skepr`).

## When a release is out

The service asks GitHub for Skepr's release tags at most once a day, the first time 3 to 30 minutes after it starts: a git
fetch in the clone you installed from, the same question `skepr update` asks. Nothing about you or your machine is sent.
When nobody answers, nothing is said and it asks again another day.

When a release is out, the window and the web app show one card: **Skepr X.Y.Z is out**, the first lines of that release's
[changelog](../CHANGELOG.md), and two buttons. No count, sound or notification.

- **Update** runs `skepr update` and then `skepr doctor` on that machine, never by itself. Agents keep running. The card shows how far it is and ends
  in **Updated to X.Y.Z**, in what `skepr doctor` found when the install isn't whole, or in why it didn't install and the command to run by hand. A second press, or one on another device,
  starts nothing while an update runs. Other machines with an install of their own update separately.
- **Later** hides that version's card on every device. The next version shows a new one.

**Settings › General** shows the version you have, with **Update** when a release is out, and the switch **Tell me about new
versions** (on). Off, there is no card and nothing asks GitHub.

No card on channel `main`, in a checkout somebody works in, or with your own work in the clone: `skepr doctor` says how
things stand there.

## Releases or main

What an update follows is the install's **channel**. Updates keep it.

| Channel | `skepr update` installs | For |
|---|---|---|
| `releases` (a new install's) | the newest release, never work that came after it | everybody |
| `main` | the checkout as it is; you pull it yourself | who develops Skepr, or wants the newest work, finished or not |

```bash
skepr channel             # which one is on, and how far behind this install is
skepr channel releases    # only releases from now on
skepr channel main        # the newest main from now on (then the commands it prints)
```

Changing it moves nothing yet: the next `skepr update` does.

- **An install from before there were channels** stays on `main`, and its checkout isn't touched.
- **Installed before the first release** (0.1.0), on channel `releases`: that release is your next update, also from a 3.1.46.
- **From `main` to `releases`** with newer work than the newest release: nothing goes back, since your data may already be in
  the newer form. You stay where you are until a release has what you have; the update also prints how to go to the release anyway. An
  install from a branch of your own counts from where the branch left `main`. If you pulled the checkout further than what is
  installed, the update installs nothing and says so.
- **Your own work in the checkout** (changed files, another branch, commits that aren't on GitHub): on `releases` the update refuses, changes
  nothing and says what to do. Files git doesn't track stay; one in the way of a file of the release stops the update.
- **Two installs from one checkout** (a scratch `--root`, or web only beside the window's), one of them on `main`: the other can't take the
  checkout to a release. Give it a clone of its own. Skepr notices this for an install in your home, and for the window's and the web-only one
  under one root; it doesn't know of scratch roots you made elsewhere.
- **A new clone** (the old one is gone), in the same folder or another: `./install.sh` in it takes it to the newest release too, or to the
  version you have when that is newer. A checkout somebody works in goes in as it is instead, and the install says it is on `main` from then on.
  Skepr knows the clone it was installed from by a small file of its own in the clone's git folder (`.git/skepr.json`), not by where the clone is.
  In the clone you had, `./install.sh` installs what is checked out there: that is how you [go back to an older version](#two-layouts-become-one).
- **No network:** on `releases` the update changes nothing and says why. `skepr doctor` then goes by what it saw last.
- **A machine that got its web app from another one** (`skepr web install-on`, Serve from), and one that only has the synced helpers, has no
  channel: it gets that machine's version. A machine with a window install of its own follows its own channel.

On `releases` the checkout is on no branch ("HEAD detached"). Your own `main` in it, its tags and `origin/main` stay as they were.

## Voice calls are an experiment

Up to 0.1.0 the Voice add-on held both calls and dictation. Calls are now [an experiment](experiments.md#voice-calls), off
by default: after the update their button, key and call bar are gone, and the update says so once. `skepr experiments on
calls` brings them back. Dictation is unchanged, and if you had Voice switched off, both stay off. A call that is on when
you update ends in the window; on the web it goes on until you end it.

## Two layouts become one

There were two layouts, **Skepr** and **Skepr projects**. Now there is one, **Skepr** (`skepr`). Its left panel shows projects
while the Projects add-on is on, and plain spaces while it is off (Skepr settings → General); the switch works at once,
in the open window. `skepr update` puts the two together, and there is nothing to do by hand:

- **The layout you use wins.** Its panel sizes, your own blocks, its keys and its settings are Skepr's now. If you had Skepr
  projects on, Herdr shows Skepr after the update, looking the same.
- **You had plain Skepr on, and the Projects add-on is on** (it is, unless you turned it off): the left panel shows projects now.
  Turn the add-on off to have the plain list back, with its sections, pins and icons as you left them. The panel's foot
  is one row now.
- **You had changed both:** the other one is kept, and the update says where:
  `~/.config/herdr-app/.skepr-backup/<time>/two-layouts/`. Both layouts, their sizes, Herdr's settings and your keys as they were
  are there. A key you had set only in the other layout comes along; one set in both stays as in the layout you use, and the update names it.
- **Neither was on** (another layout was): the one you had changed is taken, else the one whose panel you get.
- **Herdr couldn't be told to switch** (its window is open and doesn't answer): the old layout stays and works. Pick Skepr
  (`Ctrl+Shift+L`); the next `skepr update` takes the old one away. The layout you use at that moment holds, whole; if you changed the other one
  meanwhile, it is kept and the update says where. `skepr doctor` says so until then.
- **It stopped half way:** run `skepr update` again; it goes on where it stopped. If it stopped before your old layout was carried over
  completely, that one is carried again, whole.

The name `skepr-projects` is gone from Herdr's list and from `keys.json` (`layout:skepr-projects`). A script of yours that calls
`herdr-app do layout.switch '{"name":"skepr-projects"}'` needs `skepr` there.

**Back to an older version:** install it (`git checkout <its commit>`, `./install.sh`) and close Herdr's window. Then copy what is in
`two-layouts/` of that backup over `~/.config/herdr-app/`: `layouts/` with its `.state` folder, `keys.json` with both layouts' keys, and
`settings.json` (Herdr's own; both files as they were before the update, so note first what you changed in them since). Open Herdr and pick your layout.

## Archived tasks in a file of their own

From this version on, each task list keeps its archived tasks in a file beside it ([Archived tasks](install.md#archived-tasks)).
herdr-task moves them there by itself after the update, a copy first. Until every machine is updated, an older one
doesn't show the archived tasks of an updated one; nothing is lost or changed by that. To keep that time short, update in this order:

1. The machine a planner is linked on (`herdr-task planner`), if you use one: an older one would let go of the archived tasks' issues
   on machines already updated, and later close them there a second time.
2. The machine that serves the web app (`skepr web status` says which): it reads every machine's lists, old and new.
   A web-only one is updated from the machine that installed it: `skepr web install-on <machine>`.
3. The other machines with an install of their own, those with a Herdr window first: `skepr update` (on channel `main`, `git pull --ff-only` before it), `skepr doctor`.
4. Machines that only have the synced helpers need nothing: an updated machine sends them the new herdr-task. A machine
   not updated yet can send them the old one again, until it is updated; an updated one notices and sends its own.

To go back to an older version, run `herdr-task archive-files --one` on each machine **first** (`herdr-task --on <machine>
archive-files --one` for those with only the helpers), then install the older one. It stays that way after a later update, until
`herdr-task archive-files --own`. Forgotten, the archived tasks are still in
`<list>.json.archive` and show again with the next newer version; but a machine linked to a planner would take
finished issues for new ones, so there don't skip it.

## From Shepherdr to Skepr

Skepr was called Shepherdr up to 3.1.46. An install from then becomes Skepr in one run of the installer. It takes over
everything: tasks, artifacts, secrets, settings, projects, your layouts with their sizes, and your keys.

### Do it

1. Update every machine to the newest version under the old name, and end any voice call. Agents and tasks can go on.
2. In the folder you update from:

   ```bash
   git pull --ff-only
   ./install.sh --dry-run      # what it would do; nothing is written
   ./install.sh                # do it (web only: ./install.sh --web)
   skepr doctor                # check it
   ```

   The command is `skepr` from now on; the old one is gone. `herdr-task`, `herdr-artifact`, `herdr-secret`,
   `herdr-browser` and `hp` keep their names. The service stops for a few seconds.
3. In Herdr press `Ctrl+Shift+L` and pick **Skepr**. Your sizes are in it ([two layouts became one](#two-layouts-become-one)). The layout you had keeps
   working until then, and leaves the list with the next `skepr update` after you picked another.
4. On each phone, tablet and browser: open the new address, `https://<your machine>/skepr/` (`skepr web status` prints it),
   add it to the home screen, remove the old icon, and turn alerts on again in Settings › General. The old address
   (`/shepherdr/`) stops working. Behind your own Cloudflare Tunnel, change the path there too ([Web](web.md#cloudflare)).
5. Then the other machines with an install of their own: the same steps there. A machine that only has the synced
   helpers needs nothing.

### What happens

In this order, each step only once the one before it is done:

| Step | What | If it stops here |
|---|---|---|
| 1 | A copy of everything the old install had put in place: `~/.config/herdr-app/.skepr-backup/before-skepr-<time>/` | nothing has changed |
| 2 | Your layouts, their sizes and your keys are copied to the new names; the new mods and helpers go in beside the old ones | both are there, the old one runs |
| 3 | The layouts you have now use the new mods; then the three renamed mods' old folders go | your window goes on with the new mods |
| 4 | A copy of settings, task lists, artifact lists and secrets (`~/.local/state/skepr/before-skepr/<time>/`, only you can read it); then the data moves | every old path works, moved or not |
| 5 | The old service stops, the new one starts. If the new one doesn't answer, the old one starts again and the run says `NOT DONE` | the old service runs |
| 6 | Only now: the old service's program, unit and command go | it runs as Skepr; leftovers go with the next run |

Running it again goes on where it stopped, and changes nothing once it is done.

- **The data** goes from the `shepherdr` folders (`~/.config`, `~/.local/share`, `~/.local/state`) to the `skepr` ones, or
  straight from `~/.herdr` if yours was still there. On one disk each folder changes its name in one step, and a link to it
  takes its place in the same step, so there is no moment in which a running agent, an open window or an old path in a
  brief finds nothing.
- **Another disk** (`XDG_*` or `SKEPR_HOME` there): a file is copied, checked and swapped, the old copy kept as
  `<old>.pre-skepr`; a folder stays where it is and the new path links to it. A folder you linked elsewhere yourself stays there.
- **Worktrees don't move.** Git, agents and editors know them by their full path. A running task keeps its worktree until
  it is done; new tasks get theirs in `~/.local/share/skepr/worktrees`.
- **Other machines** find each other's data wherever it is: a machine not updated yet reads the old paths, which are links.
  What it writes there is taken in by the next herdr-task run. If its Serve from is pointed at a machine that was moved over, it
  stops and says to update there: a small marker at `~/.config/herdr-app/data/shepherdr/installed.json` keeps it from
  installing the old version over the new one. Update the older machine, then move again.
- **It doesn't move by itself on a network disk** (NFS, SMB): `skepr migrate --force` does, when no other machine uses that home.
- **`SHEPHERDR_HOME`** still works. When only it is set, its folder stays the one root and nothing moves.
- **What keeps its old name:** branches, worktrees, published artifacts, the shared settings in herdr-core (older machines
  read the same ones), and a pull request's hidden mark. You don't see them in the app.

### Go back

```bash
skepr migrate --rollback    # data and program as they were
shepherdr doctor            # check it
```

Then pick the old layout in Herdr (`Ctrl+Shift+L`). The old web address works again; the icon on a phone has to be added
again. What you did under Skepr (new tasks, settings) comes along. A task started under Skepr keeps its worktree. To move
over again, run `./install.sh` again.

### Clean up later

Nothing is removed by itself: the links at the old paths, the marker for older machines and the two copies stay until you say so. Once every machine is
on Skepr (`herdr-task machines` lists them) and you don't want to go back:

```bash
skepr migrate --cleanup-legacy --yes
```

Worktrees in the old folders stay until their tasks are done.
