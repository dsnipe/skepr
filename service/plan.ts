// The Plan screen's data (web/plugins/plan): what `herdr-task planner view` says, read as the window's Plan reads it
// (mods/plan): here, and when that answer says the link runs on another machine, again from there, keeping it as "via".
// With it, what a Start of each To do would wait for (`list --all --json`'s start_waits, from each machine that has one).
// Read only while some page has the screen open: then every 60 s and when the task lists change; dropped once nobody
// watches. No network of its own (the view is the link's own state) and no secret: the view carries the planner's address.
import { settle } from "../core/pending.js";

/** issue: its key in the planner ("MKT-4"); goal and the rest: a finished task's, for its goal's progress */
export type PlanDone = { machine: string | null; folder: string; ref: string; issue?: string; goal?: string; space?: string; linked?: boolean; title?: string };
type Run = (args: string[]) => Promise<{ code: number; stdout: string; stderr: string }>;
export type PlanPage = { send(text: string): unknown; readyState?: number };

export class PlanFeed {
  private pages = new Set<PlanPage>();
  private timer: ReturnType<typeof setInterval> | null = null;
  private soon: ReturnType<typeof setTimeout> | null = null;
  private reading = false;
  private again = false;
  private waiting = false;
  private waitAgain = false;
  private view: any = null;
  private waits: Record<string, string | null> = {}; // "<machine>:<folder>#<id>" -> start_waits
  private via: string | null = null;
  private error: string | null = null;
  private text: string | null = null; // the event as last sent

  /** done: the finished tasks linked to the plan (the snapshot drops old ones, and they say which blockers are done);
   *  todo: the machines (null: this one) with a To do, asked what a Start would wait for */
  constructor(private run: Run, private done: () => PlanDone[], private every = 60_000, private todo: () => (string | null)[] = () => []) {}

  private goalsTimer: ReturnType<typeof setInterval> | null = null;
  private goalsReading = false;
  private goalsText = "";
  /** the planner view behind the Tasks panel's goals (snapshot planGoals); null while not kept */
  kept: { view: any; via: string | null } | null = null;

  /** Keeps the planner's goals for the Tasks panel while goals show (SF-62): one `planner view` a minute, no waits.
   *  onChange: what was read is new (the snapshot is built again). */
  keepGoals(on: boolean, onChange: () => void) {
    if (!on) {
      if (this.goalsTimer) clearInterval(this.goalsTimer);
      this.goalsTimer = this.kept = null;
      this.goalsText = "";
      return;
    }
    if (this.goalsTimer) return;
    const read = async () => {
      if (this.goalsReading) return;
      this.goalsReading = true;
      try {
        let view = await this.cli(null), via: string | null = null;
        if (view.configured && !view.runs_here && view.machine && view.machine !== "local") {
          via = view.machine;
          view = await this.cli(via);
        }
        const text = JSON.stringify([view.goals, view.projects, view.here, via]);
        if (!this.goalsTimer || text === this.goalsText) return;
        this.goalsText = text;
        this.kept = { view: { configured: view.configured, goals: view.goals ?? [], projects: view.projects ?? [], here: view.here }, via };
        onChange();
      } catch { /* the last goals stay */ } finally {
        this.goalsReading = false;
      }
    };
    this.goalsTimer = setInterval(() => void read(), this.every);
    void read();
  }

  /** A page has the screen open, or no longer. */
  watch(page: PlanPage, on: boolean) {
    if (!on) {
      if (this.pages.delete(page) && !this.pages.size) this.stop();
      return;
    }
    if (this.pages.has(page)) return;
    this.pages.add(page);
    if (this.text) page.send(this.text);
    this.timer ??= setInterval(() => void this.read(), this.every);
    void this.read();
  }

  /** The task lists changed: read again shortly, while watched. */
  changed() {
    if (!this.pages.size) return;
    this.soon ??= setTimeout(() => { this.soon = null; void this.read(); }, 200);
  }

  private stop() {
    if (this.timer) clearInterval(this.timer);
    if (this.soon) clearTimeout(this.soon);
    this.timer = this.soon = null;
    this.view = this.via = this.error = this.text = null;
    this.waits = {};
  }

  private async cli(machine: string | null, args = ["planner", "view"]) {
    const r: any = await settle(this.run, await this.run([...(machine ? ["--on", machine] : []), ...args, "--json"]));
    let out: any = null;
    try { out = JSON.parse(r.stdout || "null"); } catch {}
    if (r.code !== 0 || !out || out.error) throw new Error(out?.error || r.stderr.trim().split("\n").pop() || "herdr-task failed");
    return out;
  }

  // What a Start would wait for, on each machine with a To do. A machine that can't say leaves its rows to their --after.
  private async readWaits() {
    if (this.waiting) { this.waitAgain = true; return; }
    this.waiting = true;
    try {
      do {
        this.waitAgain = false;
        const all = await Promise.all(this.todo().map(async (machine) => {
          const out: [string, string | null][] = [];
          try {
            for (const g of await this.cli(machine, ["list", "--all"])) for (const t of g.tasks ?? []) {
              if ("start_waits" in t) out.push([`${machine ?? ""}:${g.folder}#${t.id}`, t.start_waits]);
            }
          } catch { /* an older or unreachable herdr-task */ }
          return out;
        }));
        if (!this.pages.size) return;
        this.waits = Object.fromEntries(all.flat());
        this.send();
      } while (this.waitAgain);
    } finally {
      this.waiting = false;
    }
  }

  private async read() {
    if (this.reading) { this.again = true; return; }
    this.reading = true;
    try {
      do {
        this.again = false;
        try {
          let view = await this.cli(null), via: string | null = null;
          if (view.configured && !view.runs_here && view.machine && view.machine !== "local") {
            via = view.machine;
            view = await this.cli(via);
          }
          [this.view, this.via, this.error] = [view, via, null];
        } catch (e) {
          // the last view stays, with the words of what went wrong
          this.error = (e as Error).message;
        }
        this.send();
        // on its own: another machine's list may be slow, and must not hold back the next view
        void this.readWaits();
      } while (this.again && this.pages.size);
    } finally {
      this.reading = false;
    }
  }

  private send() {
    if (!this.pages.size) return this.stop(); // closed while it was read
    const text = JSON.stringify({ type: "plan", view: this.view, via: this.via, error: this.error, done: this.done(), waits: this.waits });
    if (text === this.text) return;
    this.text = text;
    for (const p of this.pages) p.send(text);
  }
}
