// SF-104: the web app's + menu starts Codex without its shared background server (--no-daemon).
import { expect, test } from "bun:test";
import { chmodSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { act } from "./actions.ts";
import { launchArgv } from "../core/agents.js";

test("a new Codex tab starts with --no-daemon, a Claude one feeding the meters", async () => {
  const dir = mkdtempSync(join(tmpdir(), "shep-tab-new-")), log = join(dir, "calls"), app = join(dir, "herdr-app");
  writeFileSync(app, `#!/bin/sh\nprintf '%s\\n' "$*" >> '${log}'\n`);
  chmodSync(app, 0o755);
  const was = process.env.SHEPHERDR_HERDR_APP;
  process.env.SHEPHERDR_HERDR_APP = app;
  try {
    const stats = { "": { agents: [{ key: "codex", name: "Codex", run: ["codex"] }, { key: "claude", name: "Claude Code", run: ["claude"] }] } };
    const compat: any = { spaceOf: () => ({ id: "sp1", folder: "/tmp", machine: null }), shared: { value: () => stats } };
    for (const kind of ["codex", "claude"]) await act({} as any, { type: "tab-new", place: "s:sp1", kind }, compat);
    const lines = readFileSync(log, "utf8").trim().split("\n");
    expect(lines[0]).toEndWith(`--argv ["codex","--no-daemon"]`);
    expect(lines[1]).toEndWith(`--argv ${JSON.stringify(launchArgv(["claude"]))}`);
  } finally {
    if (was === undefined) delete process.env.SHEPHERDR_HERDR_APP; else process.env.SHEPHERDR_HERDR_APP = was;
  }
});
