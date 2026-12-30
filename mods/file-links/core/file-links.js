// A Markdown destination from an agent. The browser and the window agree on what is a file.
// A line/column refers to the file, never to a program to run. Web URLs keep their fragments.
/** @returns {{kind: "web", url: string} | {kind: "file", path: string} | null} */
export function readLink(value) {
  let path = String(value ?? "").trim();
  if (!path || /[\x00-\x1f\x7f]/.test(path)) return null;
  if (/^https?:\/\/[^\s]+$/i.test(path)) return { kind: "web", url: path };
  if (path.startsWith("#") || path.startsWith("//")) return null;
  const file = /^file:\/\/(?:localhost)?(\/[^\n]*)$/i.exec(path);
  if (file) path = file[1];
  // Strip editor line references before decoding, so an escaped # or : can be part of a name.
  path = path.replace(/#.*$/, "").replace(/:\d+(?:-\d+|:\d+)?$/, "");
  if (/^[a-z][a-z\d+.-]*:/i.test(path)) return null;
  try { path = decodeURIComponent(path); } catch { if (file) return null; }
  if (!path || /[\x00-\x1f\x7f]/.test(path) || path.startsWith("//")) return null;
  if (path.startsWith("~") && !path.startsWith("~/")) return null;
  return { kind: "file", path };
}

// A path as the other machine's user would read it. Its home is unknown here.
/** @param {string} path @param {string | null | undefined} folder */
export function namedPath(path, folder) {
  if (path.startsWith("/") || path.startsWith("~/") || !folder) return path;
  return `${folder.replace(/\/$/, "")}/${path.replace(/^\.\//, "")}`;
}

// A shipped Markdown document resolves its own relative references from its directory.
/** @param {string | null | undefined} folder @param {string} doc */
export function documentFolder(folder, doc) {
  const at = doc.lastIndexOf("/");
  return folder ? (at < 0 ? folder : namedPath(doc.slice(0, at), folder)) : undefined;
}

// What the person typed, as markdown that shows it as typed (#591): a "<" or an "&" they wrote is a character, not
// HTML or an entity ("B1 = <yours>" kept its "<yours>"). Code, fenced or inline, is left as it is.
export function literal(text) {
  return String(text ?? "").split(/(```[\s\S]*?(?:```|$)|`[^`\n]*`|\]\(<[^>\n]+>\))/)
    .map((part, i) => (i % 2 ? part : part.replace(/</g, "\\<").replace(/&(?=#?\w+;)/g, "\\&"))).join("");
}

// Only a hint for offering the chat's "File links…" line. Ignore examples in code.
export function hasFileLinks(text) {
  return !fileTargets(text).next().done;
}

// The files words link to, each once, without their line references: one is opened at a press with no list.
// `rawHtml` false: words shown as typed, where an <a href> is not a link.
/** @param {string | null | undefined} text */
export function* fileTargets(text, rawHtml = true) {
  // Most words link to nothing, and this tells so at once: every destination below has one of these.
  if (!/\]\(|\]:|file:|href/i.test(text ?? "")) return;
  const seen = new Set();
  for (const url of destinations(String(text), rawHtml)) {
    const link = readLink(url);
    if (link?.kind !== "file" || seen.has(link.path)) continue;
    seen.add(link.path);
    yield link.path;
  }
}

function* destinations(text, rawHtml) {
  const chunks = text.split(/(^ {0,3}(?:```|~~~)[^\n]*\n[\s\S]*?(?:\n {0,3}(?:```|~~~)[^\n]*(?:\n|$)|$))/m);
  for (let i = 0; i < chunks.length; i += 2) {
    const words = chunks[i].split(/(`+[^`]*`+)/);
    for (let j = 0; j < words.length; j += 2) {
      // A picture isn't a link to press; a link around one still is.
      const part = words[j].replace(/!\[[^\]\n]*\]\((?:<[^>\n]*>|[^()\n]|\([^()\n]*\))*\)/g, "");
      // Inline destinations and reference definitions, including angle-bracket
      // paths with spaces and destinations with balanced parentheses.
      const links = /\]\(\s*(<[^>\n]+>|[^\s()]+(?:\([^\s()]*\)[^\s()]*)*)/g;
      // A definition is a label, a destination and at most a title: "[Note]: this is fine" and a footnote aren't one.
      const defined = /^\s*\[(?!\^)[^\]\n]+\]:\s*(<[^>\n]+>|[^\s]+)[ \t]*(?=$|["'(])/gm;
      for (const re of [links, defined]) for (const [, target] of part.matchAll(re)) yield target.replace(/^<(.*)>$/, "$1");
      for (const [, url] of part.matchAll(/<(file:\/\/[^>\n]+)>/gi)) yield url;
      if (rawHtml) for (const [, target] of part.matchAll(/<a\b[^>]*\bhref\s*=\s*["']([^"'>]+)["']/gi)) yield target;
    }
  }
}
