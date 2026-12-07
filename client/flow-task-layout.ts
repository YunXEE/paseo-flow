/// <reference lib="dom" />
import type { PluginWorkspaceLayout, WorkspaceRef } from "@getpaseo/plugin/client";
import { flowPluginId as pluginId, taskPanelId, workspaceChangesPanelId, watchNativeRepositoryExplorer, type WorkspaceBookmark } from "./flow-native-layout";
export { taskPanelId, workspaceChangesPanelId, type WorkspaceBookmark } from "./flow-native-layout";

// Legacy navigation for clients without workspaceLayout. Remove with support for Paseo <0.19.
// Current clients only use scoped presentation enhancements for features outside the layout API.
const identity = (id: string) => pluginId.length + "_" + pluginId + "_" + id.length + "_" + id;
const workspacePanelTab = (id: string) => "workspace-tab-plugin_workspace_" + identity(id);
export const taskTabId = workspacePanelTab(taskPanelId);
const categorizedTab = workspacePanelTab(workspaceChangesPanelId);
const filesTab = "workspace-tab-files";
const nativeChangesTab = "workspace-tab-changes_tree";
const legacyAgentTabPrefix = "workspace-tab-plugin_agent_" + identity("agent-flow-task") + "_";
const explorer = '[data-testid="workspace-explorer-sidebar"]';
const toggle = '[data-testid="workspace-explorer-toggle"]';
const tabSelector = '[data-testid^="workspace-tab-"][aria-selected]';
const compactSwitcher = '[data-testid="workspace-tab-switcher-trigger"]';
const hiddenSplit = '[data-testid="split-group-child-hidden"]';
const paneSelector = '[data-testid^="workspace-pane-"]';
const restorePane = '[data-testid="workspace-restore-pane"]';
const dockHandle = '[data-testid="workspace-explorer-sidebar-resize-handle"]';
const dockFrame = '[id^="file-explorer-gesture-host-"]';

