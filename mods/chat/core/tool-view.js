// What a tool row shows once it is opened: an edit's diff, a command's output in a box, and code in a few colours.
// Plain functions, no imports: the window (mods/chat) and the web app's service share them.
// Shared core: the source is core/tool-view.js.

// A diff row is one string: its first character says what it is ("+" added, "-" removed, " " kept, "@" a new place).
export const DIFF_ROWS = 40;     // rows kept per edit (the rest is counted in "more")
export const DIFF_WIDTH = 200;   // characters kept per row
const cut = (s) => (s.length > DIFF_WIDTH ? s.slice(0, DIFF_WIDTH - 1) + "…" : s);

// The rows of one change from old text to new: what both share at the start and end drops (one kept row each side),
// what is left shows as removed, then added.
export function changeRows(oldText, newText) {
  const a = String(oldText ?? "").split("\n"), b = String(newText ?? "").split("\n");
  let s = 0;
  while (s < a.length && s < b.length && a[s] === b[s]) s++;
  let e = 0;
  while (e < a.length - s && e < b.length - s && a[a.length - 1 - e] === b[b.length - 1 - e]) e++;
  const rows = [];
  if (s === a.length && s === b.length) return rows;
  if (s > 0) rows.push(" " + a[s - 1]);
  for (const l of a.slice(s, a.length - e)) rows.push("-" + l);
  for (const l of b.slice(s, b.length - e)) rows.push("+" + l);
  if (e > 0) rows.push(" " + a[a.length - e]);
  return rows;
}

// A Claude Code edit tool's diff from its input, else null: { rows: string[], more: number } (more: rows left out).
export function editDiff(name, input) {
  const i = input && typeof input === "object" ? input : {};
  let rows = [];
  if (name === "Edit") rows = changeRows(i.old_string, i.new_string);
  else if (name === "MultiEdit" && Array.isArray(i.edits)) {
    i.edits.forEach((x, n) => { if (n) rows.push("@"); rows.push(...changeRows(x?.old_string, x?.new_string)); });
  } else if (name === "Write" && typeof i.content === "string") rows = i.content.split("\n").map((l) => "+" + l);
  else return null;
  return limit(rows);
}

// A Codex apply_patch's diff: the "+" and "-" rows of its patch text, each file's name as "@".
export function patchDiff(text) {
  const rows = [];
  for (const l of String(text ?? "").split("\n")) {
    if (/^\*\*\* (Update|Add|Delete) File: /.test(l)) rows.push("@" + l.replace(/^\*\*\* \w+ File: /, ""));
    else if (/^\*\*\*/.test(l) || l === "") continue;
    else if (l[0] === "+" || l[0] === "-") rows.push(l);
    else if (l.startsWith("@@")) rows.push("@");
    else if (l[0] === " ") rows.push(l);
  }
  return rows.length ? limit(rows) : null;
}

function limit(rows) {
  if (!rows.length) return null;
  return { rows: rows.slice(0, DIFF_ROWS).map(cut), more: Math.max(0, rows.length - DIFF_ROWS) };
}

// How many rows of an output show before "Show all".
export const OUT_SHOWN = 10;

// A command's output as the box shows it: its first rows, and how many wait behind "Show all".
// (an output cut where it was read ends with its own "… N more lines" row: those lines count as waiting too)
export function outputBox(text, shown = OUT_SHOWN) {
  const rows = String(text ?? "").split("\n");
  if (rows.length <= shown + 2) return { rows, rest: [], more: 0 };
  const cut = /^… (\d+) more lines$/.exec(rows[rows.length - 1]);
  return { rows: rows.slice(0, shown), rest: rows.slice(shown), more: rows.length - shown - (cut ? 1 - Number(cut[1]) : 0) };
}

