// The web app's chat of a Codex on its shared server: the notice with its restart, and the steps of it.
import { expect, test } from "bun:test";
import { Compat } from "./compat.ts";

const t = { address: "t9", state: "live", foreground: { name: "codex", pid: 5 } };
const reader = { conv: null, state: "daemon", start: null, machine: null, addr: "t9", kind: "codex" };
const chat = (compat: any, term: any = t, r: any = reader) => { compat.chats.set("t9", "t9"); return compat.chat("t9", r, term); };

test("its start screen's card shows instead of the notice", () => {
  const compat = new Compat() as any;
  compat.watch = { cardsOf: () => [{ id: "c1", state: "open", cli: "Codex", opened: 1, options: [] }], notes: new Map() };
  compat.screenQuestion = () => ({ id: "c1" });
  expect(chat(compat).notice).toBeUndefined();
});

test("a restart says its step over whatever the terminal is meanwhile, and why it didn't work", () => {
  const compat = new Compat() as any;
  let here: any = { step: "Quitting Codex…" };
  compat.agents = { hereState: () => here };
  const shell = { ...t, foreground: { name: "zsh", pid: 1 } };
  expect(chat(compat, shell, { ...reader, state: "none" })).toMatchObject({ notice: "daemon", codexHere: { step: "Quitting Codex…" } });
  here = { error: "Codex didn't quit." };
  expect(chat(compat).codexHere).toEqual({ error: "Codex didn't quit." });
  here = null;
  expect(chat(compat).codexHere).toBeUndefined();
});
