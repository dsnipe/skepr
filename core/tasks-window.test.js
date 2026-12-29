// The Tasks window mod (mods/tasks/main.js) can't run here (no herdr-app window), so a method that holds a rule is cut out of its
// text and run with stubs, as test/test_chat_refocus.py does for chat (SF-36).
import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { kindOfNeeds } from "./waits.js";

const text = readFileSync(new URL("../mods/tasks/main.js", import.meta.url), "utf8");
const method = (name) => {
  const start = text.indexOf(`\n  ${name}(`);
  if (start < 0) throw new Error(`no method ${name}`);
  const end = text.indexOf("\n  }\n", start);
  return text.slice(start, end + 4).replace(/^\n/, "");
};
const refOf = (list, t) => `${list.prefix}-${t.id}`;
const machineOf = (a) => (a?.includes("/") ? a.split("/")[0] : null);
// the class body of the pieces under test, over a stub "this"
const make = (extra = {}) => {
  const Body = new Function("refOf", "machineOf", "kindOfNeeds", "peekTerminal", "toAgent", "terminals", "taskKey", `return class {
    ${method("index")}
    ${method("waitOf")}
    ${method("taskOfRef")}
    ${method("taskOfTerminal")}
    ${method("toTerminal")}
  }`);
  const calls = [];
  const K = Body(refOf, machineOf, kindOfNeeds, (...a) => calls.push(["peek", ...a]), (a) => calls.push(["agent", a]), () => [], (l, t) => `${l.slug}#${t.id}`);
  const o = new K();
  Object.assign(o, { asks: new Map(), lists: [], ...extra });
  return { o, calls };
};
const list = { machine: null, folder: "/f", slug: "f", prefix: "SF", tasks: [{ id: 7, title: "Fix", needs_since: 5000 }] };

test("a Needs-you item's kind and since: an ask's own time, a task's needs_since, else when it was seen", () => {
  const { o } = make();
  o.lists = [list];
  o.terminals = undefined;
  expect(o.waitOf({ kind: "ask", id: "t1.1799999000.9", at: 1799999000000 })).toEqual({ kind: "question", since: 1799999000000 });
  o.asks.set("t1.1.9", { kind: "plan" });
  expect(o.waitOf({ kind: "ask", id: "t1.1.9", at: 1000 })).toEqual({ kind: "plan", since: 1000 });
  o.asks.set("t1.2.9", { kind: "permission" });
  expect(o.waitOf({ kind: "ask", id: "t1.2.9", at: 2000 }).kind).toBe("permission");
  // a task's item: its needs_since is better than the item's own time
  expect(o.waitOf({ kind: "stopped", folder: "/f", ref: "SF-7", at: 9000 })).toEqual({ kind: "stopped", since: 5000 });
  expect(o.waitOf({ kind: "check", folder: "/f", ref: "SF-7", at: 9000 }).kind).toBe("attention");
  expect(o.waitOf({ kind: "waiting", folder: "/f", ref: "SF-7", needs: "provider", at: 9000 }).kind).toBe("provider");
  expect(o.waitOf({ kind: "waiting", folder: "/f", ref: "SF-7", needs: "review", why: "Out of review rounds", at: 9000 }).kind).toBe("review");
  expect(o.waitOf({ kind: "waiting", folder: "/f", ref: "SF-7", needs: "reply", why: "Waits for your reply", at: 9000 }).kind).toBe("reply");
  // no task found: the item's own time
  expect(o.waitOf({ kind: "stopped", folder: "/other", ref: "SF-9", at: 9000 })).toEqual({ kind: "stopped", since: 9000 });
});

test("a question whose card is gone (a blocked terminal) is 'terminal'", () => {
  const { o } = make();
  expect(o.waitOf({ kind: "blocked", terminal: "t1", at: 4000 })).toEqual({ kind: "terminal", since: 4000 });
});

test("its row opens the terminal: a task worker's raw screen, any other agent where it is", () => {
  const { o, calls } = make();
  const k = { address: "w1", labels: { "herdr.task": "f#7" } };
  o.terminalsNow = [k];
  // terminals() is a module function in main.js: give the method one through its closure
  const run = (address, ks) => {
    const B = new Function("terminals", "refOf", "machineOf", "peekTerminal", "toAgent", `return class { ${method("toTerminal")} taskRef() { return "SF-7"; } taskTitle() { return "Fix"; } }`);
    const calls2 = [];
    const o2 = new (B(() => ks, refOf, machineOf, (...a) => calls2.push(["peek", ...a]), (a) => calls2.push(["agent", a])))();
    o2.toTerminal(address);
    return calls2;
  };
  expect(run("w1", [k])).toEqual([["peek", "w1", "SF-7", "Fix"]]);
  expect(run("a1", [{ address: "a1", labels: {} }])).toEqual([["agent", "a1"]]);
  expect(calls).toEqual([]);
});

test("the row's wording for a question nothing holds, in the file", () => {
  expect(text).toContain('const IN_TERMINAL = "Answer in the terminal"');
  expect(text).toContain('case "blocked": return v(needDot(), who(x.terminal), go, this.taskRef(x.terminal), IN_TERMINAL,\n        { action: this.terminalButton(x.key, x.terminal, t) });');
  expect(text).toContain('if (x.kind === "blocked") return () => this.toTerminal(x.terminal);');
});
