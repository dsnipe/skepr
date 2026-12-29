import { expect, test } from "bun:test";
import { isMainKey, mainKeyText, MainKey, SeenWhole, nextTurn, scrollLine, SETTLE, QUIET, TURN_KEPT } from "./turn.js";

const key = (mods = {}, more = {}) => ({ key: "enter", modifiers: mods, ...more });
const cmd = (more) => key({ platform: true }, more);

test("the main key is Cmd+Enter on macOS and Ctrl+Enter elsewhere, never plain Enter", () => {
  expect(isMainKey(key({ platform: true }), true)).toBe(true);
  expect(isMainKey(key({ control: true }), true)).toBe(false);
  expect(isMainKey(key({ control: true }), false)).toBe(true);
  expect(isMainKey(key({ platform: true }), false)).toBe(false);
  for (const mac of [true, false]) {
    expect(isMainKey(key(), mac)).toBe(false);
    expect(isMainKey(key({ platform: mac, control: !mac, shift: true }), mac)).toBe(false);
    expect(isMainKey({ key: "y", modifiers: { platform: mac, control: !mac } }, mac)).toBe(false);
  }
  expect([mainKeyText(true), mainKeyText(false)]).toEqual(["⌘⏎", "Ctrl+⏎"]);
});

test("a card on screen for a while takes the press", () => {
  const g = new MainKey();
  g.seen("a", 1000);
  expect(g.press(cmd(), "a", 1000 + SETTLE)).toBe(null);
});

test("a card that just came up doesn't, and a later press does", () => {
  const g = new MainKey();
  g.seen("a", 1000);
  expect(g.press(cmd(), "a", 1200)).toBe("soon");
  expect(g.press(cmd(), "a", 1000 + SETTLE + 1)).toBe(null);
});

test("a card swapped just before the press: neither drawn yet nor just drawn takes it", () => {
  const g = new MainKey();
  g.seen("a", 0);
  // b is there, and the screen still shows a
  expect(g.press(cmd(), "b", 5000)).toBe("other");
  // drawn, 100 ms before the press
  g.seen("b", 6000);
  expect(g.press(cmd(), "b", 6100)).toBe("soon");
  // back to a: it starts over too
  g.seen("a", 6200);
  expect(g.press(cmd(), "a", 6400)).toBe("soon");
});

test("a held key never counts, said by the system or told by its pace", () => {
  const g = new MainKey();
  g.seen("a", 0);
  expect(g.press(cmd({ is_held: true }), "a", 5000)).toBe("held");
  const h = new MainKey();
  h.seen("a", 10000);
  // it began before this card settled: the presses go on every 40 ms and none counts, however long it is held
  const said = [];
  for (let t = 10100; t < 14000; t += 40) said.push(h.press(cmd(), "a", t));
  expect(new Set(said)).toEqual(new Set(["soon", "held"]));
  expect(said.filter((x) => x === "soon")).toHaveLength(1);
  // let go, pressed again
  expect(h.press(cmd(), "a", 15000)).toBe(null);
});

test("a long text is scrolled so that no line goes by unseen", () => {
  const heights = [...Array(30).fill(18), 90, ...Array(30).fill(18)];
  const tops = heights.map((_, i) => heights.slice(0, i).reduce((a, b) => a + b, 0)), end = tops.at(-1) + 18, room = 200;
  const seen = (key, start) => {
    const lines = new Set();
    let from = start;
    for (let n = 0; n < 200; n++) {
      heights.forEach((h, i) => { if (tops[i] >= from - 1 && tops[i] + h <= from + room + 1) lines.add(i); });
      const i = scrollLine(heights, { from, to: from + room }, key);
      if (i === null) break;
      from = tops[i] < from ? tops[i] : tops[i] + heights[i] - room;
    }
    return lines.size;
  };
  for (const k of ["down", "space", "pagedown"]) expect(seen(k, 0)).toBe(61);
  for (const k of ["up", "pageup"]) expect(seen(k, end - room)).toBe(61);
  expect(scrollLine(heights, { from: 0, to: room }, "space")).toBeGreaterThan(15); // a page, not a line
  expect(scrollLine(heights, { from: 0, to: room }, "a")).toBe(null);
  expect(scrollLine([18], { from: 0, to: room }, "down")).toBe(null);
});

