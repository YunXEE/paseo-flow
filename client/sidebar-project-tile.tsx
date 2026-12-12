import { useRef, useState, type ReactNode } from "react";
import { Platform, Pressable, View } from "react-native";
import type { PluginTheme, WorkspaceIndicator } from "@getpaseo/plugin";
import { SidebarArtwork } from "./sidebar-artwork";
import { SidebarRowStatusMark, type RowStatus, type SidebarIcon } from "./sidebar-status";
import { StatusMark, type StatusTone } from "./status-mark";
import type { statusPalette } from "./status-colors";
import { tr } from "./i18n";

// Paseo's workspace row: its 16pt project icon, with its status on a corner badge.
export const projectTileSize = 16;
export const sidebarIconGap = 8;
export const workspaceTreeAxis = sidebarIconGap + projectTileSize / 2;
const cornerTones: Partial<Record<RowStatus, StatusTone>> = { needs_input: "needs_input", failed: "failed", attention: "success", running: "running", waiting: "running" };

/**
 * The status on the icon's bottom-right corner, as Paseo draws it: a 12pt shell in the row's color straddles the corner and
 * holds the alert or a 6pt dot; the running ring is wider and carries its own 1pt knockout. Idle and finished rows show none.
 */
function CornerBadge({ status, label, backdrop, colors }: { status: RowStatus; label: string; backdrop: string; colors: PluginTheme["colors"] }) {
  const tone = cornerTones[status];
  if (!tone) return null;
  const size = tone === "running" ? 14 : 12, offset = tone === "running" ? -5 : -4;
  return <View testID="coco-project-corner" style={{ position: "absolute", right: offset, bottom: offset, width: size, height: size, borderRadius: size / 2,
    backgroundColor: backdrop, alignItems: "center", justifyContent: "center" }}>
    <View testID={"coco-workspace-status-" + status} style={{ position: "absolute", left: (size - 14) / 2, top: (size - 14) / 2 }}>
      <StatusMark c={colors} tone={tone} label={label} ink={backdrop}/>
    </View>
  </View>;
}

export function ProjectTile(p: {
  name: string; icon: ReactNode; status: WorkspaceIndicator; label: string;
  selected: boolean; expanded: boolean; expandable: boolean; top: number; backdrop: string;
  nested?: boolean;
  colors: PluginTheme["colors"]; palette: ReturnType<typeof statusPalette>; Icon: SidebarIcon; onPress: () => void;
}) {
  const [hover, setHover] = useState(false), [focus, setFocus] = useState(false);
  const pressAction = useRef<(() => void) | null>(null);
  const arrow = p.expandable && (p.expanded || hover || focus);
  const statusMark = <SidebarRowStatusMark status={p.status} label={p.label} color={p.palette[p.status]}
    dim={p.palette.dim} backdrop={p.backdrop} size={p.nested ? 12 : 14} Icon={p.Icon}/>;
  // Paseo draws the project icon itself; the hover arrow takes the Figma button mask. The status badge overhangs both.
  const mark = <View pointerEvents="none" testID="coco-project-tile"
    style={{ position: "absolute", left: sidebarIconGap, top: p.top, width: projectTileSize, height: projectTileSize }}>
    {p.nested && !arrow ? <View style={{ flex: 1, alignItems: "center", justifyContent: "center" }}>
      {statusMark}
    </View> : arrow ? <View testID="coco-project-mask" style={{ width: "100%", height: "100%", borderRadius: projectTileSize / 4, overflow: "hidden",
      alignItems: "center", justifyContent: "center", backgroundColor: p.colors.surface2 }}>
      <SidebarArtwork name="down" size={10} sideways={!p.expanded} Icon={p.Icon}/>
    </View> : p.icon}
    {!p.nested && !arrow && <CornerBadge status={p.status} label={p.label} backdrop={p.backdrop} colors={p.colors}/>}
  </View>;
  const hitArea = { width: sidebarIconGap * 2 + projectTileSize, alignSelf: "stretch" } as const;
  return <Pressable accessibilityRole="button" accessibilityLabel={p.expandable ? (p.expanded ? tr("收起") : tr("展开")) + p.name : tr("打开项目工作区 {name}",{name:p.name})}
    accessibilityState={p.expandable ? { expanded: p.expanded } : undefined}
    onHoverIn={() => setHover(true)} onHoverOut={() => setHover(false)} onFocus={e => { const target = e.currentTarget as unknown as HTMLElement; setFocus(Platform.OS !== "web" || !!target.matches?.(":focus-visible")); }} onBlur={() => setFocus(false)}
    onPressIn={() => { pressAction.current = p.onPress; }}
    onPressOut={() => {
      const action = pressAction.current;
      requestAnimationFrame(() => { if (pressAction.current === action) pressAction.current = null; });
    }}
    onPress={() => {
      // Project configuration may arrive between press-in and click. Honor the action that was pressed.
      const action = pressAction.current ?? p.onPress;
      pressAction.current = null;
      action();
    }} style={hitArea}>
    {mark}
  </Pressable>;
}
