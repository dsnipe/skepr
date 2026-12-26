// One conversation open in several places at once: the agent's own chat tab, more tabs that show the same chat (props
// { terminal, copy: true }), a task's chat in its dialog. They all write one draft, and what waits to be sent (a held
// message, a model switch) goes exactly once.
//
// The copies in one window share this module's memory (a Talk per draft): what one writes, the others have before the next
// key. Another window shares only the files, so the draft is also kept in data/chat-drafts/<key>.json and read again when a
// chat comes on screen, and each held message is a file of its own, data/chat-held/<key>/<id>.json. Before one is sent it is
// taken: <id>.taken is made with writeTextFile(…, null), which makes a new file or refuses, so one taker wins.

import { appHome, readTextFile, writeTextFile } from "herdr";
import * as fs from "fs/promises";

// A message taken this long ago and still there: whoever took it went away in the middle of sending.
const LEFT = 5 * 60000;
export const EMPTY = { text: "", files: [], quote: null };
const parse = (s) => { try { return JSON.parse(s ?? "null"); } catch { return null; } };
const draftOf = (d) => ({ text: String(d?.text ?? ""), files: Array.isArray(d?.files) ? d.files : [], quote: d?.quote ?? null });
export const alike = (a, b) => a.text === b.text && (a.quote?.text ?? null) === (b.quote?.text ?? null)
  && a.files.length === b.files.length && a.files.every((f, i) => f.path === b.files[i].path);
const join = (a, b) => (a.trim() && b.trim() ? `${a}\n\n${b}` : a.trim() ? a : b);

// Two texts that both grew from `base`: every word of both stays.
export function mergeText(base, theirs, mine) {
  if (mine === base || mine === theirs) return theirs;
  if (theirs === base) return mine;
  if (base && mine.startsWith(base)) return theirs ? theirs + mine.slice(base.length) : mine.slice(base.length).trimStart();
  if (base && theirs.startsWith(base)) return mine ? mine + theirs.slice(base.length) : theirs.slice(base.length).trimStart();
  return join(theirs, mine);
}

export function mergeDraft(base, theirs, mine) {
  const has = (list, f) => list.some((x) => x.path === f.path);
  return {
    text: mergeText(base.text, theirs.text, mine.text),
    files: [...theirs.files.filter((f) => has(mine.files, f) || !has(base.files, f)), ...mine.files.filter((f) => !has(theirs.files, f) && !has(base.files, f))],
    quote: (mine.quote?.text ?? null) === (base.quote?.text ?? null) ? theirs.quote : mine.quote,
  };
}

export class Talk {
  constructor(key, home = appHome()) {
    this.key = key;
    this.file = `${home}/data/chat-drafts/${key}.json`;
    this.drafts = `${home}/data/chat-drafts`;
    this.dir = `${home}/data/chat-held/${key}`;
    this.copies = new Set(); // the chats that show it in this window
    this.now = EMPTY;        // the draft, as last written by any copy
    this.rev = 0;
    this.disk = EMPTY;       // the draft as this window last read or wrote it
    this.held = [];          // what waits to be sent, oldest first: a message, or { id, switch: { addr, pick } }
    this.typing = null;      // the terminal told that the box holds unsent words: { addr, at }
    this.work = Promise.resolve();
  }

  get messages() { return this.held.filter((m) => !m.switch); }
  get wait() { return this.held.find((m) => m.switch) ?? null; }

  // One file job at a time; a failed one never stops the next.
  job(fn) {
    const run = this.work.then(fn);
    this.work = run.catch(() => {});
    return run;
  }

  // ---- the draft ----

  // What a copy's box holds now. `had`: { rev, draft } the copy last took from here; behind, its words are joined to what
  // came since instead of replacing it. Returns the draft to show in that copy.
  put(mine, had) {
    const next = !had || had.rev === this.rev ? mine : mergeDraft(had.draft, this.now, mine);
    if (!alike(next, this.now)) { this.now = next; this.rev++; }
    return this.now;
  }

