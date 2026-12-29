// Settings' pages for the web app: the rows as service/settings.ts, window.ts, compat.ts (what reaches you) and the vault give
// them, put on the window's pages, in its order and under its headings (core/settings.js PAGES, which mods/skepr-settings draws
// from too). A row that opens others (Review, Steps around a task, Extra CLI flags) is made here of the rows it opens.
import * as C from "../core/settings.js";
import type { SettingRow, SettingSection } from "../web/shared/types.ts";

const { PAGES, groupKeys, pagesOf, foldWords, reviewWords, stepsWords, flagsWords, ABOUT, REVIEW, STEPS, FLAGS, NOTES } = C as any;

/** What a row that opens others says of them: set here if any is, the spaces that set any, and whether any isn't the default. */
function opens(key: string, label: string, value: string, parts: SettingRow[]): SettingRow {
  const others = [...new Map(parts.flatMap((p) => p.others ?? []).map((o) => [o.id, o])).values()];
  const from = parts.find((p) => p.inherits)?.inherits?.from;
  return { label, key, value, hint: ABOUT[key], parts, ...(others.length ? { others } : {}), ...(from ? { inherits: { value: "", from } } : {}),
    ...(parts.some((p) => p.changed) ? { changed: true } : {}) };
}

function withOpeners(rows: Map<string, SettingRow>) {
  const all = (keys: string[]) => keys.flatMap((k) => rows.get(k) ?? []);
  const rounds = rows.get("tasks.review_rounds");
  if (rounds) rows.set("tasks.review", opens("tasks.review", REVIEW, reviewWords(rounds.value, rows.get("tasks.must_fix")?.value ?? ""), all(["tasks.review_rounds", "tasks.must_fix"])));
  const steps = all(NOTES.map((n: any) => `tasks.${n.field}`));
  if (steps.length) rows.set("tasks.steps", opens("tasks.steps", STEPS, stepsWords(steps.map((r) => r.value)), steps));
  const flags = all(FLAGS.rows.map(([cli]: string[]) => `tasks.${cli}_flags`));
  if (flags.length) rows.set("tasks.flags", opens("tasks.flags", FLAGS.title, flagsWords(flags[0]?.value, flags[1]?.value), flags));
  return rows;
}

/** The pages of every level. A page made of one list (Autopilot, Phone & web, Secrets) is passed on as it is. */
export function pages(given: SettingSection[]): SettingSection[] {
  const levelOf = (s: SettingSection) => (s.global ? "all" : s.level ?? "all");
  const levels = [...new Set(["all", ...given.map(levelOf)])];
  return levels.flatMap((level) => {
    const space = level !== "all", here = given.filter((s) => levelOf(s) === level);
    const rows = withOpeners(new Map(here.flatMap((s) => s.rows).map((r) => [r.key, r])));
    const of = (key: string) => (key.endsWith("@") ? [...rows.values()].filter((r) => r.key.startsWith(key)) : rows.get(key) ?? []);
    return pagesOf(space, true).flatMap(({ id, title }: { id: string; title: string }): SettingSection[] => {
      const p = PAGES[id];
      if (!p) return here.filter((s) => s.name === title);
      const shown: SettingRow[] = p.groups.flatMap((g: any) => groupKeys(g, space).flatMap(of).map((r: SettingRow) => ({ ...r, ...(g.title ? { group: g.title } : {}) })));
      const folded: SettingRow[] = (p.advanced ?? []).flatMap(of).map((r: SettingRow) => ({ ...r, fold: true }));
      // Machines' own blocks, after the rows for every machine
      const blocks = id === "machines" ? here.flatMap((s) => s.rows).filter((r) => r.key.startsWith("machine.") && r.key.includes("@")) : [];
      if (!shown.length && !folded.length && !blocks.length) return [];
      const changed = folded.filter((r) => r.changed || r.inherits).map((r) => r.label);
      return [{ name: title, level, ...(id === "general" ? { global: true } : {}), rows: [...shown, ...folded, ...blocks],
        ...(folded.length ? { folded: { words: foldWords(id, changed), changed: changed.length > 0 } } : {}) }];
    });
  });
}
