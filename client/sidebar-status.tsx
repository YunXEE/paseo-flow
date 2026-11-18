import { useEffect, useRef, type JSXElementConstructor } from "react";
import { AccessibilityInfo, Animated, Easing, Platform, processColor, View } from "react-native";
import type { PluginTheme, WorkspaceIndicator } from "@getpaseo/plugin";

export const statusLabels = {
  needs_input: "需要输入", failed: "失败", attention: "待查看", running: "运行中", done: "已完成",
} satisfies Record<WorkspaceIndicator, string>;

export const groupIcons = {
  needs_input: "CircleAlert", failed: "CircleX", attention: "CircleCheck", running: "CircleDot", done: "CircleCheck",
} as const satisfies Record<WorkspaceIndicator, string>;
export type SidebarIcon = JSXElementConstructor<{
  name: typeof groupIcons[WorkspaceIndicator] | "ChevronDown" | "ChevronRight"; size: number; color: string;
}>;

// Paseo 0.16.1 uses its statusDot palette for the sidebar. The plugin SDK exposes only the quieter status text colors.
const light = { needs_input: "#b37824", failed: "#f12e2f", attention: "#299f51", running: "#268ae0" };
const dark = { needs_input: "#db932e", failed: "#f7796d", attention: "#35c264", running: "#5caaf6" };
export function statusPalette(colors: PluginTheme["colors"]) {
  const rgb = processColor(colors.surface0);
  const dim = typeof rgb === "number" && (0.299 * ((rgb >>> 16) & 255) + 0.587 * ((rgb >>> 8) & 255) + 0.114 * (rgb & 255)) < 128;
  return { ...(dim ? dark : light), done: colors.foregroundMuted };
}

const period = 900;
const circle = { width: 12, height: 12, borderWidth: 1.5, borderRadius: 6, position: "absolute" } as const;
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

function RunningArc({ color }: { color: string }) {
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
  const style = [circle, { borderColor: "transparent", borderTopColor: color, opacity: 0.9 }];
  return Platform.OS === "web" ? <View ref={ref} style={style}/> :
    <Animated.View style={[...style, { transform: [{ rotate: rotation }] }]}/>;
}

export function WorkspaceStatusMark({ status, label, color, backdrop, Icon }: {
  status: WorkspaceIndicator; label: string; color: string; backdrop: string; Icon: SidebarIcon;
}) {
  const dot = <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: color, opacity: status === "done" ? 0.5 : 1 }}/>;
  return <View accessible accessibilityRole="image" accessibilityLabel={label} testID={"coco-workspace-status-" + status}
    style={[center, { width: 14, height: 14, borderRadius: 7, backgroundColor: backdrop }]}>
    {status === "running" && <><View style={[circle, { borderColor: color, opacity: 0.3 }]}/><RunningArc color={color}/></>}
    {status === "needs_input"
      ? <View style={[center, { width: 12, height: 12, borderRadius: 6, backgroundColor: color }]}><Icon name="CircleAlert" size={12} color={backdrop}/></View>
      : dot}
  </View>;
}
