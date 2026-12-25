import { expect, test } from "bun:test";
import { columns, drawnAs, figure, readable, runs, ROLES, MOST_LINES } from "./figure.js";

const drawn = (code) => figure(code).text;

test("a block is a figure only when its first line is exactly ```figure", () => {
  expect(["figure", "Figure", " figure ", "figure 1", "figures", "", undefined].map(drawnAs)).toEqual(["figure", "figure", "figure", null, null, null, null]);
  expect(["mermaid", "Mermaid", "mermaid {init}", "mermaids", "js"].map(drawnAs)).toEqual(["mermaid", "mermaid", "mermaid", null, null]);
});

test("marks colour and take no columns, so the boxes line up", () => {
  const f = figure("┌────────┐\n│ {accent:Lead}   │\n│ {dim:<} {strong:ok} {note:x} │\n└────────┘");
  expect(f.text.split("\n").map(columns)).toEqual([10, 10, 10, 10]);
  expect(f.cols).toBe(10);
  expect(f.lines[1]).toEqual([{ text: "│ " }, { text: "Lead", role: "accent" }, { text: "   │" }]);
});

test("every role is known, in both ways to write it", () => {
  for (const r of ROLES) {
    expect(runs(`a{${r}:b c}d`)).toEqual([{ text: "a" }, { text: "b c", role: r }, { text: "d" }]);
    expect(runs(`{${r}}b{/${r}}`)).toEqual([{ text: "b", role: r }]);
  }
});

test("what is not a mark shows as written", () => {
  for (const s of ["{red:x}", "{Accent:x}", "{accent x}", "{accent:x", "{ accent:x}", "{}", "{ a: 1 }", "f({x})", "{accent}x{/warn}", "a } b"]) expect(runs(s)).toEqual([{ text: s }]);
});

test("marks do not nest: the inner one is drawn, the outer one is text", () => {
  expect(runs("{accent:a {warn:b} c}")).toEqual([{ text: "{accent:a " }, { text: "b", role: "warn" }, { text: " c}" }]);
});

test("a mark with no words draws nothing, and an unclosed one does not eat the next line", () => {
  expect(drawn("a{dim:}b")).toBe("ab");
  expect(drawn("{warn:a\nb}")).toBe("{warn:a\nb}");
});

test("CJK letters and emoji take two columns and are held to them; other odd glyphs to one", () => {
  expect([columns("日本"), columns("한a"), columns("e\u{301}"), columns("🚀"), columns("👩\u{200d}💻"), columns("→✓●")]).toEqual([4, 3, 1, 2, 2, 3]);
  expect(figure("│日{ok:✓}│").lines[0]).toEqual([{ text: "│" }, { text: "日", cols: 2 }, { text: "✓", role: "ok", cols: 1 }, { text: "│" }]);
  expect(figure("│日本│\n│{accent:abcd}│").text.split("\n").map(columns)).toEqual([6, 6]);
});

test("arrows that may draw as emoji become their text twins, a tab goes to the next stop", () => {
  expect(drawn("\u{25b6} \u{25c0}")).toBe("► ◄");
  expect(drawn("ab\tc")).toBe("ab      c");
});

test("blank ends go, blank lines inside stay; an empty or huge block is no figure", () => {
  expect(drawn("\n  \na\n\nb\n\n")).toBe("a\n\nb");
  expect(figure("  \n")).toBeNull();
  expect(figure("x\n".repeat(MOST_LINES + 1))).toBeNull();
});

test("a figure is parsed once: a frame gets the same one", () => {
  expect(figure("{ok:a}")).toBe(figure("{ok:a}"));
});

test("search reads the words of a figure without its marks, and nothing else changes", () => {
  expect(readable("Look:\n```figure\n{accent:Lead} {dim:asks}\n```\nand {ok:x}")).toBe("Look:\n```figure\nLead asks\n```\nand {ok:x}");
  expect(readable("```js\n{ok:a}\n```")).toBe("```js\n{ok:a}\n```");
});
