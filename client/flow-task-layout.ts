/// <reference lib="dom" />
import type { WorkspaceRef } from "@getpaseo/plugin/client";

// Paseo 0.16 exposes tab navigation in the SDK. Its desktop tab rail and dock expose
// these identifiers on web, including Electron. Only operate inside the requested deck.
export const agentTaskPanelId = "agent-flow-task";
const pluginId = "paseo-flow";
const identity = (id: string) => pluginId.length + "_" + pluginId + "_" + id.length + "_" + id;
const legacyTab = "workspace-tab-plugin_workspace_" + identity("flow-task");
const agentTabPrefix = "workspace-tab-plugin_agent_" + identity(agentTaskPanelId) + "_";
const explorer = '[data-testid="workspace-explorer-sidebar"]';
const toggle = '[data-testid="workspace-explorer-toggle"]';
const tabSelector = '[data-testid^="workspace-tab-"][aria-selected]';
const dockHandle = '[data-testid="workspace-explorer-sidebar-resize-handle"]';
const dockFrame = '[id^="file-explorer-gesture-host-"]';

function testId(element?: Element | null) { return element?.getAttribute("data-testid") ?? ""; }
function ownedTab(id: string) { return id === legacyTab || id.startsWith(agentTabPrefix); }
export function taskTabId(agent?: string) {
  return agent ? agentTabPrefix + agent.length + "_" + agent : legacyTab;
}
function deckId(w: Pick<WorkspaceRef, "hostId" | "id">) { return "workspace-deck-entry-" + w.hostId + ":" + w.id; }
function attr(id: string) { return '[data-testid="' + CSS.escape(id) + '"]'; }

export function workspaceDeck(w: WorkspaceRef) {
  if (typeof document === "undefined") return null;
  return document.querySelector<HTMLElement>(attr(deckId(w)));
}

// Wait for the correct workspace during a cross-workspace jump. A newer click
// cancels the pending action before it can select a tab in the background.
export function whenWorkspaceReady(w: WorkspaceRef, signal: AbortSignal): Promise<HTMLElement | null> {
  if (typeof document === "undefined" || signal.aborted) return Promise.resolve(null);
  const ready = () => {
    const deck = workspaceDeck(w);
    return deck?.getClientRects().length && deck.querySelector(toggle + "," + tabSelector) ? deck : null;
  };
  const present = ready();
  if (present) return Promise.resolve(present);
  return new Promise(resolve => {
    function finish(deck: HTMLElement | null) {
      observer.disconnect();
      clearTimeout(timer);
      signal.removeEventListener("abort", abort);
      resolve(deck);
    }
    const abort = () => finish(null);
    const observer = new MutationObserver(() => { const deck = ready(); if (deck) finish(deck); });
    const timer = setTimeout(() => finish(null), 1500);
    signal.addEventListener("abort", abort, { once: true });
    observer.observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ["style", "class", "aria-expanded"] });
  });
}

export interface WorkspaceBookmark { main: string; side: string; open: boolean }
function tabs(deck: HTMLElement) { return Array.from(deck.querySelectorAll<HTMLElement>(tabSelector)); }
function explorerToggle(deck: HTMLElement) {
  return Array.from(deck.querySelectorAll<HTMLElement>(toggle)).find(b => b.getClientRects().length);
}
export function captureWorkspace(deck: HTMLElement, activeAgent?: string): WorkspaceBookmark {
  const selected = tabs(deck).filter(t => t.getAttribute("aria-selected") === "true");
  const main = selected.filter(t => !t.closest(explorer));
  const side = testId(selected.find(t => t.closest(explorer)));
  return {
    main: testId(main.find(t => testId(t) === "workspace-tab-agent_" + activeAgent) ?? main[0]),
    side: ownedTab(side) ? "" : side,
    open: !ownedTab(side) && explorerToggle(deck)?.getAttribute("aria-expanded") === "true",
  };
}

export function restoreWorkspace(deck: HTMLElement, bookmark: WorkspaceBookmark | null, restoreMain: boolean) {
  const all = tabs(deck);
  const side = all.filter(t => t.closest(explorer));
  const active = side.find(t => t.getAttribute("aria-selected") === "true");
  // Old installations can already be looking at a Flow tab on the first click.
  if (!bookmark && !ownedTab(testId(active))) return;
  const normal = side.find(t => testId(t) === bookmark?.side) ??
    side.find(t => testId(t) === "workspace-tab-files") ?? side.find(t => !ownedTab(testId(t)));
  if (normal && normal !== active) normal.click();
  const button = explorerToggle(deck);
  if (button && (button.getAttribute("aria-expanded") === "true") !== (bookmark?.open ?? false)) button.click();
  if (restoreMain && bookmark?.main) {
    const prior = all.find(t => !t.closest(explorer) && testId(t) === bookmark.main);
    if (prior) prior.click();
  }
}

// CSS follows the actual workspace content row as either the window or sidebar
// resizes. Switching tabs automatically restores Paseo's own stored dock width.
export function installTaskSplit(host: string, workspace: string, agent?: string) {
  if (typeof document === "undefined" || !globalThis.CSS?.supports("selector(:has(*))")) return;
  const scope = attr(deckId({ hostId:host, id:workspace })) + " " + dockFrame +
    ":has(" + dockHandle + "):has(" + attr(taskTabId(agent)) + '[aria-selected="true"])';
  const sheet = document.createElement("style");
  sheet.textContent = scope + "{width:50% !important}" + scope + " " + dockHandle + "{pointer-events:none !important}";
  document.head.appendChild(sheet);
  return () => sheet.remove();
}
