import { expect, test } from "bun:test";
import { documentFolder, fileTargets, hasFileLinks, namedPath, readLink } from "./file-links.js";

test("file destinations decode once and drop editor line references", () => {
  for (const [url, path] of [
    ["/repo/site/index.html", "/repo/site/index.html"],
    ["~/notes.md", "~/notes.md"],
    ["docs/file.md", "docs/file.md"],
    ["./docs/file.md:12:3", "./docs/file.md"],
    ["README.md:12", "README.md"],
    ["docs/develop.md#changelog", "docs/develop.md"],
    ["path:12", "path"],
    ["/repo/a.py:12-20", "/repo/a.py"],
    ["a.py:12-20", "a.py"],
    ["file:///repo/a%20b.pdf#L12-L14", "/repo/a b.pdf"],
    ["file://localhost/repo/a%20b.pdf", "/repo/a b.pdf"],
    ["/repo/a b.pdf", "/repo/a b.pdf"],
    ["/repo/a%2520b.png", "/repo/a%20b.png"],
    ["/repo/a%23L12.md", "/repo/a#L12.md"],
    ["/repo/a%3A12", "/repo/a:12"],
  ]) expect(readLink(url)).toEqual({ kind: "file", path });
});

test("only HTTP(S) destinations can open as URLs", () => {
  for (const url of ["https://example.com/a#L12", "http://localhost:3000/", "HTTPS://example.org"]) {
    expect(readLink(url)).toEqual({ kind: "web", url });
  }
  for (const url of ["javascript:alert(1)", "data:text/html,x", "mailto:a@example.com", "ssh://host/x", "file://other/repo/a", "//host/share", "#top", "/repo/a%00b", "file:///repo/%ZZ", "~other/a", ""]) {
    expect(readLink(url)).toBeNull();
  }
});

test("a remote path keeps its own home, and a relative path names its session folder", () => {
  expect(namedPath("~/report.pdf", "/repo")).toBe("~/report.pdf");
  expect(namedPath("/tmp/report.pdf", "/repo")).toBe("/tmp/report.pdf");
  expect(namedPath("./docs/report.md", "/repo/")).toBe("/repo/docs/report.md");
  expect(namedPath("docs/report.md", undefined)).toBe("docs/report.md");
});

test("a document's links resolve beside the document", () => {
  expect(documentFolder("/worktree", "docs/overview.md")).toBe("/worktree/docs");
  expect(documentFolder("/worktree", "README.md")).toBe("/worktree");
  expect(documentFolder(undefined, "docs/overview.md")).toBeUndefined();
});

test("words with none of a destination's marks are answered at once, without reading them", () => {
  const split = String.prototype.split;
  String.prototype.split = () => { throw new Error("read"); };
  try { expect(hasFileLinks("Plain words with [a note] and `code`.")).toBe(false); }
  finally { String.prototype.split = split; }
  for (const link of ["<FILE:///repo/a.md>", "<a HREF='a.md'>a</a>", "[a][b]\n\n[b]: a.md"]) expect(hasFileLinks(link)).toBe(true);
});

test("a note or a footnote that starts like a definition is no link", () => {
  for (const text of ["[Note]: this is fine", "[^1]: README.md", "[^1]: See the README"]) expect([...fileTargets(text)]).toEqual([]);
  expect([...fileTargets('[a]: a.md "Title"\n  [b]: <my b.md>  ')]).toEqual(["a.md", "my b.md"]);
});

test("each file is listed once, without its line, and HTML links only where HTML is drawn", () => {
  const words = "[a](a.md:3) [again](a.md) [b](<my b.md>) [site](https://example.com) <a href='c.md'>c</a>";
  expect([...fileTargets(words)]).toEqual(["a.md", "my b.md", "c.md"]);
  expect([...fileTargets(words, false)]).toEqual(["a.md", "my b.md"]);
});

test("the file-links dialog is offered for file destinations, including references and autolinks", () => {
  for (const text of [
    "[Report](docs/report.md)", "[`source.ts`](src/source.ts:12:3)", "[Report](<docs/my report.md> \"Title\")",
    "[Report](docs/report(2).pdf)", "[Report][r]\n\n[r]: docs/report.md", "<file:///repo/report.md>",
    '<a href="report.md">Report</a>', "[Report](file://localhost/repo/report.md)",
    "[Site](https://example.com) and [Report](report.md)", "[![Badge](badge.png)](report.md)",
  ]) expect(hasFileLinks(text)).toBe(true);
  for (const text of [
    "The report is ready", "[Site](https://example.com)", "[Site][s]\n\n[s]: https://example.com",
    "[Task](task:SHOP-1)", "[Anchor](#heading)", "[Bad](javascript:alert(1))",
    "![Shot](/tmp/shot.png)", "![Shot](<my shots/a(1).png> \"Title\")",
    "`[Report](report.md)`", "```md\n[Report](report.md)\n```", "~~~md\n[Report](report.md)\n~~~",
  ]) expect(hasFileLinks(text)).toBe(false);
});
