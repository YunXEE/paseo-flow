import { z } from "zod";
import type { AgentRef, PluginClientContext, PluginSidebarViewProps, WorkspaceRef } from "@getpaseo/plugin/client";
import { taskPanelId, revealMaximizedAgent, type WorkspaceBookmark } from "./flow-task-layout";
import { hostRpcSources } from "./host-rpc";
import { captureNativeWorkspace, openExplorerPanel, openNativeTask, restoreNativeWorkspace, revealExplorer, whenNativeLayoutReady, type LayoutClient } from "./flow-native-layout";
import { tr } from "./i18n";

export const taskTargetSchema = z.object({
  run: z.string().min(1), agent: z.string().min(1), view: z.enum(["records", "chat"]),
  node: z.string().min(1).optional(), visit:z.number().int().nonnegative().optional(),
});
export type TaskTarget = z.infer<typeof taskTargetSchema>;
export function requestsCurrentVisit(target:TaskTarget,node:string,visit:number) {
  return target.view==="records"&&target.node===node&&target.visit!==undefined&&Math.max(1,target.visit)===Math.max(1,visit);
}
// Persisted params can select a view. Acknowledging a delivery also requires a matching sidebar action.
export function taskPanelRequest(route:TaskTarget|undefined, click:TaskTarget|undefined):TaskTarget|undefined {
  if (!route) return click;
  if (click && route.run===click.run && route.agent===click.agent && route.view===click.view &&
      route.node===click.node && route.visit===click.visit) return click;
  return {run:route.run,agent:route.agent,view:route.view};
}
type Navigation = Pick<PluginSidebarViewProps["navigation"], "openAgent" | "openWorkspace">;
// The sidebar and a remote task panel may be rendered by different installations.
const stateKey = Symbol.for("paseo-flow.task-selection.v2");
interface SelectionState {
  targets: Map<string, TaskTarget>;
  sidebar: Map<string, string | null>;
  bookmarks: Map<string, WorkspaceBookmark>;
  listeners: Set<() => void>;
  navigating?: AbortController;
  opening?: { workspace: string; agent: string | null };
  requested?: TaskTarget;
  requestWorkspace?: string;
}
const renderer = globalThis as typeof globalThis & { [stateKey]?: SelectionState };
const state: SelectionState = renderer[stateKey] ??= { targets:new Map(), sidebar:new Map(), bookmarks:new Map(), listeners:new Set() };
const { targets, sidebar, bookmarks, listeners } = state;
const workspaceKey = (host: string, workspace: string) => JSON.stringify([host, workspace]);
const bookmarkSchema = z.object({ main:z.string(), side:z.string(), open:z.boolean(), native:z.literal(true) });

function begin(opening?: SelectionState["opening"]) {
  state.navigating?.abort();
  state.navigating = new AbortController();
  state.requested = undefined;
  state.requestWorkspace = undefined;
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
export function taskSelection(host: string, workspace: string) {
  return targets.get(workspaceKey(host, workspace));
}
export function currentTaskRequest(host: string, workspace: string) {
  if (state.requestWorkspace!==undefined) return state.requestWorkspace===workspaceKey(host,workspace) ? state.requested : undefined;
  const target=taskSelection(host,workspace);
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

export async function openSidebarWorkspace(navigation: Pick<Navigation,"openWorkspace">, workspace: WorkspaceRef, compact = false, client?: LayoutClient) {
  const key = workspaceKey(workspace.hostId, workspace.id);
  const signal = begin({ workspace: key, agent: null });
  try {
    const paint = afterNextPaint();
    if (paint) await paint;
    if (signal.aborted) return;
    navigation.openWorkspace(workspace);
    // Without the owner's Flow plugin there is no layout handle; the workspace still opens natively.
    const layout = !compact ? client?.workspaceLayout?.(workspace.id) : undefined;
    if (layout) {
      if (!await whenNativeLayoutReady(layout, signal) || signal.aborted) return;
      restoreNativeWorkspace(layout, savedBookmark(key), true);
    }
    sidebar.set(key, null);
    remember(key, null);
  } finally {
    finishOpening(signal);
  }
}

export async function openSidebarConversation(navigation: Navigation,
  client: LayoutClient | undefined, workspace: WorkspaceRef, agent: AgentRef, run?: string,
  view: TaskTarget["view"] = "records", active?: PluginSidebarViewProps["active"], delivery?:{node:string;visit:number}, compact = false,
  prepareRun?: (id: string) => void) {
  if(agent.hostId!==workspace.hostId)throw Error(tr("会话和工作区的主机不同，请刷新侧栏。"));
  const key = workspaceKey(workspace.hostId, workspace.id);
  const signal = begin({ workspace: key, agent: agent.id });
  try {
    const paint = afterNextPaint();
    if (paint) await paint;
    if (signal.aborted) return;
    const request: TaskTarget | undefined = run ? {run,agent:agent.id,view,...delivery} : undefined;
    // The workspace's own Flow installation owns its layout. A host without Flow has no task tab to arrange.
    const owner = client?.workspaceLayout ? client as Pick<PluginClientContext, "workspaceLayout"> : undefined;
    if (owner && !compact) {
      const layout = owner.workspaceLayout(workspace.id);
      if (active?.workspace?.key !== workspace.key) navigation.openWorkspace(workspace);
      if (run) prepareRun?.(run);
      if (!await whenNativeLayoutReady(layout, signal) || signal.aborted) return;
      const before = layout.get();
      let bookmark = savedBookmark(key);
      if (!bookmark) {
        bookmark = captureNativeWorkspace(before);
        remember(key, bookmark);
      }
      layout.open({ panelId:"paseo/agent", params:{agentId:agent.id} });
      if (before.panes.filter(p => p.kind === "main").length > 1) {
        const paint=afterNextPaint();
        if (paint) await paint;
        if (!signal.aborted) revealMaximizedAgent(workspace,agent.id);
      }
      if (signal.aborted) return;
      sidebar.set(key, agent.id);
      if (request) {
        const previousTab = openNativeTask(layout,request);
        if (signal.aborted) return;
        // The SDK only exposes the selected Explorer tab after a collapsed dock is shown.
        if (!before.explorer.visible && !bookmark.open && !bookmark.side && previousTab) {
          remember(key, { ...bookmark, side: previousTab });
        }
        state.requested = request;
        state.requestWorkspace = key;
      } else restoreNativeWorkspace(layout, bookmark, false);
      return;
    }
    navigation.openAgent(agent);
    if (owner && request) {
      prepareRun?.(request.run);
      // openAgent routes to the owner's workspace. Its one compact Explorer overlay shows the task once that workspace is in front.
      const layout = openExplorerPanel(owner,{workspaceId:workspace.id,panelId:taskPanelId,params:request});
      if (signal.aborted) return;
      sidebar.set(key,agent.id);
      state.requested=request;
      state.requestWorkspace=key;
      await revealExplorer(layout,signal);
      return;
    }
    sidebar.set(key, agent.id);
    return request ? tr("已打开 Agent 会话。连接这台主机上的 Flow 插件后即可查看任务面板。") : undefined;
  } finally {
    finishOpening(signal);
  }
}
