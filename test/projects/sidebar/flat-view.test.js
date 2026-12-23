import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { open, SETTINGS } from "./fake/window.js";

// The flat look (SB-51, setting flat_projects, contract section 20) drawn by the real views on stand-ins, in the dark and the light
// theme: a project of two or more spaces is a region (one shade above the sidebar, a 2 px edge in the project's colour), its header
// the 24 px label, its spaces flush; a project of one space keeps no label and gets a square in its colour on its row.
// The golden renderings are test/projects/fixtures/sidebar-flat-view/<case>-<theme>.txt; UPDATE_GOLDEN=1 writes them again.
// The look itself (pixels) can only be seen in the window (L-SF28.1).
const fixture = () => JSON.parse(readFileSync(new URL("../fixtures/sidebar-pins-view/shop.json", import.meta.url), "utf8"));
const GOLDEN = fileURLToPath(new URL("../fixtures/sidebar-flat-view/", import.meta.url));
// The theme tokens of the flat look, as hex, so the region's fill is drawn as in the window.
const THEMES = {
  dark: { chrome: "#17171a", foreground: "#ececf0", muted: "#a3a3ad", dim: "#6f6f79", accent: "#8b9cff", selected: "#2b2b31", hover: "#222226", raised: "#232327", border: "#2c2c32", input: "#3b3b42", popover: "#1c1c1f", working: "#f5b544", done: "#3dd68c", idle: "#6f6f79", blocked: "#ff6369" },
  light: { chrome: "#f6f6f7", foreground: "#18181b", muted: "#50505a", dim: "#8b8b95", accent: "#4b59d8", selected: "#e2e2e7", hover: "#ededf0", raised: "#ececef", border: "#dadade", input: "#c6c6cd", popover: "#ffffff", working: "#d6951f", done: "#30a46c", idle: "#8b8b95", blocked: "#e5484d" },
};
const show = async (theme, { stored = {}, settings = { flat_projects: true }, ...more } = {}) => {
  const view = await open({ ...fixture(), settings, stored, more: { theme: THEMES[theme], appSettings: { dark: theme === "dark" } }, ...more });
  return { ...view, root: view.draw() };
};

// One line per element: its kind, id and every builder call (a handler is ƒ), its text on lines of their own; a session row
// (ag-*) is one line, its look is the agents view's, not this one's.
const fmt = (v) => (typeof v === "function" ? "ƒ" : JSON.stringify(v));
function render(el, depth = 0) {
  const pad = "  ".repeat(depth);
  const id = el.arg("id");
  if (String(id ?? "").startsWith("ag-")) return [`${pad}${el.kind}#${id} …`];
  const calls = el.calls.filter((c) => c[0] !== "id").map(([name, ...args]) => (args.length ? `${name}(${args.map(fmt).join(", ")})` : name));
  const lines = [`${pad}${el.kind}${id ? "#" + id : ""} ${calls.join(" ")}`.trimEnd()];
  for (const kid of el.kids) {
    if (kid && typeof kid === "object" && "kids" in kid) lines.push(...render(kid, depth + 1));
    else if (kid !== null && kid !== undefined && kid !== "") lines.push(`${pad}  ${JSON.stringify(String(kid))}`);
  }
  return lines;
}
// The region, then the rows of the space of no project (spE) and of the one-space project (spF).
const picture = (root) => ["project-region-shop", "space-spE", "space-spF"].map((id) => render(root.get(id)).join("\n")).join("\n\n") + "\n";

