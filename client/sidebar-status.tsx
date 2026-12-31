import type { JSXElementConstructor } from "react";
import type { WorkspaceIndicator } from "@getpaseo/plugin";

export const statusLabels = {
  needs_input: "需要输入", failed: "失败", attention: "待查看", running: "运行中", waiting: "等待中", done: "已完成",
} satisfies Record<WorkspaceIndicator, string>;

export const groupIcons = {
  needs_input: "CircleAlert", failed: "CircleX", attention: "CircleCheck", running: "CircleDot", waiting: "CircleDashed", done: "CircleCheck",
} as const satisfies Record<WorkspaceIndicator, string>;
export type SidebarIconName = typeof groupIcons[WorkspaceIndicator] | "ChevronDown" | "ChevronRight" | "ChevronLeft"
  | "EllipsisVertical" | "Archive" | "GitBranch" | "Folder" | "Server" | "Globe"
  | "Type" | "Check" | "Pin" | "Captions" | "EyeOff" | "Diff" | "Clock" | "GitPullRequest" | "GitMerge"
  | "ChevronUp" | "SlidersHorizontal" | "Route" | "Copy" | "Pencil" | "PinOff";
export type SidebarIcon = JSXElementConstructor<{ name: SidebarIconName; size: number; color?: string }>;
export type RowStatus = WorkspaceIndicator | "idle" | "pending";
export type RowState = { status: RowStatus; state: string };
