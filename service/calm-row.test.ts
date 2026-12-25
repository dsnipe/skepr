// Settings › Window's row for a layout without the Calm look switch (SF-181, mods/skepr-settings/calm-row.js): why it is
// missing and what to run, in `skepr calm-look`'s own words (test/test_calm_carry.py tests those). No window runs here: gpui
// and herdr are stand-ins.
import { beforeEach, expect, mock, test } from "bun:test";
import { fakeHerdr } from "./fake-herdr";
import { built, byId, element, fakeGpuiBase, fakeGpuiKit } from "./fake-gpui";

let options: unknown, layout = "skepr", ran: unknown[][] = [], answer: any;
const dict = new Proxy({}, { get: (_t, k) => String(k) });
mock.module("herdr", () => fakeHerdr({
  home: () => "/h", appHome: () => "/app", settings: () => ({}), theme: () => dict, machines: () => [], readTextFile: async () => null,
  layoutOptions: () => options, shared: (k: string) => (k === "layout" ? layout : undefined), setShared: () => {},
  exec: async (...a: unknown[]) => { ran.push(a); if (answer instanceof Error) throw answer; return answer; },
}));
mock.module("gpui-kit", () => fakeGpuiKit());
mock.module("gpui-base", () => fakeGpuiBase());
const { calmMissing, calmRow, CALM_TITLE } = await import("../mods/skepr-settings/calm-row.js");
const { layoutSection } = await import("../mods/skepr-settings/layout.js");

const CANT = { state: "cant", say: "You changed the layout skepr by hand, and the switch can't go in safely: it has no block called main.",
  how: "put that right, then run", command: "skepr calm-look add" };
const says = (all: unknown) => { answer = { code: 0, stdout: JSON.stringify(all), stderr: "" }; };
const rows = (calm: unknown) => {
  const out: any[][] = [];
  const view = { calm, addons: null, title: () => element(), heading: () => element(), row: (...a: any[]) => { out.push(a); return element(); } };
  built.length = 0;
  layoutSection(view, dict);
  return out.map((a) => a[1]);
};

beforeEach(() => { options = {}; layout = "skepr"; ran = []; says({ skepr: CANT }); });

test("a layout with the switch, or a Herdr without switches: nothing is asked and Window is as it was", async () => {
  for (const o of [{ calm_look: false }, { calm_look: true }, undefined]) {
    options = o;
    expect(await calmMissing()).toBeNull();
    expect(rows(CANT)).not.toContain(CALM_TITLE);
  }
  expect(ran).toEqual([]);
});

test("without it: Skepr is asked once, and the row says why and what to run", async () => {
  const calm = await calmMissing();
  expect(ran).toEqual([["/app/bin/skepr", ["calm-look", "status", "--json"]]]);
  expect(calm).toEqual(CANT);
  expect(rows(calm)[0]).toBe(CALM_TITLE);
  expect(rows(null)).not.toContain(CALM_TITLE);
  calmRow({ calm, row: () => element() }, dict);
  expect(byId("calm-why").kids).toEqual([`${CANT.say} Put that right, then run:`]);
  expect(byId("calm-command").kids).toEqual(["skepr calm-look add"]);
  expect(ran.length).toBe(1);
});

test("another layout, or an answer that is none, still says what to do", async () => {
  layout = "main";
  const other = await calmMissing();
  expect(other?.command).toBeNull();
  expect(other?.how).toContain("Ctrl+Shift+L");
  built.length = 0;
  calmRow({ calm: other, row: () => element() }, dict);
  expect(byId("calm-command")).toBeUndefined();
  layout = "skepr";
  for (const a of [new Error("no python"), { code: 1, stdout: "", stderr: "" }, { code: 0, stdout: "oops", stderr: "" }]) {
    answer = a;
    expect((await calmMissing())?.command).toBe("skepr doctor");
  }
});
