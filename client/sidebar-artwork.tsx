import { createElement } from "react";
import { Platform } from "react-native";
import down from "./assets/sidebar/chevron-down.svg";
import done from "./assets/sidebar/completed-group.svg";
import group from "./assets/sidebar/running-group.svg";
import running from "./assets/sidebar/running-badge.svg";
import type { SidebarIcon } from "./sidebar-status";

const images = { down, done, group, running };
type Art = keyof typeof images;
const sources = Object.fromEntries(Object.entries(images).map(([key, svg]) =>
  [key, "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg)])) as Record<Art, string>;

/** The desktop and native renderers use the same four exports from the sidebar design. */
export function SidebarArtwork({ name, size, sideways, Icon }: { name: Art; size: number; sideways?: boolean; Icon: SidebarIcon }) {
  if (Platform.OS !== "web") return <Icon svg={images[name]} size={size} rotate={sideways ? -90 : 0}/>;
  return createElement("img", { src: sources[name], alt: "", draggable: false, style: {
    display: "block", pointerEvents: "none", width: size, height: name === "down" ? size * 2 / 3 : size,
    transform: sideways ? "rotate(-90deg)" : undefined,
  }});
}
