import { afterAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AccessTokens, cloudflareValues, parseRemote, readRemote, writeRemote, type Cloudflare } from "./access.ts";
import { accessGate, fromCloudflare, gate, type Gate } from "./auth.ts";
import { isCloudflared } from "./peer.ts";

const subtle = crypto.subtle as any;
const c: Cloudflare = { host: "shep.example.com", team: "myteam", aud: "a".repeat(64), email: "me@example.com" };
const b64 = (v: unknown) => Buffer.from(JSON.stringify(v)).toString("base64url");

async function keyPair(kid: string) {
  const pair = await subtle.generateKey({ name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" }, true, ["sign", "verify"]);
  const jwk = { ...(await subtle.exportKey("jwk", pair.publicKey)), kid };
  const sign = async (claims: Record<string, unknown> = {}, head: Record<string, unknown> = {}) => {
    const now = Math.floor(Date.now() / 1000);
    const text = `${b64({ alg: "RS256", kid, ...head })}.${b64({ iss: "https://myteam.cloudflareaccess.com", aud: [c.aud], email: c.email, exp: now + 600, iat: now, nbf: now, ...claims })}`;
    return `${text}.${Buffer.from(await subtle.sign("RSASSA-PKCS1-v1_5", pair.privateKey, Buffer.from(text))).toString("base64url")}`;
  };
  return { jwk, sign };
}

// a fake of the team's certs address
const one = await keyPair("one"), two = await keyPair("two"), other = await keyPair("one");
let served: unknown[] = [one.jwk], asked = 0, down = false;
const certs = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => { asked++; return down ? new Response("no", { status: 500 }) : Response.json({ keys: served }); } });
afterAll(() => certs.stop(true));
const url = () => `http://127.0.0.1:${certs.port}/certs`;
const tokens = (clock?: () => number) => new AccessTokens(url, clock, () => {});

describe("Access's token", () => {
  const check = async (token: string, t = tokens()) => { served = [one.jwk]; down = false; return t.check(token, c); };
  test("a good one says who and until when", async () => expect(await check(await one.sign())).toMatchObject({ ok: true, email: "me@example.com" }));
  test("the email's case and a plain-string aud don't matter", async () =>
    expect(await check(await one.sign({ email: "Me@Example.com", aud: c.aud }))).toMatchObject({ ok: true }));
  const bad: [string, Record<string, unknown>, string][] = [
    ["expired", { exp: Math.floor(Date.now() / 1000) - 1 }, "expired"],
    ["without an expiry", { exp: undefined }, "expired"],
    ["from another team", { iss: "https://other.cloudflareaccess.com" }, "wrong issuer"],
    ["for another application", { aud: ["b".repeat(64)] }, "wrong audience"],
    ["for someone else", { email: "you@example.com" }, "not the owner's email"],
    ["a service token (no email)", { email: undefined, common_name: "x" }, "not the owner's email"],
    ["not valid yet", { nbf: Math.floor(Date.now() / 1000) + 3600 }, "not valid yet"],
  ];
  for (const [name, claims, why] of bad) test(`refused: ${name}`, async () => expect(await check(await one.sign(claims))).toMatchObject({ ok: false, why }));
  test("refused: signed by another key under the same id", async () => expect(await check(await other.sign())).toMatchObject({ ok: false, why: "bad signature" }));
  test("refused: a body changed after signing", async () => {
    const [h, , s] = (await one.sign()).split(".");
    expect(await check(`${h}.${b64({ email: c.email, exp: 9e9, aud: c.aud, iss: "https://myteam.cloudflareaccess.com" })}.${s}`)).toMatchObject({ ok: false, why: "bad signature" });
  });
  test("refused: unsigned, HS256, nonsense", async () => {
    for (const token of [await one.sign({}, { alg: "none" }), await one.sign({}, { alg: "HS256" }), `${b64({ alg: "none", kid: "one" })}.${b64({ email: c.email })}.`, "a.b", "", "x".repeat(9000)])
      expect((await check(token)).ok).toBe(false);
  });
  test("a rotated key is read again, a retired one stops working, and unknown ids can't hammer the certs address", async () => {
    let now = Date.now();
    const t = tokens(() => now);
    served = [one.jwk]; down = false; asked = 0;
    expect((await t.check(await one.sign(), c)).ok).toBe(true);
    served = [two.jwk];
    // within the minute: not asked again
    expect(await t.check(await two.sign(), c)).toMatchObject({ ok: false, why: "unknown signing key" });
    expect(await t.check(await two.sign(), c)).toMatchObject({ ok: false });
    expect(asked).toBe(1);
    now += 61_000;
    expect((await t.check(await two.sign(), c)).ok).toBe(true);
    expect(asked).toBe(2);
    expect(await t.check(await one.sign(), c)).toMatchObject({ ok: false, why: "unknown signing key" });
  });
  test("the certs address down: keys read before work for a day, then nothing does; never read: nothing does", async () => {
    let now = Date.now();
    const t = tokens(() => now);
    served = [one.jwk]; down = false;
    const long = () => one.sign({ exp: 9e9 });
    expect((await t.check(await long(), c)).ok).toBe(true);
    down = true;
    now += 2 * 3600_000;
    expect((await t.check(await long(), c)).ok).toBe(true);
    now += 23 * 3600_000;
    expect(await t.check(await long(), c)).toMatchObject({ ok: false, why: "unknown signing key" });
    expect((await tokens().check(await long(), c)).ok).toBe(false);
    down = false;
  });
});

