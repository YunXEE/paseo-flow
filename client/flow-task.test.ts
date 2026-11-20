import assert from "node:assert/strict";
import test from "node:test";
import type { AgentRef, WorkspaceRef } from "@getpaseo/plugin/client";
import type { Execution, Message } from "../shared/flow";
import { chatAuthorColors, formatChatTime, nodeHistory } from "./flow-history";
import { ChatScrollPosition } from "./flow-chat-scroll";
import { openLibraryEntry, openSidebarConversation, openSidebarWorkbench, openSidebarWorkspace, sidebarAgent, taskSelection, taskTargetSchema } from "./flow-task-navigation";
import { hostRpcSources } from "./host-rpc";
import { agentTaskPanelId, captureWorkspace, restoreWorkspace, taskTabId } from "./flow-task-layout";
import { parseHTML } from "linkedom";

test("群聊初次打开和重新进入时，内容与视口无论谁先完成布局都能定位最后一条", () => {
  const chat = new ChatScrollPosition();
  assert.equal(chat.contentChanged(1200), false);
  assert.equal(chat.viewportChanged(0), false);
  assert.equal(chat.viewportChanged(300), true);
  assert.equal(chat.contentChanged(1400), true);
  chat.scrolled(1100, 300, 1400);
  chat.scrolled(480, 300, 1400);
  assert.equal(chat.viewportChanged(260), false);
  const reopened = new ChatScrollPosition();
  assert.equal(reopened.viewportChanged(250), false);
  assert.equal(reopened.contentChanged(0), false);
  assert.equal(reopened.contentChanged(1400), true);
});

test("群聊停在底部时跟随新增，上翻保住消息窗口，回底或本人发送后恢复跟随", () => {
  const chat = new ChatScrollPosition();
  assert.equal(chat.windowStart(80), 20);
  chat.viewportChanged(300);
  chat.contentChanged(1200);
  chat.scrolled(900, 300, 1200);
  // A size change can be reported by the scroll event before the content layout callback.
  chat.scrolled(900, 300, 1300);
  assert.equal(chat.contentChanged(1300), true);
  chat.scrolled(1000, 300, 1300);
  chat.scrolled(985, 300, 1300);
  assert.equal(chat.windowStart(86), 20);
  assert.equal(chat.contentChanged(1570), false);
  assert.equal(chat.viewportChanged(310), false);
  chat.scrolled(1259.5, 310, 1570);
  assert.equal(chat.canFollow(), true);
  assert.equal(chat.windowStart(86), 20);
  chat.scrolled(400, 310, 1570);
  assert.equal(chat.latest(), true);
  assert.equal(chat.windowStart(90), 20);
  assert.equal(chat.contentChanged(1650), true);
});

test("展开全部保留原来读到的消息位置，下面同时新增的消息不会计入上方的补偿", () => {
  const chat = new ChatScrollPosition();
  chat.viewportChanged(300);
  chat.contentChanged(1300);
  chat.scrolled(1000, 300, 1300);
  chat.scrolled(100, 300, 1300);
  chat.beginPrepend();
  assert.equal(chat.contentChanged(3100), false);
  // The browser may already have anchored the content before React Native reports the added block.
  chat.scrolled(1640, 300, 3100);
  assert.equal(chat.prepended(1540), 1640);
  assert.equal(chat.prepended(1540), undefined);
  assert.equal(chat.contentChanged(3400), false);
  assert.equal(chat.latest(), true);
  chat.readFromTop();
  assert.equal(chat.contentChanged(3450), false);
});

test("回到群聊底部后第 77 条只追加，已有首行保留，切换最近消息才重新截取", () => {
  const chat = new ChatScrollPosition();
  const messages = Array.from({length:76}, (_, index) => index + 1);
  assert.equal(chat.windowStart(0), 0);
  const initialRows = messages.slice(chat.windowStart(messages.length));
  assert.equal(initialRows.length, 60);
  chat.viewportChanged(557);
  chat.contentChanged(6388);
  chat.scrolled(5831, 557, 6388);
  chat.scrolled(480, 557, 6388);
  chat.scrolled(5831, 557, 6388);
  messages.push(77);
  const rows = messages.slice(chat.windowStart(messages.length));
  assert.deepEqual(rows.slice(0, -1), initialRows);
  assert.equal(rows.at(-1), 77);
  assert.equal(chat.canFollow(), true);
  assert.equal(chat.contentChanged(6521), true);
  chat.resetWindow(messages.length);
  assert.deepEqual(messages.slice(chat.windowStart(messages.length)), messages.slice(-60));
  assert.equal(new ChatScrollPosition().windowStart(messages.length), messages.length - 60);
});