// A member recorded in projects.json that is not open (closed): its dim row (goneRow, SB-44) stays inside the region.
const closedMember = () => {
  const { projects } = fixture();
  projects.projects.shop.members.push("spZ");
  projects.names = { spZ: "old-notes" };
  return projects;
};
// Colours picked by hand (SF-32, SB-55): projects.json's `color` wins over the hash on the edge, the label's square and a one-space square.
const picked = (shop = "violet", solo = "copper") => {
  const { projects } = fixture();
  if (shop) projects.projects.shop.color = shop;
  if (solo) projects.projects.solo.color = solo;
  return projects;
};
const CASES = {
  open: {},
  picked: { projects: picked() },
  folded: { stored: { "projects.folded": '["shop"]' } },
  "folder-closed": { stored: { "spaces.closed": '["spB"]' } }, // a space folded shut by its folder icon: its sessions hide
  "member-closed": { projects: closedMember() },
  pinned: { stored: { pins: '["t2"]' } },
};
for (const [name, args] of Object.entries(CASES))
  for (const theme of ["dark", "light"])
    test(`golden rendering of the flat region: ${name}, ${theme}`, async () => {
      const { root } = await show(theme, args);
      const file = `${GOLDEN}${name}-${theme}.txt`;
      const got = picture(root);
      if (process.env.UPDATE_GOLDEN === "1") {
        mkdirSync(GOLDEN, { recursive: true });
        writeFileSync(file, got);
      }
      assert.ok(existsSync(file), `golden missing: ${file} (UPDATE_GOLDEN=1 writes it)`);
      assert.equal(got, readFileSync(file, "utf8"));
    });

