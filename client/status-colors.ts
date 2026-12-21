import { processColor } from "react-native";
import type { PluginTheme } from "@getpaseo/plugin";

// Paseo exposes status text colors to plugins, while its sidebar uses a separate status-dot palette.
// Since 0.21 an agent waiting on its background work or other agents is `waiting`, drawn in the running blue.
const light = { needs_input: "#b37824", failed: "#f12e2f", attention: "#299f51", running: "#268ae0", waiting: "#268ae0" };
const dark = { needs_input: "#db932e", failed: "#f7796d", attention: "#35c264", running: "#5caaf6", waiting: "#5caaf6" };

type Colors = PluginTheme["colors"];
type RGB = [number, number, number];
function rgb(color: string, fallback: RGB): RGB {
  const n = processColor(color);
  return typeof n === "number" ? [(n >>> 16) & 255, (n >>> 8) & 255, n & 255] : fallback;
}
const linear = (channel: number) => channel <= 255 * .04045 ? channel / (255 * 12.92) : ((channel / 255 + .055) / 1.055) ** 2.4;
const srgb = (channel: number) => 255 * (channel <= .0031308 ? 12.92 * channel : 1.055 * channel ** (1 / 2.4) - .055);
const luminance = ([r,g,b]: RGB) => .2126 * linear(r) + .7152 * linear(g) + .0722 * linear(b);
const contrast = (a: number, b: number) => (Math.max(a,b) + .05) / (Math.min(a,b) + .05);

// Paseo 0.22 styles/derive-colors.ts and utils/color.ts. Fills interpolate in linear light.
// Borders are painted in sRGB, so solve for their opacity after rounding to display channels.
function surface(from: RGB, ink: RGB, ratio: number) {
  const a = luminance(from), b = luminance(ink);
  const target = (a + .05) * (b > a ? ratio : 1 / ratio) - .05;
  const t = a === b ? 0 : Math.min(1, Math.max(0, (target - a) / (b - a)));
  return "#" + from.map((v,i) => Math.round(srgb(linear(v) * (1 - t) + linear(ink[i]) * t)).toString(16).padStart(2,"0")).join("");
}
function border(from: RGB, ink: RGB, ratio: number) {
  const a = luminance(from);
  let low = 0, high = 1;
  for (let i=0; i<8; i++) {
    const t = (low + high) / 2;
    const painted = from.map((v,j) => Math.round(v + (ink[j] - v) * t)) as RGB;
    if (contrast(a, luminance(painted)) < ratio) low = t;
    else high = t;
  }
  return "rgba(" + ink.join(",") + "," + Number(high.toFixed(3)) + ")";
}
function derive(colors: Colors) {
  const page = rgb(colors.surface0, [255,255,255]);
  const ink = rgb(colors.foreground, luminance(page) < .18 ? [250,250,250] : [26,26,30]);
  const dim = luminance(page) < luminance(ink);
  const native = colors as Colors & {surfaceSidebar?:string;surfaceSidebarSelected?:string;surfaceSidebarHover?:string;surface3?:string};
  // PluginTheme doesn't expose the sidebar surface. Preserve explicit colors in the preview.
  const sidebar = rgb(native.surfaceSidebar ?? (colors.surface0?.toLowerCase() === "#181b1a" ? "#141716" :
    dim ? colors.surface0 : colors.surface2), page);
  // Default themes specify their own surface3. For other themes use the host contrast step.
  const base=colors.surface0?.toLowerCase(), inset=colors.surface2?.toLowerCase();
  const raised = (base==="#ffffff"||base==="#fff") && inset==="#f4f4f5" ? "#e4e4e7" :
    base==="#181b1a" && inset==="#272a29" ? "#434645" : undefined;
  const fill = Math.max(1.25, Math.min(dim ? 1.8 : 1.27, contrast(luminance(page), luminance(ink)) / 3.05));
  return { ...(dim ? dark : light), dim, done:colors.foregroundMuted, idle:colors.foregroundMuted, pending:colors.foregroundMuted,
    selected:native.surfaceSidebarSelected ?? surface(sidebar,ink,dim ? 1.245 : 1.35),
    hover:native.surfaceSidebarHover ?? surface(sidebar,ink,dim ? 1.11 : 1.15),
    raised:native.surface3 ?? raised ?? surface(page,ink,fill),
    highlight:surface(page,ink,1.11),
    outline:border(page,ink,dim ? 1.16 : 1.20), focus:border(page,ink,dim ? 1.36 : 1.44),
    node:colors.statusWarning };
}

const paletteCache = new WeakMap<Colors, ReturnType<typeof derive>>();
export function statusPalette(colors: Colors) {
  let palette = paletteCache.get(colors);
  if (!palette) {
    palette = derive(colors);
    paletteCache.set(colors,palette);
  }
  return palette;
}
export const borderAccent = (colors: Colors) => statusPalette(colors).outline;
