// Dragging a project's header (sidebar contract section 17; spec SB-40..SB-43). Pure: no herdr import, no file, no clock; nothing here throws or writes.
// A project is not a thing Herdr knows: the sidebar draws a project's spaces gathered under a header, the projects in the order of
// their first spaces in Herdr's order, and the spaces of no project below them. So moving the project is moving its spaces, with Herdr's own "space.move {id, index}" (the command a space drag runs;
// index is the 1-based place the space ends in). No "hp project", no write to projects.json (Q4a stays: a drag never changes who belongs to a project).
const isText = (v) => typeof v === "string" && v !== "";
const isObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);

// order: every space id in Herdr's order; group: the ids to gather (any order); anchor: an id of order outside the group;
// side: "before" | "after" (the group ends directly before or after the anchor, keeping the order it had).
// -> { final, steps }: final is the new order, steps are the fewest space.move calls ({ id, index }, run one after the other) that get there;
// among equally short ways the group's own spaces are the ones that move (a plain drag moves what you hold). null for anything unusable.
export function planMoves(order, group, anchor, side) {
  try {
    if (!Array.isArray(order) || !Array.isArray(group) || !order.every(isText) || new Set(order).size !== order.length) return null;
    if (side !== "before" && side !== "after") return null;
    const inGroup = new Set(group);
    if (!group.length || !group.every((id) => order.includes(id)) || !order.includes(anchor) || inGroup.has(anchor)) return null;
    const mine = order.filter((id) => inGroup.has(id));
    const rest = order.filter((id) => !inGroup.has(id));
    const at = rest.indexOf(anchor) + (side === "after" ? 1 : 0);
    const final = [...rest.slice(0, at), ...mine, ...rest.slice(at)];
    return { final, steps: stepsBetween(order, final, inGroup) };
  } catch {
    return null;
  }
}

// The fewest single-space moves from order to final (the same ids): keep the longest run that is already in the right relative
// order, move the others one by one, each directly after its predecessor in final. A kept space counts a little less when it is
// in prefer, so on a tie the preferred spaces are the ones that move.
export function stepsBetween(order, final, prefer = new Set()) {
  const want = new Map(final.map((id, i) => [id, i]));
  const n = order.length;
  const weight = (id) => (prefer.has(id) ? 1 : 1 + 1 / (n + 1));
  const best = [];
  const from = [];
  let top = -1;
  for (let i = 0; i < n; i += 1) {
    best[i] = weight(order[i]);
    from[i] = -1;
    for (let j = 0; j < i; j += 1)
      if (want.get(order[j]) < want.get(order[i]) && best[j] + weight(order[i]) > best[i]) {
        best[i] = best[j] + weight(order[i]);
        from[i] = j;
      }
    if (top < 0 || best[i] > best[top]) top = i;
  }
  const kept = new Set();
  for (let i = top; i >= 0; i = from[i]) kept.add(order[i]);
  const cur = [...order];
  const steps = [];
  for (const id of final) {
    if (kept.has(id)) continue;
    cur.splice(cur.indexOf(id), 1);
    const k = want.get(id);
    cur.splice(k === 0 ? 0 : cur.indexOf(final[k - 1]) + 1, 0, id);
    steps.push({ id, index: cur.indexOf(id) + 1 });
  }
  return steps;
}

// Where a drop on "over" puts the project (all ids are canonical space ids, as in project-groups.js).
//   order: every space of the window in Herdr's order (the index of space.move counts them all);
//   layout, groups: projectGroups(...) of the machine's rows; blocks: { <block id>: [the ids of the rows in it] } (a row and its worktrees);
//   project: the slug being dragged; over: any space id of the row under the pointer.
// A drop means before or after a WHOLE project, never inside it: before when that project is above the dragged one, after when below.
// A drop on a space of no project means after the last project. A drop on the project itself (or that, for the last one) is no move.
// The sidebar orders the projects by their first space, so the project is put into the gap between the projects beside the target: directly after the last space of the item above the gap that still
// stands before the first row of the item below it (the gap's front: directly before the first row of the first item). What is
// drawn is then the layout with the project in that gap, whatever order the spaces of the other items are in.
// -> { steps, final, item, side } (item: the layout index the line is drawn at; null for the project itself, then steps is empty), or null.
export function projectDrop(args) {
  try {
    const { order, layout, groups, blocks, project, over } = args ?? {};
    if (!Array.isArray(layout) || !Array.isArray(groups) || !isObject(blocks) || !Array.isArray(order)) return null;
    if (!groups.some((g) => g?.project === project)) return null;
    const mainsOf = (item) => {
      if (item.id !== undefined) return [item.id];
      const g = groups.find((x) => x?.project === item.group);
      return [g?.lead?.space, ...(g?.members ?? [])].filter(isText);
    };
    const spacesOf = (item) => mainsOf(item).flatMap((id) => blocks[id] ?? []);
    // Only the projects move among themselves: they lead the layout, and the spaces of no project stay below them whatever
    // Herdr's order says. So a drop on one of those is a drop after the last project.
    const projects = layout.filter((item) => item.group !== undefined);
    const mine = projects.findIndex((item) => item.group === project);
    let target = projects.findIndex((item) => spacesOf(item).includes(over));
    const loose = target < 0 && layout.some((item) => item.id !== undefined && spacesOf(item).includes(over));
    if (loose) target = projects.length - 1;
    if (mine < 0 || target < 0) return null;
    if (target === mine) return { steps: [], final: [...order], item: null, side: null };
    const side = target > mine ? "after" : "before";
    const own = spacesOf(projects[mine]).filter((id) => order.includes(id));
    const rest = order.filter((id) => !own.includes(id));
    const at = (id) => rest.indexOf(id);
    const first = (item) => Math.min(...mainsOf(item).map(at).filter((n) => n >= 0));
    const others = projects.filter((_, k) => k !== mine);
    const gap = others.indexOf(projects[target]) + (side === "after" ? 1 : 0);
    const above = others[gap - 1];
    const below = others[gap];
    let anchor;
    let how;
    if (above) {
      const limit = below ? first(below) : Infinity;
      const stand = spacesOf(above).filter((id) => at(id) >= 0 && at(id) < limit);
      anchor = stand.sort((a, b) => at(a) - at(b))[stand.length - 1];
      how = "after";
    } else {
      anchor = rest[first(below)];
      how = "before";
    }
    const plan = planMoves(order, own, anchor, how);
    return plan && { ...plan, item: layout.indexOf(projects[target]), side };
  } catch {
    return null;
  }
}
