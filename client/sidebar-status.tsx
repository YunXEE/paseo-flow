import { useEffect, useRef, type JSXElementConstructor, type ReactNode } from "react";
import { AccessibilityInfo, Animated, Easing, Platform, View } from "react-native";
import type { WorkspaceIndicator } from "@getpaseo/plugin";
import { SidebarArtwork } from "./sidebar-artwork";
import type { HostGlyph } from "./host-appearance";

export const statusLabels = {
  needs_input: "需要输入", failed: "失败", attention: "待查看", running: "运行中", done: "已完成",
} satisfies Record<WorkspaceIndicator, string>;

export const groupIcons = {
  needs_input: "CircleAlert", failed: "CircleX", attention: "CircleCheck", running: "CircleDot", done: "CircleCheck",
} as const satisfies Record<WorkspaceIndicator, string>;
export type SidebarIconName = typeof groupIcons[WorkspaceIndicator] | "ChevronDown" | "ChevronRight" | "ChevronLeft"
  | "EllipsisVertical" | "Archive" | "Trash2" | "ExternalLink" | "Circle" | "GitBranch" | "Folder" | HostGlyph | "Globe" | "Settings" | "Settings2"
  | "Type" | "CircleDashed" | "Check" | "Plus" | "Pin" | "Captions" | "EyeOff" | "Diff" | "Clock" | "GitPullRequest" | "GitMerge";
export type SidebarIcon = JSXElementConstructor<{
  name?: SidebarIconName;
  svg?: string; rotate?: number; size: number; color?: string;
}>;
export type RowStatus = WorkspaceIndicator | "idle" | "pending";
export type RowState = { status: RowStatus; state: string };

const period = 900;
const center = { alignItems: "center", justifyContent: "center" } as const;
const nativePhase = new Animated.Value(0);
const rotation = nativePhase.interpolate({ inputRange: [0, 1], outputRange: ["0deg", "360deg"] });
let nativeRings = 0;
let releaseClock: (() => void) | undefined;

// All mounted native rows share one driver. Release it when the last working row leaves the sidebar.
function acquireNativeClock() {
  if (++nativeRings === 1) {
    const loop = Animated.loop(Animated.timing(nativePhase, {
      toValue: 1, duration: period, easing: Easing.linear, useNativeDriver: true, isInteraction: false,
    }));
    let active = true;
    function setReduced(reduced: boolean) {
      if (!active) return;
      loop.stop();
      loop.reset();
      if (!reduced) loop.start();
    }
    const listener = AccessibilityInfo.addEventListener("reduceMotionChanged", setReduced);
    void AccessibilityInfo.isReduceMotionEnabled().then(setReduced, () => setReduced(false));
    releaseClock = () => { active = false; listener.remove(); loop.stop(); nativePhase.setValue(0); };
  }
  return () => { if (--nativeRings === 0) { releaseClock?.(); releaseClock = undefined; } };
}

function RunningMark({ children, size }: { children: ReactNode; size: number }) {
  const ref = useRef<View>(null);
  useEffect(() => {
    if (Platform.OS !== "web") return acquireNativeClock();
    const element = ref.current as unknown as HTMLElement | null;
    if (!element?.animate) return;
    const reduced = globalThis.matchMedia?.("(prefers-reduced-motion: reduce)");
    let animation: Animation | undefined;
    function sync() {
      animation?.cancel();
      if (reduced?.matches) return;
      animation = element!.animate([{ transform: "rotate(0deg)" }, { transform: "rotate(360deg)" }],
        { duration: period, easing: "linear", iterations: Infinity });
      animation.startTime = 0;
    }
    sync();
    reduced?.addEventListener("change", sync);
    return () => { reduced?.removeEventListener("change", sync); animation?.cancel(); };
  }, []);
  const style = { width: size, height: size, ...center };
  return Platform.OS === "web" ? <View ref={ref} style={style}>{children}</View> :
    <Animated.View style={[style, { transform: [{ rotate: rotation }] }]}>{children}</Animated.View>;
}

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
