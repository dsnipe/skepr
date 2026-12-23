import { describe, expect, test } from "bun:test";
import { gate, wayIn, type Gate } from "./auth.ts";
import { Outside, stillIn } from "./outside.ts";

const ask = (headers: Record<string, string>) => new Request("http://x/api/me", { headers });
const ts = { "tailscale-user-login": "me@example.com" };
const host = "shep.example.com";

describe("which way a request came", () => {
  test("Tailscale mode: the tailnet and this machine; nothing from Cloudflare, even with Tailscale's header", () => {
    const r = { mode: "tailscale" as const, host };
    expect(wayIn(ask({ host: "box.tailnet.example", ...ts }), r)).toBe("tailnet");
    expect(wayIn(ask({ host: "127.0.0.1:7788" }), r)).toBe("here");
    for (const cf of ["cf-ray", "cf-connecting-ip", "cf-access-jwt-assertion"]) {
      expect(wayIn(ask({ host: "box.tailnet.example", ...ts, [cf]: "x" }), r)).toMatchObject({ status: 403 });
      expect(wayIn(ask({ host: "127.0.0.1:7788", [cf]: "x" }), r)).toMatchObject({ status: 403 });
    }
    expect(wayIn(ask({ host }), r)).toMatchObject({ status: 403 });
    const g: Gate = { owner: "me@example.com", dns: "box.tailnet.example", port: 7788, token: "t" };
    expect(gate(ask({ host: "box.tailnet.example", ...ts, "cf-ray": "x" }), g, false, true)).toMatchObject({ ok: false, status: 403 });
  });
  test("Cloudflare mode and off: the tailnet is refused", () => {
    expect(wayIn(ask({ host, "cf-ray": "x" }), { mode: "cloudflare", host })).toBe("cloudflare");
    for (const mode of ["cloudflare", "off"] as const) expect(wayIn(ask({ host: "box.tailnet.example", ...ts }), { mode, host })).toMatchObject({ status: 403 });
    expect(wayIn(ask({ host, "cf-ray": "x" }), { mode: "off", host })).toMatchObject({ status: 403 });
    expect(wayIn(ask({ host: "localhost:7788" }), { mode: "off", host })).toBe("here");
  });
});

describe("what stays open", () => {
  const cf = JSON.stringify({ mode: "cloudflare", host, team: "t", aud: "a".repeat(64), email: "me@example.com" });
  test("a switch closes what came the other way, tailnet sockets too", () => {
    let setting: string | null = null;
    const o = new Outside(() => setting), closed: string[] = [];
    const sock = (name: string) => ({ close: () => { closed.push(name); o.delete(named[name]); } });
    const named: Record<string, { close(): void }> = { tail: sock("tail"), local: sock("local"), cloud: sock("cloud") };
    o.add(named.tail, { way: "tailnet", setting: null });
    o.add(named.local, { way: "here", setting: null });
    o.sweep();
    expect(closed).toEqual([]);
    expect(o.check(named.tail)).toBe(true);
    setting = '{"mode":"off"}';
    expect(o.check(named.tail)).toBe(false);
    expect(o.check(named.local)).toBe(true);
    setting = cf;
    o.add(named.cloud, { way: "cloudflare", setting: cf });
    o.sweep();
    expect(closed).toEqual(["tail"]);
    setting = cf.replace("me@", "you@");
    o.sweep();
    expect(closed).toEqual(["tail", "cloud"]);
  });
  test("Tailscale's stays open through a change that keeps Tailscale", () => {
    expect(stillIn({ way: "tailnet", setting: null }, '{"mode":"tailscale"}')).toBe(true);
    expect(stillIn({ way: "tailnet", setting: null }, "{")).toBe(false);
  });
});
