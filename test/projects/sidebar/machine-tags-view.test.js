import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { open } from "./fake/window.js";

// Machines as a small tag (SB-57, setting machine_tags, contract section 22), drawn by the real views on the stand-ins, with flat_projects and
// project_scope on and off: with two or more machines a space of another machine has a dim tag with the machine's name after its name and the
// machine header row is gone. Golden: test/projects/fixtures/sidebar-machine-tags-view/<case>.txt (UPDATE_GOLDEN=1 writes it again).
// The look itself (pixels) can only be seen in the window (L-SF34.1).
const GOLDEN = fileURLToPath(new URL("../fixtures/sidebar-machine-tags-view/", import.meta.url));
const ALL = { flat_projects: true, project_scope: true, machine_tags: true };

// This computer: home, a project "shop" of two spaces (s1, s2), notes. vm-b: api, web. vm-c: nothing open (asleep, or connected).
function world({ both = false } = {}) {
  const ids = ["home", "s1", "s2", "notes", "vm-b/api", "vm-b/web", ...(both ? ["vm-b/misc"] : [])];
  const window = {
    spaces: ids.map((id) => ({ id, name: id.replace(/^vm-b\//, ""), machine: id.startsWith("vm-b/") ? "vm-b" : null, active: id === "s1", tabs: [{ id: `t-${id}`, name: "Assistant" }] })),
    agents: ids.map((id) => ({ address: id, space: id, tab: `t-${id}`, pane: `p-${id}`, status: "idle", focused: false })),
    terminals: ids.map((id) => ({ address: id, state: "live", program: { key: "claude", name: "Claude Code", agent: true }, labels: {} })),
    panes: ids.map((id) => ({ pane: `p-${id}`, tab: `t-${id}` })),
    slots: {},
    tab: null,
  };
  return { window, projects: { version: 1, machine: "mac-a", projects: { shop: { title: "Shop", lead: "s1", members: both ? ["s2", "vm-b/api", "vm-b/web"] : ["s2"] } } } };
}
const READY = [{ name: null, layout: "ready" }, { name: "vm-b", layout: "ready" }, { name: "vm-c", layout: "ready" }];
const show = async ({ settings = ALL, width = 391, states = { "vm-b": "connected", "vm-c": "connected" }, machines = READY, both = false, stored = {} } = {}) => {
  const view = await open({ ...world({ both }), settings, width, stored, more: { appSettings: { dark: true }, machines } });
  view.lists.spaces.machines = Object.entries(states).map(([name, state]) => ({ name, state }));
  return { ...view, root: view.draw() };
};

// The list's top-level rows as words: a region and its spaces, a space with its tag, a machine header, a note line.
const words = (el) => el.text().replace(/\s+/g, " ").trim();
function lines(root) {
  const out = [];
  const space = (el, pad) => out.push(`${pad}${el.arg("id")}: ${words(el)}`);
  for (const k of root.get("spaces-list").kids) {
    const id = k.arg("id") ?? "";
    if (id.startsWith("ag-")) continue;
    if (id.startsWith("project-region-")) {
      out.push(`region ${id.slice(15)}${k.kids.length === 1 ? " (folded)" : ""}: ${words(k.kids[0])}`);
      for (const kid of k.kids) if ((kid.arg?.("id") ?? "").startsWith("space-")) space(kid, "  ");
    } else if (id.startsWith("space-")) space(k, "");
    else if (id) out.push(`${id}: ${words(k)}`);
  }
  return out;
}
const tagOf = (root, id) => root.get(`machine-tag-${id}`);
const CASES = {
  "tags-flat-scope": {},
  "tags-flat-only": { settings: { flat_projects: true, machine_tags: true } },
  "tags-plain": { settings: { machine_tags: true } },
  "off-flat-scope": { settings: { flat_projects: true, project_scope: true } },
  "off-plain": { settings: {} },
  "tags-asleep": { states: { "vm-b": "asleep", "vm-c": "asleep" } },
  "tags-connecting": { states: { "vm-b": "connected", "vm-c": "connecting" } },
  "tags-rail": { width: 76 },
  "tags-two-machines-project": { both: true },
  "tags-two-machines-project-folded": { both: true, stored: { "projects.folded": '["shop"]' } },
  "tags-unlisted-machine": { states: {} },
};
for (const [name, args] of Object.entries(CASES))
  test(`golden rendering of the machine tags: ${name}`, async () => {
    const { root } = await show(args);
    const file = `${GOLDEN}${name}.txt`;
    const got = lines(root).join("\n") + "\n";
    if (process.env.UPDATE_GOLDEN === "1") {
      mkdirSync(GOLDEN, { recursive: true });
      writeFileSync(file, got);
    }
    assert.ok(existsSync(file), `golden missing: ${file} (UPDATE_GOLDEN=1 writes it)`);
    assert.equal(got, readFileSync(file, "utf8"));
  });

test("on with two machines: no machine header row, a dim 11 px tag after the name of a space of another machine, none on this computer's", async () => {
  const { root } = await show();
  assert.equal(root.get("machine-local"), undefined);
  assert.equal(root.get("machine-vm-b"), undefined);
  const tag = tagOf(root, "vm-b/api");
  assert.equal(words(tag), "vm-b");
  assert.equal(tag.arg("text_size"), 11);
  assert.equal(tag.arg("text_color"), "dim");
  assert.equal(tagOf(root, "home"), undefined);
  assert.equal(tagOf(root, "s2"), undefined);
});

test("off (the default): the headers and the fold stay, no tag; the setting is read from sidebar.json", async () => {
  const { root } = await show({ settings: { flat_projects: true, project_scope: true } });
  assert.ok(root.get("machine-local") && root.get("machine-vm-b"));
  assert.equal(tagOf(root, "vm-b/api"), undefined);
  const none = await show({ settings: null });
  assert.ok(none.root.get("machine-vm-b"));
  assert.equal(tagOf(none.root, "vm-b/api"), undefined);
});

test("a folded machine (machines.folded) does not hide its spaces under the tag, and the store keeps it", async () => {
  const view = await open({ ...world(), settings: ALL, width: 391, stored: { "machines.folded": '["vm-b"]' }, more: { appSettings: { dark: true }, machines: READY } });
  const root = view.draw();
  assert.ok(root.get("space-vm-b/api") && root.get("space-vm-b/web"));
  assert.equal(view.store.get("machines.folded"), '["vm-b"]');
  const off = await open({ ...world(), settings: { flat_projects: true }, width: 391, stored: { "machines.folded": '["vm-b"]' }, more: { appSettings: { dark: true }, machines: READY } });
  assert.equal(off.draw().get("space-vm-b/api"), undefined); // as before: folded
});

test("one machine only: nothing to tell apart, no tag and no header", async () => {
  const view = await open({ window: { spaces: [{ id: "home", name: "home", machine: null, active: true, tabs: [] }], agents: [], terminals: [], panes: [], slots: {}, tab: null }, projects: { version: 1, machine: "mac-a", projects: {} }, settings: ALL, width: 391, more: { appSettings: { dark: true }, machines: [{ name: null, layout: "ready" }] } });
  const root = view.draw();
  assert.equal(root.get("machine-local"), undefined);
  assert.equal(root.all().filter((el) => (el.arg("id") ?? "").startsWith("machine-tag-")).length, 0);
});

test("an asleep machine's spaces keep a dim look: the name dim, the tag says why; a machine with no open space is one dim line at the end", async () => {
  const { root } = await show({ states: { "vm-b": "asleep", "vm-c": "asleep" } });
  assert.equal(words(tagOf(root, "vm-b/api")), "vm-b · asleep");
  assert.equal(root.get("space-vm-b/api").all().find((el) => el.text?.() === "api" && el.arg("text_color"))?.arg("text_color"), "dim");
  const awake = await show();
  assert.equal(awake.root.get("space-vm-b/api").all().find((el) => el.text?.() === "api" && el.arg("text_color"))?.arg("text_color"), "foreground");
  assert.equal(words(root.get("machine-note-vm-c")), "vm-c · asleep");
  assert.equal(words(awake.root.get("machine-new-vm-c")), "New space on vm-c");
});

test("the machine's + action is gone: New space on a machine is the New space dialog's Machine choice", async () => {
  const { root } = await show();
  assert.equal(root.all().filter((el) => (el.arg("id") ?? "").startsWith("machine-add-")).length, 0);
  assert.ok(root.get("machine-new-vm-c")); // the line of an empty machine still makes a space there
});

test("a project on two machines: the other machine's label has the tag, folded or open, and this computer's has none", async () => {
  const { root } = await show({ both: true });
  const labels = root.all().filter((el) => el.arg("id") === "project-shop");
  assert.equal(labels.length, 2);
  assert.equal(root.get("project-tag-shop-vm-b").arg("text_size"), 11);
  assert.equal(words(root.get("project-tag-shop-vm-b")), "vm-b");
  assert.equal(root.all().filter((el) => (el.arg("id") ?? "").startsWith("project-tag-")).length, 1);
  const folded = await show({ both: true, stored: { "projects.folded": '["shop"]' } });
  assert.equal(folded.root.all().filter((el) => el.arg("id") === "project-shop").length, 2);
  assert.ok(folded.root.get("project-tag-shop-vm-b"));
  const off = await show({ both: true, settings: { flat_projects: true, project_scope: true } });
  assert.equal(off.root.all().filter((el) => (el.arg("id") ?? "").startsWith("project-tag-")).length, 0);
});

test("under a picked scope the other machine's dashed line has the tag", async () => {
  const view = await show({ both: true, stored: { "lists.scope": "shop" } });
  const root = view.root;
  const lines = root.all().filter((el) => /^scope-line(-vm-b)?$/.test(el.arg("id") ?? ""));
  const tags = root.all().filter((el) => (el.arg("id") ?? "").startsWith("scope-line-tag-"));
  assert.equal(lines.length, 2); // this computer's, and vm-b's (its loose space "misc")
  assert.deepEqual(tags.map(words), ["vm-b"]);
  assert.equal(root.all().filter((el) => el.arg("id") === "scope-line-tag-null").length, 0); // this computer's line has none
  assert.equal(root.all().filter((el) => (el.arg("id") ?? "").startsWith("machine-vm-")).length, 0);
});

test("a machine that hc machine ls does not list is judged as the old header did: not connected, dim and \"asleep\"", async () => {
  const { root } = await show({ states: {} });
  assert.equal(words(tagOf(root, "vm-b/api")), "vm-b · asleep");
});

test("a worktree row has no tag of its own and an asleep machine dims it; the label and line tags come from machineTag", async () => {
  const { lists } = await show({ states: { "vm-b": "asleep", "vm-c": "connected" } });
  const spaces = lists.spaces;
  assert.equal(spaces.machineTag("vm-b", "└─"), null);
  assert.deepEqual(spaces.machineTag("vm-b"), { name: "vm-b", state: "asleep" });
  assert.equal(spaces.machineTag(null), null);
  assert.equal(spaces.machineAway("vm-b"), "asleep");
  assert.equal(spaces.machineAway("vm-c"), null);
});

test("the rail draws no tag and no machine line", async () => {
  const { root } = await show({ width: 76 });
  assert.equal(root.all().filter((el) => /^(machine-tag-|machine-note-|machine-new-vm|machine-vm)/.test(el.arg("id") ?? "")).length, 0);
});
