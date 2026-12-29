import { expect, test } from "bun:test";
import { undimmed } from "./undim.ts";

test("an empty prompt's hint goes, the cursor's letter with it", () => {
  expect(undimmed("❯ \x1b[7mS\x1b[0;2mend a message to try again\x1b[0m")).toBe("❯");
});

test("typed words stay, wherever the cursor is", () => {
  expect(undimmed("❯ \x1b[7mg\x1b[0mo on")).toBe("❯ go on");
  expect(undimmed("❯ \x1b[7mx\x1b[0m")).toBe("❯ x");
});
