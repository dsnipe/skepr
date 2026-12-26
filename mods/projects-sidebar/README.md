# Projects Sidebar

Skepr's Projects sidebar (add-on `projects`). Started as a copy of Better Sidebar 0.1.15 (Apache-2.0, see LICENSE).

## Install, switch on, switch off

- **Install:** Skepr's installer (`skepr install`, or `update`) copies this folder to `~/.config/herdr-app/mods/projects-sidebar/` with every other mod, writes the hook entries into the agents' configs and links `hp` into `~/.local/bin`. It lists every file with its sha in `.config/herdr-app/data/skepr/installed.json`. `skepr uninstall` removes exactly those files.
- **Switch on:** installing the mod does not change your window. Skepr ships the layout `skepr-projects` (the `skepr` layout with the sidebar drawn by this mod, `"view": "lists"`); switch to it with `herdr-app do layout.switch '{"name":"skepr-projects"}'`.
- **Switch off:** switch back with `herdr-app do layout.switch '{"name":"skepr"}'`.

## What it is

A copy of [munza/herdr-mods `better-sidebar`](https://github.com/munza/herdr-mods/tree/main/better-sidebar) (Apache-2.0, see LICENSE), changed:

- Compared with the original, removed: the footer and right panel toggle blocks, the pull request status (through the GitHub CLI), and the branch and ahead/behind badges. Git is only asked which repository a space is in (`git/checkouts.js`): a worktree is listed under its main space, and Agents can be "Grouped by main space".
- In the Spaces list, a space's tabs show only if they hold an AI session (an agent in a pane, or an Assistant/chat tab tied to its agent). Terminal-only tabs are hidden.
- Those rows carry the agent's icon (Claude, Codex, pi, ...) and name, from Herdr's program table.

Use it as `"mod": "projects-sidebar"` with `"props": {"view": "lists"}` on the spaces block of a layout.
Changes are in `views/lists.js` and `tabRow()` in `views/agents.js`.
- A session waiting for your answer (status `blocked`) gets a thin faint-red bar on its left and a very light red tint over the row.
- Each space is a folder (open/closed folder icon in the space's colour). Click the icon to close or open it; the state is remembered. A closed folder shows how many sessions it holds, with a dot: red if one needs you, green if one finished, amber if one is working. With the Calm look on, the open space lists its sessions and every other is one line, with an arrow where it holds more than one session; the workers and reviewers of tasks have no row there unless you opened one in a tab ([Settings](../../docs/settings.md#calm-look)).
- Inside a space, sessions are in the order of their tabs, an Assistant's tab first.

## Who may write to whom

This mod only draws. The rules of a project, what an order from its lead is worth and what still needs you:
[how sessions talk to each other](../../docs/messages.md).

## Projects as groups

A project in `projects.json` with **two or more recorded spaces, at least one of them in the window** (see "Closed and reopened spaces" below) is drawn as a group in the Spaces list (combined and plain view; not in the narrow rail). A project of one space gets no header; a lead still marks its row.

- a **header row**: a chevron, the project's `title` (its id when it has none) and, when the project has a lead in the window, the lead's star, state and waiting news: the header **is the lead's row** (next section);
- under it, **indented, the lead space first and then the members in the order of `projects.json`**; a space listed in a project but not open is a dim row or, when it was reopened, the open space (below); a remote member (`<machine>/<space id>`) is matched by canonical id and, like every remote space, shown in its machine's section; a space named by two projects stays with the first;
- the group stands where its first space stood; spaces of no project (`home` too) keep their place and look;
- click the chevron (on a project without a lead: anywhere on the header) to fold or unfold it (saved in the mod's own saved state `projects.folded`, like the folded machines and spaces); folded, it shows how many spaces are inside and, when a session inside waits for you, the same faint-red bar, tint and dot as a waiting row, and still the lead's state;
- the source is `projects.json` alone (read as for the icon: at most every 5 s, never written); the `spaces-chat` sections are not read; any problem with the file and the list is drawn exactly as before. `paused` changes nothing.

**The star.** A lead that is a space (`"lead": "<space id>"`) puts the project's icon on that space's row. A lead that is a session of the person's (`"lead": "tab:<space id>#Coordinator"`, the tab it was picked in) puts it on **that session's row** under its space, in whatever tab it is (herdr-task marks it, `project-lead.js`; until then every tab of that name, trimmed, NFC, case-sensitive), not on the space's folder row. Where the project's header is drawn and stands for a tab lead, the star is **on the header alone**. Everywhere else (a project that is not a group in the window) the old fallbacks hold, always visible: when it has no row of its own (its tab holds no AI session, so the mod hides it; the space is folded closed; the agent is pinned; the plain list is shown) the star goes on the lead space's row; when its session is closed, or before it was marked the space has no tab of that name, there is no star (the project has no lead).

The pure code is `project-groups.js` (`projectGroups`, `leadTabs`, the folding helpers), `lead-icons.js` (`leadMarks`) and `project-lead.js` (`leadSeats`); the contract is section 8 of `docs/projects/sidebar-contract.md`; changed in the inherited view code: `views/spaces.js` (`init`, `readLeads`, `grouped`, `leadIcon`, new `leadMark`, `leadTabIcon`, `projectRows`, `projectHeader`) and `views/lists.js` (`render`: the star on the lead tab's row and `tabRowShown`).

## The add-on switched off

With **Projects** off in Settings › Window › Add-ons the list is plain spaces: no project groups, star, pin tag or waits number, and no New project icon (SB-50, contract section 19). A flip shows at once.

## Closed and reopened spaces

A space that is closed and opened again gets a new id. The sidebar works out what each id in `projects.json` means now by the same rule as `hp` (`space-identity.js`, the twin of `lib/hp/identity.py`; the same name **and** the recorded folder, exactly one open space), from the window alone:

- **reopened**: an ordinary row of the group (the star, pins and menu follow it), with "reopened, not saved yet" on hover until `hp project repair` writes the new id;
- **closed** or **ambiguous** (two open spaces could be it): a dim row "<name> · closed" under the group; a click opens the **Repair…** card. The header says "3 spaces, 1 closed"; a closed lead: no star and "lead closed";
- **cannot tell** (the window is still loading, a machine is away): no row, nothing is called closed.

A file with no recorded folders never reads "reopened" (run `hp project repair` once). Nothing is written by the sidebar. Pure code: `space-identity.js`, `projectGroups(text, machine, ids, window)`, `goneSummary`, `windowAliases` in `project-groups.js`; contract section 18.

## The header is the lead's row

With the Calm look on, the heading is a dot, the name and a quiet "Lead" button: the button opens the lead and holds its state, the rest of the heading folds ([Settings](../../docs/settings.md#calm-look)). It says no number of spaces when folded. A thin line in the project's colour runs beside its rows, which stand a step to the right, so you see where the project ends; a project of one space has its square at the left of the row. What follows is the look with the switch off.

For a project with a lead in the window (a bare-space lead: its space; a tab lead: its space with the lead's session in it):

- **state** of the lead's session, with the agent rows' own marks: a spinner (working), a red "!" with the waiting bar and tint (it waits for you, also when folded), a green dot (finished while you looked away), a ring (idle). Taken from the same window data as the agent rows; a state that cannot be read is not drawn.
- **a number**: the news digests that wait for a tab lead, from `~/.local/share/herdr-projects/state/news/lead-inbox/<project>.json` (read with `projects.json`, at most every 5 s, never written; a missing or unreadable file: no number).
- **a click opens the lead**: its pane, or its space and tab; a bare-space lead: its Assistant's tab (without one, its space). Only the chevron folds.
- **the lead's own row leaves its space.** `"show_lead_tab_in_space": true` in `~/.config/herdr-projects/sidebar.json` (below) shows it again, dimmed and without a star. A lead without an AI session, a session beside it, an Assistant and a bare-space lead's rows are never hidden. The Agents tab and the Pinned group still list the lead.
- the lead's session is closed: no star and no state, but a button **No lead** that opens the picker; nobody takes its place by itself. A lead tab that is not there (before its session was marked): the header of a project without a lead (no star, no state, a click folds). Waiting news are still counted. A lead space that is not in the window: the same, without the number.

Pure model: `project-header.js`; contract and goldens: `docs/projects/sidebar-contract.md` section 9; changed in the inherited view code: `views/spaces.js` (`init`, `readLeads`, `leadIcon`, `leadTabIcon`, `grouped`, `projectRows`, `projectHeader`; new `foldButton`; a click on the header runs `openLead` of `views/project-menu.js`) and `views/lists.js` (`render`). `test/projects/sidebar/header-view.test.js` draws the real views on stand-ins for Herdr's modules (`test/projects/sidebar/fake/`).

## The project menu

A right click on a project's header, or the "…" that shows while the pointer is on it, opens a small menu (a plain click still opens the lead):

- **Open the lead**: as a click on the header (not there when there is no lead to open);
- **Show status**: a card with what `hp status <project>` prints;
- **Rename…**, **Add space…**, **Remove space…**, **New project…**: a dialog chooses the names (a text field, or a list of this window's spaces by name with a filter; a space of another project says "moves out of …"), then the same plan card as below; the project is made **without a lead**;
- **Make lead…** / **Set lead…** (**Choose a lead…** when the lead's session is closed): picks the project's lead; a tab with several sessions has a row for each;
- **Repair…** (only while the project names a closed space) and **Delete project…**;
- **Colour…**: Automatic (the colour from the project's id) and eight named swatches; a pick runs `hp project set <project> color <name>` (Automatic: `--unset`) at once, like Pause, and the toast is the way to undo. The picked colour (`color` in `projects.json`) wins over the automatic one on the region's edge and the squares; the web app's Tasks view uses it too;
- **Pause** / **Resume**: runs `hp project pause` (`resume`) at once; a toast says so, and a click on it is the way to undo (it opens the card below);
- **Undo the last change**: a card with what `hp project undo --dry-run` prints (the plan and the diff); only its button, or Enter, writes, and only the plan that is on the card.

The first project has no header to click: an **icon left of the "+"** of the Spaces list opens the same New project dialog (not in the narrow rail).

The menu changes projects **only by running `hp project`** (by the project's title), never a file; hp's own rules, backups, log and undo apply, and hp's one line is the toast when it refuses. Pure half: `project-menu.js` (the words for `hp`, the toasts and cards) and `project-pick.js` (the pickers, the typed names); view and runner: `views/project-menu.js`; the dialogs: `views/project-dialogs.js`; in the inherited code: `views/spaces.js` (`init`, `projectHeader`, new `menuButton`, `newProjectButton`, `newButtons`), `views/lists.js` (the tab bar) and `main.js`. Contract: `docs/projects/sidebar-contract.md` sections 11 and 12.

## Settings

`~/.config/herdr-projects/sidebar.json`, your own file (the installer never writes it; not `mod.json`, which an update puts back). Every key is optional; a change is seen within 5 seconds:

```json
{
  "show_lead_tab_in_space": false,
  "combined": true,
  "flat_projects": false,
  "machine_tags": false,
  "project_scope": false
}
```

These are the defaults. `show_lead_tab_in_space`: also list a tab lead under its space, dimmed. `combined`: Spaces and Agents under tabs (`false`: one list above the other). `flat_projects`: draw each project of two or more spaces as a region in its own colour (a thin coloured edge, the lead's row as its label, the spaces without the indent), and give the space of a one-space project a small square in its project's colour; the colour comes from the project's id, the same on every machine. With the Calm look on, `flat_projects` changes nothing in the list: spaces stand beside the project's line (above). `machine_tags`: with two or more machines, no header row per machine; a space of another machine gets a small dim tag with the machine's name after its name (an asleep machine's names are dim, the tag says why); a machine with no open space is one dim line at the end. `project_scope` (with `flat_projects`): a strip of project chips under the Spaces tab; a chip picks one project, the others fold to their label and the spaces of no project into one dashed line, and anything that waits for you keeps its red count; "All" or Ctrl+Alt+0 goes back, Ctrl+Alt+1..9 pick a project; the narrow rail shows the projects as avatars. A missing or broken file is the defaults; `hp doctor` (`DOC-SIDEBAR-SETTINGS`) says what is wrong with it. Contract: `docs/projects/sidebar-contract.md` section 10.

## Project lead icon

The lead space of every project in `~/.config/herdr-projects/projects.json` shows the project's icon (⭐ unless the project sets `icon`), which marks its row.

- **Where it reads:** `projects.json` in the folder next to Herdr's app folder (`~/.config/herdr-projects/`), with `readTextFile`; the machine name comes from `hc server status`. The pure parser is `lead-icons.js` (`leadIcons(jsonText, machine)`); the contract is `docs/projects/sidebar-contract.md` of this repository.
- **Throttle:** read on mod load, then at most once every 5 s (there is no file watch).
- **Fallback:** a missing, empty, broken or too large file, a wrong `version` or a failed read gives no icons: the sidebar draws exactly what it drew before. The mod never writes `projects.json` (the menu runs `hp project`, above).
- **Turn it off:** delete `~/.config/herdr-projects/projects.json`, or switch the Projects add-on off in Settings.
- **Test:** `node --test test/projects/sidebar/*.test.js` (from the repository root) runs the golden fixtures of `test/projects/fixtures/sidebar/` in this repository (read by the relative path `../fixtures/sidebar`); the Python suite runs it too when `node` is on PATH (T-SB-13).
