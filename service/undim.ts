// A terminal's repaint (hc attach --observe: its screen with its colours) as plain lines without the dim text: what
// Claude Code shows greyed out in an empty prompt (a placeholder, a suggestion) isn't typed. As herdr-task reads it
// (mods/tasks/bin/herdr_task/news.py screen_rows). Box edges are kept, dim or not.
const PIECES = /\x1b(?:\[([0-9;:?<=>!]*)[ -/]*([@-~])|\][^\x07\x1b]*(?:\x07|\x1b\\)|P[^\x1b]*\x1b\\|[()*+][0-9A-Za-z]|.)|[\x00-\x08\x0b-\x0c\x0e-\x1f\x7f]|[\r\n]|[^\x1b\x00-\x1f\x7f]+/gs;

/** A terminal's repaint, as a watcher gets it (never types or resizes): until it is quiet, at most 3 s; "" when it
 *  can't be read. */
export async function repaint(addr: string, hc = process.env.SKEPR_HC || "hc"): Promise<string> {
  const env = { ...process.env };
  delete env.HC_TERMINAL_ID;
  const p = Bun.spawn([hc, "attach", "--observe", addr], { env, stdin: "ignore", stdout: "pipe", stderr: "ignore" });
  const reader = p.stdout.getReader(), text = new TextDecoder(), end = Date.now() + 3000;
  let out = "";
  while (Date.now() < end) {
    const got = await Promise.race([reader.read(), Bun.sleep(out ? 250 : end - Date.now()).then(() => null)]);
    if (!got || got.done) break;
    out += text.decode(got.value, { stream: true });
  }
  p.kill();
  return out;
}

export function undimmed(raw: string): string {
  let rows: { ch: string; dim: boolean; inv: boolean }[][] = [], row = 0, col = 0, dim = false, inv = false;
  for (const m of raw.matchAll(PIECES)) {
    const s = m[0], args = m[1] ?? "", op = m[2];
    if (s[0] === "\x1b") {
      if (op === "m") {
        const ps = (args || "0").replaceAll(":", ";").split(";");
        for (let i = 0; i < ps.length; i++) {
          const p = ps[i]!;
          if (p === "38" || p === "48" || p === "58") { i += ps[i + 1] === "5" ? 2 : 4; continue; } // a colour
          if (p === "2") dim = true;
          else if (p === "" || p === "0" || p === "22") dim = false;
          if (p === "7") inv = true;
          else if (p === "" || p === "0" || p === "27") inv = false;
        }
      } else if ((op === "H" || op === "f") && !args.startsWith("?")) {
        const [r, c] = args.split(";");
        row = Number(r || 1) - 1; col = Number(c || 1) - 1;
      } else if (op === "G") col = Number(args || 1) - 1;
      else if (op === "J" && (args === "2" || args === "3")) rows = [];
    } else if (s === "\r") col = 0;
    else if (s === "\n") { row++; col = 0; }
    else if (s >= " ") for (const ch of s) (rows[row] ??= [])[col++] = { ch, dim, inv };
  }
  return Array.from(rows, (line = []) => {
    const cells = Array.from(line, (c) => c ?? { ch: " ", dim: false, inv: false });
    // An empty prompt's placeholder has the cursor on its first letter, which so isn't dim ("Send a message to try
    // again" read as a typed "S"): that letter goes too.
    const [first, ...rest] = cells.filter((c) => c.ch.trim() && c.ch !== "❯" && c.ch !== "›");
    if (first?.inv && rest.length && rest.every((c) => c.dim)) first.dim = true;
    const edge = cells.find((c) => c.ch !== " ")?.ch === "─";
    return cells.map((c) => (c.dim && !edge ? " " : c.ch)).join("").trimEnd();
  }).join("\n");
}
