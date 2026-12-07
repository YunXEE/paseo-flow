import assert from "node:assert/strict";
import test from "node:test";
import type { AgentRef, PluginSidebarViewProps, PluginWorkspaceLayout, PluginWorkspaceLayoutState, WorkspaceRef } from "@getpaseo/plugin/client";
import { closeOldNativeTasks, nativeBookmark, watchNativeRepositoryExplorer, whenNativeLayoutReady } from "./flow-native-layout";
import { installRepositoryExplorer } from "./flow-task-layout";
import { currentTaskRequest, openSidebarConversation, openSidebarWorkspace, taskSelection } from "./flow-task-navigation";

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
  assert.deepEqual(nativeBookmark(h.layout,{main:"workspace-tab-"+h.prior,side:"workspace-tab-"+h.changes,open:true}),
    {native:true,main:h.prior,side:h.changes,open:true});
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

test("compact 0.20 targets the tapped agent's workspace and delivers params to its Explorer",async()=>{
  const ws=workspace("compact-020"), h=hostLayout(ws,false), route=nav(), overlays:string[]=[];
  const client={...h.client,taskPanelParams:true,openPanel:(id:string)=>{overlays.push(id);h.layout.explorer.show();}};
  await openSidebarConversation(route,client,ws,agent(ws,"remote-agent"),"flow","chat",undefined,undefined,true);
  assert.deepEqual(overlays,["flow-task"]);
  assert.deepEqual(route.routes,["compact-020:remote-agent"]);
  assert.deepEqual(h.layout.get().tabs.find(t=>t.id===dock(h.layout))?.params,{run:"flow",agent:"remote-agent",view:"chat"});
});

test("native sidebar reuses one task tab, displays the final visit and restores both original panes", async () => {
  const ws = workspace("warm"), { client, layout, changes, prior, opened } = hostLayout(ws, true), route = nav();
  const click = (id: string) => openSidebarConversation(route, client, ws, agent(ws, id), "run", "records", active(ws), { node: id, visit: 2 });
  await click("first");
  const task = dock(layout);
  await Promise.all([click("too-early"), click("last")]);
  assert.equal(dock(layout), task);
  assert.deepEqual(opened, ["paseo/agent", "paseo-flow/flow-task", "paseo/agent"]);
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
  const stop=installRepositoryExplorer(ws,true,()=>assert.fail("legacy DOM action"),h.layout);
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

test("compact layout on the new SDK still opens the native agent and the compact task panel", async () => {
  const ws = workspace("compact"), route = nav(), opened: string[] = [];
  const client = { workspaceLayout: () => assert.fail("unexpected desktop layout"), openPanel: (id: string) => { opened.push(id); } };
  await openSidebarConversation(route, client, ws, agent(ws, "tap"), "compact-run", "chat", undefined, undefined, true);
  await openSidebarWorkspace(route, ws, true, client);
  assert.deepEqual(route.routes, [agent(ws, "tap").key, ws.key]);
  assert.deepEqual(opened, ["flow-task"]);
});
