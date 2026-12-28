// The web app's list of projects (SB-67) reads the snapshot's `projects`: the main machine's projects.json as it is,
// and nothing at all when the Projects add-on is off (main.ts then gives "").
import { expect, test } from "bun:test";
import { Compat } from "./compat.ts";

const snapshot = (projects?: string) => (new Compat() as any).snapshot({ host: "dev", user: "me", machines: [], spaces: [], sections: [], rows: [], projects });

test("the snapshot carries projects.json as it is", () => {
  const text = JSON.stringify({ version: 1, projects: { "project-a": { title: "Project A", members: ["sp1"] } } });
  expect(snapshot(text).projects).toBe(text);
});

test("with the Projects add-on off there is no projects field", () => {
  expect("projects" in snapshot("")).toBe(false);
  expect("projects" in snapshot()).toBe(false);
});
