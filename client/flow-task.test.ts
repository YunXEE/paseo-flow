import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import type { AgentRef, WorkspaceRef } from "@getpaseo/plugin/client";
import type { Execution, Message } from "../shared/flow";
import { chatAuthorColors, formatChatTime, nodeHistory } from "./flow-history";
import { ChatScrollPosition, findChatReference } from "./flow-chat-scroll";
import { prepareChatMessage, recipientLabel } from "./flow-chat-target";
import { currentTaskRequest, openLibraryEntry, openSidebarConversation, openSidebarWorkbench, openSidebarWorkspace, pendingSidebarTarget, requestsCurrentVisit, sidebarAgent, taskPanelRequest, taskSelection, taskTargetSchema, type TaskTarget } from "./flow-task-navigation";
import { deliveryIsVisible, observeRunVisibility } from "./flow-delivery-visibility";
import { hostRpcSources } from "./host-rpc";
import { captureWorkspace, closeLegacyTaskTabs, installRepositoryExplorer, restoreWorkspace, taskPanelId, taskTabId } from "./flow-task-layout";
import { parseHTML } from "linkedom";
import { decodeArtifactText } from "./flow-artifact-text";

test("恢复原生页签只切换显示目标，当前节点本轮的侧栏点击才允许记录已读",()=>{
  const route:TaskTarget={run:"run",agent:"agent",view:"records",node:"node",visit:2};
  const click={...route};
  assert.equal(taskPanelRequest(route,click),click);
  assert.equal(taskPanelRequest(undefined,click),click); // Legacy panels carry the target in the click.
  assert.equal(taskPanelRequest(undefined,undefined),undefined);
  for(const other of [undefined,{...click,run:"other"},{...click,agent:"other"},{...click,node:"other"},
    {...click,visit:1},{...click,view:"chat" as const}]) {
    const shown=taskPanelRequest(route,other);
    assert.deepEqual(shown,{run:"run",agent:"agent",view:"records"});
    assert.equal(requestsCurrentVisit(shown!,"node",2),false);
  }
});

test("同一 HTML 交付快照在 UTF-8 和两种 UTF-16 字节序下保留中文和交互脚本",()=>{
  const html="<button onclick='this.textContent=1'>"+("时序🧭".repeat(4097))+"</button>";
  const utf16=Buffer.from("\uFEFF"+html,"utf16le");
  for(const bytes of [Buffer.from(html),Buffer.from("\uFEFF"+html),utf16,Buffer.from(utf16).swap16()]) {
    assert.equal(decodeArtifactText(bytes.toString("base64")),html);
  }
  assert.equal(decodeArtifactText(""),"");
});

test("群聊仅投递给点名的收件人；普通正文保留原样",()=>{
  const nodes=[{id:"a",name:"设计"},{id:"b",name:"设计 B"}];
  assert.deepEqual(prepareChatMessage("请 @设计 B 帮忙",undefined,nodes),{text:"请 @设计 B 帮忙"});
  assert.deepEqual(prepareChatMessage("@设计 B：核实一下",undefined,nodes),{target:"b",text:"核实一下"});
  assert.deepEqual(prepareChatMessage("＠全员 更新",undefined,nodes),{target:"@all",text:"更新"});
  assert.deepEqual(prepareChatMessage("只点此人","all",[{id:"all",name:"负责人"}]),{target:"all",text:"只点此人"});
  assert.deepEqual(prepareChatMessage("核实一下","a",nodes),{target:"a",text:"核实一下"});
  assert.throws(()=>prepareChatMessage("@设计 B 核实一下","a",nodes),/不同/);
  assert.throws(()=>prepareChatMessage("@设计 B",undefined,nodes),/填写/);
  assert.throws(()=>prepareChatMessage("@离线了 核实",undefined,nodes),/未找到/);
  assert.throws(()=>prepareChatMessage("核实","missing",nodes),/不可用/);
});

test("同名 Agent 需按节点 ID 点名",()=>{
  const nodes=[{id:"left",name:"审查"},{id:"right",name:"审查"}];
  assert.equal(recipientLabel("right",nodes),"@审查 (right)");
  assert.throws(()=>prepareChatMessage("@审查 核实",undefined,nodes),/同名/);
  assert.deepEqual(prepareChatMessage("@审查 核实","right",nodes),{target:"right",text:"核实"});
});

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

test("消息序号按本次群聊的实际记录匹配，可定位在最近六十条之外或重复定位同一条", () => {
  const messages = Array.from({length:193}, (_, i) => ({seq:i + (i < 50 ? 1 : 2)}));
  for (const input of ["42", " #42 ", "#0042"]) {
    assert.deepEqual(findChatReference(messages, input), {seq:42, index:41});
  }
  assert.deepEqual(findChatReference(messages, "#123"), {seq:123, index:121});
  for (const invalid of ["", "#", "#0", "1.5", "0x2a", "42号", "1e2", "9007199254740993"]) {
    assert.match(findChatReference(messages, invalid).error ?? "", /正整数/);
  }
  for (const missing of ["#51", "#500"]) assert.match(findChatReference(messages, missing).error ?? "", /没有/);
  assert.match(findChatReference([], "#1").error ?? "", /没有/);
});

