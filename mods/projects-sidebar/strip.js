// The strip of projects (project_scope, SB-52), on or off. Two places say it: the person's file (sidebar.json's
// project_scope, settings.js) and Settings › General's switch, here and in the web app, kept in shared "projects.strip"
// (lib/bridge.js takes it to the web app and back). The one changed last counts: "projects.strip.file" is what the file said
// when it was last read, so a change in it is seen as one. The file itself is never written.
import { shared, setShared } from "herdr";

export const STRIP = "projects.strip", FILE = "projects.strip.file";

// The file's settings with the strip as it is now. problems: the file could not be read whole: its defaults count as ever, but
// they take back only what the file itself had said, never the switch's word.
export function withStrip({ settings, problems }) {
  const said = shared(FILE) ?? false;
  if (settings.project_scope !== said && (!problems.length || shared(STRIP) === said)) {
    setShared(FILE, settings.project_scope);
    setShared(STRIP, settings.project_scope);
    return settings;
  }
  const on = shared(STRIP);
  return typeof on === "boolean" ? { ...settings, project_scope: on } : settings;
}
