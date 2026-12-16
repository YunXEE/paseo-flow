import type { Colors } from "./flow-ui";
import { statusPalette } from "./status-colors";

// Blue identifies editable values. Mint marks the active workspace or join mode.
// Keep the host's panel surface and its warning and error colors.
const dark = {
  foreground: "#E2EBEB", foregroundMuted: "#A6B7BA", border: "#374346",
  surface2: "#253036", accent: "#20936F", accentForeground: "#FFFFFF",
  controls: {
    value: "#BEE3FF", outline: "#425960", hover: "#2E4049", focus: "#83C5F1",
    track: "#141C1E", selected: "#194C40", selectedText: "#ACF5D5", selectedBorder: "#418C72",
  },
};
const light = {
  foreground: "#233539", foregroundMuted: "#51676F", border: "#D4E0E1",
  surface2: "#EFF5FA", accent: "#137457", accentForeground: "#FFFFFF",
  controls: {
    value: "#214F72", outline: "#BCCFD9", hover: "#E1EFF9", focus: "#236997",
    track: "#E8EEEF", selected: "#C6EFDF", selectedText: "#07533F", selectedBorder: "#5FA98F",
  },
};

const cache = new WeakMap<Colors, Colors>();
export function executionColors(theme: Colors): Colors {
  let result = cache.get(theme);
  if (!result) {
    result = { ...theme, ...(statusPalette(theme).dim ? dark : light) };
    cache.set(theme, result);
  }
  return result;
}
