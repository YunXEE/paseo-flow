import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { parseHTML } from "linkedom";
import type { AgentRef, PluginSidebarViewProps, PluginWorkspaceLayout, PluginWorkspaceLayoutState, WorkspaceRef } from "@getpaseo/plugin/client";
import { closeOldNativeTasks, revealExplorer, showExplorerPanel, watchNativeRepositoryExplorer, whenNativeLayoutReady } from "./flow-native-layout";
import { installRepositoryExplorer, installTaskSplit, revealMaximizedAgent } from "./flow-task-layout";
import { currentTaskRequest, openSidebarConversation, openSidebarWorkbench, openSidebarWorkspace, taskSelection } from "./flow-task-navigation";

function hostLayout(ws: WorkspaceRef, visible: boolean, ready = true) {
  type Tab = PluginWorkspaceLayoutState["tabs"][number];
  const tabs: Tab[] = [];
  let main: string, side: string;
  const add = (panelId: string, paneId: string, params: Tab["params"] = {}) => {
    const id = `tab${tabs.length + 1}-${panelId}`;
    tabs.push({ id, panelId, paneId, params, locations: [paneId === "dock" ? "explorer" : "workspace"], title: panelId, modified: false });
    return id;
  };
  const prior = main = add("paseo/terminal", "primary");
  const files = add("paseo/files", "dock");
  const changes = side = add("paseo/changes", "dock");
  const listeners = new Set<Parameters<PluginWorkspaceLayout["subscribe"]>[0]>();
  const notify = () => { for (const fn of listeners) fn({ type: "changed" }); };
  const focus = (id: string) => {
    const tab = tabs.find(tab => tab.id === id);
    if (!tab) return;
    if (tab.paneId === "dock") side = id; else main = id;
    notify();
  };
  const opened: string[] = [];
  const pane = (id: string, kind: "main" | "explorer", activeTabId: string) =>
    ({ id, kind, activeTabId, tabIds: tabs.filter(t => t.paneId === id).map(t => t.id) });
  const layout: PluginWorkspaceLayout = {
    workspaceId: ws.id,
    focus,
    get: () => ({
      panes: ready ? [pane("primary", "main", main), ...(visible ? [pane("dock", "explorer", side)] : [])] : [],
      tabs: ready ? [...tabs] : [], focusedPaneId: ready ? "primary" : null, focusedTabId: ready ? main : null, explorer: { visible },
    }),
    subscribe(fn) { listeners.add(fn); return () => { listeners.delete(fn); }; },
    explorer: {
      show() { visible = true; notify(); }, hide() { visible = false; notify(); }, toggle() { visible = !visible; notify(); },
    },
    open(target, options) {
      assert.ok(ready);
      const panel = target.panelId.includes("/") ? target.panelId : "paseo-flow/" + target.panelId;
      const paneId = options?.placement?.type === "explorer" ? "dock" : "primary";
      opened.push(panel);
      const tabId = tabs.find(t => t.panelId === panel && t.params.agentId === target.params?.agentId)?.id
        ?? add(panel, paneId, target.params);
      if (target.params) {
        const index=tabs.findIndex(tab=>tab.id===tabId);
        tabs[index]={...tabs[index],params:target.params};
      }
      if (options?.intent === "background") notify(); else focus(tabId);
      return { tabId, paneId };
    },
    close(id) { const index = tabs.findIndex(t => t.id === id); if (index >= 0) tabs.splice(index, 1); notify(); },
    move: () => assert.fail("unexpected tab move"), closePane: () => assert.fail("unexpected pane close"),
  };
  return { layout, opened, prior, files, changes, listeners, add, hydrate() { ready = true; notify(); },
    client: { workspaceLayout(id: string) { assert.equal(id, ws.id); return layout; }, openPanel: () => assert.fail("unexpected legacy panel") } };
}

