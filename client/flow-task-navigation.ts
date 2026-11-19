import { z } from "zod";
import type { AgentRef, PluginClientContext, PluginSidebarViewProps, WorkspaceRef } from "@getpaseo/plugin/client";
import { agentTaskPanelId, captureWorkspace, restoreWorkspace, whenWorkspaceReady, workspaceDeck, type WorkspaceBookmark } from "./flow-task-layout";
import { hostRpcSources } from "./host-rpc";

export const taskTargetSchema = z.object({
  run: z.string().min(1), agent: z.string().min(1), view: z.enum(["records", "chat"]),
});
export type TaskTarget = z.infer<typeof taskTargetSchema>;
type Navigation = Pick<PluginSidebarViewProps["navigation"], "openAgent" | "openWorkspace">;
// The sidebar and a remote task panel may be rendered by different installations.
const stateKey = Symbol.for("paseo-flow.task-selection.v1");
interface SelectionState {
  targets: Map<string, TaskTarget>;
  sidebar: Map<string, string | null>;
  bookmarks: Map<string, WorkspaceBookmark>;
  listeners: Set<() => void>;
  navigating?: AbortController;
}
const renderer = globalThis as typeof globalThis & { [stateKey]?: SelectionState };
const state: SelectionState = renderer[stateKey] ??= { targets:new Map(), sidebar:new Map(), bookmarks:new Map(), listeners:new Set() };
const { targets, sidebar, bookmarks, listeners } = state;
const workspaceKey = (host: string, workspace: string) => JSON.stringify([host, workspace]);
const bookmarkSchema = z.object({ main:z.string(), side:z.string(), open:z.boolean() });

function begin() {
  state.navigating?.abort();
  state.navigating = new AbortController();
  return state.navigating.signal;
}
function notify() { for (const listener of listeners) listener(); }
export function taskSelection(host: string, workspace: string, agent: string) {
  return targets.get(JSON.stringify([host, workspace, agent]));
}
export function sidebarAgent(host: string, workspace: string) {
  return sidebar.get(workspaceKey(host, workspace));
}
export function resumeTaskSelection(host: string, workspace: string, agent: string) {
  const key = workspaceKey(host, workspace);
  if (!sidebar.has(key)) { sidebar.set(key, agent); notify(); }
}
export function subscribeTaskSelection(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function openSidebarWorkbench(sidebarClient: Pick<PluginClientContext, "openScreen">,
  workspace: WorkspaceRef | null, owner?: Pick<PluginClientContext, "openScreen">) {
  if (workspace && owner) owner.openScreen({ screenId: "flow", params: { workspace: workspace.id, workspaceHost: workspace.hostId } });
  else sidebarClient.openScreen({ screenId: "flow", params: {} });
}

export function openLibraryEntry(selectedHost: string, client: Pick<PluginClientContext, "openScreen">,
  ownerHost: string, params: Record<string, string>) {
  const owner = ownerHost === selectedHost ? client : hostRpcSources.getCommands(ownerHost);
  owner?.openScreen({ screenId: "flow", params: { ...params, source: "library", ownerHost } });
}

function savedBookmark(key: string) {
  if (bookmarks.has(key)) return bookmarks.get(key)!;
  try { return bookmarkSchema.safeParse(JSON.parse(sessionStorage.getItem("coco:parent:" + key) ?? "null")).data ?? null; }
  catch { return null; }
}
function remember(key: string, bookmark: WorkspaceBookmark | null) {
  if (bookmark) bookmarks.set(key, bookmark); else bookmarks.delete(key);
  try {
    if (bookmark) sessionStorage.setItem("coco:parent:" + key, JSON.stringify(bookmark));
    else sessionStorage.removeItem("coco:parent:" + key);
  } catch { /* The in-memory bookmark also works without web storage. */ }
}

export async function openSidebarWorkspace(navigation: Pick<Navigation,"openWorkspace">, workspace: WorkspaceRef) {
  const signal = begin(), key = workspaceKey(workspace.hostId, workspace.id);
  sidebar.set(key, null);
  notify();
  navigation.openWorkspace(workspace);
  const deck = await whenWorkspaceReady(workspace, signal);
  if (signal.aborted) return;
  if (deck) restoreWorkspace(deck, savedBookmark(key), true);
  remember(key, null);
}

export async function openSidebarConversation(navigation: Navigation,
  client: Pick<PluginClientContext, "openPanel">, workspace: WorkspaceRef, agent: AgentRef, run?: string,
  view: TaskTarget["view"] = "records", active?: PluginSidebarViewProps["active"]) {
  const signal = begin(), key = workspaceKey(workspace.hostId, workspace.id);
  const bookmark = savedBookmark(key);
  let deck = workspaceDeck(workspace);
  if (typeof document !== "undefined" && !deck?.getClientRects().length) {
    // The parent may never have been mounted on this device.
    navigation.openWorkspace(workspace);
    deck = await whenWorkspaceReady(workspace, signal);
  }
  if (signal.aborted) return;
  if (deck) {
    if (!bookmark) remember(key, captureWorkspace(deck, active?.workspace?.key === workspace.key ? active.agent?.id : undefined));
    if (!run && bookmark) restoreWorkspace(deck, bookmark, false);
  }
  sidebar.set(key, agent.id);
  if (run) targets.set(JSON.stringify([workspace.hostId, workspace.id, agent.id]), { run, agent:agent.id, view });
  notify();
  navigation.openAgent(agent);
  if (run) client.openPanel(agentTaskPanelId, { workspaceId:workspace.id, agentId:agent.id, location:"explorer" });
}
