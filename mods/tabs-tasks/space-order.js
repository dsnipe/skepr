// The space Alt+Down and Alt+Up go to: the next or previous one in the list as the Projects sidebar draws it (its projects
// first, so not Herdr's order). Pure: no herdr import; nothing here throws.

// drawn: the ids the sidebar said it draws (shared "sidebar.order"); open: the open spaces' ids in Herdr's order; from: the
// shown one; step: 1 or -1. A space the sidebar has not said yet comes at the end. null: there is nothing to go by.
export function stepSpace(drawn, open, from, step) {
  if (!Array.isArray(drawn) || !drawn.length || !Array.isArray(open)) return null;
  const here = new Set(open);
  const told = new Set(drawn);
  const order = [...drawn.filter((id) => here.has(id)), ...open.filter((id) => !told.has(id))];
  const at = order.indexOf(from);
  if (at < 0 || order.length < 2) return null;
  return order[(at + step + order.length) % order.length];
}
