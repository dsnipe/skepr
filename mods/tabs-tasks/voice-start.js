// SHEP-135: the voice buttons (beside Search in mods/workspace-chrome-skepr, and on mods/spaces-chat's narrow rail) ask for a call
// through shared "voice.startreq" = { at }. It is started here, since this bar always is, whichever left panel shows (SF-232).
import { panes, run, setShared, shared } from "herdr";
import { spacesWithChats as spaces } from "./parked.js";
import { coordinatorTab } from "./coordinator.js";
import { on as addonOn } from "./addons.js";
import { toast } from "./ui.js";
import { every } from "./repeat.js";

const onCall = () => Object.values(shared("chat.calls") ?? {}).some((c) => Date.now() - (c?.beat ?? 0) < 45000);

// The chat a new call runs in: the shown space's Assistant's, its tab shown so the chat can take the request (mods/chat voice.ts,
// shared "chat.callreq").
export function startCall() {
  const ps = panes();
  const sp = spaces().find((s) => s.active);
  const tab = sp ? coordinatorTab(sp, undefined, ps) : null;
  const chatIn = (id) => ps.find((p) => p.mod === "chat" && p.tab === id)?.pane ?? null;
  const at = tab && chatIn(tab.id) ? tab.id : (sp?.tabs ?? []).map((t) => t.id).find((id) => chatIn(id)) ?? null;
  if (!at) return toast({ title: "Voice call", body: "This space has no chat to run the call from: open its Assistant first.", level: "info" });
  if (!sp.tabs.some((t) => t.id === at && t.active)) run("tab.select", { id: at });
  setShared("chat.callreq", { pane: chatIn(at), at: Date.now(), action: "start" });
}

export function watchVoice(cx) {
  let seen = shared("voice.startreq")?.at ?? null; // one from before this ran is old
  every(cx, 250, () => {
    const req = shared("voice.startreq");
    if (!req || req.at === seen) return;
    seen = req.at;
    if (Date.now() - req.at < 5000 && addonOn("voice") && !onCall()) startCall();
  });
}