test("回查后从指定消息开始，最新消息及重新布局保留此位置，展开前文后可恢复跟随", () => {
  const chat = new ChatScrollPosition();
  assert.equal(chat.windowStart(193), 133);
  chat.viewportChanged(300);
  chat.contentChanged(5600);
  chat.scrolled(5300, 300, 5600);
  chat.readFromMessage(41);
  assert.equal(chat.windowStart(193), 41);
  chat.scrolled(0, 300, 200);
  assert.equal(chat.contentChanged(350), false);
  assert.equal(chat.viewportChanged(320), false);
  assert.equal(chat.windowStart(194), 41);
  chat.scrolled(25, 320, 350);
  chat.beginPrepend();
  assert.equal(chat.prepended(700), 725);
  assert.equal(chat.canFollow(), false);
  chat.readFromMessage(41);
  assert.equal(chat.windowStart(194), 41);
  chat.readFromMessage(193);
  assert.equal(chat.windowStart(194), 193);
  chat.scrolled(0, 320, 100);
  assert.equal(chat.contentChanged(110), false);
  chat.resetWindow(195);
  assert.equal(chat.latest(), true);
  assert.equal(chat.windowStart(195), 135);
  assert.equal(chat.contentChanged(500), true);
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

test("同一工作区切换子任务时复用 Explorer 页签，并更新对应 Agent",async()=>{
  const ws:WorkspaceRef={kind:"workspace",id:"w",key:"Laptop:w",hostId:"Laptop"};
  const agent:AgentRef={kind:"agent",id:"a",key:"Laptop:a",hostId:"Laptop"};
  const calls:unknown[]=[];
  const nav={openAgent:(ref:AgentRef)=>{calls.push(ref.id);},openWorkspace:(ref:WorkspaceRef)=>{calls.push(ref.id);}};
  const client={openPanel:(id:string,opts:unknown)=>{calls.push([id,opts]);}};
  await openSidebarConversation(nav,client,ws,agent);
  assert.deepEqual(calls,["a"]);assert.equal(taskSelection("Laptop","w"),undefined);
  await openSidebarConversation(nav,client,ws,agent,"r");
  assert.deepEqual(taskSelection("Laptop","w"),{run:"r",agent:"a",view:"records"});
  await openSidebarConversation(nav,client,ws,{...agent,id:"b",key:"Laptop:b"},"s","chat");
  const panel = [taskPanelId,{workspaceId:"w",location:"explorer"}];
  assert.deepEqual(calls.slice(1),["a",panel,"b",panel]);
  assert.equal(sidebarAgent("Laptop","w"),"b");
  assert.deepEqual(currentTaskRequest("Laptop","w"),{run:"s",agent:"b",view:"chat"});
  assert.deepEqual(taskSelection("Laptop","w"),{run:"s",agent:"b",view:"chat"});
  await openSidebarWorkspace(nav,ws);
  assert.equal(calls.at(-1),"w");assert.equal(sidebarAgent("Laptop","w"),null);
  assert.equal(currentTaskRequest("Laptop","w"),undefined);
  assert.equal(taskSelection("Mac","w"),undefined);assert(!taskTargetSchema.safeParse({run:"s"}).success);
});

test("实际交付摘要必须在前台可见区内，上方遮挡、后台页签和离屏内容不会记为已读",()=>{
  const doc=parseHTML('<html><body><section><div><p>交付</p></div></section><aside></aside></body></html>').document;
  const marker=doc.querySelector("div")!,text=doc.querySelector("p")!,overlay=doc.querySelector("aside")!;
  const rect={left:20,top:50,right:300,bottom:130};
  let hit:HTMLElement=text,focused=true;
  Object.assign(doc,{visibilityState:"visible",hasFocus:()=>focused,elementFromPoint:()=>hit});
  Object.assign(marker,{getBoundingClientRect:()=>rect});
  assert.equal(deliveryIsVisible(marker,{left:20,top:70,right:300,bottom:120}),true);
  assert.equal(deliveryIsVisible(marker,{left:20,top:-150,right:300,bottom:0}),false);
  hit=overlay;assert.equal(deliveryIsVisible(marker,rect),false);
  hit=text;focused=false;assert.equal(deliveryIsVisible(marker,rect),false);
  focused=true;Object.assign(doc,{visibilityState:"hidden"});assert.equal(deliveryIsVisible(marker,rect),false);
  Object.assign(doc,{visibilityState:"visible"});marker.parentElement!.setAttribute("aria-hidden","true");
  assert.equal(deliveryIsVisible(marker,rect),false);
  marker.parentElement!.removeAttribute("aria-hidden");marker.remove();
  assert.equal(deliveryIsVisible(marker,rect),false);
});

test("已挂载 Flow 只在面板有面积且窗口可见时恢复轮询",()=>{
  type Intersection = Pick<IntersectionObserverEntry,"isIntersecting"> & {intersectionRect:{width:number;height:number}};
  let intersect!:(entries:Intersection[])=>void,disconnected=false;
  const doc=Object.assign(new EventTarget(),{hidden:false,defaultView:{IntersectionObserver:class {
    constructor(callback:typeof intersect){intersect=callback;}
    observe(target:HTMLElement){assert.equal(target,room);}
    disconnect(){disconnected=true;}
  }}});
  const room={ownerDocument:doc} as unknown as HTMLElement;
  const visibility:boolean[]=[];
  const stop=observeRunVisibility(room,visible=>visibility.push(visible));
  const viewport=(height:number)=>intersect([{isIntersecting:true,intersectionRect:{width:320,height}}]);
  viewport(0);
  viewport(200);
  doc.hidden=true;doc.dispatchEvent(new Event("visibilitychange"));
  doc.hidden=false;doc.dispatchEvent(new Event("visibilitychange"));
  intersect([{isIntersecting:false,intersectionRect:{width:0,height:0}}]);
  stop!();
  assert(disconnected);
  doc.dispatchEvent(new Event("visibilitychange"));
  assert.deepEqual(visibility,[false,true,false,true,false]);
});

test("一轮交付只承认该节点和轮次的显式记录请求，群聊、旧主机和上一轮都不能代看",()=>{
  const target:TaskTarget={run:"run",agent:"agent",node:"new",visit:1,view:"records"};
  assert.equal(requestsCurrentVisit(target,"new",1),true);
  assert.equal(requestsCurrentVisit({...target,visit:0},"new",1),true);
  assert.equal(requestsCurrentVisit(target,"new",2),false);
  assert.equal(requestsCurrentVisit(target,"other",1),false);
  assert.equal(requestsCurrentVisit({...target,view:"chat"},"new",1),false);
  assert.equal(requestsCurrentVisit({...target,visit:undefined},"new",1),false);
});

function navigationDocument(t: TestContext, body = "") {
  const {document,MutationObserver}=parseHTML("<html><body>" + body + "</body></html>");
  const original=new Map<string,PropertyDescriptor|undefined>();
  for(const [key,value] of Object.entries({document,MutationObserver,CSS:{escape:(s:string)=>s}})){
    original.set(key,Object.getOwnPropertyDescriptor(globalThis,key));
    Object.defineProperty(globalThis,key,{configurable:true,value});
  }
  t.after(() => {
    openSidebarWorkbench({openScreen(){}}, null);
    for(const [key,descriptor] of original)if(descriptor)Object.defineProperty(globalThis,key,descriptor);else Reflect.deleteProperty(globalThis,key);
  });
  const layout = () => {
    for (const el of Array.from(document.querySelectorAll("*"))) {
      Object.assign(el, {
        getClientRects: () => el.closest("[hidden]") ? [] : [{}],
        getBoundingClientRect: () => el.closest('[hidden],[data-testid="split-group-child-hidden"]')
          ? {width:0,height:0} : {width:300,height:240},
      });
    }
  };
  layout();
  return {document,layout};
}

function navigationFixture() {
  const workspace=(hostId:string):WorkspaceRef=>({kind:"workspace",id:"same",hostId,key:hostId+":same"});
  const agent=(hostId:string):AgentRef=>({kind:"agent",id:"child",hostId,key:hostId+":child"});
  const calls:string[]=[];
  const nav={openAgent:(ref:AgentRef)=>{calls.push("agent "+ref.hostId);},openWorkspace:(ref:WorkspaceRef)=>{calls.push("workspace "+ref.hostId);}};
  const client=(host:string)=>({openPanel:()=>{calls.push("panel "+host);}});
  return {workspace,agent,calls,nav,client};
}

test("旧宿主缺少 DOM 观察能力时立即打开原生会话，保留交付未读",async t=>{
  navigationDocument(t);
  Object.defineProperty(globalThis,"MutationObserver",{configurable:true,value:undefined});
  const {workspace,agent,nav,client,calls}=navigationFixture(),host="no-dom-observer";
  const notice=await openSidebarConversation(nav,client(host),workspace(host),agent(host),"run","records",undefined,{node:"child",visit:1});
  assert.match(notice??"",/Flow 库/);
  assert.deepEqual(calls,["agent "+host]);
  assert.equal(currentTaskRequest(host,"same"),undefined);
  assert.equal(pendingSidebarTarget(host,"same"),undefined);
});

test("新面板选中后只关闭当前工作区 Explorer 的旧 Flow 标签", t => {
  const legacy = "workspace-tab-plugin_agent_10_paseo-flow_15_agent-flow-task_5_child";
  const changes = "workspace-tab-plugin_agent_10_paseo-flow_13_agent-changes_5_child";
  const { document } = navigationDocument(t, `
    <main data-testid="workspace-deck-entry-Laptop:migrate">
      <button id="main" data-testid="${legacy}" aria-selected="false"></button>
      <aside data-testid="workspace-explorer-sidebar">
        <button id="task" data-testid="${taskTabId}" aria-selected="false"></button>
        <button id="legacy" data-testid="${legacy}" aria-selected="true"></button>
        <button id="changes" data-testid="${changes}" aria-selected="false"></button>
      </aside>
    </main><main data-testid="workspace-deck-entry-Mac:migrate"><aside data-testid="workspace-explorer-sidebar">
      <button id="remote" data-testid="${legacy}" aria-selected="true"></button>
    </aside></main>`);
  class TestMouseEvent extends document.defaultView!.Event {
    readonly button: number;
    constructor(type: string, options: MouseEventInit) { super(type, options); this.button = options.button ?? 0; }
  }
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, "MouseEvent");
  Object.defineProperty(globalThis, "MouseEvent", { configurable:true, value:TestMouseEvent });
  t.after(() => descriptor ? Object.defineProperty(globalThis, "MouseEvent", descriptor) : Reflect.deleteProperty(globalThis, "MouseEvent"));
  const close: string[] = [];
  for (const tab of Array.from(document.querySelectorAll("button"))) tab.addEventListener("auxclick", e => {
    if ((e as MouseEvent).button === 1) close.push(tab.id);
  });
  closeLegacyTaskTabs("Laptop","migrate");
  assert.deepEqual(close, []);
  document.querySelector("#task")!.setAttribute("aria-selected","true");
  document.querySelector("#legacy")!.setAttribute("aria-selected","false");
  closeLegacyTaskTabs("Laptop","migrate");
  assert.deepEqual(close, ["legacy"]);
});

test("接入仓库的 Explorer 选择对应 diff，保留已选中的 Flow 标签", async t => {
  const {workspace}=navigationFixture();
  const host="repo-tabs";
  const {document}=navigationDocument(t,`<main data-testid="workspace-deck-entry-${host}:same">
    <aside data-testid="workspace-explorer-sidebar">
      <button id="files" data-testid="workspace-tab-files" aria-selected="true"></button>
      <button id="native" data-testid="workspace-tab-changes_tree" aria-selected="false"></button>
      <button id="flow" data-testid="${taskTabId}" aria-selected="false"></button>
    </aside></main>`);
  const dock=document.querySelector("aside")!;
  function select(tab:Element) {
    for (const item of Array.from(dock.children)) item.setAttribute("aria-selected",String(item===tab));
  }
  const native=document.querySelector<HTMLElement>("#native")!, flow=document.querySelector<HTMLElement>("#flow")!;
  native.onclick=()=>select(native);flow.onclick=()=>select(flow);
  const stopNative=installRepositoryExplorer(workspace(host),false,()=>assert.fail("unexpected categorized tab"));
  assert.equal(native.getAttribute("aria-selected"),"true");
  assert.match(document.head.textContent!,/workspace-deck-entry-repo-tabs:same/);
  stopNative();

  flow.click();
  const category=document.createElement("button");
  category.setAttribute("data-testid","workspace-tab-plugin_workspace_10_paseo-flow_17_workspace-changes");
  category.onclick=()=>select(category);
  let opens=0;
  const stopCategorized=installRepositoryExplorer(workspace(host),true,()=>{
    opens++;dock.append(category);category.click();
  });
  t.after(stopCategorized);
  await new Promise<void>(resolve=>setImmediate(resolve));
  assert.equal(opens,1);
  assert.equal(flow.getAttribute("aria-selected"),"true");
  native.click();
  await new Promise<void>(resolve=>setImmediate(resolve));
  assert.equal(category.getAttribute("aria-selected"),"true");
});

function maximizedWorkspace(host: string, background = false) {
  return `<main data-testid="workspace-deck-entry-${host}:same" ${background ? "hidden" : ""}>
    <div data-testid="split-group-child-hidden"><section data-testid="workspace-pane-main">
      <button data-testid="workspace-tab-agent_child" aria-selected="true"></button></section></div>
    <div data-testid="split-group-child"><section data-testid="workspace-pane-pane_right">
      <button data-testid="workspace-tab-agent_front" aria-selected="true"></button>
      <button data-testid="workspace-restore-pane"></button></section></div></main>`;
}

test("点击立即标记目标；宿主首次未选中时直接激活目标页签，成功后结束加载",async t=>{
  t.mock.timers.enable({apis:["setTimeout"]});
  const host="tab-recovery";
  const {document}=navigationDocument(t,`<main data-testid="workspace-deck-entry-${host}:same">
    <button data-testid="workspace-tab-agent_child" aria-selected="false"></button></main>`);
  const {workspace,agent,nav,client,calls}=navigationFixture();
  const tab=document.querySelector<HTMLElement>("button")!;
  tab.onclick=()=>{ calls.push("activate tab"); tab.setAttribute("aria-selected","true"); };
  const opening=openSidebarConversation(nav,client(host),workspace(host),agent(host));
  assert.equal(pendingSidebarTarget(host,"same"),"child");
  assert.equal(sidebarAgent(host,"same"),undefined);
  t.mock.timers.tick(250);
  await opening;
  assert.deepEqual(calls,["agent "+host,"activate tab"]);
  assert.equal(pendingSidebarTarget(host,"same"),undefined);
  assert.equal(sidebarAgent(host,"same"),"child");
});

test("过期的会话引用无法打开时给出失败结果并释放正在打开的标记",async t=>{
  t.mock.timers.enable({apis:["setTimeout"]});
  navigationDocument(t);
  const {workspace,agent,nav,client}=navigationFixture();
  const host="missing-agent";
  const opening=openSidebarConversation(nav,client(host),workspace(host),agent(host));
  t.mock.timers.tick(15_000);
  await assert.rejects(opening,/未能打开所选会话/);
  assert.equal(pendingSidebarTarget(host,"same"),undefined);
  assert.equal(sidebarAgent(host,"same"),undefined);
});

test("首次导航重试之后才出现的原生页签，也能在同一次侧栏点击中打开", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const host = "late-native-tab";
  const { document, layout } = navigationDocument(t);
  const { workspace, agent, nav, client, calls } = navigationFixture();
  const opening = openSidebarConversation(nav, client(host), workspace(host), agent(host), "r");
  t.mock.timers.tick(300);
  const deck = document.createElement("main");
  deck.setAttribute("data-testid", "workspace-deck-entry-" + host + ":same");
  deck.innerHTML = '<button data-testid="workspace-tab-agent_old" aria-selected="true"></button><button data-testid="workspace-tab-agent_child" aria-selected="false"></button>';
  const child = deck.lastElementChild as HTMLElement;
  child.onclick = () => {
    calls.push("select child");
    child.setAttribute("aria-selected", "true");
  };
  document.body.append(deck);
  layout();
  await new Promise<void>(resolve => setImmediate(resolve));
  assert.equal(child.getAttribute("aria-selected"), "true");
  await opening;
  assert.deepEqual(calls, ["agent " + host, "agent " + host, "select child", "panel " + host]);
});

