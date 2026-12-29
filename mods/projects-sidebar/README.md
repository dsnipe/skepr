# Projects Sidebar

Skepr's Projects sidebar (add-on `projects`). Started as a copy of Better Sidebar 0.1.15 (Apache-2.0, see LICENSE).

## Install, switch on, switch off

- **Install:** Skepr's installer (`skepr install`, or `update`) copies this folder to `~/.config/herdr-app/mods/projects-sidebar/` with every other mod, writes the hook entries into the agents' configs and links `hp` into `~/.local/bin`. It lists every file with its sha in `.config/herdr-app/data/skepr/installed.json`. `skepr uninstall` removes exactly those files.
- **Switch on and off:** Skepr's layout (`skepr`) has this mod as its left panel (`"view": "lists"`) while the Projects add-on is on, and plain spaces (`mods/spaces-chat`) while it is off: Skepr settings > General. It takes effect in the open window at once; what each panel keeps (sections, pins, tags) stays for when it is back.

## What it is

A copy of [munza/herdr-mods `better-sidebar`](https://github.com/munza/herdr-mods/tree/main/better-sidebar) (Apache-2.0, see LICENSE), changed:

- Compared with the original, removed: the footer and right panel toggle blocks, the pull request status (through the GitHub CLI), and the branch and ahead/behind badges. Git is only asked which repository a space is in (`git/checkouts.js`): a worktree is listed under its main space.
- In the Spaces list, a space's tabs show only if they hold an AI session (an agent in a pane, or an Assistant/chat tab tied to its agent). Terminal-only tabs are hidden.
- Those rows carry the agent's icon (Claude, Codex, pi, ...) and name, from Herdr's program table.

Use it as `"mod": "projects-sidebar"` with `"props": {"view": "lists"}` on the spaces block of a layout.
Changes are in `views/lists.js` and `tabRow()` in `views/agents.js`.
- A session waiting for your answer, ready or in error says so in a word with a dot at the right of its row.
- The open space lists its sessions; every other is one line with a word for what waits in it, and an arrow where it holds more than one session. The workers and reviewers of tasks have no row there unless you opened one in a tab ([Settings](../../docs/settings.md#how-the-window-looks)).
- Inside a space, sessions are in the order of their tabs, an Assistant's tab first.

## Who may write to whom

This mod only draws. The rules of a project, what an order from its lead is worth and what still needs you:
[how sessions talk to each other](../../docs/messages.md).

## Projects as groups

A project in `projects.json` with **at least one of its recorded spaces in the window** (see "Closed and reopened spaces" below) is drawn as a group in the Spaces list (combined and plain view; the narrow rail has only a line beside its numbers). A project of one space is a group like any other.

- a **header row**: a square in the project's colour, the project's `title` (its id when it has none), what waits in it and, when the project has a lead in the window, a quiet **Lead** button (next section);
- under it, **beside a line in the project's colour, the lead space first and then the members in the order of `projects.json`**; a space listed in a project but not open is a dim row or, when it was reopened, the open space (below); a remote member (`<machine>/<space id>`) is matched by canonical id and, like every remote space, shown in its machine's section; a space named by two projects stays with the first;
- the projects come first, in the order of their first spaces; the spaces of no project (`home` too) stand below them under a quiet "No project" (SB-66), with their own look;
- click the header to fold or unfold it (saved in the mod's own saved state `projects.folded`, like the folded machines); folded, it says in a word what waits inside, and the button still says the lead's state;
- the source is `projects.json` alone (read as for the icon: at most every 5 s, never written); the `spaces-chat` sections are not read; any problem with the file and the list is drawn exactly as before. `paused` changes nothing.

**The project's icon** (the lead's sign, three honeycomb cells, unless the project sets one) marks a lead's row only where nothing there says "Lead": no header stands for the lead (the narrow rail) and its own row, which says its role, is not drawn (its space is one line, it is pinned, or the plain list is shown). A lead that is a session of the person's (`"lead": "tab:<space id>#Coordinator"`, the tab it was picked in) is found in whatever tab it is (herdr-task marks it, `project-lead.js`; until then every tab of that name, trimmed, NFC, case-sensitive). When its session is closed, the project has no lead.

The pure code is `project-groups.js` (`projectGroups`, `leadTabs`, the folding helpers), `lead-icons.js` (`leadMarks`) and `project-lead.js` (`leadSeats`); the contract is section 8 of `docs/projects/sidebar-contract.md`; changed in the inherited view code: `views/spaces.js` (`init`, `readLeads`, `grouped`, `leadIcon`, new `leadMark`, `leadTabIcon`, `projectRows`, `projectHeader`) and `views/lists.js` (`render`, `sessionRows`, `tabRowShown`).

## The add-on switched off

With **Projects** off in Settings › General the list is plain spaces: no project groups, pin tag or waits number, and the "+" makes a space at once (SB-50, contract section 19). A flip shows at once.

## Closed and reopened spaces

A space that is closed and opened again gets a new id. The sidebar works out what each id in `projects.json` means now by the same rule as `hp` (`space-identity.js`, the twin of `lib/hp/identity.py`; the same name **and** the recorded folder, exactly one open space), from the window alone:

- **reopened**: an ordinary row of the group (the lead's role, pins and menu follow it), with "reopened, not saved yet" on hover until `hp project repair` writes the new id;
- **closed** or **ambiguous** (two open spaces could be it): a dim row "<name> · closed" under the group; a click opens the **Repair…** card. The header says "3 spaces, 1 closed"; a closed lead: no Lead button and "lead closed";
- **cannot tell** (the window is still loading, a machine is away): no row, nothing is called closed.

A file with no recorded folders never reads "reopened" (run `hp project repair` once). Nothing is written by the sidebar. Pure code: `space-identity.js`, `projectGroups(text, machine, ids, window)`, `goneSummary`, `windowAliases` in `project-groups.js`; contract section 18.

## The header and the Lead button

The header is a square in the project's colour, the name, what waits in the project ("2 waiting", "1 ready"; a click opens Tasks on it) and, at the right, a quiet **Lead** button. The button opens the lead: its [pinned tab](../../docs/settings.md#the-leads-pinned-tab) when you are in a space of the project, else its own place (its pane, or its space and tab; a bare-space lead: its Assistant's tab, without one its space); a click anywhere else on the header folds. A thin line in the project's colour runs beside its rows, which stand a step to the right, so you see where the project ends. How it all looks: [Settings](../../docs/settings.md#how-the-window-looks).

- **The lead's state** is a word in the button (a question, an error, ready, working), taken from the same window data as the agent rows; one that cannot be read is not drawn. While an Assistant that leads has its row below, that row has the word and the button at most a dot.
- **News a tab lead has not had for over 24 hours** puts a warning mark in the button (waiting news has no count), from `~/.local/share/herdr-projects/state/news/lead-inbox/<project>.json` (read with `projects.json`, at most every 5 s, never written; a missing or unreadable file: none).
- **The header is the lead's row**: under its space the lead has none (an "Assistant · Lead" has one). While the lead is open the header is the lit row, and a short grey bar marks the space on screen; a press on that space opens the tab you were on before.
- The lead's session is closed: no button to it but **No lead**, which opens the picker; nobody takes its place by itself. A lead tab that is not there (before its session was marked), or a lead space that is not in the window: the header of a project without a lead.
- No lead and two or more open spaces: a grey **Add a lead**. Its menu has the Assistants of the spaces on this computer, **A session of your own…** and **Not now** (the offer goes from the heading for good, kept in the window's saved state `projects.no-lead-offer`; the menu's **Choose a lead…** and the **Lead** field stay). The card that follows says who may then write to whom, as the [rules](../../docs/messages.md#who-may-write-to-whom) have it.

Pure model: `project-header.js`; contract and goldens: `docs/projects/sidebar-contract.md` sections 9 and 23; the view: `views/spaces.js` (`projectHeader`, `leadButton`, `projectBlock`) and `views/lists.js`. `test/projects/sidebar/header-view.test.js` and `heading-view.test.js` draw the real views on stand-ins for Herdr's modules (`test/projects/sidebar/fake/`).

## The project menu

A right click on a project's header, or the "…" that shows while the pointer is on it, opens a small menu (a plain click still folds):

- **Open the lead** (Alt+0), or **Choose a lead…** when the project has none it can name;
- **Add a space…**: a dialog ticks any number of spaces, of every machine (a space of another project says "moves out of …");
- **Show status**: a card with what `hp status <project>` prints;
- **Rename**: the name is written in the heading itself; Enter saves, Esc does not, a taken name is said under it; no card, the toast has Undo (in the narrow strip it says "Rename…" and asks in a small dialog);
- **Project settings…**: the page below;
- **Repair…** (only while the project names a closed space) and **Delete project…**.

**Project settings** is one page: the **name**, the **colour** (Automatic, from the project's id, and eight named swatches; the picked one, `color` in `projects.json`, wins on the squares and the line, and the web app's Tasks view uses it too), the **spaces** with **Take out** on each and **Add a space…**, the **lead** (a tab with several sessions has a row for each), the switch **News to the lead** (only with a lead; off, tasks keep running and the lead isn't told what happens, now or later: it is `hp project pause`, and on is `resume`), and **Delete project…**.

Every change is written at once, and its toast has **Undo**. The button takes that change back while it is still the project's last one; after another change it opens a card that says what would go back first. With a lead concerned, or when a project would lose its last space, a card asks first, says what stops and what stays, draws Now and After, and, when the lead's space leaves, asks who leads next (the changes to `projects.json` are under **Details**). Delete project… is the red card, applied only by a click. A deleted project can also come back from the **+** of the Spaces list for a day ("Bring back <name>").

**New project…** (from the sidebar's one "+", which also has New space…) asks for a name and at least one space or folder: the spaces of every machine (a sleeping machine's grey) and **Add a folder…**, which makes a space for a folder (a new one is created as a git repo), on a machine you choose when more than one is connected. It makes the project **without a lead**, at once, with Undo on the toast; Undo removes the project only, never the folder or an open space. A card asks first when a lead is concerned or the window cannot tell (it does not know this computer's name yet); a project that loses its last space to the new one is only said under the list. A name that is taken offers to add the spaces to that project instead. **New space** has a **Project** field, so that a new space can join a project right away.

A space's own menu has **Take out of …** and **Move to a project** when it is in a project, and **Add to a project** when it is in none; the same rule as above says whether a card comes first. A space of no project has **Make it a project** first there: one press makes a project with the space's name, ready to be written over in the new heading (no lead, the colour picks itself; the space's tabs, sessions, Assistant and tasks stay). The toast's **Undo** gives back the plain space, the name typed right after included.

The menu changes projects **only by running `hp project`** (by the project's title), never a file; hp's own rules, backups, log and undo apply, and hp's one line is the toast when it refuses. Pure half: `project-menu.js` (the words for `hp`, the toasts and cards) and `project-pick.js` (the pickers, the typed names); view and runner: `views/project-menu.js`; the dialogs: `views/project-dialogs.js`; in the inherited code: `views/spaces.js` (`init`, `projectHeader`, new `menuButton`, `newButtons`), `views/lists.js` (the tab bar) and `main.js`. Contract: `docs/projects/sidebar-contract.md` sections 11, 11a and 12; Project settings' view is `views/project-settings.js`.

## Settings

`~/.config/herdr-projects/sidebar.json`, your own file (the installer never writes it; not `mod.json`, which an update puts back). Every key is optional; a change is seen within 5 seconds:

```json
{
  "combined": true,
  "machine_tags": false,
  "project_scope": false
}
```

These are the defaults. `combined`: Spaces and Agents under tabs (`false`: one list above the other). `machine_tags`: with two or more machines, no header row per machine; a space of another machine gets a small dim tag with the machine's name after its name (an asleep machine's names are dim, the tag says why); a machine with no open space is one dim line at the end. `project_scope` (or Settings › General › **Strip of projects**; the one changed last counts): a strip of project chips under the Spaces and Agents tabs; a chip picks one project, the others fold to their label and the spaces of no project into one dashed line, and anything that waits for you keeps its dot; "All" or Ctrl+Alt+0 goes back, Ctrl+Alt+1..9 pick a project; the narrow rail shows the projects as avatars. `flat_projects` and `show_lead_tab_in_space` are settings of an older look: a file that still has them is fine, and they do nothing. A missing or broken file is the defaults; `hp doctor` (`DOC-SIDEBAR-SETTINGS`) says what is wrong with it. Contract: `docs/projects/sidebar-contract.md` section 10.

## Project lead icon

The lead space of every project in `~/.config/herdr-projects/projects.json` shows the project's icon (the lead's sign unless the project sets `icon`), which marks its row.

- **Where it reads:** `projects.json` in the folder next to Herdr's app folder (`~/.config/herdr-projects/`), with `readTextFile`; the machine name comes from `hc server status`. The pure parser is `lead-icons.js` (`leadIcons(jsonText, machine)`); the contract is `docs/projects/sidebar-contract.md` of this repository.
- **Throttle:** read on mod load, then at most once every 5 s (there is no file watch).
- **Fallback:** a missing, empty, broken or too large file, a wrong `version` or a failed read gives no icons: the sidebar draws exactly what it drew before. The mod never writes `projects.json` (the menu runs `hp project`, above).
- **Turn it off:** delete `~/.config/herdr-projects/projects.json`, or switch the Projects add-on off in Settings.
- **Test:** `node --test test/projects/sidebar/*.test.js` (from the repository root) runs the golden fixtures of `test/projects/fixtures/sidebar/` in this repository (read by the relative path `../fixtures/sidebar`); the Python suite runs it too when `node` is on PATH (T-SB-13).
