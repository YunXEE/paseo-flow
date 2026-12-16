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

// Only tabs this client actually closed are eligible for restoration. No session is archived.
export type FoldedTabs = Map<string, string>;
export function foldDelivered(layout: PluginWorkspaceLayout, sessions: readonly Badge[], idle: ReadonlySet<string>, folded: FoldedTabs) {
  const current = currentRelay(sessions);
  const eligible = new Set(sessions.filter(b => b !== current && b.phase === "done" && !b.waitingFor && idle.has(b.agent)).map(b => b.agent));
  for (const tab of layout.get().tabs) {
    const agent = tab.params.agentId;
    if (tab.panelId !== "paseo/agent" || typeof agent !== "string" || !eligible.has(agent) || !tab.paneId) continue;
    const state = layout.get(), pane = state.panes.find(p => p.id === tab.paneId);
    if (pane?.kind !== "main" || pane.activeTabId === tab.id || state.focusedTabId === tab.id ||
        !state.tabs.some(t => t.id === tab.id && !t.modified)) continue;
    layout.close(tab.id);
    // A host can publish the layout change later. Restore checks for an existing tab first.
    folded.set(agent, tab.paneId);
  }
}

export function restoreDelivered(layout: PluginWorkspaceLayout, sessions: readonly Badge[], folded: FoldedTabs) {
  for (const {agent} of sessions) {
    if (!folded.has(agent)) continue;
    const state = layout.get(), paneId = folded.get(agent);
    if (!state.tabs.some(t => t.panelId === "paseo/agent" && t.params.agentId === agent)) {
      const samePane = paneId && state.panes.some(p => p.id === paneId && p.kind === "main");
      layout.open({panelId:"paseo/agent", params:{agentId:agent}}, {intent:"background",
        placement:samePane ? {type:"pane",paneId} : {type:"focused"}});
    }
    folded.delete(agent);
  }
}