  // The file as another window left it, joined with what this one has not saved yet. Resolves true when the draft changed.
  read() { return this.job(() => this.readNow()); }
  async readNow() {
    const text = await readTextFile(this.file).catch(() => undefined);
    if (text === undefined) return false; // couldn't be read: nothing is known, so nothing changes
    const d = parse(text), theirs = draftOf(d), was = this.rev;
    this.text = text;
    this.old = d;
    if (!alike(theirs, this.disk)) this.put(mergeDraft(this.disk, theirs, this.now), null);
    this.disk = theirs;
    return this.rev !== was;
  }

  // Saved, over what another window wrote meanwhile only once that is joined in. Resolves true when that changed the draft.
  save() {
    return this.job(async () => {
      let changed = false;
      for (let i = 0; i < 4; i++) {
        changed = (await this.readNow()) || changed;
        const d = this.now;
        if (alike(d, this.disk)) break;
        if (this.text === null && i === 0) await fs.mkdir(this.drafts, { recursive: true }).catch(() => {});
        try { await writeTextFile(this.file, JSON.stringify({ ...d, ...this.kept() }), this.text ?? null); } catch { continue; }
        // an empty draft stays as a file: taking it away could take what another window writes there right then
        this.disk = d;
        break;
      }
      return changed;
    });
  }
  // An earlier version's held messages, until load() has moved them out.
  kept() { return { ...(this.old?.queue?.length ? { queue: this.old.queue } : {}), ...(this.old?.switchWait ? { switchWait: this.old.switchWait } : {}) }; }

  // The first copy here reads the files; the rest wait for the same read.
  load() {
    return (this.loaded ??= this.job(async () => {
      await this.readNow();
      const old = this.old;
      if (old?.queue?.length || old?.switchWait) {
        // Kept in the draft itself by an earlier version: moved out by whoever rewrites the draft first.
        const mine = await writeTextFile(this.file, JSON.stringify(this.disk), this.text).then(() => true, () => false);
        this.old = null;
        if (mine) {
          for (const m of old.queue ?? []) await this.write({ heldAt: Number(String(m.id).replace(/\D/g, "")) || Date.now(), ...m });
          if (old.switchWait) await this.write({ id: `s${Date.now()}`, heldAt: Date.now(), switch: old.switchWait });
        }
      } else this.old = null;
      await this.listNow();
    }));
  }

  // ---- what waits to be sent ----

  // The files of held messages: another window's too. One left half-sent goes back into the draft, since nobody can say
  // whether it went. Resolves true when something changed.
  list() { return this.job(() => this.listNow()); }
  async listNow() {
    const rev = this.rev;
    const names = await fs.readdir(this.dir).catch(() => []);
    const taken = new Set(names.filter((n) => n.endsWith(".taken")).map((n) => n.slice(0, -6)));
    const there = new Set(), was = this.held.map((m) => m.id).join();
    for (const n of names) {
      if (!n.endsWith(".json")) continue;
      const id = n.slice(0, -5);
      there.add(id);
      if (this.held.some((m) => m.id === id) || this.out?.has(id)) continue;
      const m = parse(await readTextFile(`${this.dir}/${n}`).catch(() => null));
      if (!m) continue;
      if (!taken.has(id)) { this.held.push(m); continue; }
      const at = parse(await readTextFile(`${this.dir}/${id}.taken`).catch(() => null))?.at;
      if (!Number.isFinite(at) || Math.abs(Date.now() - at) <= LEFT) continue;
      const mine = await fs.unlink(`${this.dir}/${n}`).then(() => true, () => false);
      await this.gone(id);
      if (mine && !m.switch && !m.raw) this.back(m);
    }
    // Sent or taken by another window since.
    this.held = this.held.filter((m) => m.unsaved || m.saving || (there.has(m.id) && !taken.has(m.id)))
      .sort((a, b) => (a.heldAt ?? 0) - (b.heldAt ?? 0));
    return this.rev !== rev || this.held.map((m) => m.id).join() !== was;
  }

