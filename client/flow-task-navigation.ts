import { z } from "zod";
import type { AgentRef, PluginClientContext, PluginSidebarViewProps, WorkspaceRef } from "@getpaseo/plugin/client";
import { agentTaskPanelId, captureWorkspace, explorerShowsTask, readyWorkspace, restoreWorkspace, selectWorkspaceAgentTab, whenAgentVisible, whenWorkspaceReady, workspaceDeck, type WorkspaceBookmark } from "./flow-task-layout";
import { hostRpcSources } from "./host-rpc";

export const taskTargetSchema = z.object({
  run: z.string().min(1), agent: z.string().min(1), view: z.enum(["records", "chat"]),
  node: z.string().min(1).optional(), visit:z.number().int().nonnegative().optional(),
});
export type TaskTarget = z.infer<typeof taskTargetSchema>;
export function requestsCurrentVisit(target:TaskTarget,node:string,visit:number) {
  return target.view==="records"&&target.node===node&&target.visit!==undefined&&Math.max(1,target.visit)===Math.max(1,visit);
}
type Navigation = Pick<PluginSidebarViewProps["navigation"], "openAgent" | "openWorkspace">;
// The sidebar and a remote task panel may be rendered by different installations.
const stateKey = Symbol.for("paseo-flow.task-selection.v1");
interface SelectionState {
  targets: Map<string, TaskTarget>;
  sidebar: Map<string, string | null>;
  bookmarks: Map<string, WorkspaceBookmark>;
  listeners: Set<() => void>;
  navigating?: AbortController;
  opening?: { workspace: string; agent: string | null };
  requested?: TaskTarget;
}
const renderer = globalThis as typeof globalThis & { [stateKey]?: SelectionState };
const state: SelectionState = renderer[stateKey] ??= { targets:new Map(), sidebar:new Map(), bookmarks:new Map(), listeners:new Set() };
const { targets, sidebar, bookmarks, listeners } = state;
const workspaceKey = (host: string, workspace: string) => JSON.stringify([host, workspace]);
const bookmarkSchema = z.object({ main:z.string(), side:z.string(), open:z.boolean() });

function begin(opening?: SelectionState["opening"]) {
  state.navigating?.abort();
  state.navigating = new AbortController();
  state.requested = undefined;
  state.opening = opening;
  if (opening) notify();
  return state.navigating.signal;
}
function notify() { for (const listener of listeners) listener(); }
export function hasPendingSidebarTarget() { return !!state.opening; }
export function pendingSidebarTarget(host: string, workspace: string) {
  const opening = state.opening;
  return opening?.workspace === workspaceKey(host, workspace) ? opening.agent : undefined;
}
function finishOpening(signal: AbortSignal) {
  if (signal.aborted) return;
  state.opening = undefined;
  notify();
}
// Yield a paint before another pane mounts. The fallback also covers a newly hidden window.
function afterNextPaint() {
  if (typeof document === "undefined" || typeof window === "undefined" || !window.requestAnimationFrame || document.hidden) return;
  return new Promise<void>(resolve => {
    const frame = window.requestAnimationFrame(() => {
      window.clearTimeout(deadline);
      window.setTimeout(resolve, 0);
    });
    // A window can be hidden after requesting a frame.
    const deadline = window.setTimeout(() => { window.cancelAnimationFrame(frame); resolve(); }, 50);
  });
}
export function taskSelection(host: string, workspace: string, agent: string) {
  return targets.get(JSON.stringify([host, workspace, agent]));
}
export function currentTaskRequest(host: string, workspace: string, agent: string) {
  const target=taskSelection(host,workspace,agent);
  return target===state.requested?target:undefined;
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
  begin();notify();
  if (workspace && owner) owner.openScreen({ screenId: "flow", params: { workspace: workspace.id, workspaceHost: workspace.hostId } });
  else sidebarClient.openScreen({ screenId: "flow", params: {} });
}