test("群聊时间以本地的日期和年份决定是否显示日期，始终显示 24 小时和分钟", () => {
  const local = (year: number, month: number, day: number, hour: number, minute: number) =>
    new Date(year, month - 1, day, hour, minute, 58).toISOString();
  const today = new Date(2026, 10, 19, 18, 0);
  assert.equal(formatChatTime(local(2026, 11, 19, 0, 4), today), "00:04");
  assert.equal(formatChatTime(local(2026, 11, 19, 16, 43), today), "16:43");
  assert.equal(formatChatTime(local(2026, 11, 18, 23, 8), today), "11-18 23:08");
  assert.equal(formatChatTime(local(2026, 2, 3, 7, 9), today), "02-03 07:09");
  assert.equal(formatChatTime(local(2025, 11, 19, 16, 43), today), "2025-11-19 16:43");
  assert.equal(formatChatTime(local(2025, 12, 31, 23, 59), new Date(2026, 0, 1)), "2025-12-31 23:59");
});

test("群聊按节点识别同名 Agent，新增成员和折叠历史不会改变署名颜色", () => {
  const message = (actor: Message["actor"], by: string, node: string | null): Message =>
    ({ actor, by, node, seq: 1, text: "消息", at: "2026-11-19T09:10:11Z" });
  const user = message("user", "你", null);
  const a = message("agent", "定位", "node-a"), b = message("agent", "定位", "node-b");
  const system = message("system", "定位", "node-a");
  const old = message("agent", "历史节点", null);
  for (const dark of [true, false]) {
    const initial = chatAuthorColors([system, a, user, b], dark);
    const updated = chatAuthorColors([system, a, user, b, ...Array<Message>(61).fill(b), old], dark);
    assert.equal(initial(system), undefined);
    assert.equal(initial(a), updated({...a, by:"定位改名"}));
    assert.equal(initial(b), updated(b));
    assert.equal(initial(user), updated(user));
    assert.equal(new Set([user, a, b, old].map(updated)).size, 4);
    assert.ok(updated(old));
  }
});

test("父行和两个子任务独立选择，每个任务都打开对应 Agent 的 Explorer 页签",async()=>{
  const ws:WorkspaceRef={kind:"workspace",id:"w",key:"Laptop:w",hostId:"Laptop"};
  const agent:AgentRef={kind:"agent",id:"a",key:"Laptop:a",hostId:"Laptop"};
  const calls:unknown[]=[];
  const nav={openAgent:(ref:AgentRef)=>{calls.push(ref.id);},openWorkspace:(ref:WorkspaceRef)=>{calls.push(ref.id);}};
  const client={openPanel:(id:string,opts:unknown)=>{calls.push([id,opts]);}};
  await openSidebarConversation(nav,client,ws,agent);
  assert.deepEqual(calls,["a"]);assert.equal(taskSelection("Laptop","w","a"),undefined);
  await openSidebarConversation(nav,client,ws,agent,"r");
  await openSidebarConversation(nav,client,ws,{...agent,id:"b",key:"Laptop:b"},"s","chat");
  assert.deepEqual(calls.slice(1),["a",[agentTaskPanelId,{workspaceId:"w",agentId:"a",location:"explorer"}],
    "b",[agentTaskPanelId,{workspaceId:"w",agentId:"b",location:"explorer"}]]);
  assert.equal(sidebarAgent("Laptop","w"),"b");
  assert.deepEqual(taskSelection("Laptop","w","a"),{run:"r",agent:"a",view:"records"});
  assert.deepEqual(taskSelection("Laptop","w","b"),{run:"s",agent:"b",view:"chat"});
  await openSidebarWorkspace(nav,ws);
  assert.equal(calls.at(-1),"w");assert.equal(sidebarAgent("Laptop","w"),null);
  assert.equal(taskSelection("Mac","w","a"),undefined);assert(!taskTargetSchema.safeParse({run:"s"}).success);
});

test("多主机的工作台和子任务在所属主机打开，两份插件共享选中记录", async () => {
  const peer: typeof import("./flow-task-navigation") = await import(new URL("./flow-task-navigation.ts?installation=peer", import.meta.url).href);
  assert.notEqual(peer.taskSelection, taskSelection);
  const workspace: WorkspaceRef = { kind:"workspace", id:"same-w", hostId:"peer", key:"peer:same-w" };
  const agent: AgentRef = { kind:"agent", id:"same-a", hostId:"peer", key:"peer:same-a" };
  const calls: unknown[] = [];
  const local = { openScreen: (input:unknown) => calls.push(["local-screen", input]) };
  const remote = { openScreen: (input:unknown) => calls.push(["remote-screen", input]),
    openPanel: (id:string, input:unknown) => calls.push(["remote-panel", id, input]) };
  const nav = { openAgent: (ref:AgentRef) => calls.push(ref), openWorkspace: (ref:WorkspaceRef) => calls.push(ref) };
  openSidebarWorkbench(local, workspace, remote);
  openSidebarWorkbench(local, workspace);
  const observed: unknown[] = [];
  const stop = peer.subscribeTaskSelection(() => observed.push(peer.taskSelection("peer", "same-w", "same-a")));
  try { await openSidebarConversation(nav, remote, workspace, agent, "peer-run", "chat"); } finally { stop(); }
  assert.deepEqual(calls, [
    ["remote-screen", {screenId:"flow",params:{workspace:"same-w",workspaceHost:"peer"}}], ["local-screen", {screenId:"flow",params:{}}],
    agent, ["remote-panel", agentTaskPanelId, {workspaceId:"same-w",agentId:"same-a",location:"explorer"}],
  ]);
  assert.deepEqual(observed, [{run:"peer-run",agent:"same-a",view:"chat"}]);
  assert.equal(peer.taskSelection("local", "same-w", "same-a"), undefined);
});

