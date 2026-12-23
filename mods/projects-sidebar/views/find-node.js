// Adapted from better-sidebar in munza/herdr-mods (Apache-2.0, ../LICENSE): see NOTICE.
// The node with this id in the shown layout's tree.
export function findNode(node, id) {
  if (node?.id === id) return node;
  for (const child of node?.children ?? []) {
    const found = findNode(child, id);
    if (found) return found;
  }
  return null;
}