const workspace = (hostId: string): WorkspaceRef => ({ kind: "workspace", id: "same-id", hostId, key: hostId + ":same-id" });
const agent = (ws: WorkspaceRef, id: string): AgentRef => ({ kind: "agent", hostId: ws.hostId, id, key: ws.hostId + ":" + id });
const active = (workspace: WorkspaceRef): PluginSidebarViewProps["active"] => ({ workspace, agent: null });
const nav = () => {
  const routes: string[] = [];
  return { routes, openWorkspace(w: WorkspaceRef) { routes.push(w.key); }, openAgent(a: AgentRef) { routes.push(a.key); } };
};
const dock = (layout: PluginWorkspaceLayout) => layout.get().panes.find(p => p.kind === "explorer")?.activeTabId;

test("a native layout that hydrates while subscribing releases its listener exactly once",async()=>{
  const h=hostLayout(workspace("sync"),false,false);
  let released=0;
  const layout={...h.layout, subscribe(fn:Parameters<PluginWorkspaceLayout["subscribe"]>[0]) {
    const stop=h.layout.subscribe(fn);
    h.hydrate();
    return ()=>{released++;stop();};
  }};
  assert.equal(await whenNativeLayoutReady(layout,new AbortController().signal),true);
  assert.equal(h.listeners.size,0);assert.equal(released,1);
});

test("0.20 retargets one task panel on repeated clicks and never routes a native bookmark through DOM navigation", async () => {
  const ws=workspace("native-020"), h=hostLayout(ws,true), client={...h.client,taskPanelParams:true}, route=nav();
  const click=(id:string,visit:number)=>openSidebarConversation(route,client,ws,agent(ws,id),"run","records",active(ws),{node:id,visit});
  await click("one",1);
  const tab=dock(h.layout);
  await click("two",2);
  const first=currentTaskRequest(ws.hostId,ws.id);
  assert.deepEqual(h.layout.get().tabs.find(t=>t.id===tab)?.params,{agent:"two",run:"run",node:"two",visit:2,view:"records"});
  await click("two",2);
  assert.notEqual(currentTaskRequest(ws.hostId,ws.id),first);
  assert.equal(h.opened.filter(p=>p==="paseo-flow/flow-task").length,3);
  assert.equal(h.layout.get().tabs.filter(t=>t.panelId==="paseo-flow/flow-task").length,1);
  await openSidebarWorkspace(route,ws,false,client);
  assert.equal(dock(h.layout),h.changes);
  assert.equal(currentTaskRequest(ws.hostId,ws.id),undefined);
});

// A phone shows its one Explorer overlay only for the workspace in front, and a route commits after a render.
function phoneLayout(h: ReturnType<typeof hostLayout>) {
  let front = false;
  const layout: PluginWorkspaceLayout = { ...h.layout, explorer: { ...h.layout.explorer, show() { if (front) h.layout.explorer.show(); } } };
  return { layout, arrive() { setTimeout(() => { front = true; }, 0); } };
}

test("compact 0.20 routes to the tapped agent, retargets its Explorer task and shows the overlay once that workspace is in front",async()=>{
  const ws=workspace("compact-020"), h=hostLayout(ws,false), phone=phoneLayout(h), route=nav();
  const navigation={...route,openAgent(a:AgentRef){route.openAgent(a);phone.arrive();}};
  const client={workspaceLayout:()=>phone.layout,taskPanelParams:true,openPanel:()=>assert.fail("unexpected legacy panel")};
  await openSidebarConversation(navigation,client,ws,agent(ws,"remote-agent"),"flow","chat",undefined,undefined,true);
  assert.deepEqual(route.routes,["compact-020:remote-agent"]);
  assert.equal(phone.layout.get().explorer.visible,true);
  assert.deepEqual(phone.layout.get().tabs.find(t=>t.id===dock(phone.layout))?.params,{run:"flow",agent:"remote-agent",view:"chat"});
  assert.deepEqual(currentTaskRequest(ws.hostId,ws.id),{run:"flow",agent:"remote-agent",view:"chat"});
});

