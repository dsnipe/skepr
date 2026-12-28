// What Herdr says of the other machines now: { machine: "connected" | "asleep" | … }, as the sidebar's own headers read it.
import { hc } from "herdr";

export async function machineStates() {
  const states = {};
  try {
    const r = await hc(["machine", "ls", "--json"]);
    if (r.code === 0) for (const m of JSON.parse(r.stdout).machines ?? []) if (!m.temporary && m.name) states[m.name] = String(m.state ?? "asleep");
  } catch {
    /* the window's own machine list says which are away */
  }
  return states;
}
