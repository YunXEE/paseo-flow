import type { PluginWorkspaceLayout } from "@getpaseo/plugin/client";
import type { Badge } from "../shared/flow";

/** Badges are scoped to one installation. Neither a shared checkout nor a matching title is a relay. */
export function relaySessions(list: readonly Badge[], anchor: Badge) {
  const source = anchor.relay?.source;
  if (!source) return [];
  return list.filter(b => b.workspace === anchor.workspace && b.run === anchor.run &&
    b.originHost === anchor.originHost && b.relay?.source === source)
    .sort((a,b) => a.relay!.position - b.relay!.position);
}

export function currentRelay(sessions: readonly Badge[]) {
  return sessions.findLast(b => b.phase !== "done" || b.waitingFor) ?? sessions.at(-1);
}

/** Center on entry, then page the visible numbers independently of the focused conversation. */
export function relayWindow(selected: number, total: number, start = selected - 2) {
  const count = Math.min(5, total);
  const lastStart = total - count + 1;
  const first = Math.max(1, Math.min(start, lastStart));
  return {
    rounds: Array.from({length:count}, (_, i) => first + i),
    previous: first > 1 ? Math.max(1, first - 2) : undefined,
    next: first < lastStart ? Math.min(lastStart, first + 2) : undefined,
  };
}

export function showRelay(layout: PluginWorkspaceLayout, agentId: string) {
  const existing = layout.get().tabs.find(tab => tab.panelId === "paseo/agent" && tab.params.agentId === agentId);
  if (existing) layout.focus(existing.id);
  else layout.open({panelId:"paseo/agent", params:{agentId}});
}
