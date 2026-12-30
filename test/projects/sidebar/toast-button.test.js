import test from "node:test";
import assert from "node:assert/strict";
import "./fake/window.js";

// The window's toasts (mods/toasts): an action with a label of its own is a button that says it.
async function toasts(list) {
  globalThis.fake = { shared: { toasts: list }, ran: [], theme: {} };
  const { default: Toasts } = await import("../../../mods/toasts/main.js");
  const view = new Toasts();
  view.init({}, { notify() {}, spawn() {}, timer: { every() {} } });
  return () => view.render().get("toasts");
}
const toast = (more) => ({ id: 1, title: "Deleted Shop", body: "All its spaces are still open.", ...more });

test("a toast whose action has a label shows the button; it runs the action once and closes the toast", async () => {
  const draw = await toasts([toast({ action: { name: "projects-sidebar.undo-1", label: "Undo" } })]);
  assert.match(draw().text(), /Undo$/);
  assert.equal(draw().get("toast-action-1").click().stopped, true);
  assert.deepEqual(globalThis.fake.ran, [["projects-sidebar.undo-1", {}]]);
  assert.deepEqual(globalThis.fake.shared.toasts, []);
});

test("an action without a label is the toast's click and no button", async () => {
  const draw = await toasts([toast({ action: { name: "agent.focus", args: { pane: "p1" } } })]);
  assert.equal(draw().get("toast-action-1"), undefined);
  draw().get("toast-1").click();
  assert.deepEqual(globalThis.fake.ran, [["agent.focus", { pane: "p1" }]]);
});