test("当前工作区直接切换原生页签，页签未响应时再走宿主导航",async t=>{
  t.mock.timers.enable({apis:["setTimeout"]});
  const host="active-tab";
  const {document}=navigationDocument(t,`<main data-testid="workspace-deck-entry-${host}:same">
    <button data-testid="workspace-tab-agent_child" aria-selected="false"></button></main>`);
  const {workspace,agent,calls,client}=navigationFixture();
  const w=workspace(host), a=agent(host), active={workspace:w,agent:null};
  const tab=document.querySelector<HTMLElement>("button")!;
  const nav={openWorkspace(){},openAgent(){calls.push("open agent");tab.setAttribute("aria-selected","true");}};
  tab.onclick=()=>{calls.push("tab");tab.setAttribute("aria-selected","true");};
  await openSidebarConversation(nav,client(host),w,a,"run","records",active,undefined,false,id=>calls.push("prepare "+id));
  assert.deepEqual(calls,["tab","prepare run","panel "+host]);
  tab.setAttribute("aria-selected","false");
  tab.onclick=()=>{calls.push("stale tab");};
  const pending=openSidebarConversation(nav,client(host),w,a,undefined,"records",active);
  t.mock.timers.tick(250);
  await pending;
  assert.deepEqual(calls.slice(3),["stale tab","open agent"]);
});

