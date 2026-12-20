import { View } from "react-native";
import type { PluginTheme } from "@getpaseo/plugin";
import type { ProgressKey } from "../shared/flow";
import { statusPalette } from "./status-colors";
import { tr } from "./i18n";

type Colors = PluginTheme["colors"];
// Status colors follow Paseo's sidebar dots: blue runs, amber waits for the user, red is stuck.
export function phaseTones(c: Colors): Record<ProgressKey, string> {
  const palette = statusPalette(c);
  return { pending: c.foregroundMuted, running: palette.running, waiting: palette.needs_input, blocked: palette.failed, joining: c.foregroundMuted, done: palette.attention };
}

// The progress bar runs from finished work to the states that still hold the run. Its colors match the node marks.
const progressOrder = ["done", "running", "waiting", "joining", "blocked"] as const;
export type ProgressCounts = Partial<Record<ProgressKey, number>>;
/**
 * The run's progress: finished work first, then the states that still hold the run. Nodes that have not started are
 * the gray track. The run page and the sidebar's run groups draw this same bar.
 */
export function RunProgressBar({c, counts, total}: {c: Colors; counts: ProgressCounts; total: number}) {
  const tones = phaseTones(c), done = counts.done ?? 0;
  return <View accessibilityRole="progressbar" accessibilityLabel={tr("{done}/{total} 节点已完成",{done,total})}
    accessibilityValue={{min:0, max:total, now:done}}
    style={{flex:1, flexDirection:"row", height:4, borderRadius:2, overflow:"hidden", backgroundColor:c.surface2}}>
    {progressOrder.map(key => (counts[key] ?? 0) > 0 &&
      <View key={key} style={{width:`${(counts[key] ?? 0) / Math.max(1, total) * 100}%`, backgroundColor:tones[key]}}/>)}
  </View>;
}
