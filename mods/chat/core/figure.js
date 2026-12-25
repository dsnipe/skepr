// A ```figure block: a text picture an agent draws with box glyphs, some of its words coloured as {accent:Lead}. Agents
// whose Claude Code runs the prismantis plugin (MIT, github.com/NahumLitvin/prismantis) are told to write them; its own
// parser (plugin/hooks/figure.tsx) sets the rules followed here:
//   {name:text} and {name}text{/name} colour text, name one of ROLES in lower case. Neither nests: the inner mark is
//   drawn, the outer one stays as written. An unknown name, an unclosed brace and any other brace are text.
//   A mark takes no columns, one with no words draws nothing, blank lines at both ends go.
// Unlike the plugin, nothing is refused for its width, an emoji or a tab: a wide figure scrolls. Only a block too big to
// be a picture stays code. Pure: the window's chat (mods/chat) and the web app's (web/plugins/chat) both draw from it.

export const ROLES = ["accent", "warn", "ok", "note", "dim", "strong"];
// Past these a block is a dump, not a picture: it stays code.
export const MOST_LINES = 200, MOST_LINE = 1000;

const MARK = new RegExp(`\\{(${ROLES.join("|")})(?::([^{}]*)\\}|\\}([^{}]*)\\{\\/\\1\\})`, "g");
// The two arrows that may draw as emoji, as the text glyphs beside them.
const TEXT_FORM = { "\u{25b6}": "\u{25ba}", "\u{25c0}": "\u{25c4}" };
const textForm = (s) => s.replace(/[\u{25b6}\u{25c0}]/gu, (g) => TEXT_FORM[g]);

/** How the chat draws a fenced block, by its info string: "figure" (exactly that word), "mermaid", or null (code). */
export function drawnAs(info) {
  const s = String(info ?? "").trim().toLowerCase();
  return s === "figure" ? "figure" : /^mermaid(?=\s|\{|$)/.test(s) ? "mermaid" : null;
}

/** One line's pieces: [{ text, role? }], its marks taken out. */
export function runs(line) {
  const out = [];
  let at = 0;
  for (const m of line.matchAll(MARK)) {
    if (m.index > at) out.push({ text: textForm(line.slice(at, m.index)) });
    const text = m[2] ?? m[3] ?? "";
    if (text) out.push({ text: textForm(text), role: m[1] });
    at = m.index + m[0].length;
  }
  if (at < line.length) out.push({ text: textForm(line.slice(at)) });
  return out;
}

const WIDE = [[0x1100, 0x115f], [0x2e80, 0xa4cf], [0xac00, 0xd7a3], [0xf900, 0xfaff], [0xfe30, 0xfe4f], [0xff00, 0xff60], [0xffe0, 0xffe6], [0x20000, 0x3fffd]];
const wideAt = (c) => WIDE.some(([a, b]) => c >= a && c <= b);
const EMOJI = /\p{Emoji_Presentation}/u;
// Joins the glyph before it: an accent, a variation mark, a joiner (and what a joiner joins), a skin tone.
const JOINS = /[\p{M}\p{Cf}\u{1f3fb}-\u{1f3ff}]/u;
// Drawn one column wide by every monospace font (letters, box lines, blocks): these run on as one text. Any other glyph
// may come from another font at another width, so it is held to its columns.
const sure = (c) => (c >= 0x20 && c <= 0x7e) || (c >= 0xa1 && c <= 0x17f && c !== 0xad) || (c >= 0x400 && c <= 0x45f) || (c >= 0x2500 && c <= 0x259f);

/** A text's glyphs with the columns each takes: [{ glyph, cols }] (CJK letters and emoji two). */
export function glyphs(text) {
  const out = [];
  let joined = false;
  for (const ch of text) {
    const last = out[out.length - 1];
    if (last && (joined || JOINS.test(ch))) {
      last.glyph += ch;
      if (ch === "\u{fe0f}") last.cols = 2;
      joined = ch === "\u{200d}";
      continue;
    }
    out.push({ glyph: ch, cols: JOINS.test(ch) ? 0 : wideAt(ch.codePointAt(0)) || EMOJI.test(ch) ? 2 : 1 });
  }
  return out;
}

export const columns = (text) => (/^[ -~]*$/.test(text) ? text.length : glyphs(text).reduce((n, g) => n + g.cols, 0));

// A line's pieces ready to draw: { text, role?, cols? }, cols on a glyph to hold to that many columns.
function pieces(line) {
  const out = [];
  let col = 0;
  for (const r of runs(line)) {
    let plain = "";
    const flush = () => { if (plain) out.push(r.role ? { text: plain, role: r.role } : { text: plain }); plain = ""; };
    if (/^[ -~]*$/.test(r.text)) { plain = r.text; col += r.text.length; flush(); continue; }
    for (const { glyph, cols } of glyphs(r.text)) {
      if (glyph === "\t") { const n = 8 - (col % 8); plain += " ".repeat(n); col += n; continue; }
      col += cols;
      if (glyph.length === 1 && sure(glyph.charCodeAt(0))) { plain += glyph; continue; }
      flush();
      if (cols) out.push(r.role ? { text: glyph, role: r.role, cols } : { text: glyph, cols });
    }
    flush();
  }
  return { pieces: out, cols: col };
}

const made = new Map();
/** The block drawn: { lines: [[piece]], cols (the widest line's), text (its words without marks) }, or null when it is
 *  blank or too big to be a picture. Kept by its source: a render asks for it again on every frame. */
export function figure(code) {
  if (made.has(code)) return made.get(code);
  const rows = String(code).replace(/\r/g, "").split("\n");
  while (rows.length && !rows[0].trim()) rows.shift();
  while (rows.length && !rows[rows.length - 1].trim()) rows.pop();
  let out = null;
  if (rows.length && rows.length <= MOST_LINES && rows.every((l) => l.length <= MOST_LINE)) {
    const lines = rows.map(pieces);
    out = { lines: lines.map((l) => l.pieces), cols: Math.max(...lines.map((l) => l.cols)), text: lines.map((l) => l.pieces.map((p) => p.text).join("")).join("\n") };
  }
  if (made.size >= 300) made.delete(made.keys().next().value);
  made.set(code, out);
  return out;
}

/** A message with its figures' marks taken out, for search: the words as they are read. */
export const readable = (text) => (/^```figure/im.test(text ?? "")
  ? text.replace(/^(```figure[ \t]*\n)([\s\S]*?)(\n```[ \t]*)$/gim, (_m, a, body, z) => a + (figure(body)?.text ?? body) + z)
  : text);