export function openLibraryEntry(selectedHost: string, client: Pick<PluginClientContext, "openScreen">,
  ownerHost: string, params: Record<string, string>) {
  const owner = ownerHost === selectedHost ? client : hostRpcSources.getCommands(ownerHost);
  if(owner){begin();notify();owner.openScreen({ screenId: "flow", params: { ...params, source: "library", ownerHost } });}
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

export async function openSidebarWorkspace(navigation: Pick<Navigation,"openWorkspace">, workspace: WorkspaceRef, compact = false) {
  const key = workspaceKey(workspace.hostId, workspace.id);
  const signal = begin({ workspace: key, agent: null });
  try {
    const paint = afterNextPaint();
    if (paint) await paint;
    if (signal.aborted) return;
    navigation.openWorkspace(workspace);
    if (!compact && typeof document !== "undefined") {
      const deck = await whenWorkspaceReady(workspace, signal);
      if (signal.aborted) return;
      if (!deck) throw Error("工作区未能打开，请重试。");
      restoreWorkspace(deck, savedBookmark(key), true);
    }
    sidebar.set(key, null);
    remember(key, null);
  } finally {
    finishOpening(signal);
  }
}

export async function openSidebarConversation(navigation: Navigation,
  client: Pick<PluginClientContext, "openPanel">, workspace: WorkspaceRef, agent: AgentRef, run?: string,
  view: TaskTarget["view"] = "records", active?: PluginSidebarViewProps["active"], delivery?:{node:string;visit:number}, compact = false,
  prepareRun?: (id: string) => void) {
  if(agent.hostId!==workspace.hostId)throw Error("会话和工作区的主机不同，请刷新侧栏。");
  const key = workspaceKey(workspace.hostId, workspace.id);
  const signal = begin({ workspace: key, agent: agent.id });
  try {
    const paint = afterNextPaint();
    if (paint) await paint;
    if (signal.aborted) return;
    let bookmark = savedBookmark(key);
    const sameWorkspace = active?.workspace?.key === workspace.key;
    const before = !compact && (!bookmark || sameWorkspace) ? workspaceDeck(workspace) : null;
    if (before && !bookmark) {
      const snapshot = captureWorkspace(before, active?.workspace?.key === workspace.key ? active.agent?.id : undefined);
      if (snapshot.main || snapshot.side || snapshot.open) {
        bookmark = snapshot;
        remember(key, bookmark);
      }
    }
    // When the workspace is already in front, its native tab can select the
    // conversation without asking the router to open the same workspace again.
    const usedTab = sameWorkspace ? selectWorkspaceAgentTab(before, agent.id) : null;
    if (!usedTab) navigation.openAgent(agent);
    if (run) prepareRun?.(run);
    const web = typeof document !== "undefined";
    let deck: HTMLElement | null = null;
    if (web && !compact) {
      deck = await whenAgentVisible(workspace, agent.id, signal, () => navigation.openAgent(agent), usedTab);
    } else if (web && run) {
      deck = await whenWorkspaceReady(workspace, signal, agent.id);
    }
    if (signal.aborted) return;
    if (web && (!compact || run) && !deck) throw Error("未能打开所选会话，请重试。");
    sidebar.set(key, agent.id);
    if (!run) {
      if (deck && explorerShowsTask(deck)) restoreWorkspace(deck, bookmark, false);
      return;
    }
    if (!compact && deck && !bookmark) remember(key, { ...captureWorkspace(deck), main: "" });
    // The native conversation starts its history subscription on mount. Give it
    // its own commit before opening the explorer and resizing the timeline.
    if (!compact && deck) {
      const contentPaint = afterNextPaint();
      if (contentPaint) {
        await contentPaint;
        if (signal.aborted || !readyWorkspace(workspace, agent.id)) return;
      }
    }
    client.openPanel(agentTaskPanelId, { workspaceId:workspace.id, agentId:agent.id, location:"explorer" });
    if (signal.aborted) return;
    state.requested = { run, agent:agent.id, view, ...delivery };
    targets.set(JSON.stringify([workspace.hostId, workspace.id, agent.id]), state.requested);
  } finally {
    finishOpening(signal);
  }
}
