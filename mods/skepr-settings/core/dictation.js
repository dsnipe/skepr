// Dictation on this computer (docs/dictation.md), what the window says about it and how it chooses: the chat's mic
// (mods/chat) and Settings > Dictation (mods/skepr-settings) use the same words and rules.
// Settings are kept in ~/.config/skepr/settings.json under "everywhere": { "dictation": { "engine", "langs", "words" } }.
// Shared core: the source is core/dictation.js; bin/sync-shared copies it into the mods in lib/COPIES.

export const ENGINES = [["local", "On this computer"], ["elevenlabs", "ElevenLabs"]];
/** Longest own list and word: it goes to the recogniser with the space names (600 phrases in all). */
export const WORDS_MOST = 100, WORD_LONGEST = 40;

// Every code of lib/dictation-files.json that is offered, the common ones first. Spellings of one language (ar-EG,
// hi-Deva, ja-Kana) are left out of the list; a picked one still shows.
export const LANGUAGES = [
  ["en", "English"], ["ru", "Russian"], ["uk", "Ukrainian"], ["es", "Spanish"], ["fr", "French"], ["de", "German"],
  ["it", "Italian"], ["pt", "Portuguese"], ["pl", "Polish"], ["tr", "Turkish"], ["zh-Hans", "Chinese (Simplified)"], ["ja", "Japanese"],
  ["af", "Afrikaans"], ["sq", "Albanian"], ["am", "Amharic"], ["ar", "Arabic"], ["hy", "Armenian"], ["as", "Assamese"],
  ["az", "Azerbaijani"], ["ba", "Bashkir"], ["be", "Belarusian"], ["bn", "Bengali"], ["bs", "Bosnian"], ["bg", "Bulgarian"],
  ["my", "Burmese"], ["yue", "Cantonese"], ["zh-Hant", "Chinese (Traditional)"], ["hr", "Croatian"], ["cs", "Czech"],
  ["da", "Danish"], ["nl", "Dutch"], ["et", "Estonian"], ["fi", "Finnish"], ["ka", "Georgian"], ["el", "Greek"],
  ["gu", "Gujarati"], ["he", "Hebrew"], ["hi", "Hindi"], ["hu", "Hungarian"], ["is", "Icelandic"], ["id", "Indonesian"],
  ["kk", "Kazakh"], ["km", "Khmer"], ["ko", "Korean"], ["ku-Kurmanji", "Kurdish (Kurmanji)"], ["ku-Sorani", "Kurdish (Sorani)"],
  ["ky", "Kyrgyz"], ["lo", "Lao"], ["lv", "Latvian"], ["lt", "Lithuanian"], ["mk", "Macedonian"], ["ms", "Malay"],
  ["ml", "Malayalam"], ["mr", "Marathi"], ["mn", "Mongolian"], ["no-Bokmål", "Norwegian (Bokmål)"],
  ["no-Nynorsk", "Norwegian (Nynorsk)"], ["or", "Odia"], ["fa", "Persian"], ["pa", "Punjabi"], ["ro", "Romanian"],
  ["sr", "Serbian"], ["sr_latn", "Serbian (Latin)"], ["si", "Sinhala"], ["sk", "Slovak"], ["sl", "Slovenian"],
  ["sv", "Swedish"], ["tg", "Tajik"], ["ta", "Tamil"], ["tt", "Tatar"], ["te", "Telugu"], ["th", "Thai"], ["tk", "Turkmen"],
  ["ur", "Urdu"], ["uz-Latn", "Uzbek"], ["vi", "Vietnamese"],
];
export const COMMON = 12;
export const languageName = (code) => LANGUAGES.find(([c]) => c === code)?.[1] ?? code;

/** The languages a list shows: the common ones and the picked, or all of them. */
export function languageRows(picked, all) {
  const rows = all ? LANGUAGES : LANGUAGES.filter(([c], i) => i < COMMON || picked.includes(c));
  const extra = picked.filter((c) => !LANGUAGES.some(([x]) => x === c)).map((c) => [c, c]);
  return [...rows, ...extra];
}

const CODE = /^[\p{L}_-]{2,24}$/u;

/** The settings file's dictation, each part made safe: { engine: "local" | "elevenlabs" | null, langs, words }. */
export function dictationOf(file) {
  const d = file?.everywhere?.dictation ?? {};
  const strings = (v) => (Array.isArray(v) ? [...new Set(v.filter((x) => typeof x === "string" && x.trim()))] : []);
  return {
    engine: d.engine === "local" || d.engine === "elevenlabs" ? d.engine : null,
    langs: strings(d.langs).filter((c) => CODE.test(c)),
    words: strings(d.words).map(cleanWord).filter(Boolean).slice(0, WORDS_MOST),
  };
}

/** A word the person adds: one line, no extra spaces, at most WORD_LONGEST; "" when nothing is left. */
export const cleanWord = (s) => String(s ?? "").replace(/\s+/g, " ").trim().slice(0, WORD_LONGEST).trim();

/** The settings file with dictation changed (`patch`'s keys; null or [] takes a key out). */
export function withDictation(file, patch) {
  const f = JSON.parse(JSON.stringify(file ?? {}));
  f.version = 1;
  f.everywhere ??= {};
  const d = { ...(f.everywhere.dictation ?? {}), ...patch };
  for (const k of Object.keys(d)) if (d[k] === null || (Array.isArray(d[k]) && !d[k].length)) delete d[k];
  if (Object.keys(d).length) f.everywhere.dictation = d; else delete f.everywhere.dictation;
  return f;
}

/** Only the window on a Mac can write a recording down itself. */
export const localHere = (platform) => platform === "macos";
/** Which one does: what was picked, else ElevenLabs where there is a key, else this computer. */
export function engineFor({ engine, hasKey, platform }) {
  if (!localHere(platform)) return "elevenlabs";
  return engine ?? (hasKey ? "elevenlabs" : "local");
}

/** About how big: "39 MB" (at least 1). */
export const megabytes = (bytes) => `${Math.max(1, Math.round((bytes ?? 0) / 1e6))} MB`;

/** What `skepr dictation status --json` says, as one of: ready, download (bytes to fetch), unavailable (no helper is
 *  published and none was put in here). */
export function statusKind(status) {
  const files = status?.files ?? [];
  if (files.some((f) => f.state === "unpublished")) return "unavailable";
  return status?.ready ? "ready" : "download";
}

// ---- the words ------------------------------------------------------------------------------
export const NOTHING = "Nothing recognised. Check your languages in Settings.";
export const BROKEN = "Dictation's helper didn't work.";
export const UNAVAILABLE = "Dictation on this computer can't be downloaded yet: no helper is published for this computer. " +
  "Add an ElevenLabs key in Settings > Secrets, or build the helper (docs/dictation.md).";
export const NOT_HERE = "Dictation on this computer works only in the window on a Mac for now. This computer, the web app and a phone use ElevenLabs.";
export const downloadFailed = (why) => `The download failed${why ? `: ${why}` : ""}.`;
export const PICK_LANGUAGES = "Which languages do you speak?";
export const PRIVATE = "Your voice and text stay on this computer.";
export const KEPT_WITH = "Kept with your settings: on this computer, and copied to your linked machines with the rest of them.";
