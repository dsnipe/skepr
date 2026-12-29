// The sidebar's real menu views (mods/projects-sidebar, on the stand-ins of test/projects/sidebar/fake) against the REAL hp: what is clicked is what
// hp runs. Started by test/projects/integration/test_sidebar_menu.py with HP_HOME and the fakes of the Python sandbox in the environment.
//   node menu_e2e.mjs <python> <bin/hp> <projects.json> <step> [<step> …]
// A card prints as { text, details }: details is the same card with "Details" open.
// Steps: menu (right click, print the entries), plus (click "+" and print its menu), plus:undo (choose "Bring back" there, print the
// toast), status|repair|delete (choose the entry of a new menu; prints the card), late:<entry> (choose it in the menu that was opened last),
// sh:<command> (something else happens meanwhile), toast (Undo on the last toast), apply, cancel (the card that is open). Prints one JSON
// line per step.
// Project settings (from the menu): settings (print the page), news (the switch "News to the lead"), late:news (the switch of the page
// opened last), colour:<name|auto>, remove:<space name> ("Take out"), rows:remove (the lines of its spaces).
// U2 and U3: rename:<title>, add:<space name>[+<name>…] (the plan card when something is asked, else the toast), rows:add,
// new:<name>|<space name>|<space name>… (the "+", New project…, the name, the spaces, Create).
// U5: headers (the ids of the project headers the sidebar draws; run after a write), key:<name> (a key on the open card, e.g. key:enter),
// card-red (is the card's apply button the red one).
// U4: lead:<label> ("Choose a lead…" in the menu, or the lead's field in Project settings; click the row with that label, e.g.
// "apricot-site's Assistant", "tab Deployer in apricot-infra" or "No lead"; prints the plan card; a row that cannot be clicked prints its
// rows instead, a field that cannot be used its toast), rows:lead (the rows of that picker, without choosing).
import { execFile } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { CONF, deliver, open, overlay } from "../sidebar/fake/window.js";

const [python, hpPath, projectsPath, ...steps] = process.argv.slice(2);
const HP = "/home/p/.config/herdr-app/mods/projects-sidebar/bin/hp";
// As Herdr's exec: a program that starts is an answer whatever its code. The path of the window's home is mapped to this repository.
const exec = (command, args) =>
  new Promise((resolve, reject) => {
    if (command !== "env") return resolve({ code: 1, stdout: "", stderr: "not a git repository" });
    const rest = args.slice(3);
    if (args[0] !== "-u" || args[1] !== "HC_TERMINAL_ID" || args[2] !== HP) return reject(new Error("unexpected call: " + args.join(" ")));
    execFile(command, ["-u", "HC_TERMINAL_ID", python, hpPath, ...rest], { encoding: "utf8" }, (error, stdout, stderr) =>
      resolve({ code: error ? (error.code ?? -1) : 0, stdout, stderr }));
  });
