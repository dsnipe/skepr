import test from "node:test";
import assert from "node:assert/strict";
import { open } from "./fake/window.js";

// The real views (views/lists.js, views/spaces.js) on stand-ins: a project whose space was closed and opened again, or only closed,
// stays a group (docs/projects/sidebar-contract.md section 18, SB-45..SB-47). The look itself can only be seen in the window (L-41.x).
const space = (id, name, tabs = [], more = {}) => ({ id, name, folder: `/w/${name.toLowerCase()}`, machine: null, tabs, ...more });
const tab = (id, name = "Assistant") => ({ id, name });
const session = (address, id, tabId, status = "idle") => ({ address, space: id, tab: tabId, pane: `p-${tabId}`, status, focused: false });
const terminal = (address, role = "coordinator") => ({ address, state: "live", program: { key: "claude", agent: true }, labels: role ? { "herdr.role": role } : {} });
const WEB = space("spLead", "Web", [tab("tW")]);
const WEB2 = space("spLead2", "Web", [tab("tW")]);
const DOCS = space("spDocs", "Docs", [tab("tD")]);
const DOCS2 = space("spDocs2", "Docs", [tab("tD")]);
const API = space("spApi", "Api", [tab("tA")]);
const NOTES = space("spOther", "Notes", [tab("tN")]);
const file = (more = {}) => ({
  version: 1,
  machine: "mac-a",
  projects: { shop: { title: "Shop", lead: "spLead", members: ["spDocs", "spApi"] } },
  names: { spLead: "Web", spDocs: "Docs", spApi: "Api" },
  folders: { spLead: "/w/web", spDocs: "/w/docs", spApi: "/w/api" },
  ...more,
});
async function show(spaces, { projects = file(), more = {}, ...rest } = {}) {
  const agents = spaces.flatMap((s) => s.tabs.map((x) => session(`a-${s.id}-${x.id}`, s.id, x.id)));
  const window = {
    spaces,
    agents,
    terminals: agents.map((a) => terminal(a.address, a.tab.startsWith("tBoss") ? null : "coordinator")),
    panes: agents.map((a) => ({ pane: a.pane, tab: a.tab })),
    slots: {},
    tab: null,
  };
  const view = await open({ window, projects, more, ...rest });
  return { ...view, root: view.draw() };
}
const rows = (root) => root.all().map((el) => el.arg("id")).filter((id) => /^(project-shop$|space-sp|gone-)/.test(id ?? ""));
const GONE_DOCS = "gone-shop-mac-a/spDocs";
const GONE_WEB = "gone-shop-mac-a/spLead";
const hint = (root, id) => String(root.get(id)?.arg("tooltip") ?? "");
const opened = () => globalThis.fake.ran.filter(([n]) => n === "openOverlay").map(([, spec]) => spec.props);