test("the second tap of a double press is dead in the next card", () => {
  const g = new MainKey();
  g.seen("b", 0);
  expect(g.press(cmd(), "b", 5000, 5000 - 200)).toBe("spent");
  expect(g.press(cmd(), "b", 5000 + QUIET, 5000 - 200)).toBe(null);
});

test("nothing to press: no press counts", () => {
  const g = new MainKey();
  expect(g.press(cmd(), null, 5000)).toBe("other");
  g.seen("a", 0);
  g.seen(null, 100);
  expect(g.press(cmd(), "a", 6000)).toBe("other");
});

test("a card is seen whole when it fits, or once its top and then its end were on screen", () => {
  const s = new SeenWhole();
  expect(s.at("a", { top: 10, bottom: 200, from: 0, to: 300 })).toBe(true);
  // taller than the view: not at its top, not half way, only at its end
  expect(s.at("b", { top: 0, bottom: 900, from: 0, to: 300 })).toBe(false);
  expect(s.at("b", { top: 0, bottom: 900, from: 300, to: 600 })).toBe(false);
  expect(s.at("b", { top: 0, bottom: 900, from: 600, to: 900 })).toBe(true);
  // jumped from its top to its end: the middle was never there, until it is read
  expect(s.at("j", { top: 0, bottom: 900, from: 0, to: 300 })).toBe(false);
  expect(s.at("j", { top: 0, bottom: 900, from: 600, to: 900 })).toBe(false);
  expect(s.at("j", { top: 0, bottom: 900, from: 300, to: 600 })).toBe(false);
  expect(s.at("j", { top: 0, bottom: 900, from: 600, to: 900 })).toBe(true);
  // laid out anew half read: shorter or taller, what was unread stays so
  expect(s.at("w", { top: 0, bottom: 900, from: 0, to: 300 })).toBe(false);
  expect(s.at("w", { top: 0, bottom: 600, from: 300, to: 600 })).toBe(false);
  expect(s.at("w", { top: 0, bottom: 600, from: 0, to: 300 })).toBe(false);
  expect(s.at("w", { top: 0, bottom: 900, from: 600, to: 900 })).toBe(false);
  expect(s.at("b", { top: 0, bottom: 900, from: 0, to: 300 })).toBe(false);
  expect(s.at("b", { top: 0, bottom: 900, from: 300, to: 600 })).toBe(false);
  expect(s.at("b", { top: 0, bottom: 900, from: 600, to: 900 })).toBe(true);
  // scrolled away from the buttons again
  expect(s.at("b", { top: 0, bottom: 900, from: 0, to: 300 })).toBe(false);
  // another card starts over: its end alone is not all of it
  expect(s.at("c", { top: 0, bottom: 900, from: 600, to: 900 })).toBe(false);
  // not laid out yet
  expect(s.at("c", { top: 0, bottom: 0, from: 0, to: 0 })).toBe(false);
  expect(s.at("c", { top: NaN, bottom: 100, from: 0, to: 300 })).toBe(false);
});

test("the next wait: the first, then on, round, and past one answered since", () => {
  const order = ["a", "b", "c"];
  expect(nextTurn([], null)).toBe(null);
  expect(nextTurn(order, null)).toBe("a");
  expect(nextTurn(order, { key: "a", order, at: 0 }, 10)).toBe("b");
  expect(nextTurn(order, { key: "c", order, at: 0 }, 10)).toBe("a");
  expect(nextTurn(["a", "c"], { key: "b", order, at: 0 }, 10)).toBe("c");
  expect(nextTurn(["a"], { key: "c", order, at: 0 }, 10)).toBe("a");
  expect(nextTurn(["a"], { key: "a", order: ["a"], at: 0 }, 10)).toBe("a");
  // a while later: from the first again
  expect(nextTurn(order, { key: "a", order, at: 0 }, TURN_KEPT + 1)).toBe("a");
});