test("Explorer panels open through the layout API before routing and explain an unloaded workspace",()=>{
  const ws=workspace("explorer-panel"), h=hostLayout(ws,false), order:string[]=[];
  const layout:PluginWorkspaceLayout={...h.layout,open(target,options){order.push(target.panelId+"@"+options?.placement?.type);return h.layout.open(target,options);}};
  const client={workspaceLayout:()=>layout,openPanel:()=>assert.fail("unexpected legacy panel")};
  showExplorerPanel(client,{workspaceId:ws.id,panelId:"agent-changes",params:{agentId:"a1"}},()=>order.push("route"));
  assert.deepEqual(order,["agent-changes@explorer","route"]);
  assert.equal(layout.get().explorer.visible,true);
  assert.equal(layout.get().tabs.find(t=>t.id===dock(layout))?.params.agentId,"a1");
  const unloaded={workspaceLayout:()=>({...h.layout,open:()=>{
    throw Object.assign(Error("The workspace is not available on this client."),{name:"PluginWorkspaceUnavailableError"});
  }})};
  assert.throws(()=>showExplorerPanel(unloaded,{workspaceId:"gone",panelId:"workspace-changes"},()=>assert.fail("unexpected route")),
    /此客户端还没有载入这个工作区/);
});

test("the Explorer reveal waits for the routed workspace, gives up in time and yields to newer navigation",async()=>{
  const ws=workspace("reveal"), h=hostLayout(ws,false), phone=phoneLayout(h);
  assert.equal(await revealExplorer(phone.layout,undefined,()=>assert.fail("no wait without patience"),0),false);
  const newer=new AbortController();
  const waiting=revealExplorer(phone.layout,newer.signal,()=>new Promise(resolve=>setTimeout(resolve,1)),60000);
  newer.abort();
  assert.equal(await waiting,false);
  const gone:PluginWorkspaceLayout={...h.layout,explorer:{...h.layout.explorer,show(){throw Error("The workspace is not available on this client.");}}};
  assert.equal(await revealExplorer(gone),false);
  phone.arrive();
  assert.equal(await revealExplorer(phone.layout,undefined,()=>new Promise(resolve=>setTimeout(resolve,5))),true);
  assert.equal(phone.layout.get().explorer.visible,true);
});

test("native sidebar reuses one task tab, displays the final visit and restores both original panes", async () => {
  const ws = workspace("warm"), { client, layout, changes, prior, opened } = hostLayout(ws, true), route = nav();
  const click = (id: string) => openSidebarConversation(route, client, ws, agent(ws, id), "run", "records", active(ws), { node: id, visit: 2 });
  await click("first");
  const task = dock(layout);
  await Promise.all([click("too-early"), click("last")]);
  assert.equal(dock(layout), task);
  // Each click retargets the same tab with the latest params; the aborted click opens nothing.
  assert.deepEqual(opened, ["paseo/agent", "paseo-flow/flow-task", "paseo/agent", "paseo-flow/flow-task"]);
  assert.equal(layout.get().tabs.find(t => t.id === layout.get().focusedTabId)?.params.agentId, "last");
  assert.deepEqual(currentTaskRequest(ws.hostId, ws.id), { agent: "last", node: "last", visit: 2, run: "run", view: "records" });
  assert.deepEqual(route.routes, []);
  await openSidebarWorkspace(route, ws, false, client);
  assert.equal(dock(layout), changes);
  assert.equal(layout.get().focusedTabId, prior);
  assert.deepEqual(route.routes, [ws.key]);
});

test("cold navigation cancels the waiting host and restores a collapsed Explorer on the winning host", async () => {
  const first = workspace("cold"), last = workspace("other"), route = nav();
  const a = hostLayout(first, false, false), b = hostLayout(last, false, false);
  const pending = openSidebarConversation(route, a.client, first, agent(first, "old"), "run");
  assert.equal(a.listeners.size, 1);
  const latest = openSidebarConversation(route, b.client, last, agent(last, "chosen"), "run");
  assert.equal(a.listeners.size, 0);
  a.hydrate(); b.hydrate();
  await Promise.all([pending, latest]);
  assert.deepEqual(route.routes, [first.key, last.key]);
  assert.equal(taskSelection(first.hostId, first.id), undefined);
  assert.deepEqual(a.opened, []);
  assert.equal(b.listeners.size, 0);
  assert.equal(b.layout.get().explorer.visible, true);
  await openSidebarWorkspace(route, last, false, b.client);
  assert.equal(b.layout.get().explorer.visible, false);
  assert.equal(b.layout.get().focusedTabId, b.prior);
  b.layout.explorer.show();
  assert.equal(dock(b.layout), b.changes);
});

