import { useEffect, useRef, type ReactNode } from "react";
import { AccessibilityInfo, Animated, Easing, Platform, View } from "react-native";
import type { PluginTheme } from "@getpaseo/plugin";
import { statusPalette } from "./status-colors";

type Colors = PluginTheme["colors"];
/** Paseo's status marks: a turning ring while work runs, an alert when it waits on you, and plain dots for the rest. */
export type StatusTone = "running" | "needs_input" | "failed" | "success" | "idle";

// Paseo's geometry: a 6pt dot, then a 1.5pt gap and a 1.5pt stroke make the 12pt running ring, centered in a 14pt slot.
const slot = 14, dot = 6, stroke = 1.5, ring = dot + (1.5 + stroke) * 2, inset = (slot - ring) / 2;

const period = 900;
const center = { alignItems: "center", justifyContent: "center" } as const;
const nativePhase = new Animated.Value(0);
const rotation = nativePhase.interpolate({ inputRange: [0, 1], outputRange: ["0deg", "360deg"] });
let nativeRings = 0;
let releaseClock: (() => void) | undefined;

// Every mounted ring on native shares one driver, released when the last ring unmounts.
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

/** Turns its children once every 900ms. Every mounted ring shares one clock, and reduced motion holds them still. */
export function RunningMark({ children, size }: { children: ReactNode; size: number }) {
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

/** The mark sits on `ink`, the surface its alert strokes are knocked out in. */
export function StatusMark({ c, tone, label, ink = c.surface0 }: { c: Colors; tone: StatusTone; label?: string; ink?: string }) {
  const palette = statusPalette(c);
  const a11y = label ? { accessible: true, accessibilityRole: "image" as const, accessibilityLabel: label } : {};
  if (tone === "running") {
    const color = palette.running;
    const circle = { width: ring, height: ring, borderRadius: ring / 2, borderWidth: stroke } as const;
    // The track and the quarter riding it share one color and differ only in opacity, as in Paseo's status ring.
    return <View {...a11y} testID="flow-status-running" style={[center, { width: slot, height: slot }]}>
      <View style={[circle, { position: "absolute", left: inset, top: inset, borderColor: color, opacity: .3 }]}/>
      <View style={{ position: "absolute", left: inset, top: inset }}>
        <RunningMark size={ring}><View style={[circle, { borderColor: "transparent", borderTopColor: color, opacity: .9 }]}/></RunningMark>
      </View>
      <View style={{ width: dot, height: dot, borderRadius: dot / 2, backgroundColor: color }}/>
    </View>;
  }
  if (tone === "needs_input") {
    // Lucide's circle-alert filled with the amber dot color, its strokes knocked out in the surface color.
    return <View {...a11y} testID="flow-status-needs_input" style={[center, { width: slot, height: slot }]}>
      <View style={{ width: 12, height: 12, borderRadius: 6, borderWidth: 1, borderColor: ink, backgroundColor: palette.needs_input }}>
        <View style={{ position: "absolute", left: 4.25, top: 2, width: 1.5, height: 3.5, borderRadius: .75, backgroundColor: ink }}/>
        <View style={{ position: "absolute", left: 4.25, top: 6.5, width: 1.5, height: 1.5, borderRadius: .75, backgroundColor: ink }}/>
      </View>
    </View>;
  }
  const color = tone === "failed" ? palette.failed : tone === "success" ? palette.attention : c.foregroundMuted;
  return <View {...a11y} testID={"flow-status-" + tone} style={[center, { width: slot, height: slot }]}>
    <View style={{ width: dot, height: dot, borderRadius: dot / 2, backgroundColor: color, opacity: tone === "idle" ? .35 : 1 }}/>
  </View>;
}
