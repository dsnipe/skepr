// Remote access over Cloudflare (docs/web.md, Cloudflare): which way the web app is reached from outside, and the check
// of the token Cloudflare Access puts on every request it lets through (Cf-Access-Jwt-Assertion). Shepherdr runs no
// cloudflared and holds no Cloudflare secret: the hostname, team, AUD tag and owner email kept here are all public
// identifiers. Anything unreadable or doubtful refuses.
import { readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DATA } from "./paths.ts";

export const REMOTE_FILE = join(DATA, "remote-access.json");
export type Mode = "tailscale" | "cloudflare" | "off";
export type Cloudflare = { host: string; team: string; aud: string; email: string };
/** problem: why the file can't be used (then the mode is off) */
export type Remote = { mode: Mode; problem?: string } & Partial<Cloudflare>;

const strip = (v: unknown) => String(v ?? "").trim().replace(/^https?:\/\//i, "").replace(/\/+$/, "");

/** The four Cloudflare values as they are kept, or why one isn't usable. Kept in step with bin/shepherdr's cloud_values. */
export function cloudflareValues(v: any): Cloudflare | { error: string } {
  const host = strip(v?.host).toLowerCase();
  const team = strip(v?.team).toLowerCase().replace(/\.cloudflareaccess\.com$/, "");
  const aud = String(v?.aud ?? "").trim().toLowerCase();
  const email = String(v?.email ?? "").trim().toLowerCase();
  if (host.length > 253 || !/^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{0,61}[a-z0-9]$/.test(host) || /(^|\.)(localhost|ts\.net|cloudflareaccess\.com)$/.test(host))
    return { error: "The hostname must be a name on your own domain, such as shep.example.com." };
  if (!/^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/.test(team)) return { error: "The team name is the first part of <team>.cloudflareaccess.com." };
  if (!/^[0-9a-f]{32,128}$/.test(aud)) return { error: "The AUD tag is the long hex value on the Access application's page." };
  if (email.length > 254 || !/^[^\s@<>",]+@[^\s@<>",]+\.[^\s@<>",]+$/.test(email)) return { error: "Give the one email address your Access policy allows." };
  return { host, team, aud, email };
}

/** The file's text as the service acts on it. None: Tailscale, as before. Broken or unusable: off. */
export function parseRemote(text: string | null): Remote {
  if (text === null) return { mode: "tailscale" };
  let v: any = null;
  try { v = JSON.parse(text); } catch {}
  if (!v || !["tailscale", "cloudflare", "off"].includes(v.mode)) return { mode: "off", problem: "The remote access setting can't be read, so remote access is off. Set it again." };
  const values = cloudflareValues(v);
  if ("error" in values) return v.mode === "cloudflare" ? { mode: "off", problem: `Cloudflare access is off: ${values.error}` } : { mode: v.mode };
  return { mode: v.mode, ...values };
}

/** The file's text now, or null when there is none. Unreadable for another reason: "" (off). */
export function remoteText(file = REMOTE_FILE): string | null {
  try { return readFileSync(file, "utf8"); } catch (e: any) { return e?.code === "ENOENT" ? null : ""; }
}
export const readRemote = (file = REMOTE_FILE) => parseRemote(remoteText(file));

export function writeRemote(next: Remote, file = REMOTE_FILE) {
  const { problem: _, ...keep } = next;
  writeFileSync(`${file}.tmp`, JSON.stringify(keep) + "\n", { mode: 0o600 });
  renameSync(`${file}.tmp`, file);
}

export const cloudflareLink = (host: string) => `https://${host}/shepherdr/`;

// ---- the token --------------------------------------------------------------------------------------------------
export type Checked = { ok: true; email: string; exp: number } | { ok: false; why: string; email?: string };

const REFRESH_MS = 60 * 60_000;     // the certs are read again after an hour
const RETRY_MS = 60_000;            // and at most once a minute, whatever asks (an unknown key id, a failure)
const STALE_MS = 24 * 3600_000;     // keys not confirmed for a day are not believed
const SKEW = 60;                    // seconds allowed on nbf and iat; none on exp
const subtle = crypto.subtle as any;
const part = (s: string) => JSON.parse(Buffer.from(s, "base64url").toString("utf8"));

export const certsUrl = (team: string) => `https://${team}.cloudflareaccess.com/cdn-cgi/access/certs`;

/** Access's signing keys for a team, cached and refreshed (they rotate), and the check of one token against them. */
export class AccessTokens {
  private teams = new Map<string, { keys: Map<string, unknown>; at: number; tried: number; loading: Promise<void> | null }>();
  constructor(private url: (team: string) => string = certsUrl, private clock: () => number = Date.now, private log: (s: string) => void = console.log) {}

  private async load(team: string) {
    const r = await fetch(this.url(team), { redirect: "error", signal: AbortSignal.timeout(5000) });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const keys = new Map<string, unknown>();
    for (const k of ((await r.json()) as any)?.keys ?? []) {
      if (k?.kty !== "RSA" || typeof k.kid !== "string") continue;
      keys.set(k.kid, await subtle.importKey("jwk", { kty: "RSA", n: k.n, e: k.e }, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["verify"]));
    }
    if (!keys.size) throw new Error("no keys in it");
    return keys;
  }

  private async key(team: string, kid: string) {
    let t = this.teams.get(team);
    if (!t) this.teams.set(team, (t = { keys: new Map(), at: -Infinity, tried: -Infinity, loading: null }));
    const now = this.clock();
    if ((now - t.at > REFRESH_MS || !t.keys.has(kid)) && (t.loading || now - t.tried >= RETRY_MS)) {
      const mine = t;
      t.tried = t.loading ? t.tried : now;
      t.loading ??= this.load(team).then((keys) => { mine.keys = keys; mine.at = this.clock(); this.log(`access: read ${keys.size} signing keys of ${team}`); })
        .catch((e) => this.log(`access: couldn't read the signing keys of ${team}: ${(e as Error).message}`))
        .finally(() => { mine.loading = null; });
      await t.loading;
    }
    return this.clock() - t.at <= STALE_MS ? t.keys.get(kid) ?? null : null;
  }

  async check(token: string, c: Cloudflare): Promise<Checked> {
    const no = (why: string, email?: string): Checked => ({ ok: false, why, ...(email ? { email } : {}) });
    let head: any, body: any, sig: Buffer;
    const bits = token.split(".");
    if (bits.length !== 3 || token.length > 8192) return no("not a token");
    try { head = part(bits[0]); body = part(bits[1]); sig = Buffer.from(bits[2], "base64url"); } catch { return no("not a token"); }
    if (head?.alg !== "RS256" || typeof head.kid !== "string" || head.crit) return no("not signed as Access signs");
    const key = await this.key(c.team, head.kid);
    if (!key) return no("unknown signing key");
    if (!(await subtle.verify("RSASSA-PKCS1-v1_5", key, sig, Buffer.from(`${bits[0]}.${bits[1]}`)))) return no("bad signature");
    const now = this.clock() / 1000;
    const email = typeof body?.email === "string" ? body.email.toLowerCase().replace(/[^\x21-\x7e]/g, "?").slice(0, 254) : undefined;
    if (body?.iss !== `https://${c.team}.cloudflareaccess.com`) return no("wrong issuer", email);
    if (![body.aud].flat().includes(c.aud)) return no("wrong audience", email);
    if (typeof body.exp !== "number" || body.exp <= now) return no("expired", email);
    for (const t of [body.nbf, body.iat]) if (t !== undefined && (typeof t !== "number" || t > now + SKEW)) return no("not valid yet", email);
    if (email !== c.email) return no("not the owner's email", email);
    return { ok: true, email, exp: body.exp };
  }
}