// The 14 px indent of the old look: an h_flex whose first child is a bare 14 px spacer.
const indents = (root) => root.all().filter((el) => el.kind === "h_flex" && el.kids[0]?.calls?.length === 2 && el.kids[0].arg("w") === 14 && el.kids[0].calls.some((c) => c[0] === "flex_none")).length;
const ids = (root) => root.all().map((el) => el.arg("id")).filter((id) => /^(project-|space-sp|ag-|solo-square-)/.test(id ?? ""));
test("the region: one shade above the sidebar, the project's colour on its 2 px edge, the label 24 px, the spaces flush", async () => {
  for (const [theme, edge] of [["dark", "#31c3b5"], ["light", "#00897b"]]) {
    const { root } = await show(theme);
    const region = root.get("project-region-shop");
    assert.equal(region.arg("border_l"), 2);
    assert.equal(region.arg("border_color"), edge); // "shop" is teal (FNV-1a, test/projects/fixtures/project-colour)
    assert.equal(region.arg("bg"), THEMES[theme].foreground + "08");
    assert.equal(region.kids[0].arg("id"), "project-shop");
    assert.equal(root.get("project-shop").arg("h"), 24);
    assert.equal(root.get("project-square-shop").arg("bg"), edge);
    // flush: every space row of the project is the region's own child, with no 14 px indent around it
    for (const sp of ["spA", "spB", "spC"]) assert.ok(region.kids.includes(root.get("space-" + sp)), sp);
    assert.equal(indents(region), 0);
    // the lead's row is still the label: same rows in the same order as the indented look
    assert.deepEqual(ids(region), ["project-region-shop", "project-shop", "project-fold-shop", "project-square-shop", "space-spA", "ag-t1", "space-spB", "ag-t2", "ag-t3", "space-spC", "ag-t4"]);
  }
});
test("a colour picked in projects.json wins over the hash on the edge, the label's square and the one-space square (SB-55)", async () => {
  for (const [theme, violet, copper] of [["dark", "#c096e5", "#e79363"], ["light", "#875aab", "#ac571d"]]) {
    const { root } = await show(theme, { projects: picked() });
    assert.equal(root.get("project-region-shop").arg("border_color"), violet); // the hash says teal
    assert.equal(root.get("project-square-shop").arg("bg"), violet);
    assert.equal(root.get("solo-square-spF").arg("bg"), copper); // the hash says cyan
  }
  // a name that is not one of the eight is no pick: the hash colour stays (hp's E-ENUM refuses such a file anyway)
  const { root } = await show("dark", { projects: picked("Violet", "red") });
  assert.equal(root.get("project-region-shop").arg("border_color"), "#31c3b5");
  assert.equal(root.get("solo-square-spF").arg("bg"), "#39bcdf");
});
test("a pick written meanwhile is drawn at the next read of the file, and --unset goes back to the hash, without a reload", async () => {
  const view = await show("dark");
  const CONF = Object.keys(globalThis.fake.files).find((k) => k.endsWith("projects.json"));
  assert.equal(view.draw().get("project-region-shop").arg("border_color"), "#31c3b5");
  globalThis.fake.files[CONF] = JSON.stringify(picked("pink", null));
  await view.reread();
  assert.equal(view.draw().get("project-region-shop").arg("border_color"), "#e08bbc");
  assert.equal(view.draw().get("project-square-shop").arg("bg"), "#e08bbc");
  globalThis.fake.files[CONF] = JSON.stringify(fixture().projects);
  await view.reread();
  assert.equal(view.draw().get("project-region-shop").arg("border_color"), "#31c3b5");
});
test("a project of one space keeps no label and no region; its row has the square with the project's name; no project, no square", async () => {
  for (const [theme, colour] of [["dark", "#39bcdf"], ["light", "#0081a5"]]) {
    const { root } = await show(theme);
    assert.equal(root.get("project-solo"), undefined);
    assert.equal(root.get("project-region-solo"), undefined);
    const square = root.get("solo-square-spF");
    assert.equal(square.arg("bg"), colour); // "solo" is cyan
    assert.equal(square.arg("tooltip"), "Project Solo");
    assert.equal(square.arg("size"), 9);
    assert.equal(root.get("solo-square-spE"), undefined);
    assert.equal(root.all().filter((el) => String(el.arg("id") ?? "").startsWith("solo-square-")).length, 1);
  }
});
test("a closed member: its dim row is inside the region, flush, and the label counts it", async () => {
  const { root } = await show("dark", { projects: closedMember() });
  const region = root.get("project-region-shop");
  const gone = region.kids.find((k) => String(k.arg("id") ?? "").startsWith("gone-shop-"));
  assert.ok(gone, "the dim row is a child of the region");
  assert.equal(gone.text(), "old-notes · closed");
  assert.equal(indents(region), 0);
  assert.match(root.get("project-shop").text(), /4 spaces, 1 closed/);
});
test("folded: only the label in the region; a click on the label still opens the lead, only the chevron folds", async () => {
  const view = await show("dark", { stored: { "projects.folded": '["shop"]' } });
  const region = view.root.get("project-region-shop");
  assert.deepEqual(region.kids.map((k) => k.arg("id")), ["project-shop"]);
  assert.equal(region.arg("pb"), undefined);
  view.root.get("project-shop").click();
  assert.deepEqual(globalThis.fake.ran.at(-1), ["pane.focus", { pane: "pA1" }]);
  view.root.get("project-fold-shop").click();
  assert.equal(view.store.get("projects.folded"), "[]");
});
test("off (the default) draws the indented groups as before: no region, no square, a 26 px header", async () => {
  for (const settings of [{}, { flat_projects: false }, '{"flat_projects": "yes"}']) {
    const { root } = await show("dark", { settings });
    assert.equal(root.get("project-region-shop"), undefined);
    assert.equal(root.get("project-square-shop"), undefined);
    assert.equal(root.get("solo-square-spF"), undefined);
    assert.equal(root.get("project-shop").arg("h"), 26);
    assert.equal(indents(root), 7); // spA, spB, spC and their four session rows, under the header
  }
});
test("turning flat_projects on and off is drawn at the next read of the file, without a reload", async () => {
  const view = await show("light", { settings: {} });
  assert.equal(view.draw().get("project-region-shop"), undefined);
  globalThis.fake.files[SETTINGS] = '{"flat_projects": true}';
  await view.reread();
  assert.ok(view.draw().get("project-region-shop"));
  globalThis.fake.files[SETTINGS] = null;
  await view.reread();
  assert.equal(view.draw().get("project-region-shop"), undefined);
});
test("the narrow rail and the add-on switched off have no region and no square", async () => {
  const rail = await show("dark", { width: 60 });
  assert.equal(rail.root.get("project-region-shop"), undefined);
  assert.equal(rail.root.all().filter((el) => String(el.arg("id") ?? "").startsWith("solo-square-")).length, 0);
  const off = await show("dark");
  globalThis.fake.shared["addons.off"] = ["projects"];
  const root = off.draw();
  assert.equal(root.get("project-region-shop"), undefined);
  assert.equal(root.all().filter((el) => String(el.arg("id") ?? "").startsWith("solo-square-")).length, 0);
});
test("only a one-space project and no group: the square is still drawn", async () => {
  const f = fixture();
  delete f.projects.projects.shop;
  const tree = (await open({ ...f, settings: { flat_projects: true }, more: { theme: THEMES.dark } })).draw();
  assert.ok(tree.get("solo-square-spF"));
  assert.equal(tree.get("project-region-shop"), undefined);
  assert.equal(tree.get("project-shop"), undefined);
});
