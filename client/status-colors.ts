import { processColor } from "react-native";
import type { PluginTheme } from "@getpaseo/plugin";

// Paseo exposes status text colors to plugins, while its sidebar uses a separate status-dot palette.
// Since 0.21 an agent waiting on its background work or other agents is `waiting`, drawn in the running blue.
const light = { needs_input: "#b37824", failed: "#f12e2f", attention: "#299f51", running: "#268ae0", waiting: "#268ae0" };
const dark = { needs_input: "#db932e", failed: "#f7796d", attention: "#35c264", running: "#5caaf6", waiting: "#5caaf6" };

// An opaque mix keeps the avatar badge ring the same color as the row behind it.
function mix(base: string, over: string, amount: number) {
  const a = processColor(base), b = processColor(over);
  if (typeof a !== "number" || typeof b !== "number") return base;
  const channel = (shift: number) => Math.round(((a >>> shift) & 255) * (1 - amount) + ((b >>> shift) & 255) * amount);
  return "#" + [16, 8, 0].map(shift => channel(shift).toString(16).padStart(2, "0")).join("");
}

/** `color` at `alpha` opacity, for borders that let the surface under them show through. */
export function translucent(color: string, alpha: number) {
  const value = processColor(color);
  return typeof value === "number" ? "rgba(" + [16, 8, 0].map(shift => (value >>> shift) & 255).join(",") + "," + alpha + ")" : color;
}
// Paseo has drawn borders as a step of the text color since 0.21. Its own borderAccent stays with the host, so take the
// strength of the Flow design's border/outline: #e4e4e7 on white, #303534 on #181b1a.
export const borderAccent = (colors: PluginTheme["colors"]) => translucent(colors.foreground, 0.11);

export function statusPalette(colors: PluginTheme["colors"]) {
  const rgb = processColor(colors.surface0);
  const dim = typeof rgb === "number" && (0.299 * ((rgb >>> 16) & 255) + 0.587 * ((rgb >>> 8) & 255) + 0.114 * (rgb & 255)) < 128;
  const native = colors as PluginTheme["colors"] & { surfaceSidebarSelected?: string; surfaceSidebarHover?: string };
  return { ...(dim ? dark : light), done: colors.foregroundMuted, idle: colors.foregroundMuted, pending: colors.foregroundMuted,
    selected: native.surfaceSidebarSelected ?? (colors.surface0.toLowerCase() === "#181b1a" ? "#282a29" : colors.surface2),
    hover: native.surfaceSidebarHover ?? mix(colors.surface0, colors.foreground, 0.06),
    node: dim ? "#c09664" : colors.statusWarning, dim };
}