test("普通与 Flow 子会话在另一最大化窗格后面时，恢复原生分屏再显示已选会话",async t=>{
  const {workspace,agent,calls,nav,client}=navigationFixture();
  const {document}=navigationDocument(t,maximizedWorkspace("plain-max")+maximizedWorkspace("flow-max"));
  for (const host of ["plain-max","flow-max"]) {
    const deck=document.querySelector<HTMLElement>(`[data-testid="workspace-deck-entry-${host}:same"]`)!;
    const restore=deck.querySelector<HTMLElement>('[data-testid="workspace-restore-pane"]')!;
    restore.onclick=()=>{
      calls.push("restore "+host);
      deck.querySelector('[data-testid="split-group-child-hidden"]')!.setAttribute("data-testid","split-group-child");
      restore.setAttribute("data-testid","workspace-maximize-pane");
    };
    const run = host==="flow-max" ? "r" : undefined;
    await openSidebarConversation(nav,client(host),workspace(host),agent(host),run);
    await openSidebarConversation(nav,client(host),workspace(host),agent(host),run);
  }
  assert.deepEqual(calls,["agent plain-max","restore plain-max","agent plain-max",
    "agent flow-max","restore flow-max","panel flow-max","agent flow-max","panel flow-max"]);
});

test("最大化窗格包含所选会话时维持全屏，同名的另一台主机不会被恢复",async t=>{
  const {workspace,calls,nav,client}=navigationFixture();
  const {document}=navigationDocument(t,maximizedWorkspace("max-owner")+maximizedWorkspace("max-other"));
  for(const button of Array.from(document.querySelectorAll<HTMLElement>('[data-testid="workspace-restore-pane"]'))) {
    button.onclick=()=>{calls.push("unexpected restore");};
  }
  const w=workspace("max-owner");
  const front:AgentRef={kind:"agent",id:"front",hostId:w.hostId,key:w.hostId+":front"};
  await openSidebarConversation(nav,client(w.hostId),w,front,"r");
  assert.deepEqual(calls,["agent max-owner","panel max-owner"]);
});

