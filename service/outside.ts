// What came in from another device and stays open (sockets, the glance stream): closed once the way it came in is no
// longer open, and nothing it sends after that is acted on (service/main.ts).
import { parseRemote } from "./access.ts";
import type { Way } from "./auth.ts";

/** way: how it came in; setting: the remote access file's text then */
export type Came = { way: Way; setting: string | null };
type Closer = { close(code?: number, why?: string): void };

/** Tailscale: while that is still the way set. Cloudflare: while the setting is exactly what let it in. */
export const stillIn = (c: Came, now: string | null) => (c.way === "here" ? true : c.way === "tailnet" ? parseRemote(now).mode === "tailscale" : c.setting === now);

export class Outside {
  private open = new Map<Closer, Came>();
  constructor(private now: () => string | null) {}
  add(x: Closer, came: Came) { if (came.way !== "here") this.open.set(x, came); }
  delete(x: Closer) { this.open.delete(x); }
  get all() { return [...this.open.keys()]; }
  /** false, and closed: what it came in under no longer holds */
  check(x: Closer): boolean {
    const came = this.open.get(x);
    if (!came || stillIn(came, this.now())) return true;
    x.close(4001, "remote access changed");
    return false;
  }
  sweep() { for (const x of this.all) this.check(x); }
  /** everything that came one way, whatever the setting says */
  close(way: Way) { for (const [x, c] of this.open) if (c.way === way) x.close(4001, "remote access changed"); }
}