const text = () => (existsSync(projectsPath) ? readFileSync(projectsPath, "utf8") : null);
const spaces = (process.env.MENU_E2E_SPACES ? JSON.parse(process.env.MENU_E2E_SPACES) : JSON.parse(process.env.MENU_E2E_IDS).map((id) => ({ id, name: id }))).map((s) => ({ ...s, tabs: s.tabs ?? [] }));
const data = { spaces, agents: [], terminals: [], panes: [], slots: {}, tab: null };
const view = await open({ window: data, projects: text(), more: { exec } });
const wait = async (done) => {
  for (let i = 0; i < 4000 && !done(); i += 1) await new Promise((r) => setTimeout(r, 5));
  if (!done()) throw new Error("nothing happened");
};
const ran = () => globalThis.fake.ran;
const count = (name) => ran().filter(([n]) => n === name).length;
let delivered = 0;
let card;
let shown;
const pump = async () => {
  for (const [n] of ran().filter(([name]) => name.startsWith("projects-sidebar.")).slice(delivered)) {
    delivered += 1;
    deliver(n.slice("projects-sidebar.".length));
  }
};
const openCard = async () => {
  card = await overlay(ran().filter(([n]) => n === "openOverlay").at(-1)[1]);
  await wait(() => card.view.part.card);
};
// What the next undo takes back is asked of hp after projects.json changes: a menu is opened once the answer is in.
const undosRead = () => wait(() => !view.lists.spaces.undosOnce.at);
const plusMenu = async () => {
  globalThis.fake.files[CONF] = text();
  await view.reread();
  await undosRead();
  view.draw().get("space-new").click();
  return overlay(ran().filter(([n]) => n === "openOverlay").at(-1)[1]);
};
// A project's header is what the menu opens on: the block around it, its dot, line and Lead button have ids like its own.
const onRight = (el) => el.calls.find((c) => c[0] === "on_mouse_down" && c[1] === "right")?.[2];
const headers = (all) => all.filter((el) => el.arg("id")?.startsWith("project-") && onRight(el));
const menu = async () => {
  globalThis.fake.files[CONF] = text();
  await view.reread();
  await undosRead();
  onRight(headers(view.draw().all())[0])({}, { stop_propagation() {} });
  return overlay(ran().filter(([n]) => n === "openOverlay").at(-1)[1]);
};
// Project settings, from the menu.
const settingsPage = async () => {
  (await menu()).draw().get("menu-settings").click();
  return dialog("project-settings");
};
const has = (d, id) => d.draw().all().some((el) => el.arg("id") === id);
// The lead's picker: the menu's "Choose a lead…" without a lead, the field in Project settings with one. A field that cannot be used says why.
const leadPicker = async () => {
  const m = await menu();
  let d = null;
  if (has(m, "menu-lead")) m.draw().get("menu-lead").click();
  else {
    const before = [count("openOverlay"), toasts().length];
    d = await settingsPage();
    d.draw().get("settings-lead").click();
    await wait(() => count("openOverlay") > before[0] + 2 || toasts().length > before[1]);
    if (toasts().length > before[1]) return { toast: toasts().at(-1) };
  }
  return { picker: await dialog("project-lead") };
};
// The dialog the last click opened, once it has read projects.json.
const dialog = async (kind) => {
  const spec = ran().filter(([n, s]) => n === "openOverlay" && s.props?.view === kind).at(-1)[1];
  const d = await overlay(spec);
  await wait(() => kind === "project-rename" || d.view.part.text !== undefined);
  return d;
};
const rowsOf = (d, prefix) => d.draw().all().filter((el) => el.arg("id")?.startsWith(prefix));
const rowNamed = (d, prefix, name) => rowsOf(d, prefix).find((el) => el.text().split(" ")[0] === name) ?? rowsOf(d, prefix).find((el) => el.text().startsWith(name));
const toasts = () => ran().filter(([n]) => n === "notify").map(([, n]) => n);
const out = (o) => console.log(JSON.stringify(o));
// Writes the name in the heading's field and Enter: the toast that follows, or what the field says is wrong. The name typed right after
// the making says nothing when it is written.
const nameIt = async (text, step) => {
  const { naming } = view.lists.spaces;
  const before = toasts().length;
  const was = globalThis.fake.ran.length;
  naming.input.set(text);
  naming.input.fire("submit");
  await pump();
  if (view.lists.spaces.naming) return out({ step, error: view.lists.spaces.naming.error });
  if (naming.made) await wait(() => readFileSync(projectsPath, "utf8").includes(JSON.stringify(text)));
  else await wait(() => toasts().length > before);
  out({ step, toast: toasts().length > before ? toasts().at(-1) : null });
};
// The card as it opens, and with "Details" open (the changes to the file are there, SB-69).
const printed = () => {
  const text = card.draw().text();
  card.draw().get("card-details")?.click();
  return { text, details: card.draw().get("card-details") ? card.draw().text() : "" };
};
// The click that makes a change: the toast that follows it, or the plan card when something has to be asked first.
const written = async (step, click, more = {}) => {
  const cards = () => ran().filter(([n, s]) => n === "openOverlay" && s.props?.view === "project-plan").length;
  const before = [toasts().length, cards(), count("projects-sidebar.menu")];
  click();
  await wait(() => count("projects-sidebar.menu") > before[2] || cards() > before[1]);
  await pump();
  await wait(() => toasts().length > before[0] || cards() > before[1]);
  if (toasts().length > before[0]) return out({ step, ...more, toast: toasts().at(-1) });
  await openCard();
  out({ step, ...more, ...printed() });
};
for (const step of steps) {
  if (step === "menu") {
    shown = await menu();
    out({ step, text: shown.draw().text() });
  } else if (step.startsWith("late:") && step !== "late:news") {
    const before = toasts().length;
    shown.draw().get("menu-" + step.slice(5)).click();
    await pump();
    await wait(() => toasts().length > before);
    out({ step, toast: toasts().at(-1) });
  }
  else if (step === "status" || step === "repair" || step === "delete") {
    (await menu()).draw().get("menu-" + step).click();
    await openCard();
    out({ step, ...printed() });
  } else if (step === "settings") {
    shown = await settingsPage();
    out({ step, text: shown.draw().text() });
  } else if (step === "news") {
    const before = toasts().length;
    (await settingsPage()).draw().get("settings-news-switch").click();
    await pump();
    await wait(() => toasts().length > before);
    out({ step, toast: toasts().at(-1) });
  } else if (step === "late:news") {
    const before = toasts().length;
    shown.draw().get("settings-news-switch").click();
    await pump();
    await wait(() => toasts().length > before);
    out({ step, toast: toasts().at(-1) });
  } else if (step.startsWith("colour:")) {
    const name = step.slice(7);
    const before = toasts().length;
    const page = await settingsPage();
    const current = (JSON.parse(text()).projects.apricot.color ?? "auto") === name;
    const auto = page.draw().get("settings-colour-auto").text();
    page.draw().get("settings-colour-" + name).click();
    await pump();
    if (!current) await wait(() => toasts().length > before);
    out({ step, auto, toast: toasts().length > before ? toasts().at(-1) : null });
  } else if (step.startsWith("rename:")) {
    (await menu()).draw().get("menu-rename").click();
    await pump();
    await wait(() => view.lists.spaces.naming);
    await nameIt(step.slice(7), step);
  } else if (step.startsWith("make:")) {
    // What menu-tasks does for "Make it a project" in a space's menu.
    const space = JSON.parse(process.env.MENU_E2E_SPACES).find((s) => s.name === step.slice(5));
    globalThis.fake.shared["projects-sidebar.menu"] = [{ action: "make", args: { space: space.id }, at: Date.now() }];
    globalThis.fake.ran.push(["projects-sidebar.menu"]);
    const before = toasts().length;
    await pump();
    await wait(() => view.lists.spaces.naming && toasts().length > before);
    out({ step, field: view.lists.spaces.naming.input.value(), toast: toasts().at(-1) });
  } else if (step.startsWith("name:")) {
    await nameIt(step.slice(5), step);
  } else if (step.startsWith("add:")) {
    // "Add a space…": tick the row (names with "+" tick several) and Add. What follows is the plan card, or, when nothing has to be
    // asked, the toast; a row that cannot be taken prints the rows instead.
    (await menu()).draw().get("menu-add").click();
    const d = await dialog("project-add");
    const picked = step.slice(4).split("+").map((n) => rowNamed(d, "new-space-", n));
    if (picked.some((row) => !row?.arg("on_click"))) {
      out({ step, rows: rowsOf(d, "new-space-").map((el) => el.text()), text: d.draw().text() });
    } else {
      for (const row of picked) row.click();
      const said = d.draw().all().filter((el) => el.arg("id")?.startsWith("dialog-said-")).map((el) => el.text());
      await written(step, () => d.draw().get("dialog-go").click(), { said });
    }
  } else if (step.startsWith("remove:")) {
    // "Take out" on the space's line in Project settings.
    const d = await settingsPage();
    const row = rowNamed(d, "settings-space-", step.slice(7));
    const id = row?.arg("id").slice("settings-space-".length);
    const take = d.draw().all().find((el) => el.arg("id") === "settings-takeout-" + id);
    if (!take?.arg("on_click")) out({ step, rows: rowsOf(d, "settings-space-").map((el) => el.text()), text: d.draw().text() });
    else await written(step, () => take.click());
  } else if (step.startsWith("lead:")) {
    const { picker: d, toast } = await leadPicker();
    if (!d) out({ step, toast });
    else {
      const row = rowsOf(d, "lead-").find((el) => el.text().startsWith(step.slice(5)));
      if (!row?.arg("on_click")) out({ step, rows: rowsOf(d, "lead-").map((el) => el.text()), text: d.draw().text() });
      else {
        row.click();
        await openCard();
        out({ step, ...printed() });
      }
    }
  } else if (step === "rows:lead") {
    const { picker: d } = await leadPicker();
    out({ step, rows: rowsOf(d, "lead-").map((el) => el.text()), text: d.draw().text() });
  } else if (step === "rows:add") {
    (await menu()).draw().get("menu-add").click();
    const d = await dialog("project-add");
    out({ step, rows: rowsOf(d, "new-space-").map((el) => el.text()), text: d.draw().text() });
  } else if (step === "rows:remove") {
    const d = await settingsPage();
    out({ step, rows: rowsOf(d, "settings-space-").map((el) => el.text()), text: d.draw().text() });
  } else if (step.startsWith("new:")) {
    const [name, ...chosen] = step.slice(4).split("|");
    (await plusMenu()).draw().get("menu-new").click();
    const d = await dialog("project-new");
    d.view.part.input.set(name);
    d.view.part.input.fire("change");
    for (const space of chosen) rowNamed(d, "new-space-", space).click();
    const before = [toasts().length, ran().filter(([n, s]) => n === "openOverlay" && s.props?.view === "project-plan").length];
    const cards = () => ran().filter(([n, s]) => n === "openOverlay" && s.props?.view === "project-plan").length;
    const asked = count("projects-sidebar.menu");
    d.draw().get("dialog-go").click();
    // The dialog reads projects.json again first: its request, or its card, comes after that.
    await wait(() => count("projects-sidebar.menu") > asked || cards() > before[1]);
    await pump();
    await wait(() => toasts().length > before[0] || cards() > before[1]);
    if (toasts().length > before[0]) out({ step, toast: toasts().at(-1) });
    else {
      await openCard();
      out({ step, ...printed() });
    }
  } else if (step === "plus") {
    out({ step, text: (await plusMenu()).draw().text() });
  } else if (step === "plus:undo") {
    // "Bring back <project>": at once, no card.
    const m = await plusMenu();
    await written(step, () => m.draw().get("menu-undo").click());
  } else if (step === "toast") {
    // Undo on the last toast: at once while the change is still the newest one of its project, else the plan card.
    const { name } = toasts().at(-1).action;
    const before = [toasts().length, count("openOverlay")];
    deliver(name.split(".")[1]);
    for (let i = 0; i < 4000 && toasts().length === before[0] && count("openOverlay") === before[1]; i += 1) {
      await pump();
      await new Promise((r) => setTimeout(r, 5));
    }
    if (toasts().length > before[0]) out({ step, toast: toasts().at(-1) });
    else {
      await openCard();
      out({ step, ...printed() });
    }
  } else if (step === "apply") {
    const before = [toasts().length, count("openOverlay")];
    card.draw().get("card-apply").click();
    await pump();
    await wait(() => toasts().length > before[0] || count("openOverlay") > before[1]);
    if (toasts().length > before[0]) out({ step, toast: toasts().at(-1) });
    else {
      await openCard();
      out({ step, ...printed() });
    }
  } else if (step === "cancel") {
    card.draw().get("card-close").click();
    out({ step });
  } else if (step === "headers") {
    globalThis.fake.files[CONF] = text();
    await view.reread();
    const all = view.draw().all();
    out({ step, headers: headers(all).map((el) => el.arg("id")) });
  } else if (step.startsWith("key:")) {
    card.draw().get("project-card").arg("on_key_down")({ key: step.slice(4) }, { stop_propagation() {}, notify() {} });
    out({ step, requests: (globalThis.fake.shared["projects-sidebar.menu"] ?? []).length });
  } else if (step === "card-red") {
    const apply = card.draw().get("card-apply");
    out({ step, red: apply?.arg("bg") === globalThis.fake.theme.blocked, bg: apply?.arg("bg") ?? null });
  } else if (step.startsWith("sh:")) {
    await new Promise((resolve) => execFile("sh", ["-c", step.slice(3)], () => resolve()));
    out({ step });
  } else throw new Error("unknown step " + step);
}