test("后台最大化工作区只在本次导航激活后还原，已切到别行的旧请求失效",async t=>{
  const {workspace,agent,calls,nav,client}=navigationFixture();
  const {document}=navigationDocument(t,maximizedWorkspace("max-background",true)+maximizedWorkspace("max-cancel",true));
  const decks=Array.from(document.querySelectorAll<HTMLElement>("main"));
  for (const deck of decks) {
    const restore=deck.querySelector<HTMLElement>('[data-testid="workspace-restore-pane"]')!;
    restore.onclick=()=>{
      calls.push(deck.getAttribute("data-testid")!);
      deck.querySelector('[data-testid="split-group-child-hidden"]')!.setAttribute("data-testid","split-group-child");
    };
  }
  const old=openSidebarConversation(nav,client("max-cancel"),workspace("max-cancel"),agent("max-cancel"));
  const opening=openSidebarConversation(nav,client("max-background"),workspace("max-background"),agent("max-background"));
  await old;
  assert.deepEqual(calls,["agent max-cancel","agent max-background"]);
  for(const deck of decks)deck.removeAttribute("hidden");
  await opening;
  assert.deepEqual(calls,["agent max-cancel","agent max-background","workspace-deck-entry-max-background:same"]);
});

test("首次打开时先出现空的工作区壳，原有最大化布局随页签挂载时也能还原",async t=>{
  const {workspace,agent,calls,nav,client}=navigationFixture();
  const {document,layout}=navigationDocument(t,maximizedWorkspace("other"));
  const host="max-cold";
  const opening=openSidebarConversation(nav,client(host),workspace(host),agent(host),"r");
  assert.deepEqual(calls,["agent "+host]);
  const shell=document.createElement("main");
  shell.setAttribute("data-testid","workspace-deck-entry-"+host+":same");
  document.body.append(shell);
  layout();
  await new Promise<void>(resolve=>setImmediate(resolve));
  assert.deepEqual(calls,["agent "+host]);
  const template=document.querySelector("main")!;
  shell.innerHTML=template.innerHTML;
  layout();
  const child=shell.querySelector('[data-testid="workspace-tab-agent_child"]')!;
  child.setAttribute("aria-selected","false");
  shell.querySelector<HTMLElement>('[data-testid="workspace-restore-pane"]')!.onclick=()=>{
    calls.push("restore "+host);
    shell.querySelector('[data-testid="split-group-child-hidden"]')!.setAttribute("data-testid","split-group-child");
  };
  await new Promise<void>(resolve=>setImmediate(resolve));
  assert.deepEqual(calls,["agent "+host]);
  child.setAttribute("aria-selected","true");
  await opening;
  assert.deepEqual(calls,["agent "+host,"restore "+host,"panel "+host]);
});