test("a closed member: the group stays, a dim row says so under its spaces, the header counts", async () => {
  const { root } = await show([WEB, API, NOTES]);
  assert.deepEqual(rows(root), ["project-shop", "space-spLead", "space-spApi", GONE_DOCS, "space-spOther"]);
  assert.equal(root.get(GONE_DOCS).text(), "Docs · closed");
  assert.equal(root.get(GONE_DOCS).arg("text_color"), "dim");
  assert.match(hint(root, GONE_DOCS), /Repair/);
  assert.match(root.get("project-shop").text(), /^Shop 3 spaces, 1 closed.*Lead$/);
});
test("a project of two spaces with one closed does not vanish", async () => {
  const projects = file();
  projects.projects.shop.members = ["spDocs"];
  const { root } = await show([WEB, NOTES], { projects });
  assert.deepEqual(rows(root), ["project-shop", "space-spLead", GONE_DOCS, "space-spOther"]);
  assert.match(root.get("project-shop").text(), /2 spaces, 1 closed/);
});
test("a click on the closed row opens the Repair card of this project, and selects and writes nothing", async () => {
  const { root } = await show([WEB, API]);
  root.get(GONE_DOCS).click();
  assert.deepEqual(opened().at(-1), { view: "project-plan", action: "repair", changed: false, project: "Shop" });
  assert.deepEqual(globalThis.fake.ran.filter(([n]) => n !== "openOverlay" && n !== "tabs-tasks.newspace-on"), []);
});
test("a folded group hides the dim row and keeps the count on its header", async () => {
  const { root } = await show([WEB, API], { stored: { "projects.folded": '["shop"]' } });
  assert.deepEqual(rows(root), ["project-shop"]);
  assert.match(root.get("project-shop").text(), /3 spaces, 1 closed/);
  assert.doesNotMatch(root.get("project-shop").text(), / 2$| 3$/);
});
test("a drag left over from a release outside the window ends at a press on a dim row: the click only opens Repair", async () => {
  const projects = file();
  projects.projects.tools = { title: "Tools", members: ["spOther", "spGone"] };
  const view = await show([WEB, API, NOTES], { projects });
  view.root.get("project-shop").fire("on_mouse_down", "left"); // dragged out of the window and released there: nothing saw it end
  const row = () => view.draw().get("gone-tools-mac-a/spGone");
  row().fire("on_mouse_down", "left");
  row().fire("on_mouse_move");
  row().fire("on_mouse_up", "left"); // the redraw between them is what plans a drop
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(globalThis.fake.ran.filter(([n]) => n === "space.move"), []);
});
test("two live namesakes: the member is ambiguous, said as such, and the click is Repair too", async () => {
  const { root } = await show([WEB, API, DOCS2, space("spDocs3", "Docs", [], { folder: "/w/docs" })]);
  assert.equal(root.get(GONE_DOCS).text(), "Docs · ambiguous");
  assert.match(root.get("project-shop").text(), /3 spaces, 1 ambiguous/);
  root.get(GONE_DOCS).click();
  assert.equal(opened().at(-1).action, "repair");
});
test("a reopened member is an ordinary row of the group, with a hint on hover; nothing says closed", async () => {
  const { root } = await show([WEB, DOCS2, API]);
  assert.deepEqual(rows(root), ["project-shop", "space-spLead", "space-spDocs2", "space-spApi"]);
  assert.match(hint(root, "space-spDocs2"), /reopened, not saved yet/);
  assert.doesNotMatch(hint(root, "space-spApi"), /reopened/);
  assert.doesNotMatch(root.get("project-shop").text(), /closed|spaces/);
});
test("a file without folders never calls a space reopened: it is closed, the namesake stays outside the group", async () => {
  const projects = file();
  delete projects.folders;
  const { root } = await show([WEB, DOCS2, API], { projects });
  assert.deepEqual(rows(root), ["project-shop", "space-spLead", "space-spApi", GONE_DOCS, "space-spDocs2"]);
});
test("a file that records neither names nor folders still draws; the closed row has the id", async () => {
  const projects = file();
  delete projects.folders;
  delete projects.names;
  const { root } = await show([WEB, API], { projects });
  assert.equal(root.get(GONE_DOCS).text(), "spDocs · closed");
});
test("a closed lead: no Lead button, 'lead closed' on the header, a dim row, and the click folds", async () => {
  const view = await show([DOCS, API]);
  const header = view.root.get("project-shop");
  assert.equal(header.get("project-lead-shop"), undefined);
  assert.match(header.text(), /lead closed/);
  assert.match(header.text(), /3 spaces, 1 closed/);
  assert.equal(view.root.get(GONE_WEB).text(), "Web · closed");
  header.click();
  assert.equal(view.store.get("projects.folded"), '["shop"]');
});
test("an ambiguous lead says 'lead ambiguous'", async () => {
  const { root } = await show([WEB2, space("spLead3", "Web", [], { folder: "/w/web" }), DOCS, API]);
  assert.match(root.get("project-shop").text(), /lead ambiguous/);
});
test("a reopened bare lead keeps its Lead button, and the button opens it", async () => {
  const { root } = await show([WEB2, DOCS, API]);
  const header = root.get("project-shop");
  header.get("project-lead-shop").click();
  assert.deepEqual(globalThis.fake.ran.at(-1), ["pane.focus", { pane: "p-tW" }]);
});
test("a reopened tab lead: the button opens its tab", async () => {
  const projects = file();
  projects.projects.shop.lead = "tab:spLead#Boss";
  const lead = space("spLead2", "Web", [tab("tW"), tab("tBoss", "Boss")]);
  const { root } = await show([lead, DOCS, API], { projects });
  root.get("project-lead-shop").click();
  assert.deepEqual(globalThis.fake.ran.at(-1), ["pane.focus", { pane: "p-tBoss" }]);
});
test("a reopened lead is said on the header of a project of one space", async () => {
  const projects = file();
  projects.projects.shop.members = [];
  const { root } = await show([WEB2, NOTES], { projects });
  assert.ok(root.get("project-shop"));
  assert.ok(root.get("project-lead-shop"));
});
test("a pinned session of a reopened member keeps its project tag, and its space row the pin mark", async () => {
  const { root } = await show([WEB, DOCS2, API], { stored: { pins: '["a-spDocs2-tD"]' } });
  assert.equal(root.get("pin-tag-a-spDocs2-tD").text(), "Shop");
  assert.ok(root.get("pin-mark-spDocs2"));
});
test("while this machine's layout is still loading nothing is called closed", async () => {
  const { root } = await show([WEB, API], { more: { machines: [{ name: null, layout: "loading" }] } });
  assert.deepEqual(rows(root), ["project-shop", "space-spLead", "space-spApi"]);
  assert.doesNotMatch(root.get("project-shop").text(), /closed/);
});
test("the project menu offers Repair… for a closed, a reopened and an ambiguous member, and not when all are open", async () => {
  const stale = async (spaces) => {
    const { root } = await show(spaces);
    root.get("project-shop").calls.find((c) => c[0] === "on_mouse_down" && c[1] === "right")[2]({}, { stop_propagation() {} });
    return opened().at(-1).stale;
  };
  assert.equal(await stale([WEB, API]), true);
  assert.equal(await stale([WEB, DOCS2, API]), true);
  assert.equal(await stale([WEB, API, DOCS2, space("spDocs3", "Docs", [], { folder: "/w/docs" })]), true);
  assert.equal(await stale([WEB, DOCS, API]), false);
});
test("Repair… is offered for a space of a connected machine that is reopened or closed, as its section draws it", async () => {
  const projects = {
    version: 1, machine: "mac-a",
    projects: { shop: { title: "Shop", members: ["far/spOne", "far/spTwo"] } },
    names: { "far/spOne": "One", "far/spTwo": "Two" }, folders: { "far/spOne": "/1", "far/spTwo": "/2" },
  };
  const far = (id, name, folder) => space(id, name, [], { machine: "far", folder });
  const stale = async (second) => {
    const { root } = await show([NOTES, far("far/spOne", "One", "/1"), ...second], { projects, more: { machines: [{ name: null, layout: "ready" }, { name: "far", layout: "ready" }] } });
    root.get("project-shop").calls.find((c) => c[0] === "on_mouse_down" && c[1] === "right")[2]({}, { stop_propagation() {} });
    return opened().at(-1).stale;
  };
  assert.equal(await stale([far("far/spNew", "Two", "/2")]), true); // reopened
  assert.equal(await stale([]), true); // closed
  assert.equal(await stale([far("far/spTwo", "Two", "/2")]), false);
});
test("a space the file records under its own id never reads 'not saved yet', though an old id stands for it too", async () => {
  const projects = file();
  projects.projects.shop.members = ["spDocs", "spDocs2"];
  projects.names.spDocs2 = "Docs";
  projects.folders.spDocs2 = "/w/docs";
  const { root } = await show([WEB, DOCS2], { projects });
  assert.doesNotMatch(hint(root, "space-spDocs2"), /reopened/);
});
test("the narrow rail and a broken file draw no dim row", async () => {
  for (const more of [{ width: 60 }, { projects: "{" }]) assert.deepEqual(rows((await show([WEB, API], more)).root).filter((id) => !id.startsWith("space-")), []);
});
test("a draw asks nothing outside the window: no hc, no program, no file read, and the structure is worked out once", async () => {
  const view = await show([WEB, DOCS2, NOTES]);
  const before = [(globalThis.fake.asked ?? []).length, globalThis.fake.read.length, globalThis.fake.ran.length];
  const kept = [...view.lists.spaces.structures.values()];
  view.draw();
  view.draw();
  assert.deepEqual([(globalThis.fake.asked ?? []).length, globalThis.fake.read.length, globalThis.fake.ran.length], before);
  assert.deepEqual([...view.lists.spaces.structures.values()], kept);
  assert.ok([...view.lists.spaces.structures.values()].every((v, i) => v === kept[i]));
});
test("a space that opens again takes the closed row's place once its own row is drawn: the group never blinks out", async () => {
  const projects = file();
  projects.projects.shop.members = ["spDocs"];
  const view = await show([WEB], { projects });
  assert.ok(view.root.get(GONE_DOCS));
  globalThis.fake.spaces.push({ ...DOCS2, index: 2, active: false, status: null });
  const reads = globalThis.fake.read.length;
  const waiting = view.draw(); // the sidebar holds a new space back until its git is read (at most 1.5 s)
  assert.deepEqual(rows(waiting), ["project-shop", "space-spLead", GONE_DOCS]);
  view.lists.spaces.shown.add("spDocs2");
  assert.deepEqual(rows(view.draw()), ["project-shop", "space-spLead", "space-spDocs2"]);
  assert.equal(globalThis.fake.read.length, reads);
});
test("a recorded space that is open but not drawn yet is never called closed", async () => {
  const view = await show([WEB, API]);
  globalThis.fake.spaces.push({ ...DOCS, index: 3, active: false, status: null });
  const root = view.draw();
  assert.equal(root.get(GONE_DOCS), undefined);
});

test("a right click on a space opens Skepr's menu for that space (it has Space settings…), not Herdr's own (SF-192)", async () => {
  const { root } = await show([WEB, DOCS, API, NOTES]);
  for (const id of ["spLead", "spDocs", "spOther"]) {
    root.get("space-" + id).fire("on_mouse_down", "right");
    const spec = globalThis.fake.ran.filter(([n]) => n === "openOverlay").at(-1)[1];
    assert.equal(spec.mod, "menu-tasks");
    assert.equal(spec.kind, "popup");
    assert.deepEqual(spec.props, { tab: "space", target: { id }, ...(id === "spOther" ? { project: true, to: [{ title: "Shop", colour: spec.props.to?.[0].colour }] } : { member: "Shop", to: [] }) }, "a space of no project is offered to become one, a project's to leave it");
    assert.ok(spec.height >= 6 * 32 + 9 + 10, "room for all six rows");
  }
});