test("the native categorized Explorer still opens when no host DOM is available",()=>{
  const ws=workspace("no-host-dom"), h=hostLayout(ws,true);
  const stop=installRepositoryExplorer(ws,true,h.layout);
  assert.equal(h.layout.get().tabs.find(t=>t.id===dock(h.layout))?.panelId,"paseo-flow/workspace-changes");
  stop();
  assert.equal(h.listeners.size,0);
});

test("native project modes preserve a manually chosen Explorer tab and remove only the plugin's retired tabs", async () => {
  const ws = workspace("project"), h = hostLayout(ws, true), route = nav();
  const old = h.add("paseo-flow/agent-flow-task", "dock", { agentId: "old" });
  await openSidebarConversation(route, h.client, ws, agent(ws, "node"), "run");
  const task = dock(h.layout);
  const stop = watchNativeRepositoryExplorer(h.layout, true);
  const categorized = h.layout.get().tabs.find(t => t.panelId === "paseo-flow/workspace-changes");
  assert.ok(categorized);
  assert.equal(dock(h.layout), task);
  closeOldNativeTasks(h.layout);
  assert.ok(!h.layout.get().tabs.some(t => t.id === old));
  h.layout.focus(h.files);
  await Promise.resolve();
  assert.equal(dock(h.layout), categorized.id);
  await openSidebarWorkspace(route, ws, false, h.client);
  assert.equal(dock(h.layout), categorized.id);
  stop();
  const nativeChanges = watchNativeRepositoryExplorer(h.layout, false);
  assert.equal(dock(h.layout), h.changes);
  nativeChanges();
  const nativeProject = watchNativeRepositoryExplorer(h.layout, null);
  assert.ok(!h.layout.get().tabs.some(t => t.id === categorized.id));
  assert.ok(h.layout.get().tabs.some(t => t.id === task));
  nativeProject();
  assert.equal(h.listeners.size, 0);
});

test("compact taps without a Flow run open only the native agent and its parent workspace", async () => {
  const ws = workspace("compact"), route = nav();
  const client = { workspaceLayout: () => assert.fail("unexpected layout"), openPanel: () => assert.fail("unexpected panel") };
  await openSidebarConversation(route, client, ws, agent(ws, "tap"), undefined, "chat", undefined, undefined, true);
  await openSidebarWorkspace(route, ws, true, client);
  assert.deepEqual(route.routes, [agent(ws, "tap").key, ws.key]);
});

test("a failed task panel open does not count as a request to read the delivery", async () => {
  const ws = workspace("stale"), h = hostLayout(ws, true), route = nav();
  const layout: PluginWorkspaceLayout = { ...h.layout, open(target, options) {
    if (target.panelId === "flow-task") throw Error("Plugin panel context is unavailable");
    return h.layout.open(target, options);
  } };
  const client = { workspaceLayout: () => layout, openPanel: () => assert.fail("unexpected panel") };
  await assert.rejects(openSidebarConversation(route, client, ws, agent(ws, "n"), "r", "records", undefined, { node: "n", visit: 1 }), /unavailable/);
  assert.equal(currentTaskRequest(ws.hostId, ws.id), undefined);
});

test("a peer installation sees the task request and the workbench opens on the workspace's own host", async () => {
  const peer: typeof import("./flow-task-navigation") = await import(new URL("./flow-task-navigation.ts?installation=peer", import.meta.url).href);
  assert.notEqual(peer.currentTaskRequest, currentTaskRequest);
  const ws = workspace("peer"), h = hostLayout(ws, true), route = nav(), screens: unknown[] = [];
  openSidebarWorkbench({ openScreen: input => screens.push(["local", input]) }, ws, { openScreen: input => screens.push(["peer", input]) });
  openSidebarWorkbench({ openScreen: input => screens.push(["local", input]) }, ws);
  assert.deepEqual(screens, [["peer", { screenId: "flow", params: { workspace: ws.id, workspaceHost: ws.hostId } }], ["local", { screenId: "flow", params: {} }]]);
  const observed: unknown[] = [];
  const stop = peer.subscribeTaskSelection(() => observed.push(peer.currentTaskRequest(ws.hostId, ws.id)));
  try { await openSidebarConversation(route, h.client, ws, agent(ws, "same-a"), "peer-run", "chat"); } finally { stop(); }
  assert.deepEqual(observed.at(-1), { run: "peer-run", agent: "same-a", view: "chat" });
  assert.equal(peer.currentTaskRequest("local", ws.id), undefined);
});

