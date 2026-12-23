import { expect, test } from "bun:test";
import { unknownSlash, dialogOpen } from "./slash.js";

// Screens as the CLIs draw them (hc read).
const CLAUDE_DIALOG = `
 ╭──────────────────────────────────────╮
 │ Select a deploy target               │
 │                                      │
 │ ❯ 1. staging                         │
 │   2. production                      │
 ╰──────────────────────────────────────╯
  Enter to select · ↑/↓ to navigate · Esc to cancel`;
const CLAUDE_IDLE = `
● Done.
──────────────────────────────────────────
❯ 
──────────────────────────────────────────
  ⏵⏵ auto mode on (shift+tab to cycle)`;
const CLAUDE_WORKING = `
✻ Thinking… (12s · esc to interrupt)
──────────────────────────────────────────
❯ 
──────────────────────────────────────────`;
const CLAUDE_UNKNOWN = `
❯ /nope
  ⎿  Unknown command: /nope
──────────────────────────────────────────
❯ 
──────────────────────────────────────────`;
const CODEX_DIALOG = `
  Select Reasoning Level for gpt-5
› 1. Low
  2. Medium (current)
  3. High

  Press enter to confirm or esc to go back`;
const CODEX_IDLE = `
• Done.

› Ask Codex to do anything
  ⏎ send   ⌃J newline   ⌃T transcript`;
const CODEX_WORKING = `
• Working (3s • esc to interrupt)

› Ask Codex to do anything`;

test("a slash command that is not a known menu command is unknown", () => {
  expect(unknownSlash("claude", "/deploy")).toBe("deploy");
  expect(unknownSlash("claude", "/my:skill with words")).toBe("my:skill");
  expect(unknownSlash("codex", "/frobnicate")).toBe("frobnicate");
});

test("known menu commands, plain words and paths are not unknown", () => {
  expect(unknownSlash("claude", "/model")).toBe(null);
  expect(unknownSlash("claude", "/mo")).toBe(null); // the CLI completes it to /model
  expect(unknownSlash("codex", "/approvals")).toBe(null);
  expect(unknownSlash("claude", "hello /deploy")).toBe(null);
  expect(unknownSlash("claude", "/usr/bin/env")).toBe(null);
  expect(unknownSlash("claude", "")).toBe(null);
});

test("Claude Code's and Codex's dialogs are seen", () => {
  expect(dialogOpen(CLAUDE_DIALOG)).toBe(true);
  expect(dialogOpen(CODEX_DIALOG)).toBe(true);
});

const CLAUDE_PERMISSION = `
 Bash command
   git push origin main
 Do you want to proceed?
 ❯ 1. Yes
   2. Yes, and don't ask again for git push commands
   3. No, and tell Claude what to do differently (esc)

  Esc to cancel · Tab to amend`;
const CODEX_APPROVAL = `
  Would you like to run the following command?
  $ git push origin main
› 1. Yes, proceed (y)
  2. No, and tell Codex what to do differently (esc)

  Press enter to confirm or esc to cancel`;
test("a permission or approval prompt is no menu (the chat has its card for it)", () => {
  expect(dialogOpen(CLAUDE_PERMISSION)).toBe(false);
  expect(dialogOpen(CODEX_APPROVAL)).toBe(false);
});

test("an idle, working or refusing screen is no dialog", () => {
  for (const s of [CLAUDE_IDLE, CLAUDE_WORKING, CLAUDE_UNKNOWN, CODEX_IDLE, CODEX_WORKING, "", null]) expect(dialogOpen(s)).toBe(false);
});

test("a hint far above, in the conversation, is no dialog", () => {
  expect(dialogOpen(`Press esc to cancel is what it said\n${"line\n".repeat(10)}${CLAUDE_IDLE}`)).toBe(false);
});
