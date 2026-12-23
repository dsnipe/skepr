// SF-118: the service's real start (service/main.ts) with a settings file that says something. settings.start() calls
// its listeners at once, so one that reaches a const declared further down crashed the start: every other test started
// with no settings and never saw it. Everything it touches is a throwaway: HOME, data, port, hc and tailscale.
import { expect, test } from "bun:test";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { patience, testLimit } from "../test/limit";

test("the service starts and serves with a non-empty settings file", async () => {
  const root = mkdtempSync(join(tmpdir(), "s-"));
  const bin = join(root, "bin"), data = join(root, "d"), settings = join(root, "settings.json");
  mkdirSync(bin);
  mkdirSync(data, { mode: 0o700 });
  // no core, no Tailscale, no herdr-task or window of this machine
  for (const name of ["hc", "tailscale", "herdr-task", "herdr-app", "herdr-secret", "herdr-artifact"]) {
    writeFileSync(join(bin, name), "#!/bin/sh\nexit 1\n");
    chmodSync(join(bin, name), 0o755);
  }
  writeFileSync(settings, JSON.stringify({ version: 1, everywhere: { tasks: { merge: "checks" } } }));
  const free = Bun.serve({ port: 0, fetch: () => new Response() });
  const port = free.port!;
  free.stop(true);
  const service = Bun.spawn([process.execPath, join(import.meta.dir, "main.ts")], {
    env: {
      HOME: root, PATH: `${bin}:/usr/bin:/bin`, TMPDIR: root, SHEPHERDR_DATA: data, SHEPHERDR_PORT: String(port),
      SHEPHERDR_HC: join(bin, "hc"), HERDR_TASK_SETTINGS: settings, HERDR_APP_HOME: join(root, "app"),
    },
    stdout: "ignore", stderr: "pipe", stdin: "ignore",
  });
  const said = new Response(service.stderr).text();
  try {
    // without a core it gives up waiting for one after 10 s, then serves
    const file = join(data, "service.json");
    for (let i = 0; i < 300 * patience && !existsSync(file) && service.exitCode === null; i++) await Bun.sleep(100);
    if (!existsSync(file)) {
      service.kill();
      throw new Error(`the service didn't start:\n${(await said).slice(-2000)}`);
    }
    expect(JSON.parse(readFileSync(file, "utf8")).port).toBe(port);
    const health = await (await fetch(`http://127.0.0.1:${port}/api/health`)).json();
    expect(health).toHaveProperty("tick");
    expect(health).toMatchObject({ ok: true, app: "shepherdr" });
  } finally {
    service.kill();
    await service.exited;
    rmSync(root, { recursive: true, force: true });
  }
}, testLimit(45_000));
