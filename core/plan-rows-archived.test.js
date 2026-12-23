// The Plan's rows grow with the tasks, not their square (SF-73): a list of about 830 tasks, most archived and many with a
// goal, once made a tasks-by-number table for every one of them. Counted, not timed: every read of a task's fields at 100
// and at 700 archived tasks.
import { expect, test } from "bun:test";
import { planRows } from "./plan-view.js";

let reads = 0;
const counted = (t) => new Proxy(t, { get: (o, k) => { reads++; return o[k]; } });
const list = (archived) => ({
  machine: null, folder: "/w/a", slug: "a", prefix: "A", name: "a", slots: 2,
  tasks: Array.from({ length: 6 + archived }, (_, i) => counted(i < 3 ? { id: i + 1, title: "Later", state: "todo", goal: "G" }
    : i < 6 ? { id: i + 1, title: "Queued", state: "queued", after: [1] }
    : { id: i + 1, title: "Done", state: "done", archived: 5000 + i, goal: i % 2 ? "G" : "H" })),
});
const work = (archived, goals) => {
  const l = list(archived);
  reads = 0;
  const out = planRows({ lists: [l], view: null, bucket: () => "p:a", goals });
  return { reads, out };
};

for (const goals of ["auto", "off"]) {
  test(`plan rows, goals ${goals}: the reads grow with the archived tasks, not their square`, () => {
    const small = work(100, goals), big = work(700, goals);
    expect(big.reads / small.reads).toBeLessThan(10); // seven times the tasks: about seven times the reads
    expect(big.out.rows.later.length).toBe(small.out.rows.later.length);
  });
}
