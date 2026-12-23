// Which names in tasks/.remote are machines (core/paths.js remoteMachines): every reader's one rule (SF-132).
import { expect, test } from "bun:test";
import { remoteMachines } from "./paths.js";

test("a machine's own mark is a machine; a sidecar beside it or a hidden file is not", () => {
  expect(remoteMachines(["vmb", "vmb.secret", "build.example-1", "can@10.0.0.7", ".DS_Store", ""]))
    .toEqual(["vmb", "build.example-1", "can@10.0.0.7"]);
});
