import type { JSXElementConstructor } from "react";
import { View } from "react-native";
import type { WorkspaceIndicator } from "@getpaseo/plugin";
import { SidebarArtwork } from "./sidebar-artwork";
import { RunningMark } from "./status-mark";
import type { HostGlyph } from "./host-appearance";

export const statusLabels = {
  needs_input: "需要输入", failed: "失败", attention: "待查看", running: "运行中", waiting: "等待中", done: "已完成",
} satisfies Record<WorkspaceIndicator, string>;

export const groupIcons = {
  needs_input: "CircleAlert", failed: "CircleX", attention: "CircleCheck", running: "CircleDot", waiting: "CircleDashed", done: "CircleCheck",
} as const satisfies Record<WorkspaceIndicator, string>;
export type SidebarIconName = typeof groupIcons[WorkspaceIndicator] | "ChevronDown" | "ChevronRight" | "ChevronLeft"
  | "EllipsisVertical" | "Archive" | "Trash2" | "ExternalLink" | "Circle" | "GitBranch" | "Folder" | HostGlyph | "Globe" | "Settings" | "Settings2"
  | "Type" | "CircleDashed" | "Check" | "Plus" | "Pin" | "Captions" | "EyeOff" | "Diff" | "Clock" | "GitPullRequest" | "GitMerge"
  | "ChevronUp" | "SlidersHorizontal" | "Route" | "Copy" | "Pencil" | "PinOff";
export type SidebarIcon = JSXElementConstructor<{
  name?: SidebarIconName;
  svg?: string; rotate?: number; size: number; color?: string;
}>;
export type RowStatus = WorkspaceIndicator | "idle" | "pending";
export type RowState = { status: RowStatus; state: string };

const center = { alignItems: "center", justifyContent: "center" } as const;

export function SidebarRowStatusMark({ status, label, color, backdrop, Icon, dim, size = 14 }: {
  status: RowStatus; label: string; color: string; backdrop: string; Icon: SidebarIcon; dim: boolean; size?: number;
}) {
  if (status !== "running") {
    const opacity = status === "pending" ? 0.5 : status === "idle" || status === "done" ? 0.28 : 1;
    return <View testID={"coco-workspace-status-" + status} style={[center, { width: size, height: size }]}>
      <View style={{ padding: 1, borderRadius: 4, backgroundColor: backdrop }}>
        <View accessible accessibilityRole="image" accessibilityLabel={label} testID={opacity < 1 ? "coco-idle-dot" : "coco-status-dot"}
          style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: color, opacity }}/>
      </View>
    </View>;
  }
  return <View accessible accessibilityRole="image" accessibilityLabel={label} testID={"coco-workspace-status-" + status}
    style={[center, { width: size, height: size, borderRadius: size / 2, backgroundColor: backdrop }]}>
    <RunningMark size={size}>{dim ? <SidebarArtwork name="running" size={size} Icon={Icon}/> :
      <View style={[center, { width: size * 0.86, height: size * 0.86, borderWidth: size / 10, borderRadius: size / 2,
        borderColor: color + "55", borderRightColor: color }]}>
        <View style={{ width: size * 0.44, height: size * 0.44, borderRadius: size / 2, backgroundColor: color }}/>
      </View>}</RunningMark>
  </View>;
}
