import { expect, test } from "bun:test";
import { documentFolder, namedPath, readLink } from "./file-links.js";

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
