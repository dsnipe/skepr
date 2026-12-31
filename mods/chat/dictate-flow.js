// What the mic does before and after a recording (docs/dictation.md): which one writes it down, the card that asks
// before anything is downloaded, the download, and Try again on a recording this computer couldn't write down.
// The recording itself is dictate.js, the card's drawing dictate-card.js.
//   flow = new DictationFlow(view)   view: { dict, record(cx, langs), insert(text, cx), openSettings() }
//   await flow.mic(cx)               the mic button with nothing recording
//   flow.stopped(cx)                 after a Done: a failed recording's card
//   flow.draw(t)                     the card, or null

import { readChoice, saveSettings, status, startDownload, progress, hasElevenKey, installed } from "./dictation-window.js";
import { dictationCard } from "./dictate-card.js";

export const POLL = 700;

export class DictationFlow {
  constructor(view) {
    this.view = view;
    this.card = null;
    this.said = "";
    this.busy = false;
    this.ready = new Map(); // language lists whose files are here, with the folder's record: the next press records at once
    this.loading = null;    // the download under way: its token
  }

  forget() { this.card = null; this.said = ""; }

  // The card of a recording still kept, else none: only Discard (or a new recording) drops it.
  keptCard() {
    const k = this.view.dict.kept;
    return k ? { kind: k.kind, why: k.why, detail: k.detail } : null;
  }

  // Looked at ahead of the first press, so it starts recording at once (nothing on a key or another system).
  async warm() {
    const c = await readChoice();
    if (c.engine === "local" && c.langs.length) await this.lookup(c.langs);
    else if (!c.picked) await hasElevenKey();
  }

  async lookup(langs) {
    const st = await status(langs);
    const key = langs.join(",");
    const record = st.kind === "ready" ? await installed(st.folder) : null;
    if (record) this.ready.set(key, { folder: st.folder, record }); else this.ready.delete(key);
    return st;
  }

  // The card asking to download these, or saying none can be; false when everything is here.
  async offer(langs, cx) {
    if (!langs.length) {
      // can anything be downloaded at all? Asked about one language before asking which ones
      const any = await status(["en"]);
      this.card = any.kind === "unavailable" ? { kind: "unavailable" } : { kind: "ask", langs, bytes: 0, busy: false };
      return true;
    }
    // still there only while the record is as it was: Remove in Settings takes it away
    const was = this.ready.get(langs.join(","));
    if (was && (await installed(was.folder)) === was.record) return false;
    const st = await this.lookup(langs);
    if (st.kind === "ready") return false;
    this.card = st.kind === "unavailable" ? { kind: "unavailable" } : { kind: "ask", langs, bytes: st.download, busy: false, folder: st.folder };
    return true;
  }

  async mic(cx) {
    if (this.busy || this.card?.kind === "loading") return;
    this.busy = true;
    this.said = "";
    try {
      const c = await readChoice();
      if (c.engine !== "local") { this.card = null; await this.view.record(cx, null); return; }
      if (await this.offer(c.langs, cx)) return;
      this.card = null;
      await this.view.record(cx, c.langs);
    } catch (e) {
      this.card = { kind: "failed", why: String(e?.message ?? e), langs: [] };
    } finally {
      this.busy = false;
      cx.notify();
    }
  }

  // After Done: a recording this computer couldn't write down gets its card.
  stopped(cx) {
    this.card = this.keptCard();
    if (this.card) this.ready.clear();
    cx.notify();
  }

  draw(t) {
    return this.card ? dictationCard(t, this.card, (name, value, cx) => this.press(name, value, cx)) : null;
  }

  press(name, value, cx) {
    if (name === "lang") return this.pick(value, cx);
    if (name === "settings") { this.view.openSettings(); return; }
    if (name === "hide") { this.card = null; return; }
    if (name === "later" || name === "close") { this.card = this.keptCard(); return; }
    if (name === "discard") { this.card = null; this.view.dict.discard(); return; }
    // Repair fixes the files only: it isn't the yes that picks this computer
    if (name === "download" || name === "repair") return cx.spawn(async (cx) => this.download(cx, name === "download"));
    if (name === "retry") return cx.spawn(async (cx) => this.retry(cx));
  }

  pick(code, cx) {
    const card = this.card;
    card.langs = card.langs.includes(code) ? card.langs.filter((c) => c !== code) : [...card.langs, code];
    if (!card.langs.length) { card.bytes = 0; card.busy = false; return; }
    card.busy = true;
    const asked = (card.asked = (card.asked ?? 0) + 1);
    cx.spawn(async (cx) => {
      let st = null;
      try { st = await this.lookup(card.langs); } catch {}
      if (this.card !== card || card.asked !== asked) return;
      card.busy = false;
      if (st?.kind === "unavailable") this.card = { kind: "unavailable" };
      else card.bytes = st?.download ?? 0;
      cx.notify();
    });
  }

  // The person's yes: the languages are kept, then the download runs on its own and is watched here.
  async download(cx, yes = true) {
    const from = this.card;
    let langs = from?.langs?.length ? from.langs : null;
    const token = (this.loading = {});
    try {
      const c = await readChoice();
      langs ??= c.langs;
      if (!langs.length) { this.card = { kind: "ask", langs, bytes: 0, busy: false }; cx.notify(); return; }
      // the yes is to this computer: a key added later doesn't send the recordings elsewhere
      await saveSettings(yes ? { engine: "local", langs } : { langs });
      const st = await this.lookup(langs);
      if (st.kind === "unavailable") { this.card = { kind: "unavailable" }; cx.notify(); return; }
      this.card = { kind: "loading", pc: 0, bytes: st.download, langs };
      cx.notify();
      const since = Date.now();
      await startDownload(langs);
      while (this.loading === token) {
        await cx.sleep(POLL);
        const p = await progress(st.folder, since);
        if (this.loading !== token) return;
        if (p.state === "failed") throw new Error(p.why);
        if (p.state === "done") break;
        if (this.card?.kind === "loading") this.card.pc = p.pc;
        cx.notify();
      }
      if ((await this.lookup(langs)).kind !== "ready") throw new Error("some files are still missing");
      // a kept recording comes first: it can be tried again now
      this.card = this.keptCard();
      this.said = this.card ? "" : "Dictation is ready. Press the mic.";
    } catch (e) {
      if (this.loading === token) this.card = { kind: "failed", why: String(e?.message ?? e).replace(/\.$/, ""), langs };
    }
    cx.notify();
  }

  async retry(cx) {
    if (this.busy) return;
    this.busy = true;
    try {
      const c = await readChoice();
      // Always on this computer, whatever is picked by now: a recording made for it is never sent out. The languages
      // may have been changed since: fetch what they need first.
      if (await this.offer(c.langs, cx)) return;
      this.card = null;
      cx.notify();
      const text = await this.view.dict.retry(c.langs);
      if (text) this.view.insert(text, cx);
      this.stopped(cx);
    } catch (e) {
      this.card = { kind: "failed", why: String(e?.message ?? e), langs: [] };
    } finally {
      this.busy = false;
      cx.notify();
    }
  }
}
