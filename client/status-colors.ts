import { processColor } from "react-native";
import type { PluginTheme } from "@getpaseo/plugin";

// Paseo 0.16.1 exposes status text colors to plugins, while its sidebar uses a separate status-dot palette.
const light = { needs_input: "#b37824", failed: "#f12e2f", attention: "#299f51", running: "#268ae0" };
const dark = { needs_input: "#db932e", failed: "#f7796d", attention: "#35c264", running: "#5caaf6" };

export function statusPalette(colors: PluginTheme["colors"]) {
  const rgb = processColor(colors.surface0);
  const dim = typeof rgb === "number" && (0.299 * ((rgb >>> 16) & 255) + 0.587 * ((rgb >>> 8) & 255) + 0.114 * (rgb & 255)) < 128;
  const native = colors as PluginTheme["colors"] & { surfaceSidebarSelected?: string };
  return { ...(dim ? dark : light), done: colors.foregroundMuted, idle: colors.foregroundMuted, pending: colors.foregroundMuted,
    selected: native.surfaceSidebarSelected ?? (colors.surface0.toLowerCase() === "#181b1a" ? "#282a29" : colors.surface2),
    node: dim ? "#c09664" : colors.statusWarning, dim };
}
