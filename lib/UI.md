# UI building blocks (lib/ui.js)

One source for sizes, status colors and the controls every mod repeats. `lib/ui.js` is copied
into each of our mods by `bin/sync-shared` (listed in `lib/COPIES`), so a mod imports it as
`import { button, TEXT } from "./ui.js";`. Edit `lib/ui.js`, never a copy, then run
`bin/sync-shared`; `bin/sync-shared --check` must pass. A new mod of ours: add it to the
`ui.js:` line in `lib/COPIES` and sync. Shipped Herdr mods (confirm, prompt, toast, menu,
picker, peek, help, ...) are read-only: clone them first.

## Sizes

| What | Value |
|---|---|
| `H.sm` / `H.lg` | buttons 24 in panels, rows and headers; 32 in dialogs and cards |
| `H.xs` | 20: a button inside a row's 16 tall second line (a Ready row's Review), so the row keeps its height |
| `TEXT.id` 11 | IDs, times, badges |
| `TEXT.label` 12 | second lines, labels, small headings, button words (24) |
| `TEXT.body` 14 | body, row titles, menu rows, button words (32) |
| `TEXT.title` 15.5 | page and dialog titles |
| `TEXT.code` 12.5 | code |
| `PROSE`, `PROSE_LINE` | message prose: Inter, 22px line height (ids, paths and code stay in the mono font) |
| `RADIUS.control` 6 | buttons, fields, segmented, menu rows |
| `RADIUS.card` 8 | cards, popovers, every hover background |
| `RADIUS.bubble` 12 | chat bubbles |

No other sizes. Use the names, not the numbers, so a change here reaches everyone.

## Colors

`red()` needs you and alerts, `green()` ready, `amber()` working: Skepr's own, light and
dark, the same as the task dots (`dot.js` uses them). Red and green wait for the person, amber works and
grey rests: `workAmber()` is the quieter amber of a working task's mark and a project's ring with work going on, never of
words. `onStatus()` is text on one of them
(white in light, black in dark). Everything else comes from `theme()`; never write hex in a mod.

## Parts

- `button(id, label, { kind, size, icon, disabled, onClick })`: `primary` (solid, one per panel
  or dialog), `secondary` (bordered), `plain` (words only). `size` `"xs"` 20 (a row's second
  line only) / `"sm"` 24 / `"lg"` 32. Always
  as wide as its words; never truncated. Disabled: half opacity, no pointer, no hover.
- `link(id, label, onClick)`: a quiet text link (card headers, "Show all").
- `toggleSwitch(id, on, onToggle(next), { disabled })`: the on/off switch, accent when on.
- `segmented(id, [[value, label]...], value, onPick, { size, disabled, fill })`: segments sized to
  their words, never cut; `fill` stretches them over the row.
- `menuRow(id, label, { icon, swatch, hint, check, danger, disabled, onClick })`: a popup menu's 32 row:
  16 icon slot (`swatch`: a small colour square there instead), label, dim hint, a check at the right when `check` is
  true (`false` keeps the slot so a choice list lines up).
- `heading(text, right?)`: small dim heading, 12 medium, sentence case. Never uppercase.
- `cardHeader(title, [actions])`: title left (13 medium), links or small buttons right.
- `dialogFooter({ onCancel, primary: { id, label, onClick, disabled }, cancelLabel, note, error })`: 32 tall,
  optional dim note left (red when `error`), plain Cancel (or `cancelLabel`), then the solid primary. No "Esc" hint.
- `clickable(el, onClick, { radius })`: pointer + rounded 8 hover + click for a whole row (`el`
  needs an id).
- `countBadge(need, ready, { red, green, whole })`: a red and a green count badge side by side (Tasks), in those shades or in `red()` and
  `green()`; `whole: true`: no "9+".
- `openSettings({ space?, section? })`: Skepr's settings window (mods/skepr-settings, the foot's Settings); with
  `space`, that space's own settings. Never open it with your own size.
- `toast({ title, body, level, action, timeout })`: every toast to the person goes through it; `toastWho(terminal, task)`
  names who it is from. A toast is never green: a done one is the accent, red is an alert or error, amber a warning
  (green means only "waits for you").
- `stateMark(id, say, { ring, short, capital, lit, grey })` (`state-mark.js`): a session's state, a dot and its word; `say`
  comes from `core/session-state.js`, the one place that picks the word and the colour.
- `whoName(id, who, { strong, lit })` (`who-name.js`): who a session is, its role bolder and then what it is on;
  `who` comes from `core/roles.js` (`whoIs`), the one place that says a session's role, the person's own included.
- `plainError(error)`: an error in plain words for a toast's body ("" when it says nothing).

## Rules

- Pointer and hover only where a click does something; nothing else gets either.
- Hover is a background (`theme().hover`), rounded 8 on rows, 6 on controls. Nothing moves or
  resizes on hover.
- One solid primary per panel or dialog. A dangerous action is secondary, except as the primary
  of its own confirm dialog, where its label is the verb ("Delete section"), never "Confirm".
- Labels are capitalized and sentence case; short labels have no period, full sentences do.
- No emojis in chrome. Icons are line SVGs.
- Size controls to their words: never truncate a short label.
- No tooltips: nothing pops up on hover, except in `projects-sidebar` and `workspace-chrome-skepr`
  (`test/test_repo.py` checks). What people need shows as words; an icon-only control on the web keeps an `aria-label`.
