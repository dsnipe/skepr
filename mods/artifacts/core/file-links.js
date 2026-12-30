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