test("快速跨主机点击同名子任务，两个会话立即导航，只有最后一条能打开面板和记录阅读",async t=>{
  navigationDocument(t,'<main data-testid="workspace-deck-entry-Mac:same"><button data-testid="workspace-tab-agent_child" aria-selected="true"></button></main>');
  const {workspace,agent,calls,nav,client}=navigationFixture();
  const first=openSidebarConversation(nav,client("Laptop"),workspace("Laptop"),agent("Laptop"),"run-laptop");
  assert.deepEqual(calls,["agent Laptop"]);
  assert.equal(currentTaskRequest("Laptop","same"),undefined);
  await openSidebarConversation(nav,client("Mac"),workspace("Mac"),agent("Mac"),"run-mac");
  await first;
  assert.deepEqual(calls,["agent Laptop","agent Mac","panel Mac"]);
  assert.equal(currentTaskRequest("Laptop","same"),undefined);
  assert.deepEqual(currentTaskRequest("Mac","same"),{run:"run-mac",agent:"child",view:"records"});
  openSidebarWorkbench({openScreen(){}},null);
  assert.equal(currentTaskRequest("Mac","same"),undefined);
});

test("冷 Flow 会话立即导航，在目标会话选中后打开面板，旧标签和其他主机不能代领",async t=>{
  t.mock.timers.enable({apis:["setTimeout"]});
  const {document,layout}=navigationDocument(t,'<main data-testid="workspace-deck-entry-other:same"><button data-testid="workspace-tab-agent_child" aria-selected="true"></button></main>');
  const {workspace,agent,calls,nav,client}=navigationFixture();
  const host="cold-flow";
  const opening=openSidebarConversation(nav,client(host),workspace(host),agent(host),"r","records",undefined,{node:"n",visit:2});
  assert.deepEqual(calls,["agent "+host]);
  assert.equal(pendingSidebarTarget(host,"same"),"child");
  // Slow hydration can outlast the former 1.5-second wait. The native chat request has already gone out.
  t.mock.timers.tick(2000);
  const deck=document.createElement("main");
  deck.setAttribute("data-testid","workspace-deck-entry-"+host+":same");
  deck.innerHTML='<button data-testid="workspace-explorer-toggle" aria-expanded="true"></button><button data-testid="workspace-tab-agent_old" aria-selected="true"></button><button data-testid="workspace-tab-agent_child" aria-selected="false"></button>';
  document.body.append(deck);layout();
  await new Promise<void>(resolve=>setImmediate(resolve));
  assert.deepEqual(calls,["agent "+host,"agent "+host]);
  assert.equal(currentTaskRequest(host,"same"),undefined);
  deck.querySelector('[data-testid="workspace-tab-agent_child"]')!.setAttribute("aria-selected","true");
  await opening;
  assert.deepEqual(calls,["agent "+host,"agent "+host,"panel "+host]);
  assert.equal(pendingSidebarTarget(host,"same"),undefined);
  assert.deepEqual(currentTaskRequest(host,"same"),{agent:"child",run:"r",view:"records",node:"n",visit:2});
});

