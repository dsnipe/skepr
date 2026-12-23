// Points the mods' imports "herdr", "gpui-kit" and "gpui-base" to the stand-ins next to this file. Import it first.
import { register } from "node:module";

const here = (name) => new URL(name, import.meta.url).href;
const map = { herdr: here("./herdr.js"), "gpui-kit": here("./gpui.js"), "gpui-base": here("./gpui.js") };
register("data:text/javascript," + encodeURIComponent(`const map = ${JSON.stringify(map)};
export const resolve = (name, context, next) => (map[name] ? { url: map[name], shortCircuit: true } : next(name, context));`));