test("从 Mac 的首页打开同 ID 的运行和模板时，按记录归属导航，掉线后也不会打开另一份", () => {
  const calls: unknown[] = [];
  const screen = (host: string) => (input: unknown) => { calls.push([host, input]); };
  const mac = { openScreen: screen("mac") };
  const remove = hostRpcSources.register("laptop", {
    openScreen: screen("laptop"), openPanel() {}, rpc: async () => { throw Error("unexpected RPC"); },
  });
  const run = { run: "same-run", workspace: "same-workspace" };
  const drawing = { drawing: "same-drawing", project: "same-project" };
  try {
    openLibraryEntry("mac", mac, "laptop", run);
    openLibraryEntry("mac", mac, "mac", run);
    openLibraryEntry("mac", mac, "laptop", drawing);
  } finally { remove(); }
  openLibraryEntry("mac", mac, "laptop", drawing);
  assert.deepEqual(calls, [
    ["laptop", { screenId: "flow", params: { ...run, source: "library", ownerHost: "laptop" } }],
    ["mac", { screenId: "flow", params: { ...run, source: "library", ownerHost: "mac" } }],
    ["laptop", { screenId: "flow", params: { ...drawing, source: "library", ownerHost: "laptop" } }],
  ]);
});

test("从任务回到父级时恢复原来的主标签、Explorer 页签及开关，旧版本页签也可退出",()=>{
  const document = parseHTML('<html><body><main></main></body></html>').document;
  const deck = document.querySelector("main")!;
  deck.innerHTML = '<button data-testid="workspace-explorer-toggle" aria-expanded="true"></button><nav></nav><aside data-testid="workspace-explorer-sidebar"></aside>';
  const toggle = deck.querySelector("button")!;
  Object.assign(toggle,{getClientRects:()=>[{}]});
  toggle.onclick=()=>{toggle.setAttribute("aria-expanded",String(toggle.getAttribute("aria-expanded") !== "true"));};
  function tab(parent:HTMLElement,id:string) {
    const el=document.createElement("button");
    el.setAttribute("data-testid",id);el.setAttribute("aria-selected","false");parent.append(el);
    el.onclick=()=>{for(const b of Array.from(parent.children))b.setAttribute("aria-selected",String(b===el));};return el;
  }
  const main=deck.querySelector("nav")!,side=deck.querySelector("aside")!;
  const ordinary=tab(main,"workspace-tab-terminal_shell"),child=tab(main,"workspace-tab-agent_child");
  const files=tab(side,"workspace-tab-files"),changes=tab(side,"workspace-tab-changes_tree"),task=tab(side,taskTabId("child"));
  ordinary.click();changes.click();
  const before=captureWorkspace(deck);child.click();task.click();
  restoreWorkspace(deck,before,true);
  assert.deepEqual(captureWorkspace(deck),before);
  toggle.click();
  const closed=captureWorkspace(deck);
  toggle.click();task.click();child.click();restoreWorkspace(deck,closed,true);
  assert.deepEqual(captureWorkspace(deck),closed);
  toggle.click();tab(side,taskTabId()).click();restoreWorkspace(deck,null,true);
  assert.equal(files.getAttribute("aria-selected"),"true");assert.equal(toggle.getAttribute("aria-expanded"),"false");
});

test("同名文件的两次交付保留各自快照、提交和总结，旧消息按实际证据归属",()=>{
  const mk=(seq:number,text:string,node:string|null="n",visit?:number):Message=>({seq,at:"time",actor:"system",by:"记录",text,node,visit});
  const messages=[mk(1,"首次观察"),mk(2,"已交付清单 · 第 1 次 · Workspace ws"),mk(3,"已交付 · 初稿"),mk(4,"否 · 用户选择「否」","gate"),
    mk(5,"已交付清单 · 第 2 次 · Workspace ws"),mk(6,"已交付 · 修订"),mk(7,"补充数据","n",2),mk(8,"公共讨论",null)];
  const items=[1,2].map(visit=>({itemId:"doc",visit,value:"docs/a.md",sha256:String(visit)}));
  const state:Execution={visit:2,phase:"done",agentId:"a",turns:[],nullTurnOpen:false,launch:"none",delivery:0,reason:"",result:"修订",arrivals:{},queued:0,from:null,archived:false,
    receipts:items,artifacts:items.map(i=>({visit:i.visit,path:i.value,sha:i.sha256,name:"a.md",mime:"text/plain",bytes:40})),
    commits:items.map(i=>({visit:i.visit,cwd:"repo",hash:"c"+i.visit}))};
  const history=nodeHistory(state,messages,"n");
  assert.deepEqual(history.visits.map(v=>[v.visit,v.artifacts[0].sha,v.commits[0].hash,v.events.map(m=>m.seq)]),[[2,"2","c2",[6,7]],[1,"1","c1",[3]]]);
  assert.deepEqual(history.timeline.map(m=>m.seq),[1]);
});