test("普通冷会话和空工作区立即走各自的原生入口，无需等待工作区节点",async t=>{
  const {document, layout}=navigationDocument(t);
  const {workspace,agent,calls,nav,client}=navigationFixture();
  const old=openSidebarConversation(nav,client("old-flow"),workspace("old-flow"),agent("old-flow"),"old");
  const plain=openSidebarConversation(nav,client("plain-cold"),workspace("plain-cold"),agent("plain-cold"));
  await old;
  assert.equal(currentTaskRequest("old-flow","same"),undefined);
  assert.equal(pendingSidebarTarget("plain-cold","same"),"child");
  assert.deepEqual(calls,["agent old-flow","agent plain-cold"]);
  const parent=openSidebarWorkspace(nav,workspace("empty"));
  assert.equal(pendingSidebarTarget("empty","same"),null);
  document.body.innerHTML='<main data-testid="workspace-deck-entry-empty:same"><button data-testid="workspace-new-tab-agent"></button></main>';
  layout();
  await Promise.all([parent,plain]);
  assert.equal(sidebarAgent("plain-cold","same"),undefined);
  assert.deepEqual(calls,["agent old-flow","agent plain-cold","workspace empty"]);
});

test("普通子会话标题反复点击都走原生 Agent，切换父级保留用户修改过的 Explorer",async t=>{
  const {workspace,agent,calls,nav,client}=navigationFixture();
  const host="native-explorer";
  const {document}=navigationDocument(t,`<main data-testid="workspace-deck-entry-${host}:same">
    <button data-testid="workspace-explorer-toggle" aria-expanded="true"></button>
    <button data-testid="workspace-tab-agent_child" aria-selected="true"></button>
    <aside data-testid="workspace-explorer-sidebar"><button data-testid="workspace-tab-files" aria-selected="true"></button>
    <button data-testid="workspace-tab-changes" aria-selected="false"></button></aside></main>`);
  Reflect.deleteProperty(globalThis,"CSS");
  const deck=document.querySelector("main")!,toggle=deck.querySelector("button")!;
  const [files,changes]=Array.from(deck.querySelectorAll<HTMLElement>("aside button"));
  const restored:string[]=[];
  files.onclick=()=>{restored.push("files");};
  toggle.onclick=()=>{restored.push("explorer");};
  deck.querySelector<HTMLElement>('[data-testid="workspace-tab-agent_child"]')!.onclick=()=>{restored.push("agent");};
  await openSidebarConversation(nav,client(host),workspace(host),agent(host));
  // The native workspace is already showing this same Agent. The user picks Changes and closes the sidebar.
  files.setAttribute("aria-selected","false");changes.setAttribute("aria-selected","true");toggle.setAttribute("aria-expanded","false");
  await openSidebarConversation(nav,client(host),workspace(host),agent(host));
  await openSidebarWorkspace(nav,workspace(host));
  assert.deepEqual(calls,["agent "+host,"agent "+host,"workspace "+host]);
  assert.deepEqual(restored,[]);
});

test("紧凑模式返回父级或打开普通行由宿主呈现主面板，未再次点击 Explorer",async t=>{
  const {workspace,agent,calls,nav,client}=navigationFixture();
  const host="compact-parent";
  const {document}=navigationDocument(t,`<main data-testid="workspace-deck-entry-${host}:same">
    <button data-testid="workspace-explorer-toggle" aria-expanded="true"></button>
    <button data-testid="workspace-tab-switcher-trigger"></button>
    <aside data-testid="workspace-explorer-sidebar"><button data-testid="workspace-tab-files" aria-selected="false"></button>
    <button data-testid="${taskTabId}" aria-selected="true"></button></aside></main>`);
  let sideClicks=0;
  for(const button of Array.from(document.querySelectorAll<HTMLElement>("button")))button.onclick=()=>{sideClicks++;};
  await openSidebarConversation(nav,client(host),workspace(host),agent(host),undefined,"records",undefined,undefined,true);
  await openSidebarWorkspace(nav,workspace(host),true);
  assert.deepEqual(calls,["agent "+host,"workspace "+host]);
  assert.equal(sideClicks,0);
});

