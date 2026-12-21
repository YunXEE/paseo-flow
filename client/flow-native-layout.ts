import type { PluginClientContext, PluginPanelTargetParams, PluginWorkspaceLayout, PluginWorkspaceLayoutState } from "@getpaseo/plugin/client";
import { tr } from "./i18n";

export const flowPluginId = "paseo-flow";
export const taskPanelId = "flow-task";
/** Flow 更改, which the LFS composer pill opens. */
export const changesPanelId = "flow-changes";
const changesPanel = `${flowPluginId}/${changesPanelId}`;
const taskPanel = `${flowPluginId}/${taskPanelId}`;
const oldTaskPanel = `${flowPluginId}/agent-flow-task`;
// Flow 1.5.8 and earlier had categorized changes tabs in the Explorer. A saved layout can still hold them.
const retiredPanels = new Set([`${flowPluginId}/workspace-changes`, `${flowPluginId}/agent-changes`]);
const filesPanel = "paseo/files";
const nativeChangesPanel = "paseo/changes";

// Paseo 0.20 only loads Flow 1.5.0 or later. Each of these installations registers the task panel
// with params. taskPanelParams stays in the shared host registry for 1.5.x installations that read it.
export type LayoutClient = Partial<Pick<PluginClientContext, "workspaceLayout">> & { taskPanelParams?: boolean };
// 1.5.x installations share these bookmarks through sessionStorage and expect native: true.
export interface WorkspaceBookmark { main: string; side: string; open: boolean; native: true }

function explorerTabs(state: PluginWorkspaceLayoutState) {
  const pane = state.panes.find(pane => pane.kind === "explorer");
  const tabs = pane ? state.tabs.filter(tab => tab.paneId === pane.id) : [];
  return { pane, tabs, selected: tabs.find(tab => tab.id === pane?.activeTabId) };
}

function isTask(panel?: string) { return panel === taskPanel || panel === oldTaskPanel; }
/** Whether the workspace shows Flow 任务 in its Explorer. */
export function showsNativeTask(state: PluginWorkspaceLayoutState) {
  return state.explorer.visible && isTask(explorerTabs(state).selected?.panelId);
}

export function captureNativeWorkspace(state: PluginWorkspaceLayoutState): WorkspaceBookmark {
  const { selected } = explorerTabs(state);
  return { native: true, main: state.focusedTabId ?? "", side: isTask(selected?.panelId) ? "" : selected?.id ?? "",
    open: state.explorer.visible && !isTask(selected?.panelId) };
}

export function restoreNativeWorkspace(layout: PluginWorkspaceLayout, bookmark: WorkspaceBookmark | null, restoreMain: boolean) {
  const state = layout.get();
  const { tabs, selected } = explorerTabs(state);
  if (isTask(selected?.panelId)) {
    const prior = tabs.find(tab => tab.id === bookmark?.side) ?? tabs.find(tab => tab.panelId === filesPanel)
      ?? tabs.find(tab => !isTask(tab.panelId));
    if (prior) layout.focus(prior.id);
    if (!bookmark?.open) layout.explorer.hide();
  }
  if (restoreMain && bookmark?.main && bookmark.main !== state.focusedTabId &&
      state.tabs.some(tab => tab.id === bookmark.main)) layout.focus(bookmark.main);
}

export function openNativeTask(layout: PluginWorkspaceLayout, params?: Record<string,string|number|undefined>) {
  if (!layout.get().explorer.visible) layout.explorer.show();
  const { selected } = explorerTabs(layout.get());
  if (params || selected?.panelId !== taskPanel) {
    layout.open({ panelId: taskPanelId, ...(params && {params}) }, { placement: { type: "explorer" } });
  }
  return isTask(selected?.panelId) ? undefined : selected?.id;
}

export function closeOldNativeTasks(layout: PluginWorkspaceLayout) {
  const { selected, tabs } = explorerTabs(layout.get());
  if (selected?.panelId !== taskPanel) return;
  for (const tab of tabs) if (tab.panelId === oldTaskPanel) layout.close(tab.id);
}

