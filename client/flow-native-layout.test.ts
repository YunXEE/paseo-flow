import assert from "node:assert/strict";
import test from "node:test";
import type { AgentRef, PluginSidebarViewProps, PluginWorkspaceLayout, PluginWorkspaceLayoutState, WorkspaceRef } from "@getpaseo/plugin/client";
import { closeOldNativeTasks, revealExplorer, showExplorerPanel, watchNativeExplorer, whenNativeLayoutReady } from "./flow-native-layout";
import { currentTaskRequest, openSidebarConversation, openSidebarWorkbench, openSidebarWorkspace, taskSelection } from "./flow-task-navigation";
import { currentRelay, foldDelivered, relayWindow, relaySessions, restoreDelivered, showRelay, type FoldedTabs } from "./relay-sessions";
import type { Badge } from "../shared/flow";

function hostLayout(ws: WorkspaceRef, visible: boolean, ready = true) {
  type Tab = PluginWorkspaceLayoutState["tabs"][number];
  const tabs: Tab[] = [];
  let nextTabId = 1;
  let main: string, side: string;
  const add = (panelId: string, paneId: string, params: Tab["params"] = {}) => {
    const id = `tab${nextTabId++}-${panelId}`;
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

test("接力每次拨动两轮，边界补足五个数字并隐藏到头一侧的按钮", () => {
  const middle = relayWindow(8,16);
  assert.deepEqual(middle.rounds,[6,7,8,9,10]);
  assert.deepEqual(relayWindow(8,16,middle.previous).rounds,[4,5,6,7,8]);
  assert.deepEqual(relayWindow(8,16,middle.next).rounds,[8,9,10,11,12]);
  const fourth = relayWindow(4,8);
  assert.deepEqual(fourth.rounds,[2,3,4,5,6]);
  assert.deepEqual(relayWindow(4,8,fourth.previous),{rounds:[1,2,3,4,5],previous:undefined,next:3});
  assert.deepEqual(relayWindow(4,8,fourth.next),{rounds:[4,5,6,7,8],previous:2,next:undefined});
  for (let total=1;total<=23;total++) for (let selected=1;selected<=total;selected++) {
    const {rounds,previous,next}=relayWindow(selected,total);
    assert.equal(rounds.length,Math.min(total,5));
    assert(rounds.includes(selected));
    assert.equal(previous===undefined,rounds[0]===1);
    assert.equal(next===undefined,rounds.at(-1)===total);
  }
  assert.deepEqual(relayWindow(2,3,12).rounds,[1,2,3]);
});

function member(n:number, extra:Partial<Badge>={}): Badge {
  return {agent:"a"+n,run:"r",workspace:"same-id",tag:"t",node:"step "+n,phase:"done",round:n,action:"",
    relay:{source:"start",position:n,summary:"ok"},...extra};
}
test("接力按运行、来源主机、工作区和接力源隔离，同一轮次只有一个会话", () => {
  const a=member(1),b=member(2,{phase:"waiting",waitingFor:"reply"});
  const items=relaySessions([b,member(3,{originHost:"other"}),member(4,{run:"r2"}),member(5,{workspace:"other"}),
    member(6,{relay:undefined}),member(7,{relay:{source:"second",position:1,summary:""}}),a],b);
  assert.deepEqual(items,[a,b]);
  assert.equal(currentRelay(items),b);
  assert.deepEqual(relaySessions([a,b],member(8,{relay:undefined})),[]);
});

test("接力收起仅影响空闲已交付的非活动标签，回看复用标签，关闭收起时仅还原原先打开的标签", () => {
  const h=hostLayout(workspace("local"),true), layout=h.layout;
  const list=[member(1),member(2),member(3,{phase:"blocked"}),member(4,{phase:"waiting"}),member(5),
    member(6),member(7),member(8,{phase:"running"}),member(9,{waitingFor:"decision"})];
  const main=(agentId:string)=>h.add("paseo/agent","primary",{agentId});
  const original=main("a1"), blocked=main("a3"), waiting=main("a4"),busy=main("a5"),modified=main("a6"),
    reading=main("a7"),running=main("a8"),decision=main("a9"),other=main("private"),graph=h.add("paseo-flow/run-graph","primary");
  const realGet=layout.get;
  layout.get=()=>{const s=realGet();return {...s,tabs:s.tabs.map(t=>t.id===modified?{...t,modified:true}:t)};};
  const has=(id:string)=>layout.get().tabs.some(t=>t.id===id);
  const idle=new Set(list.filter(b=>b.agent!=="a5").map(b=>b.agent)), folded:FoldedTabs=new Map();
  layout.focus(reading);
  foldDelivered(layout,list,idle,folded);
  assert(!has(original));
  for (const id of [blocked,waiting,busy,modified,reading,running,decision,other,graph]) assert(has(id));
  assert.deepEqual([...folded.keys()],["a1"]);
  showRelay(layout,"a1");
  const opened=layout.get().focusedTabId!;
  assert(has(opened));
  showRelay(layout,"a8");
  assert.equal(layout.get().focusedTabId,running);
  assert.deepEqual(h.opened,["paseo/agent"]);
  foldDelivered(layout,list,idle,folded);
  assert(!has(opened));
  restoreDelivered(layout,list,folded);
  assert.equal(layout.get().focusedTabId,running);
  const restored=layout.get().tabs.map(t=>t.params.agentId);
  assert.equal(restored.filter(a=>a==="a1").length,1);
  assert(!restored.includes("a2"));
  assert.equal(folded.size,0);
});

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

const firstVisit = () => {
  const seen = new Set<string>();
  return (key: string) => ({ pending: () => !seen.has(key), done: () => { seen.add(key); } });
};

test("a workspace's first Explorer leaves only Flow 任务, and Paseo's tabs the user opens again stay", async () => {
  const visit = firstVisit(), hidden = hostLayout(workspace("hidden"), false);
  const waiting = watchNativeExplorer(hidden.layout, visit("hidden"));
  assert.deepEqual(hidden.opened, []);
  assert.ok(hidden.layout.get().tabs.some(t => t.id === hidden.files));
  hidden.layout.explorer.show();
  await Promise.resolve();
  assert.deepEqual(hidden.layout.get().tabs.filter(t => t.paneId === "dock").map(t => t.panelId), ["paseo-flow/flow-task"]);
  waiting();
  assert.equal(hidden.listeners.size, 0);

  const h = hostLayout(workspace("shown"), true);
  const stop = watchNativeExplorer(h.layout, visit("shown"));
  const task = dock(h.layout);
  assert.deepEqual(h.layout.get().tabs.filter(t => t.paneId === "dock").map(t => t.id), [task]);
  const files = h.add("paseo/files", "dock");
  h.layout.focus(files);
  await Promise.resolve();
  assert.equal(dock(h.layout), files);
  stop();
  // Another client of the same workspace, or a later launch, finds it already tidied.
  const again = hostLayout(workspace("shown"), true);
  watchNativeExplorer(again.layout, visit("shown"))();
  assert.ok(again.layout.get().tabs.some(t => t.id === again.files));
});

test("a pill that opens Flow 更改 in a first Explorer keeps it in front of Flow 任务", async () => {
  const h = hostLayout(workspace("pill"), true);
  const changes = h.add("paseo-flow/flow-changes", "dock", { view: "lfs" });
  h.layout.focus(changes);
  const stop = watchNativeExplorer(h.layout, firstVisit()("pill"));
  assert.deepEqual(h.layout.get().tabs.filter(t => t.paneId === "dock").map(t => t.panelId), ["paseo-flow/flow-changes", "paseo-flow/flow-task"]);
  assert.equal(dock(h.layout), changes);
  stop();
});

test("a tidied Explorer keeps a manually chosen tab and removes only the plugin's retired tabs", async () => {
  const ws = workspace("project"), h = hostLayout(ws, true), route = nav();
  const old = h.add("paseo-flow/agent-flow-task", "dock", { agentId: "old" });
  await openSidebarConversation(route, h.client, ws, agent(ws, "node"), "run");
  const task = dock(h.layout);
  // Flow 1.5.8 and earlier saved a categorized changes tab in the Explorer.
  const retired = h.add("paseo-flow/workspace-changes", "dock");
  const tidied = { pending: () => false, done: () => assert.fail("already tidied") };
  const stop = watchNativeExplorer(h.layout, tidied);
  assert.ok(!h.layout.get().tabs.some(t => t.id === retired));
  assert.equal(dock(h.layout), task);
  closeOldNativeTasks(h.layout);
  assert.ok(!h.layout.get().tabs.some(t => t.id === old));
  h.layout.focus(h.files);
  await Promise.resolve();
  assert.equal(dock(h.layout), h.files);
  stop();
  const stale = h.add("paseo-flow/agent-changes", "dock", { agentId: "a1" });
  const later = watchNativeExplorer(h.layout, tidied);
  assert.ok(!h.layout.get().tabs.some(t => t.id === stale));
  assert.ok(h.layout.get().tabs.some(t => t.id === task));
  later();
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