test("相同 Workspace 留有后台路由时，选中的会话使用可见工作区的页签",async t=>{
  const {workspace,agent,calls,nav,client}=navigationFixture();
  const host="duplicate-route", id="workspace-deck-entry-"+host+":same";
  navigationDocument(t,`<div aria-hidden="true"><main data-testid="${id}"><button data-testid="workspace-tab-agent_old" aria-selected="true"></button></main></div>
    <main data-testid="${id}"><button data-testid="workspace-tab-agent_child" aria-selected="true"></button></main>`);
  await openSidebarConversation(nav,client(host),workspace(host),agent(host),"current");
  assert.deepEqual(calls,["agent "+host,"panel "+host]);
});

test("从后台保留的工作区打开子会话，点回父级能恢复原来的终端与已打开的更改栏",async t=>{
  const {document}=navigationDocument(t,`<main hidden data-testid="workspace-deck-entry-retained:same">
    <button data-testid="workspace-explorer-toggle" aria-expanded="true"></button>
    <nav><button data-testid="workspace-tab-terminal_shell" aria-selected="true"></button><button data-testid="workspace-tab-agent_child" aria-selected="false"></button></nav>
    <aside data-testid="workspace-explorer-sidebar"><button data-testid="workspace-tab-changes_tree" aria-selected="true"></button><button data-testid="${taskTabId}" aria-selected="false"></button></aside>
  </main>`);
  const deck=document.querySelector("main")!;
  const tab=(id:string)=>deck.querySelector<HTMLElement>('[data-testid="'+id+'"]')!;
  for (const item of Array.from(deck.querySelectorAll<HTMLElement>("[aria-selected]"))) {
    item.onclick=()=>{for(const sibling of Array.from(item.parentElement!.children)) sibling.setAttribute("aria-selected",String(sibling===item));};
  }
  const {workspace,agent}=navigationFixture();
  const nav={openWorkspace(){},openAgent(){deck.removeAttribute("hidden");tab("workspace-tab-agent_child").click();}};
  const owner={openPanel(){tab(taskTabId).click();}};
  await openSidebarConversation(nav,owner,workspace("retained"),agent("retained"),"r");
  assert.equal(tab(taskTabId).getAttribute("aria-selected"),"true");
  await openSidebarWorkspace(nav,workspace("retained"));
  assert.equal(tab("workspace-tab-terminal_shell").getAttribute("aria-selected"),"true");
  assert.equal(tab("workspace-tab-changes_tree").getAttribute("aria-selected"),"true");
  assert.equal(tab("workspace-explorer-toggle").getAttribute("aria-expanded"),"true");
});

test("打开 Flow 面板失败时不会把该次点击作为查看交付的请求",async t=>{
  navigationDocument(t,'<main data-testid="workspace-deck-entry-stale:same"><button data-testid="workspace-tab-agent_child" aria-selected="true"></button></main>');
  const {workspace,agent,nav}=navigationFixture();
  const stale={openPanel(){throw Error("Plugin panel context is unavailable");}};
  await assert.rejects(openSidebarConversation(nav,stale,workspace("stale"),agent("stale"),"r","records",undefined,{node:"n",visit:1}),/unavailable/);
  assert.equal(currentTaskRequest("stale","same"),undefined);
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
  const stop = peer.subscribeTaskSelection(() => observed.push(peer.taskSelection("peer", "same-w")));
  try { await openSidebarConversation(nav, remote, workspace, agent, "peer-run", "chat"); } finally { stop(); }
  assert.deepEqual(calls, [
    ["remote-screen", {screenId:"flow",params:{workspace:"same-w",workspaceHost:"peer"}}], ["local-screen", {screenId:"flow",params:{}}],
    agent, ["remote-panel", taskPanelId, {workspaceId:"same-w",location:"explorer"}],
  ]);
  assert.deepEqual(observed, [undefined,{run:"peer-run",agent:"same-a",view:"chat"}]);
  assert.equal(peer.taskSelection("local", "same-w"), undefined);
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
    openLibraryEntry("mac", mac, "laptop", {run:run.run,view:"chat"});
    openLibraryEntry("mac", mac, "laptop", drawing);
  } finally { remove(); }
  openLibraryEntry("mac", mac, "laptop", drawing);
  assert.deepEqual(calls, [
    ["laptop", { screenId: "flow", params: { ...run, source: "library", ownerHost: "laptop" } }],
    ["mac", { screenId: "flow", params: { ...run, source: "library", ownerHost: "mac" } }],
    ["laptop", { screenId: "flow", params: { run:run.run,view:"chat",source:"library",ownerHost:"laptop" } }],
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
  const files=tab(side,"workspace-tab-files"),changes=tab(side,"workspace-tab-changes_tree"),task=tab(side,taskTabId);
  ordinary.click();changes.click();
  const before=captureWorkspace(deck);child.click();task.click();
  restoreWorkspace(deck,before,true);
  assert.deepEqual(captureWorkspace(deck),before);
  toggle.click();
  const closed=captureWorkspace(deck);
  toggle.click();task.click();child.click();restoreWorkspace(deck,closed,true);
  assert.deepEqual(captureWorkspace(deck),closed);
  toggle.click();tab(side,"workspace-tab-plugin_agent_10_paseo-flow_15_agent-flow-task_5_child").click();restoreWorkspace(deck,null,true);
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