// A cold workspace has no panes until Paseo hydrates its directory and layout store.
export function whenNativeLayoutReady(layout: PluginWorkspaceLayout, signal: AbortSignal): Promise<boolean> {
  if (signal.aborted || layout.get().panes.length) return Promise.resolve(!signal.aborted);
  return new Promise((resolve, reject) => {
    let release:(()=>void)|undefined,finished=false;
    function finish(error?: Error) {
      if (finished) return;
      finished=true;
      clearTimeout(deadline);
      signal.removeEventListener("abort", cancel);
      release?.();
      if (error) reject(error); else resolve(!signal.aborted);
    }
    const cancel = () => finish();
    const ready = () => { if (layout.get().panes.length) finish(); };
    const deadline = setTimeout(() => finish(new Error(tr("工作区未能打开，请重试。"))), 15000);
    signal.addEventListener("abort", cancel, { once: true });
    try { release=layout.subscribe(ready); }
    catch (error) { finish(error instanceof Error?error:new Error(String(error)));return; }
    if (finished) release(); // Some hosts publish the current snapshot during subscribe().
    else if (signal.aborted) cancel();
    else ready();
  });
}

export interface ExplorerPanel { workspaceId: string; panelId: string; params?: PluginPanelTargetParams }

// Paseo 0.20 retired openPanel. A layout command arranges a workspace without changing the screen,
// so a caller showing another screen routes to the workspace afterwards.
export function openExplorerPanel(client: Pick<PluginClientContext, "workspaceLayout">, panel: ExplorerPanel, route?: () => void) {
  let layout: PluginWorkspaceLayout;
  try {
    layout = client.workspaceLayout(panel.workspaceId);
    layout.open({ panelId: panel.panelId, ...(panel.params && { params: panel.params }) }, { placement: { type: "explorer" } });
  } catch (error) {
    // Paseo throws this for a workspace this client has not loaded from the plugin's host.
    if (error instanceof Error && error.name === "PluginWorkspaceUnavailableError") throw Error(tr("此客户端还没有载入这个工作区，请刷新后重试。"));
    throw error;
  }
  route?.();
  return layout;
}

// A phone has one Explorer overlay, and layout commands show it only for the workspace on screen.
// Routing there commits after a render, so the Explorer is requested again on the next frames.
export async function revealExplorer(layout: PluginWorkspaceLayout, signal?: AbortSignal, frame = nextFrame, patience = 1500) {
  const deadline = Date.now() + patience;
  try {
    while (!signal?.aborted) {
      if (layout.get().explorer.visible) return true;
      layout.explorer.show();
      if (layout.get().explorer.visible) return true;
      if (Date.now() >= deadline) break;
      await frame();
    }
  } catch { /* The workspace left this client while the route changed. */ }
  return false;
}

// Opens a panel in a workspace's Explorer, routes there when `route` is given, and shows the Explorer.
export function showExplorerPanel(client: Pick<PluginClientContext, "workspaceLayout">, panel: ExplorerPanel, route?: () => void) {
  void revealExplorer(openExplorerPanel(client, panel, route));
}

function nextFrame() {
  return new Promise<void>(resolve => {
    // A hidden window does not paint. The timer keeps the wait short.
    const timer = setTimeout(resolve, 50);
    if (typeof requestAnimationFrame === "function") requestAnimationFrame(() => { clearTimeout(timer); resolve(); });
  });
}

/** Whether a workspace's Explorer still waits for its first tidy on this client. */
export interface FirstExplorerVisit { pending(): boolean; done(): void }
// Paseo opens its Files and Changes tabs in every Explorer. The first time a workspace's Explorer shows on this client,
// Flow leaves only Flow 任务 there; the user can open Paseo's tabs again, and Flow leaves them alone after that. Every
// workspace drops the retired categorized tabs.
export function watchNativeExplorer(layout: PluginWorkspaceLayout, visit: FirstExplorerVisit) {
  let queued = false;
  let stopped = false;
  function update() {
    const { pane, tabs, selected } = explorerTabs(layout.get());
    if (!pane) return;
    for (const tab of tabs) if (retiredPanels.has(tab.panelId)) layout.close(tab.id);
    if (!visit.pending()) return;
    visit.done();
    // The task opens first, so the Explorer never empties while Paseo's tabs close.
    if (!tabs.some(tab => isTask(tab.panelId))) layout.open({ panelId: taskPanelId }, { placement: { type: "explorer" } });
    for (const tab of tabs) if (tab.panelId === filesPanel || tab.panelId === nativeChangesPanel) layout.close(tab.id);
    // A pill that opened Flow 更改 is what showed the Explorer, so it stays in front of Flow 任务.
    if (selected?.panelId === changesPanel) layout.focus(selected.id);
  }
  // A single native command may update visibility, tab membership and selection in succession.
  const stop = layout.subscribe(() => {
    if (queued) return;
    queued = true;
    queueMicrotask(() => { queued = false; if (!stopped) update(); });
  });
  try { update(); } catch (error) { stopped = true; stop(); throw error; }
  return () => { stopped = true; stop(); };
}