  async write(m) {
    const { saving, unsaved, ...plain } = m;
    await fs.mkdir(this.dir, { recursive: true }).catch(() => {});
    // refused for a file already there: it is this very message
    return writeTextFile(`${this.dir}/${m.id}.json`, JSON.stringify(plain), null).then(() => true, async () => (await readTextFile(`${this.dir}/${m.id}.json`).catch(() => null)) !== null);
  }
  async gone(id) {
    // the message before its mark: a taker who finds no mark finds no message either
    await fs.unlink(`${this.dir}/${id}.json`).catch(() => {});
    await fs.unlink(`${this.dir}/${id}.taken`).catch(() => {});
  }

  hold(msg) {
    if (this.held.includes(msg)) return;
    msg.heldAt ??= Date.now();
    // taken before and not sent after all: only its mark goes
    if (this.out?.delete(msg.id)) {
      this.held.unshift(msg);
      msg.saving = this.job(() => fs.unlink(`${this.dir}/${msg.id}.taken`).catch(() => {})).finally(() => { msg.saving = null; });
      return;
    }
    this.held.push(msg);
    msg.saving = this.job(() => this.write(msg)).then((ok) => { msg.unsaved = !ok; }, () => { msg.unsaved = true; }).finally(() => { msg.saving = null; });
  }

  // Take it, then send it: true for one taker only. It leaves this window's list at once, so no other copy here tries.
  async take(msg) {
    if (!this.held.includes(msg)) return false;
    this.held = this.held.filter((m) => m !== msg);
    (this.out ??= new Set()).add(msg.id);
    await msg.saving;
    if (msg.unsaved) return true; // no file (a full disk): only this window knows it
    const mark = `${this.dir}/${msg.id}.taken`;
    const won = await writeTextFile(mark, JSON.stringify({ at: Date.now() }), null).then(() => true, () => false);
    // another window sent it already: its file went before its mark
    const there = (await readTextFile(`${this.dir}/${msg.id}.json`).catch(() => null)) !== null;
    if (won && there) return true;
    if (won) await fs.unlink(mark).catch(() => {});
    this.out.delete(msg.id);
    return false;
  }

  // Taken, and not known to be sent yet.
  isOut(msg) { return Boolean(this.out?.has(msg.id)); }

  // A message another mod asks every window to send: true for one of them. Its mark goes once nobody asks any more.
  async claim(id, later) {
    const mark = `${this.dir}/${id}.taken`;
    await fs.mkdir(this.dir, { recursive: true }).catch(() => {});
    const won = await writeTextFile(mark, JSON.stringify({ at: Date.now() }), null).then(() => true, () => false);
    if (won) later(() => fs.unlink(mark).catch(() => {}));
    // no file could be made at all: better sent than lost
    return won || (await readTextFile(mark).catch(() => null)) === null;
  }

  // Sent (or dropped by the person): nothing of it stays.
  sent(msg) {
    if (!this.out?.has(msg.id)) return this.work;
    return this.job(async () => { await this.gone(msg.id); this.out.delete(msg.id); });
  }

  // A message that didn't go, back in the draft, before what is written there now.
  back(msg) {
    const d = this.now, more = (msg.files ?? []).filter((f) => !d.files.some((x) => x.path === f.path));
    this.now = { text: join(msg.text ?? "", d.text), files: [...more, ...d.files], quote: d.quote ?? msg.quote ?? null };
    this.rev++;
  }

  // A model switch waits as a message does; a newer pick takes its place.
  async setSwitch(to) {
    const old = this.wait;
    if (to) this.hold({ id: `s${Date.now()}-${Math.random().toString(36).slice(2, 7)}`, switch: to });
    if (old && await this.take(old)) await this.sent(old);
  }
}

// The talks open in this window, by key. A talk lives while a copy shows it.
export class Talks {
  constructor() { this.all = new Map(); }

  join(key, chat) {
    let talk = this.all.get(key);
    if (!talk) this.all.set(key, (talk = new Talk(key)));
    talk.copies.add(chat);
    return talk;
  }

  leave(talk, chat) {
    talk.copies.delete(chat);
    if (!talk.copies.size && this.all.get(talk.key) === talk) this.all.delete(talk.key);
  }

  // Every chat open in this window.
  chats() { return [...this.all.values()].flatMap((t) => [...t.copies]); }
}

export const talks = new Talks();