// ---- a few colours for code (the window has no highlight.js): comments, strings, numbers and keywords ----
const WORDS = {
  js: "const let var function return if else for while do switch case break continue new class extends import export from default async await try catch finally throw typeof instanceof in of this null undefined true false void yield static get set interface type enum implements public private readonly as",
  py: "def class return if elif else for while in not and or is import from as with try except finally raise pass break continue lambda yield None True False async await global nonlocal assert del self",
  sh: "if then else elif fi for while do done case esac in function return export local set unset source echo exit cd test",
  rs: "fn let mut pub struct enum impl trait use mod match if else for while loop return self Self crate const static ref move async await dyn where true false as in unsafe type",
  go: "func var const type struct interface package import return if else for range switch case default go defer chan map select break continue nil true false",
  c: "int char void long short unsigned signed float double struct union enum typedef static const extern return if else for while do switch case break continue sizeof NULL true false class public private namespace template using new delete auto bool",
  json: "true false null",
  css: "important",
  sql: "select from where and or not insert into values update set delete create table drop alter join left right inner outer on group by order limit having as null is in like distinct union",
};
const KEYWORDS = Object.fromEntries(Object.entries(WORDS).map(([k, v]) => [k, new Set(v.split(" "))]));
const FAMILY = {
  js: "js", jsx: "js", ts: "js", tsx: "js", mjs: "js", cjs: "js", javascript: "js", typescript: "js",
  py: "py", python: "py", rb: "py", ruby: "py",
  sh: "sh", bash: "sh", zsh: "sh", shell: "sh", yml: "sh", yaml: "sh", toml: "sh", ini: "sh", dockerfile: "sh", makefile: "sh",
  rs: "rs", rust: "rs", go: "go", golang: "go",
  c: "c", h: "c", cpp: "c", hpp: "c", cc: "c", java: "c", kt: "c", kotlin: "c", cs: "c", csharp: "c", swift: "c", php: "c",
  json: "json", jsonc: "json", css: "css", scss: "css", sql: "sql",
};

// The family of highlighting for a language name or a file's extension, else null (drawn plain).
export function family(lang) {
  const l = String(lang ?? "").toLowerCase().replace(/^.*\./, "").replace(/[^a-z+#]/g, "");
  return FAMILY[l] ?? null;
}

// One line as [text, kind] pieces (kind: "com" | "str" | "num" | "kw" | ""), whose texts join back to the line.
// Each line stands alone: a comment or string running over lines is only coloured where it starts.
export function tokens(line, lang) {
  const fam = family(lang);
  if (!fam || line.length > 600) return [[line, ""]];
  const kw = KEYWORDS[fam];
  const hash = fam === "py" || fam === "sh";
  const out = [];
  let plain = "";
  const flush = () => { if (plain) { out.push([plain, ""]); plain = ""; } };
  const push = (text, kind) => { flush(); out.push([text, kind]); };
  let i = 0;
  while (i < line.length) {
    const c = line[i];
    if ((hash && c === "#") || (!hash && fam !== "json" && fam !== "css" && line.startsWith("//", i)) || (fam === "sql" && line.startsWith("--", i)) || (fam === "css" && line.startsWith("/*", i))) {
      push(line.slice(i), "com");
      break;
    }
    if (c === '"' || c === "'" || (c === "`" && fam !== "sh")) {
      let j = i + 1;
      while (j < line.length && line[j] !== c) j += line[j] === "\\" ? 2 : 1;
      push(line.slice(i, Math.min(j + 1, line.length)), "str");
      i = j + 1;
      continue;
    }
    if (/[0-9]/.test(c) && !/[\w$]/.test(line[i - 1] ?? "")) {
      let j = i + 1;
      while (j < line.length && /[0-9a-fA-FxX._]/.test(line[j])) j++;
      push(line.slice(i, j), "num");
      i = j;
      continue;
    }
    if (/[A-Za-z_$]/.test(c)) {
      let j = i + 1;
      while (j < line.length && /[\w$]/.test(line[j])) j++;
      const w = line.slice(i, j);
      if (kw.has(fam === "sql" ? w.toLowerCase() : w)) push(w, "kw"); else plain += w;
      i = j;
      continue;
    }
    plain += c;
    i++;
  }
  flush();
  return out.length ? out : [["", ""]];
}

// The language a fenced block names, "mermaid" apart.
export const isMermaid = (lang) => String(lang ?? "").trim().toLowerCase() === "mermaid";
