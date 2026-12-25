// In place of DOMPurify inside the window's diagram program (web/vite.diagram.config.ts): it cleans markup for a browser,
// and here no browser ever sees any. Labels go in as text, and what comes out keeps only what clean.ts lists.
const same = { sanitize: (s: unknown) => String(s), addHook() {}, removeHook() {}, removeAllHooks() {}, setConfig() {}, clearConfig() {}, isSupported: true }
export default same
