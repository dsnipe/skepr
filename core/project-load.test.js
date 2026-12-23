import { expect, test } from "bun:test";
import { projectOf, projectsOf } from "../lib/project-load.js";

const file = JSON.stringify({ version: 1, projects: {
  alpha: { title: "Project A", lead: "tab:spa1#Lead", members: ["spa2", "vm/spa3"], color: "teal" },
  beta: { title: "Project B", members: ["spb1"] },
  gamma: { members: ["spc1"] },
}, folders: { spb1: "/work/b", spc1: "/work/c" } });

test("a project's spaces: lead space, members, with or without a machine", () => {
  const ps = projectsOf(file);
  expect(ps.map((p) => p.slug)).toEqual(["alpha", "beta", "gamma"]);
  expect([...ps[0].spaces].sort()).toEqual(["spa1", "spa2", "spa3"]);
  expect(ps[2].title).toBe("gamma");
  expect(projectsOf("not json")).toEqual([]);
});

test("a worker is in the project of the space that started its task, else of its folder", () => {
  const ps = projectsOf(file);
  expect(projectOf(ps, { space: "spa2", folder: "/x" })).toBe("alpha");
  expect(projectOf(ps, { space: "vm/spa3", folder: "/x" })).toBe("alpha");
  expect(projectOf(ps, { space: null, folder: "/work/b" })).toBe("beta");
  expect(projectOf(ps, { space: "spz", folder: "/elsewhere" })).toBeNull();
});
