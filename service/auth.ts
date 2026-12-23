// Who may use the service. These ways in, nothing else:
// - through tailscale serve: Tailscale's login header must be the machine owner's, on the machine's own name, on a
//   connection tailscaled (or the owner) opened (peer.ts: another user here can't just send the header);
// - on this machine (the Herdr window, the CLI): the token in ~/.local/state/skepr/service/token, on 127.0.0.1;
// - in place of Tailscale, when remote access is Cloudflare: a token Cloudflare Access signed (accessGate below).
// Writes and sockets also need the page's own origin, and writes a header no plain form or link can send.
// The service listens on 127.0.0.1 only, so the tailnet reaches it through tailscale serve alone.

// httpsPort: the tailnet HTTPS port the web app is shared on (none: 443); the page's host and origin carry it when it
// isn't 443, and only that port gets in.
import type { AccessTokens, Cloudflare, Remote } from "./access.ts";

export type Gate = { owner: string | null; dns: string | null; port: number; token: string; httpsPort?: number };
// exp: when a Cloudflare sign-in ends (its sockets are closed then). A narrower scope for one way in would go here too.
export type Pass = { ok: true; who: string; via: "tailnet" | "local" | "cloudflare"; exp?: number } | { ok: false; status: number; why: string; who?: string };

/** Headers Cloudflare's edge and cloudflared put on what they pass on: no caller on this machine sends them. */
export const fromCloudflare = (req: Request) => ["cf-access-jwt-assertion", "cf-connecting-ip", "cf-ray"].some((h) => req.headers.has(h));
export const hostIs = (req: Request, name: string) => { const h = (req.headers.get("host") ?? "").toLowerCase(); return h === name || h === `${name}:443`; };

const READS = new Set(["GET", "HEAD"]);

// A link from another site (Slack, a page, a bookmark) opens the entry page: a GET top-level navigation to a page, not
// the API or a socket (GitHub #913). Browsers mark a page inside a frame, a script or a fetch with other Sec-Fetch
// values, so those stay refused. Everything the page then asks for is same-origin.
function pageLink(req: Request, socket: boolean) {
  const h = req.headers;
  if (socket || req.method !== "GET") return false;
  if (h.get("sec-fetch-mode") !== "navigate" || h.get("sec-fetch-dest") !== "document") return false;
  const path = new URL(req.url).pathname.replace(/^\/skepr(?=\/)/, "");
  return !/^\/api(\/|$)/.test(path);
}

/** Our own page's mark on a write. x-shepherdr: the name before the rename (a window or an app not updated yet). */
const marked = (h: Headers) => h.get("x-skepr") === "1" || h.get("x-shepherdr") === "1";

// asWrite: a GET checked as a write (the glance feed, SHEP-246: its stream with native=1 quiets that device's web push):
// the origin and x-skepr: 1
export function gate(req: Request, g: Gate, socket = false, peerTrusted = false, asWrite = false): Pass {
  const h = req.headers;
  const host = (h.get("host") ?? "").toLowerCase();
  const login = h.get("tailscale-user-login");
  const write = socket || asWrite || !READS.has(req.method);
  if (req.method === "OPTIONS") return { ok: false, status: 403, why: "no cross-site requests" };
  if (h.get("sec-fetch-site") === "cross-site" && !pageLink(req, socket)) return { ok: false, status: 403, why: "cross-site" };

  if (login !== null) {
    // tailscale serve never adds Cloudflare's headers: a tunnel that sends Tailscale's can't borrow this way in
    if (fromCloudflare(req)) return { ok: false, status: 403, why: "not from Tailscale" };
    if (!g.owner || !g.dns) return { ok: false, status: 503, why: "Tailscale isn't running here" };
    if (!peerTrusted) return { ok: false, status: 403, why: "not from Tailscale" };
    if (login !== g.owner) return { ok: false, status: 403, why: "only this machine's owner" };
    const hp = g.httpsPort ?? 443;
    if (hp === 443 ? host !== g.dns && host !== `${g.dns}:443` : host !== `${g.dns}:${hp}`) return { ok: false, status: 421, why: "wrong host" };
    if (write) {
      const origin = h.get("origin");
      if (origin !== (hp === 443 ? `https://${g.dns}` : `https://${g.dns}:${hp}`)) return { ok: false, status: 403, why: "wrong origin" };
      if (!socket && !marked(h)) return { ok: false, status: 403, why: "missing x-skepr" };
    }
    return { ok: true, who: login, via: "tailnet" };
  }

  // never the local token for what came through Cloudflare, whatever Host the tunnel was told to send
  if (fromCloudflare(req)) return { ok: false, status: 403, why: "not a caller on this machine" };
  if (host !== `127.0.0.1:${g.port}` && host !== `localhost:${g.port}`) return { ok: false, status: 421, why: "wrong host" };
  const auth = h.get("authorization") ?? "";
  const given = auth.startsWith("Bearer ") ? auth.slice(7) : "";
  if (!g.token || !same(given, g.token)) return { ok: false, status: 401, why: "no token" };
  if (h.get("origin")) return { ok: false, status: 403, why: "no browser pages on 127.0.0.1" };
  return { ok: true, who: "local", via: "local" };
}

