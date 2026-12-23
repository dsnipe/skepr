import test from "node:test";
import assert from "node:assert/strict";
import { cpSync, existsSync, mkdirSync, mkdtempSync, renameSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { hpCall } from "../../../mods/projects-sidebar/project-menu.js";

// The sidebar calls the hp of its own folder under the app home (CLI-1, M3.6): a file that exists in an installed tree, and it follows the tree when
// that is moved. The tree is a copy of the mod folder, as the installer lays it out.
const MOD = fileURLToPath(new URL("../../../mods/projects-sidebar", import.meta.url));
const program = (appHome) => hpCall(appHome, ["status", "--", "Shop"])[1][2];

test("hpCall names the bin/hp of the installed mod, never DATA/bin/hp", () => {
  const root = mkdtempSync(join(tmpdir(), "hp-path-"));
  try {
    const appHome = join(root, ".config", "herdr-app");
    cpSync(MOD, join(appHome, "mods", "projects-sidebar"), { recursive: true, filter: (p) => !/node_modules|__pycache__|[/]test([/]|$)/.test(p.slice(MOD.length)) });
    assert.equal(program(appHome), join(appHome, "mods", "projects-sidebar", "bin", "hp"));
    assert.ok(existsSync(program(appHome)));
    assert.doesNotMatch(program(appHome), /\.local\/share\/herdr-projects/);
    const other = join(root, "elsewhere", "app");
    mkdirSync(join(other, "mods"), { recursive: true });
    renameSync(join(appHome, "mods", "projects-sidebar"), join(other, "mods", "projects-sidebar"));
    assert.ok(existsSync(program(other)), "the path follows the app home the window reports");
    assert.ok(!existsSync(program(appHome)));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
