// SF-199: the window's machine details (lib/machines.js, as its copy in the Spaces sidebar) say the processor's real share
// and the queue for it in words, and a press on that line explains it. gpui and herdr are stand-ins; the rest is the real code.
import { expect, mock, test } from "bun:test";
import { fakeHerdr } from "./fake-herdr";
import { built, byId, dispatch, fakeGpuiBase, fakeGpuiKit } from "./fake-gpui";
import { QUEUE_ABOUT } from "../core/machines.js";

const health = { cpu: 1147, cpu_used: 97, cpu_soon: false, load: 91.7, cores: 8, memory: 40, mem_used: 1, mem_total: 2, disk: 22, disks: [] };
const shared = new Map<string, unknown>();
const theme: any = new Proxy({}, { get: (_t, k) => String(k) });
mock.module("herdr", () => fakeHerdr({ shared: (k: string) => shared.get(k), setShared: () => {}, theme: () => theme, machines: () => [], home: () => "/nonexistent",
  exec: async () => ({ code: 1, stdout: "", stderr: "" }) }));
mock.module("gpui-kit", () => fakeGpuiKit());
mock.module("gpui-base", () => fakeGpuiBase());

const { machineDetails } = await import("../mods/spaces-chat/machines.js");
const said = (h: unknown) => {
  shared.set("machines.stats", { "": { at: Date.now(), health: h } });
  built.length = 0;
  machineDetails(theme, null);
  return built.flatMap((e) => e.kids).filter((k: unknown) => typeof k === "string") as string[];
};

test("the real share, the queue in words, and what it means on a press", () => {
  const first = said(health);
  expect(first).toContain("97%");
  expect(first).toContain("Queue: 92 programs want to run, 8 can · 11× · New tasks wait");
  expect(first).not.toContain(QUEUE_ABOUT);
  let drawn = 0;
  const press = () => dispatch(byId("md-local-h-CPU-sub"), "on_click", { notify: () => { drawn++; } });
  press();
  expect(said(health)).toContain(QUEUE_ABOUT);
  press();
  expect(said(health)).not.toContain(QUEUE_ABOUT);
  expect(drawn).toBe(2);
});

test("a machine with an older Skepr, and a first read", () => {
  const { cpu_used: _a, cpu_soon: _b, ...old } = health;
  expect(said(old)).toContain("Unknown");
  expect(said({ ...health, cpu_used: null, cpu_soon: true })).toContain("Not read yet");
});
