// "End session…" on a quiet session (SF-221, spec SB-64): what ending exactly this one takes, the question, and why it may be refused.
// views/agents.js asks and ends; mods/menu-tasks has the menu's entry. Pure: no herdr import, no file, no clock; nothing here throws.
// Tests: test/projects/sidebar/end-session.test.js.
import { chatPane } from "./core/spaces.js";

export const END_BOX = "projects-sidebar.end"; // shared: { address, at, plan }, the question the menu asked last
export const PIN_BOX = "projects-sidebar.pin"; // shared: the address a session without a tab is pinned from its menu
export const ASKED_FOR = 5 * 60000; // a question answered later than this is not acted on

// What ends this session and no other. session: { address, tab, space }; record: its terminals() entry; panes, spaces: the window's;
// listed: every session of the list, as { address, tab }; onlyView(tab): the tab is only a view of a lead (it keeps no space open).
//   kill   it has no pane of its own in a tab: `hc kill` is all
//   pane   its tab holds something else too: its own pane goes
//   tab    the tab holds it alone: the tab goes
//   space  and that is the space's last tab, so the space goes
export function endPlan({ address, tab = null, space = null }, { record, panes, spaces, listed, onlyView }) {
  const chat = chatPane(record);
  const own = tab ? panes.filter((p) => p.tab === tab && (p.terminal === address || (chat && p.pane === chat))).map((p) => p.pane) : [];
  if (!own.length) return { kind: "kill" };
  if (panes.some((p) => p.tab === tab && !own.includes(p.pane)) || listed.some((x) => x.tab === tab && x.address !== address)) return { kind: "pane", tab, panes: own };
  const at = spaces.find((s) => s.tabs.some((t) => t.id === tab));
  if (at && !at.tabs.some((t) => t.id !== tab && !onlyView(t.id))) return { kind: "space", tab, panes: own, space: at.id, name: at.name };
  return { kind: "tab", tab, panes: own };
}

// Two plans that do the same.
export const planKey = (plan) => [plan.kind, plan.tab ?? "", plan.space ?? "", ...(plan.panes ?? [])].join(" ");

// The question (confirm-chat's words). kids: how many live sub-agents it has. "may": those end with it that weren't started to
// keep running (a task's workers are), and nothing here says which.
export function endQuestion(plan, name, kids = 0) {
  const space = plan.kind === "space";
  const along = kids ? ` Its ${kids === 1 ? "sub-agent" : `${kids} sub-agents`} may end with it.` : "";
  return {
    title: `End “${name}”?`,
    detail: (space ? `This is the last tab of ${plan.name}, so the space closes too.` : "Its session ends.") + along,
    verb: space ? "Close space" : "End session",
  };
}

// Why a session asked about is not ended after all, or null. node: its node now, or null when it isn't listed; quiet: it may still
// be ended (agents-view.js endable); live: its session is running; below: the nodes that would end with it.
export function refusal({ live, node, quiet, changed, below = [] }) {
  if (!live || !node) return "It is gone already.";
  const busy = (n) => Boolean(n.say) || n.kids.some(busy);
  if ([node, ...below].some(busy)) return "It works or waits on you now.";
  if (!quiet) return "It is no longer quiet.";
  return changed ? "Its tab has changed since you asked. Ask again." : null;
}
