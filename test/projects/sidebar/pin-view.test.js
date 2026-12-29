import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { open } from "./fake/window.js";

// The real views (views/lists.js, views/spaces.js) on stand-ins: a pinned session keeps its project as a tag on its row in the Pinned
// group, and the space row inside the project's group says how many of its sessions are pinned above (SB-25..SB-27). The look
// itself (pixels, colours) can only be seen in the window (L-34.1).
const fixture = () => JSON.parse(readFileSync(new URL("../fixtures/sidebar-pins-view/shop.json", import.meta.url), "utf8"));
const show = async (pins, more = {}) => {
  const given = fixture();
  given.window.spaces.find((s) => s.id === "spB").active = true; // the open space lists its sessions
  const view = await open({ ...given, stored: pins ? { pins: JSON.stringify(pins) } : {}, ...more });
  return { ...view, root: view.draw() };
};
const found = (root, prefix) => root.all().filter((el) => String(el.arg("id") ?? "").startsWith(prefix));
const order = (root) => root.all().map((el) => el.arg("id")).filter((id) => /^(project-shop|space-sp|ag-)/.test(id ?? ""));

test("no pin: no tag and no mark, and the rows are what they were", async () => {
  const { root } = await show(null);
  assert.equal(found(root, "pin-tag-").length + found(root, "pin-mark-").length, 0);
  assert.deepEqual(order(root), ["project-shop", "space-spA", "space-spB", "ag-t2", "ag-t3", "space-spC", "space-spF", "space-spE"]);
});
test("a pinned member session: it stays in the Pinned group with the project as a tag, the space row says 1 pinned above", async () => {
  const { root } = await show(["t2"]);
  const ids = order(root);
  assert.equal(ids[0], "ag-t2"); // above every space, as pins always were
  assert.equal(ids.filter((id) => id === "ag-t2").length, 1);
  assert.equal(root.get("pin-tag-t2").text(), "Shop");
  assert.equal(root.get("pin-tag-t2").arg("tooltip"), "Project Shop");
  const mark = root.get("pin-mark-spB");
  assert.equal(mark.arg("tooltip"), "1 pinned above");
  assert.deepEqual(mark.icons(), ["pin"]);
  assert.equal(mark.text(), "");
  assert.equal(found(root, "pin-mark-").length, 1);
  assert.ok(ids.indexOf("ag-t3") > ids.indexOf("space-spB")); // the other session stays under its space
});
test("two pinned in one space: the mark counts, and every pinned row has its tag", async () => {
  const { root } = await show(["t2", "t3"]);
  assert.equal(root.get("pin-mark-spB").text(), "2");
  assert.equal(root.get("pin-mark-spB").arg("tooltip"), "2 pinned above");
  assert.equal(found(root, "pin-tag-").length, 2);
});
test("a pin in the lead space or another member marks that space's row", async () => {
  const { root } = await show(["t4"]);
  assert.ok(root.get("pin-mark-spC"));
  assert.equal(root.get("pin-mark-spB"), undefined);
});
test("a session outside every project is drawn as before", async () => {
  for (const pin of ["t5"]) {
    const { root } = await show([pin]);
    assert.equal(found(root, "pin-tag-").length + found(root, "pin-mark-").length, 0, pin);
    assert.equal(order(root)[0], "ag-" + pin);
  }
});
test("a session of a one-space project: its tag and the mark on its space, as in any project", async () => {
  const { root } = await show(["t6"]);
  assert.equal(root.get("pin-tag-t6").text(), "Solo");
  assert.ok(root.get("pin-mark-spF"));
  assert.equal(found(root, "pin-mark-").length, 1);
});
test("the pinned lead keeps its meaning: no tag, no mark", async () => {
  const { root } = await show(["t1"]);
  assert.equal(found(root, "pin-tag-").length + found(root, "pin-mark-").length, 0);
});
test("a tab lead: its session (t2, the header's) gets neither tag nor mark, a member's session in the same project does", async () => {
  const f = JSON.parse(readFileSync(new URL("../fixtures/sidebar/header-tab-lead-working.json", import.meta.url), "utf8"));
  const lead = await open({ ...f, stored: { pins: '["t2"]' } });
  const rootLead = lead.draw();
  assert.equal(found(rootLead, "pin-tag-").length + found(rootLead, "pin-mark-").length, 0);
  const member = await open({ ...f, stored: { pins: '["t5"]' } });
  const rootMember = member.draw();
  assert.equal(rootMember.get("pin-tag-t5").text(), "Shop");
  assert.ok(rootMember.get("pin-mark-spB"));
  assert.equal(found(rootMember, "pin-mark-").length, 1);
});
test("unpin: the tag and the mark go with the pin", async () => {
  const view = await show(["t2"]);
  assert.ok(view.root.get("pin-tag-t2"));
  view.lists.agents.setPins([]);
  const root = view.draw();
  assert.equal(found(root, "pin-tag-").length + found(root, "pin-mark-").length, 0);
  assert.ok(order(root).includes("ag-t2"));
});
test("the tag has the lead's sign, or the icon the project chose", async () => {
  assert.deepEqual((await show(["t2"])).root.get("pin-tag-t2").icons(), ["lead-cells-14"]);
  const projects = fixture().projects;
  projects.projects.shop.icon = "🛒";
  const tag = (await show(["t2"], { projects })).root.get("pin-tag-t2");
  assert.deepEqual([tag.icons(), tag.text()], [[], "🛒 Shop"]);
});
test("a long title is shortened with an ellipsis and never wraps", async () => {
  const f = fixture();
  f.projects.projects.shop.title = "A very long project title that cannot fit";
  const { root } = await show(["t2"], { projects: f.projects });
  const text = root.get("pin-tag-t2").text();
  assert.ok(text.endsWith("…") && [...text].length <= 20, text);
  assert.equal(root.get("pin-tag-t2").arg("tooltip"), "Project A very long project title that cannot fit");
  assert.ok(root.get("pin-tag-t2").kids.at(-1).calls.some((c) => c[0] === "truncate"));
});
test("the narrow rail has no tag and no mark", async () => {
  const { root } = await show(["t2"], { width: 60, more: { layout: { id: "sidebar", size: { px: 60 } } } });
  assert.equal(found(root, "pin-tag-").length + found(root, "pin-mark-").length, 0);
});
test("projects.json missing or broken: pinned rows as before", async () => {
  for (const projects of ["", "{"]) {
    const { root } = await show(["t2"], { projects });
    assert.equal(found(root, "pin-tag-").length + found(root, "pin-mark-").length, 0);
  }
});

// HP-32 meets HP-34: a member that was closed and opened again (the project still names its old id) does not hide the pin tag and the
// mark, and the same project's menu still offers Repair… (SB-28).
test("a project with a closed member still draws its pin tag and mark, and its menu has Repair…", async () => {
  const projects = fixture().projects;
  projects.projects.shop.members.push("spZ");
  projects.names = { spZ: "old-notes" };
  const { root } = await show(["t2"], { projects });
  assert.equal(root.get("pin-tag-t2").text(), "Shop");
  assert.ok(root.get("pin-mark-spB"));
  root.get("project-shop").calls.find((c) => c[0] === "on_mouse_down" && c[1] === "right")[2]({}, { stop_propagation() {} });
  const spec = globalThis.fake.ran.filter(([n]) => n === "openOverlay").at(-1)[1];
  assert.equal(spec.props.stale, true);
  assert.equal(spec.height, 245);
});