function testId(element?: Element | null) { return element?.getAttribute("data-testid") ?? ""; }
function ownedTab(id: string) { return id === taskTabId || id.startsWith(legacyAgentTabPrefix); }
function deckId(w: Pick<WorkspaceRef, "hostId" | "id">) { return "workspace-deck-entry-" + w.hostId + ":" + w.id; }
function attr(id: string) {
  const quoted = id.replace(/["\\\u0000-\u001f\u007f]/g, char => "\\" + char.charCodeAt(0).toString(16) + " ");
  return '[data-testid="' + quoted + '"]';
}

export function canObserveLegacyLayout() {
  return typeof document!=="undefined" && !!document.body && typeof document.querySelectorAll==="function" &&
    typeof MutationObserver==="function" && typeof document.body.getClientRects==="function";
}

export function workspaceDeck(w: Pick<WorkspaceRef, "hostId" | "id">) {
  if (typeof document === "undefined") return null;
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

// Maximizing a split is still outside the public SDK. Only touch a confirmed hidden
// pane in the requested deck. A changed host DOM must never block native navigation.
export function revealMaximizedAgent(workspace: WorkspaceRef, agent: string) {
  const deck = workspaceDeck(workspace);
  if (!deck || !visible(deck)) return;
  const pane = deck.querySelector(attr("workspace-tab-agent_" + agent) + '[aria-selected="true"]')?.closest<HTMLElement>(paneSelector);
  if (pane?.closest(hiddenSplit) && !hasArea(pane)) {
    Array.from(deck.querySelectorAll<HTMLElement>(restorePane)).find(el => visible(el) && hasArea(el))?.click();
  }
}

export function selectWorkspaceAgentTab(deck: HTMLElement | null, agent: string) {
  if (!deck || !visible(deck)) return null;
  const tab = Array.from(deck.querySelectorAll<HTMLElement>(attr("workspace-tab-agent_" + agent)))
    .find(el => !el.closest(explorer) && visible(el));
  tab?.click();
  return tab ?? null;
}

// openAgent selects a tab in Paseo's layout store. The split container independently keeps
// its maximized pane and leaves the other agents mounted in a zero-size presentation group.
export async function whenAgentVisible(workspace: WorkspaceRef, agent: string, signal: AbortSignal, reopen: () => void, initialTab: HTMLElement | null) {
  const selector = attr("workspace-tab-agent_" + agent);
  let restored: HTMLElement | undefined;
  let attempted = initialTab;
  let recoverTab = false;
  function selectedDeck() {
    const deck = workspaceDeck(workspace);
    if (signal.aborted || !deck || !visible(deck)) return null;
    const tabs = Array.from(deck.querySelectorAll<HTMLElement>(selector)).filter(tab => !tab.closest(explorer));
    const foreground = tabs.find(visible);
    if (foreground?.getAttribute("aria-selected") === "true") return deck;
    // The directory can deliver an unselected tab after the one router retry.
    // Activate it on arrival, once per mounted tab, while this click still owns navigation.
    if (recoverTab && foreground && foreground !== attempted) {
      attempted = foreground;
      foreground.click();
      if (foreground.getAttribute("aria-selected") === "true" && foreground.isConnected) return deck;
    }
    const selected = tabs.find(tab => tab.getAttribute("aria-selected") === "true");
    if (!selected) return null;
    const pane = selected.closest<HTMLElement>(paneSelector);
    if (pane?.closest(hiddenSplit) && !hasArea(pane)) {
      const button = Array.from(deck.querySelectorAll<HTMLElement>(restorePane)).find(el => visible(el) && hasArea(el));
      if (button && button !== restored) { restored = button; button.click(); }
      if (visible(selected)) return deck;
    }
    return null;
  }
  if (signal.aborted) return null;
  const ready = selectedDeck();
  if (ready) return ready;
  // The SDK returns void even when a cold directory cannot resolve the Agent.
  // Recover once, using the matching native tab when the workspace is already open.
  const location = document.location?.href;
  return waitForLayout(selectedDeck, signal, () => {
    recoverTab = true;
    if (signal.aborted || selectedDeck() || attempted !== initialTab) return;
    if (location === document.location?.href) reopen();
  });
}

export function readyWorkspace(w: WorkspaceRef, agent?: string): HTMLElement | null {
  const deck = workspaceDeck(w);
  if (!deck || !visible(deck)) return null;
  // The compact header has no desktop tab rail. openAgent and openPanel both carry the agent ref.
  const selector = agent ? attr("workspace-tab-agent_" + agent) + '[aria-selected="true"]'
    : tabSelector + "," + toggle + ',[data-testid="workspace-new-tab-agent"]';
  return Array.from(deck.querySelectorAll<HTMLElement>(selector + "," + compactSwitcher)).some(visible) ? deck : null;
}

// Only the optional layout work waits here. The native route was already opened by the caller.
export function whenWorkspaceReady(w: WorkspaceRef, signal: AbortSignal, agent?: string): Promise<HTMLElement | null> {
  return waitForLayout(() => readyWorkspace(w, agent), signal);
}

function waitForLayout(read: () => HTMLElement | null, signal: AbortSignal, recover?: () => void): Promise<HTMLElement | null> {
  if (typeof document === "undefined" || signal.aborted) return Promise.resolve(null);
  const present = read();
  if (present) return Promise.resolve(present);
  if (!document.body || typeof MutationObserver !== "function") return Promise.resolve(null);
  return new Promise((resolve, reject) => {
    const win = document.defaultView;
    let frame: number | undefined;
    function cleanup() {
      observer.disconnect();
      if (frame !== undefined) win?.cancelAnimationFrame?.(frame);
      clearTimeout(timer);
      clearTimeout(retry);
      signal.removeEventListener("abort", abort);
    }
    function finish(deck: HTMLElement | null) {
      cleanup();
      resolve(deck);
    }
    const abort = () => finish(null);
    function check() {
      frame = undefined;
      const deck = read();
      if (deck) finish(deck);
    }
    const observer = new MutationObserver(() => {
      if (frame !== undefined) return;
      if (win?.requestAnimationFrame) frame = win.requestAnimationFrame(check);
      else check();
    });
    // Release the observer if Paseo never opens the requested session, e.g. it was archived on another host.
    const timer = setTimeout(() => finish(null), 15000);
    const retry = recover && setTimeout(() => {
      try { recover(); check(); }
      catch (error) { cleanup(); reject(error); }
    }, 220);
    signal.addEventListener("abort", abort, { once: true });
    observer.observe(document.body, { subtree: true, childList: true, attributes: true,
      attributeFilter: ["style", "class", "data-testid", "aria-expanded", "aria-selected", "aria-hidden", "hidden", "inert"] });
  });
}

function tabs(deck: HTMLElement) { return Array.from(deck.querySelectorAll<HTMLElement>(tabSelector)); }
export function explorerShowsTask(deck: HTMLElement) {
  const active = deck.querySelector(explorer + ' [data-testid^="workspace-tab-"][aria-selected="true"]');
  return ownedTab(testId(active));
}

export function closeLegacyTaskTabs(host: string, workspace: string) {
  const deck = workspaceDeck({ hostId: host, id: workspace });
  if (!deck || !visible(deck)) return;
  const dock = deck.querySelector(explorer);
  if (!dock?.querySelector(attr(taskTabId) + '[aria-selected="true"]')) return;
  const MouseEvent = deck.ownerDocument.defaultView?.MouseEvent;
  if (!MouseEvent) return;
  // Paseo's desktop tab rail already handles middle-click through its own close action.
  for (const tab of Array.from(dock.querySelectorAll(tabSelector))) {
    if (testId(tab).startsWith(legacyAgentTabPrefix)) {
      tab.dispatchEvent(new MouseEvent("auxclick", { button: 1, bubbles: true }));
    }
  }
}

export function installRepositoryExplorer(workspace: WorkspaceRef, categorized: boolean | null, openCategorized: () => void, layout?: PluginWorkspaceLayout) {
  if (typeof document === "undefined" || !document.head || !document.body) {
    return layout ? watchNativeRepositoryExplorer(layout,categorized) : () => {};
  }
  const win = document.defaultView;
  const scope = attr(deckId(workspace)) + " " + explorer;
  const stylesheet = document.createElement("style");
  function hide(tab: string, scope: string) {
    const button = attr(tab);
    return scope + " " + button + "," + scope + " :has(> * > " + button + "){display:none !important}";
  }
  const fallback = categorized ? categorizedTab : nativeChangesTab;
  if (categorized !== null) stylesheet.textContent = hide(filesTab, scope + ":has(" + attr(fallback) + ")") +
    (categorized ? hide(nativeChangesTab, scope + ":has(" + attr(categorizedTab) + ")") : hide(categorizedTab, scope + ":has(" + attr(nativeChangesTab) + ")"));
  if (globalThis.CSS?.supports?.("selector(:has(*))")!==false) document.head.appendChild(stylesheet);
  if (layout) {
    try {
      const stop = watchNativeRepositoryExplorer(layout, categorized);
      return () => { stop(); stylesheet.remove(); };
    } catch (error) { stylesheet.remove(); throw error; }
  }

  let frame: number | undefined;
  let watchedDock: Element | null = null;
  let attemptedDock: Element | null = null;
  let previous: HTMLElement | undefined;
  function update() {
    frame = undefined;
    const deck = workspaceDeck(workspace);
    const dock = deck?.querySelector(explorer);
    watchedDock = dock ?? null;
    if (!dock || !deck || !visible(deck)) return;
    const current = dock.querySelector<HTMLElement>(tabSelector + '[aria-selected="true"]');
    const replacement = dock.querySelector<HTMLElement>(attr(fallback));
    if (categorized === null) {
      const retired = dock.querySelector(attr(categorizedTab));
      const MouseEvent = win?.MouseEvent;
      if (replacement && retired && MouseEvent) {
        retired.dispatchEvent(new MouseEvent("auxclick", { button: 1, bubbles: true }));
      }
      return;
    }
    if (categorized && !replacement && dock !== attemptedDock) {
      attemptedDock = dock;
      if (current && ![filesTab, nativeChangesTab].includes(testId(current))) previous = current;
      try { openCategorized(); }
      catch { previous = undefined; }
      return;
    }
    if (!replacement) return;
    attemptedDock = null;
    const prior = previous;
    previous = undefined;
    if (prior?.isConnected && current === replacement && dock.contains(prior)) prior.click();
    else if ([filesTab, categorized ? nativeChangesTab : categorizedTab].includes(testId(current))) replacement.click();
  }
  if (typeof MutationObserver !== "function") return () => stylesheet.remove();
  const observer = new MutationObserver(records => {
    const dock = watchedDock;
    if (dock?.isConnected && !records.some(record =>
      dock.contains(record.target) || (record.type === "attributes" && record.target.contains(dock)))) return;
    if (frame !== undefined) return;
    if (win?.requestAnimationFrame) frame = win.requestAnimationFrame(update);
    else update();
  });
  observer.observe(document.body, { childList:true, subtree:true, attributes:true, attributeFilter:["aria-selected","hidden","aria-hidden","inert"] });
  update();
  return () => {
    observer.disconnect();
    if (frame !== undefined) win?.cancelAnimationFrame(frame);
    stylesheet.remove();
  };
}
function explorerToggle(deck: HTMLElement) {
  return Array.from(deck.querySelectorAll<HTMLElement>(toggle)).find(b => b.getClientRects().length);
}
export function captureWorkspace(deck: HTMLElement, activeAgent?: string): WorkspaceBookmark {
  const selected = tabs(deck).filter(t => t.getAttribute("aria-selected") === "true");
  const main = selected.filter(t => !t.closest(explorer) && !t.closest(hiddenSplit));
  const side = testId(selected.find(t => t.closest(explorer)));
  return {
    main: testId(main.find(t => testId(t) === "workspace-tab-agent_" + activeAgent) ?? main[0]),
    side: ownedTab(side) ? "" : side,
    // This also reads a retained background workspace without forcing layout before native navigation.
    open: !ownedTab(side) && !!deck.querySelector(toggle + '[aria-expanded="true"]'),
  };
}

export function restoreWorkspace(deck: HTMLElement, bookmark: WorkspaceBookmark | null, restoreMain: boolean) {
  const all = tabs(deck);
  const side = all.filter(t => t.closest(explorer));
  const active = side.find(t => t.getAttribute("aria-selected") === "true");
  // The native Explorer stays under the user's control if they already left the Flow tab themselves.
  if (ownedTab(testId(active))) {
    const normal = side.find(t => testId(t) === bookmark?.side) ??
      side.find(t => testId(t) === filesTab) ?? side.find(t => !ownedTab(testId(t)));
    if (normal) normal.click();
    const button = explorerToggle(deck);
    if (button && (button.getAttribute("aria-expanded") === "true") !== (bookmark?.open ?? false)) button.click();
  }
  if (restoreMain && bookmark?.main) {
    const mains = all.filter(t => !t.closest(explorer) && !t.closest(hiddenSplit));
    const prior = mains.find(t => testId(t) === bookmark.main);
    if (prior && (prior.getAttribute("aria-selected") !== "true" ||
      mains.some(t => t !== prior && t.getAttribute("aria-selected") === "true"))) prior.click();
  }
}

// CSS follows the actual workspace content row as either the window or sidebar
// resizes. Switching tabs automatically restores Paseo's own stored dock width.
export function installTaskSplit(host: string, workspace: string) {
  if (typeof document === "undefined" || !document.head || !globalThis.CSS?.supports?.("selector(:has(*))")) return;
  const scope = attr(deckId({ hostId:host, id:workspace })) + " " + dockFrame +
    ":has(" + dockHandle + "):has(" + attr(taskTabId) + '[aria-selected="true"])';
  const sheet = document.createElement("style");
  sheet.textContent = scope + "{width:50% !important}" + scope + " " + dockHandle + "{pointer-events:none !important}";
  document.head.appendChild(sheet);
  return () => sheet.remove();
}
