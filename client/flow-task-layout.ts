/// <reference lib="dom" />
import type { PluginWorkspaceLayout, WorkspaceRef } from "@getpaseo/plugin/client";
import { flowPluginId as pluginId, taskPanelId, workspaceChangesPanelId, watchNativeRepositoryExplorer } from "./flow-native-layout";
export { taskPanelId, workspaceChangesPanelId, type WorkspaceBookmark } from "./flow-native-layout";

// Navigation, tab selection and Explorer contents go through the workspace layout API.
// Paseo 0.20 has no public API for the three desktop presentation details below. Each one
// matches Paseo's markup only inside the requested workspace deck, and does nothing when
// that markup changes. The plugin keeps working without them.
const identity = (id: string) => pluginId.length + "_" + pluginId + "_" + id.length + "_" + id;
const workspacePanelTab = (id: string) => "workspace-tab-plugin_workspace_" + identity(id);
export const taskTabId = workspacePanelTab(taskPanelId);
const categorizedTab = workspacePanelTab(workspaceChangesPanelId);
const filesTab = "workspace-tab-files";
const nativeChangesTab = "workspace-tab-changes_tree";
const explorer = '[data-testid="workspace-explorer-sidebar"]';
const hiddenSplit = '[data-testid="split-group-child-hidden"]';
const paneSelector = '[data-testid^="workspace-pane-"]';
const restorePane = '[data-testid="workspace-restore-pane"]';
const dockHandle = '[data-testid="workspace-explorer-sidebar-resize-handle"]';
const dockFrame = '[id^="file-explorer-gesture-host-"]';

function deckId(w: Pick<WorkspaceRef, "hostId" | "id">) { return "workspace-deck-entry-" + w.hostId + ":" + w.id; }
function attr(id: string) {
  const quoted = id.replace(/["\\\u0000-\u001f\u007f]/g, char => "\\" + char.charCodeAt(0).toString(16) + " ");
  return '[data-testid="' + quoted + '"]';
}
function supportsHas() {
  return typeof document !== "undefined" && !!document.head && globalThis.CSS?.supports?.("selector(:has(*))") === true;
}

export function workspaceDeck(w: Pick<WorkspaceRef, "hostId" | "id">) {
  if (typeof document === "undefined" || typeof document.querySelectorAll !== "function") return null;
  const decks = document.querySelectorAll<HTMLElement>(attr(deckId(w)));
  if (decks.length < 2) return decks[0] ?? null;
  // Expo can retain an older route with the very same host and workspace ID.
  return Array.from(decks).find(visible) ?? null;
}

function visible(element: HTMLElement) {
  return typeof element.closest==="function" && !element.closest('[aria-hidden="true"],[hidden],[inert],' + hiddenSplit) &&
    (element.getClientRects?.().length??0)>0;
}

function hasArea(element: HTMLElement) {
  const box = element.getBoundingClientRect?.();
  return !!box && box.width > 0 && box.height > 0;
}

// 1. The layout API selects a tab but cannot restore a maximized split. Only press Paseo's own
// restore button when the selected agent sits in a confirmed hidden pane of the requested deck.
export function revealMaximizedAgent(workspace: WorkspaceRef, agent: string) {
  const deck = workspaceDeck(workspace);
  if (!deck || !visible(deck)) return;
  const pane = deck.querySelector(attr("workspace-tab-agent_" + agent) + '[aria-selected="true"]')?.closest<HTMLElement>(paneSelector);
  if (pane?.closest(hiddenSplit) && !hasArea(pane)) {
    Array.from(deck.querySelectorAll<HTMLElement>(restorePane)).find(el => visible(el) && hasArea(el))?.click();
  }
}

// 2. The layout API picks the Explorer tab. Paseo has no option to hide its own Files tab, so the
// repository projects hide it, and the unused changes view, with a stylesheet scoped to this deck.
export function installRepositoryExplorer(workspace: WorkspaceRef, categorized: boolean | null, layout: PluginWorkspaceLayout) {
  const stop = watchNativeRepositoryExplorer(layout, categorized);
  if (categorized === null || !supportsHas()) return stop;
  const scope = attr(deckId(workspace)) + " " + explorer;
  function hide(tab: string, scope: string) {
    const button = attr(tab);
    return scope + " " + button + "," + scope + " :has(> * > " + button + "){display:none !important}";
  }
  const shown = categorized ? categorizedTab : nativeChangesTab;
  const unused = categorized ? nativeChangesTab : categorizedTab;
  const stylesheet = document.createElement("style");
  stylesheet.textContent = hide(filesTab, scope + ":has(" + attr(shown) + ")") + hide(unused, scope + ":has(" + attr(shown) + ")");
  document.head.appendChild(stylesheet);
  return () => { stop(); stylesheet.remove(); };
}

// 3. The panel's minWidth already keeps the task readable. While it is selected on desktop, the
// Explorer follows half of the workspace content row as the window or sidebar resizes. Switching
// tabs restores Paseo's own stored dock width.
export function installTaskSplit(host: string, workspace: string) {
  if (!supportsHas()) return;
  const scope = attr(deckId({ hostId:host, id:workspace })) + " " + dockFrame +
    ":has(" + dockHandle + "):has(" + attr(taskTabId) + '[aria-selected="true"])';
  const sheet = document.createElement("style");
  sheet.textContent = scope + "{width:50% !important}" + scope + " " + dockHandle + "{pointer-events:none !important}";
  document.head.appendChild(sheet);
  return () => sheet.remove();
}
