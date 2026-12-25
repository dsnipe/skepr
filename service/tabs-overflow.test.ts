// Calm look, the tabs that don't fit (SF-188, mods/tabs-tasks/overflow.js): which tabs are drawn, what the button says of
// the rest, the order of its list. Pure functions; the bar that draws them is in window-calm-look.test.ts.
import { describe, expect, test } from "bun:test";
import { fit, listOrder, moreWord } from "../mods/tabs-tasks/overflow.js";
import { SAYS } from "../core/session-state.js";

const W = [100, 100, 100, 100, 100];
const run = (more: Record<string, unknown> = {}) => fit({ widths: W, open: 0, avail: 600, more: 60, ...more });

describe("fit", () => {
  test("no tab hidden: all fit, even with no room for a button", () => {
    expect(run({ avail: 500 })).toEqual({ shown: [0, 1, 2, 3, 4], hidden: [], count: null });
  });
  test("the first ones stay, in order; the button takes its room", () => {
    expect(run({ avail: 400 })).toMatchObject({ shown: [0, 1, 2], hidden: [3, 4] });
  });
  test("the open tab is drawn wherever it stands, and the order stays", () => {
    expect(run({ avail: 400, open: 4 })).toMatchObject({ shown: [0, 1, 4], hidden: [2, 3] });
  });
  test("all hidden but the open one: a very narrow window, a very long name", () => {
    expect(run({ avail: 90, open: 2 })).toMatchObject({ shown: [2], hidden: [0, 1, 3, 4] });
    expect(fit({ widths: [900, 80], open: 0, avail: 300, more: 60 })).toMatchObject({ shown: [0], hidden: [1] });
  });
  test("one tab too wide for the room: nothing to hide", () => {
    expect(fit({ widths: [900], open: 0, avail: 300, more: 60 })).toMatchObject({ shown: [0], hidden: [] });
  });
  test("the open tab's extra width and the gaps count", () => {
    expect(run({ avail: 500, extra: 14 }).hidden).toEqual([4]);
    expect(run({ avail: 500, gap: 3 }).hidden).toEqual([4]);
  });
  test("a title that grows and shrinks a little moves no tab in and out", () => {
    const at = (second: number, before: number | null) => fit({ widths: [100, second, 100, 100, 100], open: 0, avail: 360, more: 60, slack: 32, before });
    const first = at(100, null);
    expect(first.shown).toEqual([0, 1, 2]);
    // longer: it has to go at once
    const long = at(110, first.count);
    expect(long.shown).toEqual([0, 1]);
    // back to 100: it fits with nothing to spare, so it stays in the list
    expect(at(100, long.count).shown).toEqual([0, 1]);
    // much shorter: it comes back
    expect(at(60, long.count).shown).toEqual([0, 1, 2]);
  });
  test("tabs all come back only with room to spare", () => {
    expect(run({ avail: 510, slack: 32, before: 2 }).hidden.length).toBeGreaterThan(0);
    expect(run({ avail: 540, slack: 32, before: 2 }).hidden).toEqual([]);
  });
  test("tabs closed until they fit: no button left", () => {
    expect(fit({ widths: [100, 100], open: 1, avail: 400, more: 60, slack: 32, before: 3 })).toMatchObject({ hidden: [], count: null });
  });
});

describe("the button's words", () => {
  test("what waits, counted; one keeps its own word", () => {
    expect(moreWord([SAYS.question, SAYS.working, SAYS.error, null])).toMatchObject({ word: "2 waiting", tone: "red" });
    expect(moreWord([SAYS.error, SAYS.ready])).toMatchObject({ word: "1 error", tone: "red" });
    expect(moreWord([SAYS.question])).toMatchObject({ word: "1 question" });
    expect(moreWord([SAYS.needs])).toMatchObject({ word: "1 waiting" });
    expect(moreWord([SAYS.ready])).toMatchObject({ word: "1 ready", tone: "green" });
    expect(moreWord([SAYS.ready, SAYS.ready])).toMatchObject({ word: "2 ready" });
  });
  test("work and idle tabs say nothing", () => {
    expect(moreWord([SAYS.working, null])).toBeNull();
    expect(moreWord([])).toBeNull();
  });
});

test("the list: red, then ready, then the rest, each in the tabs' order", () => {
  const rows = [["a", null], ["b", SAYS.ready], ["c", SAYS.working], ["d", SAYS.error], ["e", SAYS.question]].map(([id, say]) => ({ id, say }));
  expect(listOrder(rows as any).map((r: any) => r.id)).toEqual(["d", "e", "b", "a", "c"]);
});