describe("the gate", () => {
  const req = async (o: { method?: string; host?: string; token?: string | null; headers?: Record<string, string> } = {}) => {
    const token = o.token === undefined ? await one.sign() : o.token;
    return new Request("http://x/api/me", { method: o.method ?? "GET", headers: { host: o.host ?? c.host, ...(token ? { "cf-access-jwt-assertion": token } : {}), ...o.headers } });
  };
  const run = async (r: Request, o: { socket?: boolean; asWrite?: boolean; peer?: boolean } = {}) => { served = [one.jwk]; down = false; return accessGate(r, c, { socket: o.socket, asWrite: o.asWrite, tokens: tokens(), peer: () => o.peer ?? true }); };
  const origin = { origin: "https://shep.example.com" };
  test("the owner reads, writes with the page's origin and header, and opens a socket", async () => {
    expect(await run(await req())).toMatchObject({ ok: true, via: "cloudflare", who: c.email });
    expect((await run(await req({ host: "shep.example.com:443" }))).ok).toBe(true);
    expect((await run(await req({ method: "POST", headers: { ...origin, "x-shepherdr": "1" } }))).ok).toBe(true);
    expect((await run(await req({ headers: origin }), { socket: true })).ok).toBe(true);
  });
  test("another host, another origin or no header are refused", async () => {
    expect(await run(await req({ host: "evil.example.com" }))).toMatchObject({ ok: false, status: 421 });
    expect(await run(await req({ host: "shep.example.com:8443" }))).toMatchObject({ ok: false, status: 421 });
    expect(await run(await req({ host: "127.0.0.1:7788" }))).toMatchObject({ ok: false, status: 421 });
    for (const headers of [{}, { origin: "https://evil.example.com" }, { origin: "http://shep.example.com" }] as Record<string, string>[]) {
      expect(await run(await req({ method: "POST", headers: { ...headers, "x-shepherdr": "1" } }))).toMatchObject({ ok: false, why: "wrong origin" });
      expect(await run(await req({ headers }), { socket: true })).toMatchObject({ ok: false, why: "wrong origin" });
    }
    expect(await run(await req({ headers: { origin: "https://evil.example.com" } }))).toMatchObject({ ok: false, why: "wrong origin" });
    expect(await run(await req({ method: "POST", headers: origin }))).toMatchObject({ ok: false, why: "missing x-shepherdr" });
    expect(await run(await req(), { asWrite: true })).toMatchObject({ ok: false });
    expect(await run(await req({ headers: { "sec-fetch-site": "cross-site" } }))).toMatchObject({ ok: false, why: "cross-site" });
    expect(await run(await req({ method: "OPTIONS" }))).toMatchObject({ ok: false });
  });
  test("no token, a token that fails, or a caller that isn't cloudflared: refused, never the local token", async () => {
    const local = { authorization: "Bearer secret-token" };
    expect(await run(await req({ token: null, headers: local }))).toMatchObject({ ok: false, status: 403, why: "no Cloudflare Access token" });
    expect(await run(await req({ token: await other.sign(), headers: local }))).toMatchObject({ ok: false, status: 403 });
    expect(await run(await req(), { peer: false })).toMatchObject({ ok: false, why: "not from cloudflared" });
  });
  test("the local token never opens the door to what came through Cloudflare, whatever its Host says", async () => {
    const g: Gate = { owner: null, dns: null, port: 7788, token: "secret-token" };
    for (const h of ["cf-access-jwt-assertion", "cf-connecting-ip", "cf-ray"]) {
      const r = new Request("http://127.0.0.1:7788/api/me", { headers: { host: "127.0.0.1:7788", authorization: "Bearer secret-token", [h]: "x" } });
      expect(fromCloudflare(r)).toBe(true);
      expect(gate(r, g)).toMatchObject({ ok: false, status: 403 });
    }
  });
});