function hostDocument(t: TestContext, body: string, hasSelector = true) {
  const { document } = parseHTML("<html><head></head><body>" + body + "</body></html>");
  const saved = new Map(["document", "CSS"].map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)] as const));
  Object.defineProperty(globalThis, "document", { configurable: true, value: document });
  Object.defineProperty(globalThis, "CSS", { configurable: true, value: { supports: () => hasSelector } });
  t.after(() => {
    for (const [key, descriptor] of saved) if (descriptor) Object.defineProperty(globalThis, key, descriptor); else Reflect.deleteProperty(globalThis, key);
  });
  for (const el of Array.from(document.querySelectorAll("*"))) Object.assign(el, {
    getClientRects: () => el.closest("[hidden]") ? [] : [{}],
    getBoundingClientRect: () => el.closest('[hidden],[data-testid="split-group-child-hidden"]') ? { width: 0, height: 0 } : { width: 300, height: 240 },
  });
  return document;
}

test("a selected agent behind another maximized pane restores Paseo's split only in its own deck", t => {
  const maximized = (host: string, hidden = "") => `<main data-testid="workspace-deck-entry-${host}:same-id" ${hidden}>
    <div data-testid="split-group-child-hidden"><section data-testid="workspace-pane-main">
      <button data-testid="workspace-tab-agent_child" aria-selected="true"></button></section></div>
    <div data-testid="split-group-child"><section data-testid="workspace-pane-right">
      <button data-testid="workspace-tab-agent_front" aria-selected="true"></button>
      <button data-testid="workspace-restore-pane"></button></section></div></main>`;
  const document = hostDocument(t, maximized("owner") + maximized("other") + maximized("background", "hidden"));
  const pressed: string[] = [];
  for (const button of Array.from(document.querySelectorAll<HTMLElement>('[data-testid="workspace-restore-pane"]'))) {
    button.onclick = () => { pressed.push(button.closest("main")!.getAttribute("data-testid")!); };
  }
  revealMaximizedAgent(workspace("owner"), "front");
  revealMaximizedAgent(workspace("background"), "child");
  revealMaximizedAgent(workspace("missing"), "child");
  assert.deepEqual(pressed, []);
  revealMaximizedAgent(workspace("owner"), "child");
  assert.deepEqual(pressed, ["workspace-deck-entry-owner:same-id"]);
});

test("the desktop task split and repository tabs only add stylesheets scoped to their workspace deck", t => {
  const document = hostDocument(t, "");
  const stopSplit = installTaskSplit("host", "same-id")!;
  const split = document.head.querySelector("style")!.textContent!;
  assert.match(split, /workspace-deck-entry-host:same-id/);
  assert.match(split, /width:50% !important/);
  stopSplit();
  const ws = workspace("css"), h = hostLayout(ws, true);
  const stop = installRepositoryExplorer(ws, true, h.layout);
  const rules = document.head.querySelector("style")!.textContent!;
  assert.match(rules, /workspace-deck-entry-css:same-id/);
  assert.match(rules, /workspace-tab-files/);
  assert.match(rules, /workspace-tab-changes_tree/);
  stop();
  assert.equal(document.head.querySelector("style"), null);
  assert.equal(h.listeners.size, 0);
  installRepositoryExplorer(ws, null, h.layout)();
  assert.equal(document.head.querySelector("style"), null);
});

test("hosts without :has() keep Paseo's own Explorer width and tabs", t => {
  const document = hostDocument(t, "", false);
  assert.equal(installTaskSplit("host", "same-id"), undefined);
  const h = hostLayout(workspace("plain-css"), true);
  installRepositoryExplorer(workspace("plain-css"), true, h.layout)();
  assert.equal(document.head.querySelector("style"), null);
});
