import { useRef, type ReactNode } from "react";
import { Pressable, View } from "react-native";
import type { PluginTheme, WorkspaceIndicator } from "@getpaseo/plugin";
import type { RowStatus } from "./sidebar-status";
import { StatusMark, type StatusTone } from "./status-mark";
import { tr } from "./i18n";

// Paseo's workspace row: its 16pt project icon, with its status on a corner badge.
export const projectTileSize = 16;
const sidebarIconGap = 8;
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
  top: number; backdrop: string; colors: PluginTheme["colors"]; onPress: () => void;
}) {
  const pressAction = useRef<(() => void) | null>(null);
  const hitArea = { width: sidebarIconGap * 2 + projectTileSize, alignSelf: "stretch" } as const;
  return <Pressable accessibilityRole="button" accessibilityLabel={tr("打开项目工作区 {name}",{name:p.name})}
    onPressIn={() => { pressAction.current = p.onPress; }}
    onPressOut={() => {
      const action = pressAction.current;
      requestAnimationFrame(() => { if (pressAction.current === action) pressAction.current = null; });
    }}
    onPress={() => {
      // The row's data may change between press-in and click. Honor the action that was pressed.
      const action = pressAction.current ?? p.onPress;
      pressAction.current = null;
      action();
    }} style={hitArea}>
    <View pointerEvents="none" testID="coco-project-tile"
      style={{ position: "absolute", left: sidebarIconGap, top: p.top, width: projectTileSize, height: projectTileSize }}>
      {p.icon}
      <CornerBadge status={p.status} label={p.label} backdrop={p.backdrop} colors={p.colors}/>
    </View>
  </Pressable>;
}