describe("who opened the connection", () => {
  const mine = (uid: number) => uid === 0 || uid === 501;
  test("cloudflared by its program's name, run by the owner or root", () => {
    expect(isCloudflared("  501 /opt/homebrew/bin/cloudflared\n", mine)).toBe(true);
    expect(isCloudflared("    0 cloudflared\n", mine)).toBe(true);
    expect(isCloudflared("  502 /usr/local/bin/cloudflared\n", mine)).toBe(false);
    expect(isCloudflared("  501 /usr/bin/curl\n", mine)).toBe(false);
    expect(isCloudflared("  501 /tmp/cloudflared-proxy\n", mine)).toBe(false);
    expect(isCloudflared("", mine)).toBe(false);
  });
});

describe("the setting", () => {
  const dir = mkdtempSync(join(tmpdir(), "remote-"));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));
  test("none: Tailscale; broken or unusable: off", () => {
    expect(parseRemote(null)).toEqual({ mode: "tailscale" });
    for (const text of ["", "{", "[]", '{"mode":"open"}']) expect(parseRemote(text).mode).toBe("off");
    expect(parseRemote(JSON.stringify({ mode: "cloudflare", host: c.host }))).toMatchObject({ mode: "off" });
    expect(parseRemote(JSON.stringify({ mode: "cloudflare", ...c }))).toEqual({ mode: "cloudflare", ...c });
    expect(parseRemote('{"mode":"off"}')).toEqual({ mode: "off" });
  });
  test("values are tidied, and a wrong one is named", () => {
    expect(cloudflareValues({ host: "https://Shep.Example.com/", team: "MyTeam.cloudflareaccess.com", aud: "A".repeat(64), email: " Me@Example.com " })).toEqual(c);
    for (const wrong of [{ host: "localhost" }, { host: `box.tail1.ts.${"net"}` }, { host: "shep.example.com:8443" }, { host: "*.example.com" }, { host: "10.0.0.1" },
      { team: "my team" }, { team: "evil.com/x" }, { aud: "nothex" }, { email: "example.com" }, { email: "a@b.com, c@d.com" }])
      expect(cloudflareValues({ ...c, ...wrong })).toHaveProperty("error");
  });
  test("written owner-only and read back", () => {
    const file = join(dir, "remote-access.json");
    writeRemote({ mode: "cloudflare", ...c }, file);
    expect(readRemote(file)).toEqual({ mode: "cloudflare", ...c });
    writeRemote({ mode: "off", ...c }, file);
    expect(readRemote(file).mode).toBe("off");
  });
});
