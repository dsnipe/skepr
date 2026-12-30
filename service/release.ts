// A new release is out (SF-305): asks bin/skepr now and then, and hands the window's and the web app's card what it
// wrote (core/release.js). This file decides nothing about versions: `skepr release` does, with the update's own steps.
import { existsSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { HOME, settingsFile, underTest } from "./paths.ts";
import * as R from "../core/release.js";
import type { ReleaseInfo, SettingRow } from "../web/shared/types.ts";

const { cardOf, keptOf, newerOf, RELEASE_FILE, UPDATE_FILE, SETTING, VERSION_TITLE, UPDATE, OUT } = R as any;
const readJson = (path: string) => { try { return JSON.parse(readFileSync(path, "utf8")); } catch { return null; } };
const stamp = (path: string) => { try { const s = statSync(path); return `${s.ino}:${s.size}:${s.mtimeMs}`; } catch { return "-"; } };
// minutes after a start before the first question, and each machine at a moment of its own; then an hourly look
// whether a day has passed (`skepr release check --if-due` holds that, and the switch)
export const FIRST_MIN_MS = 3 * 60_000, FIRST_SPREAD_MS = 27 * 60_000, AGAIN_MS = 3600_000;
export const firstDelay = (random = Math.random()) => FIRST_MIN_MS + Math.floor(random * FIRST_SPREAD_MS);

export class Releases {
  private files: { release: string; update: string };
  private seen = "";
  constructor(private cli: () => string, private version: string, home = HOME) {
    this.files = { release: join(home, RELEASE_FILE), update: join(home, UPDATE_FILE) };
  }

  /** `skepr release …`: null when it worked, else why not, in words. */
  async run(args: string[]): Promise<string | null> {
    try {
      const p = Bun.spawn([this.cli(), "release", ...args], { stdout: "pipe", stderr: "pipe", stdin: "ignore" });
      const err = await new Response(p.stderr).text();
      return (await p.exited) === 0 ? null : err.trim().split("\n").pop()?.replace(/^skepr: /, "") || "skepr didn't run";
    } catch (e) { return (e as Error).message; }
  }

  /** The first question after a delay, then an hourly one; changed: the files moved on, draw again. */
  start(changed: () => void, delay = firstDelay()) {
    const check = () => void this.run(["check", "--if-due"]).catch(() => {});
    if (!underTest() || process.env.SKEPR_RELEASE_CHECK === "1") {
      setTimeout(() => { check(); setInterval(check, AGAIN_MS).unref?.(); }, delay).unref?.();
    }
    const look = () => {
      // a running update also goes stale by itself (its job died): draw it again while it says running
      const now = stamp(this.files.release) + stamp(this.files.update) + (readJson(this.files.update)?.state === "running" ? Math.floor(Date.now() / 15_000) : "");
      if (now !== this.seen) { this.seen = now; changed(); }
    };
    look();
    setInterval(look, 2000).unref?.();
  }

  private read() {
    return { release: readJson(this.files.release), update: readJson(this.files.update), kept: keptOf(readJson(settingsFile())) };
  }

  /** What a page draws: the installed version and the card, if there is one. */
  info(others: boolean): ReleaseInfo {
    const { release, update, kept } = this.read();
    return { version: release?.current || this.version, card: cardOf({ release, update, ...kept, others }) };
  }

  /** Settings › General: the installed version (with Update when there is a newer one) and the switch. */
  rows(): SettingRow[] {
    const { release, update, kept } = this.read();
    const current = release?.current || this.version;
    const newer = kept.notify ? newerOf(release) : null;
    const running = (R as any).updateOf(update)?.state === "running";
    return [
      { label: VERSION_TITLE, key: newer && !running ? "updates.update" : "updates.version", value: current, fixed: true,
        ...(newer ? { hint: `${current}. ${OUT(newer.version)}.` } : {}), ...(newer && !running ? { button: UPDATE } : {}) },
      { label: SETTING.title, key: "updates.notify", value: kept.notify ? "on" : "off", options: ["on", "off"], hint: SETTING.about },
    ];
  }
}

export const releaseCli = (root: string) => () => [join(HOME, ".local", "bin", "skepr"), join(root, "bin", "skepr")].find(existsSync) ?? "skepr";
