import { expect, test } from "bun:test";
import { changeRows, editDiff, patchDiff, outputBox, tokens, family, isMermaid, DIFF_ROWS } from "./tool-view.js";

test("a change keeps one row around it and drops what both texts share", () => {
  expect(changeRows("a\nb\nc\nd", "a\nB\nc\nd")).toEqual([" a", "-b", "+B", " c"]);
  expect(changeRows("x", "x")).toEqual([]);
});

test("an Edit, a MultiEdit and a Write give their rows; other tools none", () => {
  expect(editDiff("Edit", { old_string: "one", new_string: "two" }).rows).toEqual(["-one", "+two"]);
  expect(editDiff("MultiEdit", { edits: [{ old_string: "a", new_string: "b" }, { old_string: "c", new_string: "d" }] }).rows).toEqual(["-a", "+b", "@", "-c", "+d"]);
  expect(editDiff("Write", { content: "x\ny" }).rows).toEqual(["+x", "+y"]);
  expect(editDiff("Bash", { command: "ls" })).toBeNull();
  expect(editDiff("Edit", { old_string: "same", new_string: "same" })).toBeNull();
});

test("a long diff keeps its first rows and counts the rest; a long row is cut", () => {
  const d = editDiff("Write", { content: Array.from({ length: DIFF_ROWS + 7 }, (_, i) => "l" + i).join("\n") });
  expect(d.rows.length).toBe(DIFF_ROWS);
  expect(d.more).toBe(7);
  expect(editDiff("Write", { content: "y".repeat(500) }).rows[0].length).toBe(200);
});

test("a Codex patch gives its files and changed rows", () => {
  const p = "*** Begin Patch\n*** Update File: src/a.js\n@@\n keep\n-old\n+new\n*** End Patch";
  expect(patchDiff(p).rows).toEqual(["@src/a.js", "@", " keep", "-old", "+new"]);
  expect(patchDiff("nothing")).toBeNull();
});

test("an output shows its first rows, the rest waits behind Show all", () => {
  const text = Array.from({ length: 30 }, (_, i) => "r" + i).join("\n");
  const b = outputBox(text);
  expect(b.rows.length).toBe(10);
  expect(b.more).toBe(20);
  expect([...b.rows, ...b.rest].join("\n")).toBe(text);
  // an output cut where it was read counts the lines it left out
  const cut = Array.from({ length: 100 }, (_, i) => "r" + i).join("\n") + "\n… 150 more lines";
  expect(outputBox(cut).more).toBe(240);
  // a few rows over the limit are not worth a button
  expect(outputBox(Array.from({ length: 11 }, () => "x").join("\n")).more).toBe(0);
});

test("code tokens join back to the line and colour comments, strings, numbers and keywords", () => {
  for (const [line, lang] of [['const a = "x\\"y" + 12 // note', "ts"], ["echo 'hi' # c", "sh"], ["def f(x): return None", "py"], ["{ \"k\": [1, true] }", "json"], ["weird `stuff", "go"]]) {
    expect(tokens(line, lang).map((p) => p[0]).join("")).toBe(line);
  }
  const t = tokens('const a = "x" // n', "ts");
  expect(t.filter((p) => p[1]).map((p) => p[1])).toEqual(["kw", "str", "com"]);
  expect(tokens("plain words", "text")).toEqual([["plain words", ""]]);
  expect(family("src/app.tsx")).toBe("js");
  expect(isMermaid("Mermaid")).toBe(true);
});
