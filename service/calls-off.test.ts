// SF-308: Voice calls are an experiment, off by default, and dictation is its own add-on. The real service (main.ts) refuses
// every call route while calls are off and takes them again once they are on, without a restart; dictation's routes
// follow Dictation's own switch. Everything it touches is a throwaway: HOME, data, port, hc and tailscale.
import { expect, test } from "bun:test";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { patience, testLimit } from "../test/limit";

test("the call's routes are refused while Voice calls are off; dictation's follow their own switch", async () => {
  const root = mkdtempSync(join(tmpdir(), "c-"));
  const bin = join(root, "bin"), data = join(root, "d"), settings = join(root, "settings.json");
  mkdirSync(bin);
  mkdirSync(data, { mode: 0o700 });
  for (const name of ["hc", "tailscale", "herdr-task", "herdr-app", "herdr-secret", "herdr-artifact"]) {
    writeFileSync(join(bin, name), "#!/bin/sh\nexit 1\n");
    chmodSync(join(bin, name), 0o755);
  }
  const keep = (everywhere: object) => writeFileSync(settings, JSON.stringify({ version: 1, everywhere }));
  keep({});
  const free = Bun.serve({ port: 0, fetch: () => new Response() });
  const port = free.port!;
  free.stop(true);
  const service = Bun.spawn([process.execPath, join(import.meta.dir, "main.ts")], {
    env: {
      HOME: root, PATH: `${bin}:/usr/bin:/bin`, TMPDIR: root, SKEPR_DATA: data, SKEPR_PORT: String(port),
      SKEPR_HC: join(bin, "hc"), HERDR_TASK_SETTINGS: settings, HERDR_APP_HOME: join(root, "app"),
    },
    stdout: "ignore", stderr: "ignore", stdin: "ignore",
  });
  try {
    const file = join(data, "service.json");
    for (let i = 0; i < 300 * patience && !existsSync(file) && service.exitCode === null; i++) await Bun.sleep(100);
    const base = `http://127.0.0.1:${port}`;
    const token = existsSync(join(data, "token")) ? (await Bun.file(join(data, "token")).text()).trim() : "";
    const ask = async (path: string, method = "POST") => {
      const r = await fetch(base + path, { method, headers: { authorization: `Bearer ${token}`, "x-skepr": "1", "content-type": "application/json" }, body: method === "POST" ? "{}" : undefined });
      return { status: r.status, text: await r.text() };
    };
    const CALLS = [["/api/voice", "GET"], ["/api/voice/wake"], ["/api/voice/handoff"], ["/api/voice/tool"], ["/api/voice/hear"], ["/api/voice/hear?call=x", "DELETE"]];
    const DICTATE = ["/api/dictate", "/api/dictate/live"];
    const off = async (routes: string[][]) => Promise.all(routes.map(async ([p, m]) => { const r = await ask(p, m); return /are off|no calls here/.test(r.text); }));
    expect(await off(CALLS)).toEqual(CALLS.map(() => true));
    for (const p of DICTATE) expect((await ask(p)).text).not.toMatch(/is off/);   // on by default
    keep({ experiments: ["calls"] });
    expect(await off(CALLS)).toEqual(CALLS.map(() => false));
    keep({ off: ["voice"], experiments: ["calls"] });
    expect(await off(CALLS)).toEqual(CALLS.map(() => false));   // calls work with Dictation off
    for (const p of DICTATE) expect((await ask(p)).status).toBe(409);
  } finally {
    service.kill();
    await service.exited;
    rmSync(root, { recursive: true, force: true });
  }
}, testLimit(60_000));
