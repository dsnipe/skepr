// What a window mod's render built with the bun stand-ins (service/fake-gpui.ts), as HTML: flex layout maps to CSS. An
// svg is inlined from the repo (workspace-chrome's from the installed Herdr's, blank without one). For the picture scripts here.
import { readFileSync } from "fs";
const ROOT = new URL("../../..", import.meta.url).pathname.replace(/\/$/, "");

const svgCache: Record<string, string> = {};
const svgOf = (src: string) => {
  if (svgCache[src] !== undefined) return svgCache[src];
  let text = "";
  try { text = readFileSync((src.startsWith("mods/workspace-chrome/") ? process.env.HOME + "/.config/herdr-app/" : ROOT + "/") + src, "utf8"); } catch { text = ""; }
  return (svgCache[src] = text.replace(/<\?xml[^>]*>/, ""));
};
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const px = (v: any) => (typeof v === "number" ? v + "px" : String(v));
export function html(e: any): string {
  if (typeof e === "string" || typeof e === "number") return esc(String(e));
  const st: string[] = [];
  const kind = e.kind;
  if (kind === "h_flex") st.push("display:flex", "flex-direction:row", "align-items:center");
  if (kind === "v_flex") st.push("display:flex", "flex-direction:column");
  let src = "", text = "";
  for (const [n, a] of e.calls) {
    const v = a[0];
    switch (n) {
      case "src": src = v; break;
      case "flex": st.push("display:flex"); break; case "flex_wrap": st.push("flex-wrap:wrap"); break;
      case "size": st.push("width:" + px(v), "height:" + px(v), "flex-shrink:0"); break;
      case "size_full": st.push("width:100%", "height:100%"); break;
      case "w": st.push("width:" + px(v)); break; case "h": st.push("height:" + px(v)); break;
      case "w_full": st.push("width:100%"); break; case "h_full": st.push("height:100%"); break;
      case "min_w": st.push("min-width:" + px(v)); break; case "max_w": st.push("max-width:" + px(v)); break; case "min_h": st.push("min-height:" + px(v)); break;
      case "p": st.push("padding:" + px(v)); break; case "px": st.push("padding-left:" + px(v), "padding-right:" + px(v)); break;
      case "py": st.push("padding-top:" + px(v), "padding-bottom:" + px(v)); break;
      case "pl": st.push("padding-left:" + px(v)); break; case "pr": st.push("padding-right:" + px(v)); break;
      case "pt": st.push("padding-top:" + px(v)); break; case "pb": st.push("padding-bottom:" + px(v)); break;
      case "m": st.push("margin:" + px(v)); break; case "mx": st.push("margin-left:" + px(v), "margin-right:" + px(v)); break;
      case "my": st.push("margin-top:" + px(v), "margin-bottom:" + px(v)); break;
      case "mt": st.push("margin-top:" + px(v)); break; case "mb": st.push("margin-bottom:" + px(v)); break; case "ml": st.push("margin-left:" + px(v)); break; case "mr": st.push("margin-right:" + px(v)); break;
      case "gap": st.push("gap:" + px(v)); break;
      case "flex_1": st.push("flex:1 1 0%"); break; case "flex_none": st.push("flex:none"); break;
      case "flex_shrink_1": st.push("flex-shrink:1"); break; case "flex_shrink": st.push("flex-shrink:" + v); break;
      case "items_center": st.push("align-items:center"); break; case "items_start": st.push("align-items:flex-start"); break; case "items_end": st.push("align-items:flex-end"); break;
      case "justify_center": st.push("justify-content:center"); break; case "justify_between": st.push("justify-content:space-between"); break; case "justify_end": st.push("justify-content:flex-end"); break;
      case "self_start": st.push("align-self:flex-start"); break; case "self_end": st.push("align-self:flex-end"); break;
      case "rounded": st.push("border-radius:" + px(v)); break; case "rounded_full": st.push("border-radius:9999px"); break; case "rounded_t": st.push("border-top-left-radius:" + px(v), "border-top-right-radius:" + px(v)); break;
      case "bg": st.push("background:" + v); break;
      case "text_color": st.push("color:" + v); break;
      case "text_size": st.push("font-size:" + px(v)); break;
      case "font_bold": st.push("font-weight:700"); break; case "font_semibold": st.push("font-weight:600"); break; case "font_medium": st.push("font-weight:500"); break;
      case "font_family": st.push("font-family:'" + v + "',ui-monospace,monospace"); break;
      case "border_1": st.push("border:1px solid"); break; case "border": st.push("border:" + px(v) + " solid"); break;
      case "border_b": st.push("border-bottom:" + px(v) + " solid"); break; case "border_t": st.push("border-top:" + px(v) + " solid"); break;
      case "border_l": st.push("border-left:" + px(v) + " solid"); break;
      case "max_h": st.push("max-height:" + px(v)); break;
      case "border_color": st.push("border-color:" + v); break;
      case "truncate": st.push("overflow:hidden", "white-space:nowrap", "text-overflow:ellipsis"); break;
      case "overflow_hidden": st.push("overflow:hidden"); break;
      case "overflow_y_scrollbar": st.push("overflow-y:auto"); break; case "overflow_x_scroll": st.push("overflow-x:auto", "overflow-y:hidden"); break;
      case "whitespace_nowrap": st.push("white-space:nowrap"); break; case "text_center": st.push("text-align:center"); break;
      case "opacity": st.push("opacity:" + v); break; case "relative": st.push("position:relative"); break; case "absolute": st.push("position:absolute"); break;
      case "top": st.push("top:" + px(v)); break; case "left": st.push("left:" + px(v)); break; case "right": st.push("right:" + px(v)); break; case "bottom": st.push("bottom:" + px(v)); break;
      case "line_height": st.push("line-height:" + v); break;
      case "accessibility_label": text = v; break;
    }
  }
  if (kind === "svg" || (kind === "image" && src.endsWith(".svg"))) {
    const body = svgOf(src).replace(/<svg/, '<svg style="width:100%;height:100%;display:block"');
    return '<div data-src="' + src + '" style="' + st.join(";") + '">' + body + "</div>";
  }
  if (kind === "Input") return '<span style="flex:1;color:#888">Filter tasks</span>';
  return '<div' + (text ? ' aria-label="' + esc(text) + '"' : "") + ' style="' + st.join(";") + '">' + e.kids.map(html).join("") + "</div>";
}
