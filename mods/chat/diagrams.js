// The chat's ```mermaid blocks as pictures: SVG files that image() draws, made by mermaid-svg.js beside this file (its
// source is web/diagram, the installer puts it here). It runs on the Bun dictation and calls use, away from the window's
// thread, a batch at a time; the files are named after the source, the theme and mermaid's version, in data/chat-diagrams,
// and the program clears out old ones. One list for every chat of the window. A source it can't draw (an error in it, a
// kind that needs a browser, no Bun, no program: a checkout never built) has no picture, and its block stays code.

import { exec, appHome } from "herdr";
import * as fs from "fs/promises";
import { BUN_PATH } from "./dictate.js";

const DIR = "data/chat-diagrams";
const BATCH = 20;
const LONGEST = 20000; // web/diagram/draw.ts MOST_SOURCE

// look ("dark|#222328") → source → { rel, w, h }, or null when it can't be drawn. Missing: not asked yet.
const looks = new Map();
const queue = []; // { src, look }, the last ones asked first
const again = new Set(); // look and source of those with no answer once (the machine slept or was busy): one more try
let running = null;
const DRAW_LIMIT = 320000; // a whole batch: up to 15 s a diagram

const of = (look) => { if (!looks.has(look)) looks.set(look, new Map()); return looks.get(look); };
const waits = (src, look) => queue.some((q) => q.src === src && q.look === look);

// How pictures look on a surface of this colour: its theme and its background.
export function lookOf(surface) {
  const bg = /^#[0-9a-f]{6}/i.exec(surface ?? "")?.[0] ?? "#ffffff";
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(bg.slice(i, i + 2), 16));
  return `${0.299 * r + 0.587 * g + 0.114 * b < 128 ? "dark" : "light"}|${bg}`;
}

// A source's picture: { rel, w, h }; null when it has none; undefined while it isn't known (want() asks for it). While a
// changed theme's is drawn, the old theme's stays, so nothing jumps back to code.
export function pictureOf(src, look) {
  if (src.length > LONGEST || !src.trim()) return null;
  const got = of(look).get(src);
  if (got !== undefined) return got;
  for (const [, m] of looks) if (m.get(src)) return m.get(src);
  return undefined;
}

// Asks for these sources' pictures, the newest (last) first. True when some are on their way: then settle().
export function want(sources, look) {
  const have = of(look);
  for (const src of sources) {
    if (src.length <= LONGEST && src.trim() && !have.has(src) && !waits(src, look) && !running?.jobs.some((j) => j.src === src && j.look === look)) queue.push({ src, look });
  }
  return Boolean(queue.length || running);
}

// The next batch drawn; false when nothing is left to draw. Chats waiting at once share the run.
export async function settle() {
  // A run a closed chat began never ends: its pictures are asked for again once it is past its program's own limit.
  if (running && Math.abs(Date.now() - running.at) > DRAW_LIMIT + 10000) { queue.push(...running.jobs.toReversed()); running = null; }
  if (!running) {
    if (!queue.length) return false;
    const jobs = queue.splice(-BATCH).reverse();
    const mine = running = { jobs, at: Date.now() };
    mine.done = draw(jobs).catch(() => []).then((got) => {
      for (const [i, j] of jobs.entries()) {
        const key = `${j.look} ${j.src}`;
        if (got[i] === undefined && !again.has(key)) again.add(key);
        else of(j.look).set(j.src, got[i] ?? null);
      }
      if (running === mine) running = null;
    });
  }
  await running.done;
  return true;
}

// The files this window has shown: the program leaves them when it clears out old ones.
const shown = () => [...looks.values()].flatMap((m) => [...m.values()].filter(Boolean).map((p) => p.rel.slice(DIR.length + 1)));

async function draw(jobs) {
  const home = appHome(), dir = `${home}/${DIR}`;
  const ask = `${dir}/ask-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}.json`;
  await exec("mkdir", ["-p", dir]);
  await fs.writeFile(ask, JSON.stringify({ dir, jobs: jobs.map((j) => { const [theme, bg] = j.look.split("|"); return { src: j.src, dark: theme === "dark", bg }; }), shown: shown() }));
  const r = await exec("sh", ["-c", BUN_PATH + 'if [ -f "$1" ] && command -v bun >/dev/null; then exec bun "$1" "$2" 2>/dev/null; else rm -f "$2"; fi', "diagrams",
    `${home}/mods/chat/mermaid-svg.js`, ask], { timeout: DRAW_LIMIT });
  const out = [];
  for (const line of String(r?.stdout ?? "").split("\n")) {
    try {
      const a = JSON.parse(line);
      if (a.no && a.no !== "took too long") out[a.i] = null;
      else if (/^[0-9a-f]+\.svg$/.test(a.file) && a.w > 0 && a.h > 0) out[a.i] = { rel: `${DIR}/${a.file}`, w: a.w, h: a.h };
    } catch {}
  }
  return out;
}

// Its size in the chat: whole in a column this wide, a tall one a little smaller (a press opens it large).
const TALL = 520, LEAST = 0.6;
export function fitted(p, room) {
  const k = Math.min(1, Math.max(LEAST, TALL / p.h), Math.max(40, room) / p.w);
  return { w: Math.max(1, Math.round(p.w * k)), h: Math.max(1, Math.round(p.h * k)) };
}
