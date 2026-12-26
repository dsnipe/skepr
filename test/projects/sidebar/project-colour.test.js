import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { COLOURS, COLOUR_NAMES, colourHex, fnv1a, pickedColour, pickedColours, projectColour, quietFill } from "../../../mods/projects-sidebar/project-colour.js";

// A project's colour (SB-51, contract section 20): FNV-1a of the id, modulo 8, over eight fixed hues. The goldens were computed by a separate Python implementation (test/projects/fixtures/project-colour/ids.json).
const golden = JSON.parse(readFileSync(new URL("../fixtures/project-colour/ids.json", import.meta.url), "utf8")).colours;

test("every golden id gets its hash, its index and its colour name", () => {
  assert.ok(Object.keys(golden).length >= 10);
  for (const [id, want] of Object.entries(golden)) {
    assert.equal(fnv1a(id), want.hash, id);
    const got = projectColour(id);
    assert.equal(got.index, want.index, id);
    assert.equal(got.name, want.name, id);
  }
});
test("the example ids project-a..project-h get eight different colours, as the report says", () => {
  const names = "abcdefgh".split("").map((c) => projectColour("project-" + c).name);
  assert.deepEqual(names.slice(0, 5), ["olive", "teal", "pink", "copper", "indigo"]);
  assert.equal(new Set(names).size, 8);
});
test("the palette: eight hues in the report's order, no red, amber or green, a dark and a light hex each", () => {
  assert.deepEqual(COLOURS.map((c) => c.name), ["olive", "teal", "cyan", "blue", "indigo", "violet", "pink", "copper"]);
  assert.deepEqual(COLOURS.map((c) => c.hue), [115, 185, 220, 255, 280, 308, 345, 50]);
  for (const c of COLOURS) for (const hex of [c.dark, c.light]) assert.match(hex, /^#[0-9a-f]{6}$/);
  assert.equal(colourHex("project-a", true), "#a8b455");
  assert.equal(colourHex("project-a", false), "#707900");
  assert.ok(Object.isFrozen(COLOURS) && Object.isFrozen(COLOURS[0]));
});
// WCAG 1.4.11: a graphic needs 3 : 1 against what is next to it. The chrome's colours, and a quiet button's on it.
const lum = (hex) => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const ratio = (a, b) => (Math.max(lum(a), lum(b)) + 0.05) / (Math.min(lum(a), lum(b)) + 0.05);
test("every colour has at least 3 : 1 against the chrome and a quiet button's fill, in both themes (the report's contrast table)", () => {
  for (const c of COLOURS) {
    for (const back of ["#17171a", "#1d1d21"]) assert.ok(ratio(c.dark, back) >= 3, `${c.name} dark on ${back}: ${ratio(c.dark, back)}`);
    for (const back of ["#f6f6f7", "#eeeef1"]) assert.ok(ratio(c.light, back) >= 3, `${c.name} light on ${back}: ${ratio(c.light, back)}`);
  }
});
test("an id that is not a non-empty string has no colour, and nothing throws", () => {
  for (const odd of [undefined, null, "", 5, {}, []]) {
    assert.equal(projectColour(odd), null);
    assert.equal(colourHex(odd, true), null);
  }
  // a lone surrogate is hashed as U+FFFD, as TextEncoder would
  assert.equal(fnv1a(String.fromCharCode(0xd800)), fnv1a(String.fromCharCode(0xfffd)));
});
test("a quiet button's fill is the text colour at 3 % over the chrome; a colour that is not #rrggbb gives no fill", () => {
  assert.equal(quietFill("#ececf0"), "#ececf008");
  for (const odd of ["foreground", "#fff", "#ececf0ff", null, undefined]) assert.equal(quietFill(odd), null);
});
test("project-colour.js has no herdr import (only the mod's own pure modules)", () => {
  assert.doesNotMatch(readFileSync(new URL("../../../mods/projects-sidebar/project-colour.js", import.meta.url), "utf8"), /\bfrom\s+["'](?!\.\/)/);
});

// A colour picked by hand (SF-32, PJ-45, SB-55): projects.json's `color`, one of the eight names, wins over the hash. The goldens were
// computed by hp's own schema.py (COLORS, auto_color), so both sides agree on which file has which pick.
const picked = JSON.parse(readFileSync(new URL("../fixtures/project-colour/picked.json", import.meta.url), "utf8")).cases;
test("every picked golden: the picks of the file and the colour each id gets", () => {
  assert.ok(picked.length >= 5);
  for (const c of picked) {
    assert.deepEqual({ ...pickedColours(c.projects) }, c.picked, c.name);
    for (const [id, want] of Object.entries(c.colours)) {
      const got = projectColour(id, c.projects);
      assert.deepEqual({ name: got.name, index: got.index, picked: got.picked }, want, `${c.name} ${id}`);
      assert.equal(pickedColour(c.projects, id), want.picked ? want.name : null);
      assert.equal(colourHex(id, true, c.projects), COLOURS[want.index].dark);
      assert.equal(colourHex(id, false, c.projects), COLOURS[want.index].light);
    }
  }
});
test("without the file, or with a file that picks nothing for it, a project keeps its hash colour", () => {
  const file = JSON.stringify({ version: 1, projects: { "project-a": { color: "copper" } } });
  assert.equal(colourHex("project-a", true, file), "#e79363");
  assert.equal(colourHex("project-a", true), "#a8b455");
  assert.equal(colourHex("project-b", true, file), colourHex("project-b", true));
  for (const odd of [undefined, null, 5, {}, "", "{"]) assert.equal(colourHex("project-a", true, odd), "#a8b455");
  for (const slug of ["__proto__", "toString", "constructor"]) assert.equal(pickedColour(JSON.stringify({ version: 1, projects: {} }), slug), null);
});
test("the eight names are the palette's, and the answer for the same text is kept", () => {
  assert.deepEqual(COLOUR_NAMES, COLOURS.map((c) => c.name));
  assert.ok(Object.isFrozen(COLOUR_NAMES));
  const text = JSON.stringify({ version: 1, projects: { shop: { color: "teal" } } });
  assert.equal(pickedColours(text), pickedColours(text));
  assert.ok(Object.isFrozen(pickedColours(text)));
});
