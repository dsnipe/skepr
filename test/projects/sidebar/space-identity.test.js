import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { resolve, aliases, fileInputs } from "../../../mods/projects-sidebar/space-identity.js";

// The JavaScript twin of lib/hp/identity.py (PJ-44): both run the same files, test/projects/unit/test_identity.py in Python.
const DIR = fileURLToPath(new URL("../fixtures/space-identity", import.meta.url));
const read = (name) => JSON.parse(readFileSync(`${DIR}/${name}`, "utf8"));
const cases = readdirSync(DIR).filter((n) => n.endsWith(".expected.json")).map((n) => n.slice(0, -".expected.json".length)).sort();
const run = (data) =>
  resolve({ recorded: data.recorded, names: data.names, folders: data.folders, live: data.live, local: data.local, complete: data.complete, holders: data.holders, machines: data.machines });

test("every golden case has both files and there are enough", () => {
  assert.ok(cases.length >= 15);
  for (const name of readdirSync(DIR)) if (!name.endsWith(".expected.json")) assert.ok(cases.includes(name.slice(0, -".json".length)), name);
});

test("resolve equals the golden for every fixture, and changes nothing it was given", () => {
  for (const name of cases) {
    const data = read(`${name}.json`);
    const before = JSON.stringify(data);
    assert.deepEqual(run(data), read(`${name}.expected.json`), name);
    assert.equal(JSON.stringify(data), before, name);
  }
});

test("an id only a weaker source shows is open and never a candidate", () => {
  const given = { recorded: { "m/sp1": ["shop"], "m/sp9": ["shop"] }, names: { "m/sp1": "Docs", "m/sp9": "Api" }, folders: { "m/sp1": "/d", "m/sp9": "/a" }, local: "m", complete: true };
  const got = resolve({ ...given, live: [["m/sp2", "Other", "/o"]], openIds: ["m/sp9", "m/sp3"] });
  assert.deepEqual([got["m/sp9"].state, got["m/sp9"].live, got["m/sp1"].state], ["live", "m/sp9", "closed"]);
  assert.equal(resolve({ ...given, live: [], openIds: ["m/sp3"] })["m/sp1"].reason, "cannot-tell");
});

test("aliases: live id to recorded id, for reopened ones only", () => {
  const got = run(read("reopened.json"));
  assert.deepEqual(aliases(got), { "mac-a/sp22222222": "mac-a/sp11111111" });
  assert.deepEqual(aliases(run(read("live.json"))), {});
});

test("fileInputs: leads, members and link ends are recorded, leads and members hold, home holds as the empty name", () => {
  const root = {
    machine: "m",
    projects: {
      shop: { lead: "tab:sp1#Boss", members: ["sp2", "far/sp3", "tab:sp9#x", 5], links: [{ from: "space:sp4", to: "tab:sp5#t" }, { from: "role:lead", to: 3 }, null] },
      bare: "junk",
    },
    home: ["sp6", null],
    names: { sp1: "A", "m/sp2": "B", sp7: 7 },
    folders: { "m/sp1": "/a", sp2: "", sp3: null },
  };
  assert.deepEqual(fileInputs(root, "other"), {
    recorded: { "m/sp1": ["shop"], "m/sp2": ["shop"], "far/sp3": ["shop"], "m/sp4": ["shop"], "m/sp5": ["shop"], "m/sp6": [""] },
    holders: { "m/sp1": ["shop"], "m/sp2": ["shop"], "far/sp3": ["shop"], "m/sp6": [""] },
    names: { "m/sp1": "A", "m/sp2": "B" },
    folders: { "m/sp1": "/a", "m/sp2": "" },
  });
});

// The cost (item 4 of the task): counted in reads of the window's rows, never in time. 50 recorded spaces, all reopened, 50 live rows.
test("resolving 50 spaces reads each row of the window a fixed number of times, not once per recorded id", () => {
  const recorded = {}, names = {}, folders = {};
  let reads = 0;
  const live = [];
  for (let i = 0; i < 50; i += 1) {
    recorded[`m/old${i}`] = ["shop"];
    names[`m/old${i}`] = `S${i}`;
    folders[`m/old${i}`] = `/s/${i}`;
    live.push(new Proxy([`m/new${i}`, `S${i}`, `/s/${i}`], { get: (row, key) => ((reads += key === "0" || key === "1" || key === "2" ? 1 : 0), row[key]) }));
  }
  const got = resolve({ recorded, names, folders, live, local: "m", complete: true, holders: {} });
  assert.equal(Object.values(got).filter((r) => r.state === "reopened").length, 50);
  assert.ok(reads <= 50 * 10, `${reads} reads of the rows`); // once per recorded id would be 50 * 50 at least
});