export type Way = "tailnet" | "cloudflare" | "here";
/** Which way a request came, by the one way remote access is set to; or why none is open to it. Every request passes
 *  this before anything answers. */
export function wayIn(req: Request, r: Pick<Remote, "mode" | "host">): Way | { status: number; why: string } {
  if (req.headers.has("tailscale-user-login")) {
    if (fromCloudflare(req)) return { status: 403, why: "a request from Cloudflare can't come in as Tailscale's" };
    return r.mode === "tailscale" ? "tailnet" : { status: 403, why: "Remote access over Tailscale is off on this machine." };
  }
  if (!fromCloudflare(req) && !(r.host && hostIs(req, r.host))) return "here";
  return r.mode === "cloudflare" ? "cloudflare" : { status: 403, why: "Cloudflare access is off on this machine." };
}

// The third way in (remote access: Cloudflare, service/access.ts): through the person's own tunnel, behind Cloudflare
// Access. Everything must hold: the configured hostname, the page's own origin, a token Access signed for this
// application and the owner's email, on a connection cloudflared opened. It never falls back to the local token.
export async function accessGate(req: Request, c: Cloudflare, o: { socket?: boolean; asWrite?: boolean; tokens: Pick<AccessTokens, "check">; peer: () => boolean }): Promise<Pass> {
  const h = req.headers;
  const no = (status: number, why: string, who?: string): Pass => ({ ok: false, status, why, ...(who ? { who } : {}) });
  if (req.method === "OPTIONS") return no(403, "no cross-site requests");
  if (h.get("sec-fetch-site") === "cross-site" && !pageLink(req, !!o.socket)) return no(403, "cross-site");
  if (!hostIs(req, c.host)) return no(421, "wrong host");
  const write = o.socket || o.asWrite || !READS.has(req.method);
  const origin = h.get("origin");
  if (origin !== `https://${c.host}` && (write || origin !== null)) return no(403, "wrong origin");
  if (write && !o.socket && !marked(h)) return no(403, "missing x-skepr");
  const token = h.get("cf-access-jwt-assertion");
  if (!token) return no(403, "no Cloudflare Access token");
  const t = await o.tokens.check(token, c);
  if (!t.ok) return no(403, t.why, t.email);
  if (!o.peer()) return no(403, "not from cloudflared", t.email);
  return { ok: true, who: t.email, via: "cloudflare", exp: t.exp };
}

/** A caller on this machine (the window, the CLI, a call), as health tells only them the service's id (main.ts):
 *  127.0.0.1 by the service's own port, no tailnet login, no browser page. */
export function localCaller(req: Request, port: number) {
  const h = req.headers, host = (h.get("host") ?? "").toLowerCase();
  return !h.has("tailscale-user-login") && !h.get("origin") && (host === `127.0.0.1:${port}` || host === `localhost:${port}`);
}

function same(a: string, b: string) {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}
