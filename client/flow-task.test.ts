import assert from "node:assert/strict";
import test from "node:test";
import type { AgentRef, WorkspaceRef } from "@getpaseo/plugin/client";
import type { Execution, Message } from "../shared/flow";
import { chatAuthorColors, deliveryContent, formatChatTime, nodeHistory, shownText } from "./flow-history";
import { runHold } from "./run-labels";
import { ChatScrollPosition, findChatReference } from "./flow-chat-scroll";
import { prepareChatMessage, recipientLabel } from "./flow-chat-target";
import { currentTaskRequest, openLibraryEntry, openSidebarConversation, openSidebarWorkspace, requestsCurrentVisit, sidebarAgent, taskPanelRequest, taskSelection, taskTargetSchema, type TaskTarget } from "./flow-task-navigation";
import { deliveryIsVisible, observeRunVisibility } from "./web";
import { hostRpcSources } from "./host-rpc";
import { parseHTML } from "linkedom";
import { decodeArtifactText, emptyText, nextText } from "./flow-artifact-text";

test("旧主机摘要和历史记录采用相同的状态词，保留用户正文",()=>{
  const hold=(urgent:string)=>runHold({urgent} as Parameters<typeof runHold>[0]);
  assert.equal(hold("待确认交付"),"待验收");
  assert.equal(hold("等你决定"),"待判断");
  assert.deepEqual(deliveryContent("提交待验 · 测试结果"),{pending:true,label:"待验收",body:"测试结果"});
  assert.equal(shownText({actor:"system",text:"提交待验 · 测试结果"}),"待验收 · 测试结果");
  assert.equal(shownText({actor:"agent",text:"等用户答复 · 是否继续？"}),"待回复 · 是否继续？");
  assert.equal(shownText({actor:"user",text:"等用户答复 · 是否继续？"}),"等用户答复 · 是否继续？");
});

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

test("大文本按块解码：切开的 UTF-8 字符、UTF-16 代理对和奇数字节都留到下一块，每块停在整行",()=>{
  const text="第一行 🧭\r\nsecond line é\n"+"时序🧭abc\n".repeat(40)+"没有换行的结尾🧭";
  const utf16=Buffer.from("\uFEFF"+text,"utf16le");
  const cases:[Buffer,string][]=[[Buffer.from(text),text],[Buffer.from("\uFEFF"+text),text],[utf16,text],[Buffer.from(utf16).swap16(),text],
    [Buffer.concat([utf16,Buffer.from([0x41])]),text+"\uFFFD"]];
  for(const [bytes,expected] of cases)for(const size of [1,2,3,4,5,7,64,4096]){
    let cursor=emptyText;const pieces:string[]=[];
    for(let offset=0;offset<bytes.length;offset+=size){
      const piece=nextText(cursor,bytes.subarray(offset,offset+size).toString("base64"),offset+size>=bytes.length);
      cursor=piece.cursor;pieces.push(piece.text);
    }
    assert.equal(pieces.join(""),expected,"chunk size "+size);
    for(const piece of pieces.slice(0,-1))assert.ok(piece.endsWith("\n")||!piece.includes("\n"),"chunk size "+size);
  }
  // A long line without breaks is still shown piece by piece.
  const line=Buffer.from("x".repeat(10));
  assert.equal(nextText(emptyText,line.subarray(0,6).toString("base64"),false).text,"xxxxxx");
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

const chatNodes = [
  {id:"attack", name:"06 轻击与重击\n核对蓄力与接招"},
  {id:"bonfire", name:"07 坐火交互\n核对进入与中断"},
];

test("名单点名 attack：单行点名后保留正文内部的空格、制表符、换行和 @", () => {
  const draft = "@06 轻击与重击 核对蓄力与接招 请  核对\t蓄力\r\n  再问 @bonfire  ";
  assert.deepEqual(prepareChatMessage(draft, "attack", chatNodes), {
    target:"attack", text:"请  核对\t蓄力\r\n  再问 @bonfire",
  });
});

test("名单点名 bonfire：保留选中的 ID，去掉完整的单行点名", () => {
  assert.deepEqual(prepareChatMessage("@07 坐火交互 核对进入与中断 说中文", "bonfire", chatNodes),
    {target:"bonfire", text:"说中文"});
});

for (const [kind, name] of [["CRLF", "核对\r\n中断"], ["连续空白", "核对  \t  中断"]]) {
  test("名单点名：名称中的" + kind + "折叠为一个空格", () => {
    assert.deepEqual(prepareChatMessage("@核对 中断 继续", "review", [{id:"review", name}]),
      {target:"review", text:"继续"});
  });
}

const sameMention = [{id:"one", name:"核对 中断"}, {id:"two", name:"核对\n中断"}];

test("名单点名：折叠后与单行原名碰撞，未选择时不能静默投给单行节点", () => {
  assert.throws(() => prepareChatMessage("@核对 中断 继续", undefined, sameMention), /同名/);
});

test("名单点名：折叠后同名，选中任一 ID 都能消歧", () => {
  for (const target of ["one", "two"]) {
    assert.deepEqual(prepareChatMessage("@核对 中断 继续", target, sameMention), {target, text:"继续"});
  }
});

test("名单点名：改选其他收件人后，旧点名与新选择冲突", () => {
  assert.throws(() => prepareChatMessage("@07 坐火交互 核对进入与中断 说中文", "attack", chatNodes), /不同/);
});

test("名单点名：手输 ID 和含换行的原名都能单独定位收件人", () => {
  for (const {id, name} of chatNodes) {
    for (const alias of [id, name]) {
      assert.deepEqual(prepareChatMessage("@" + alias + " 说中文", undefined, chatNodes), {target:id, text:"说中文"});
    }
  }
});

test("名单点名：全角 ＠ 后的单行名称按最长匹配，短名不能截走正文", () => {
  const nodes = [{id:"short", name:"07 坐火交互"}, ...chatNodes];
  assert.deepEqual(prepareChatMessage("＠07 坐火交互 核对进入与中断：说中文", undefined, nodes),
    {target:"bonfire", text:"说中文"});
});

test("名单点名：全员沿用广播目标，撤销点名后正文中的 @ 保持原样", () => {
  assert.deepEqual(prepareChatMessage("@全员 说中文", "@all", chatNodes), {target:"@all", text:"说中文"});
  assert.deepEqual(prepareChatMessage("请  @attack\n  核对", undefined, chatNodes), {text:"请  @attack\n  核对"});
});

test("名单点名：空消息、纯空白和只有点名的消息都提示填写正文", () => {
  assert.throws(() => prepareChatMessage("", undefined, chatNodes), /填写/);
  assert.throws(() => prepareChatMessage(" \t\r\n", undefined, chatNodes), /填写/);
  assert.throws(() => prepareChatMessage("@07 坐火交互 核对进入与中断 ", "bonfire", chatNodes), /填写/);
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

test("没有 Flow 插件的主机只打开原生会话，回到父级时清除选中",async()=>{
  const ws:WorkspaceRef={kind:"workspace",id:"w",key:"Laptop:w",hostId:"Laptop"};
  const agent:AgentRef={kind:"agent",id:"a",key:"Laptop:a",hostId:"Laptop"};
  const calls:unknown[]=[];
  const nav={openAgent:(ref:AgentRef)=>{calls.push(ref.id);},openWorkspace:(ref:WorkspaceRef)=>{calls.push(ref.id);}};
  assert.equal(await openSidebarConversation(nav,undefined,ws,agent),undefined);
  assert.equal(sidebarAgent("Laptop","w"),"a");
  assert.match(await openSidebarConversation(nav,undefined,ws,agent,"r")??"",/Flow 插件/);
  assert.equal(currentTaskRequest("Laptop","w"),undefined);assert.equal(taskSelection("Laptop","w"),undefined);
  await openSidebarWorkspace(nav,ws);
  assert.deepEqual(calls,["a","a","w"]);assert.equal(sidebarAgent("Laptop","w"),null);
  assert.equal(taskSelection("Mac","w"),undefined);assert(!taskTargetSchema.safeParse({run:"s"}).success);
});

test("实际交付摘要必须在前台可见区内，上方遮挡、后台页签和离屏内容不会记为已读",()=>{
  const doc=parseHTML('<html><body><section><div><p>交付</p></div></section><aside></aside></body></html>').document;
  const marker=doc.querySelector("div")!,text=doc.querySelector("p")!,overlay=doc.querySelector("aside")!;
  const rect={left:20,top:50,right:300,bottom:130};
  let hit:HTMLElement=text,focused=true;
  Object.assign(doc,{visibilityState:"visible",hasFocus:()=>focused,elementFromPoint:()=>hit});
  Object.assign(marker,{getBoundingClientRect:()=>rect});
  assert.equal(deliveryIsVisible("web",marker,{left:20,top:70,right:300,bottom:120}),true);
  assert.equal(deliveryIsVisible("web",marker,{left:20,top:-150,right:300,bottom:0}),false);
  hit=overlay;assert.equal(deliveryIsVisible("web",marker,rect),false);
  hit=text;focused=false;assert.equal(deliveryIsVisible("web",marker,rect),false);
  focused=true;Object.assign(doc,{visibilityState:"hidden"});assert.equal(deliveryIsVisible("web",marker,rect),false);
  Object.assign(doc,{visibilityState:"visible"});marker.parentElement!.setAttribute("aria-hidden","true");
  assert.equal(deliveryIsVisible("web",marker,rect),false);
  marker.parentElement!.removeAttribute("aria-hidden");marker.remove();
  assert.equal(deliveryIsVisible("web",marker,rect),false);
});

test("已挂载 Flow 只在面板有面积且窗口可见时恢复轮询",()=>{
  type Intersection = {isIntersecting:boolean;intersectionRect:{width:number;height:number}};
  let intersect!:(entries:Intersection[])=>void,disconnected=false;
  const doc=Object.assign(new EventTarget(),{hidden:false,defaultView:{IntersectionObserver:class {
    constructor(callback:typeof intersect){intersect=callback;}
    observe(target:HTMLElement){assert.equal(target,room);}
    disconnect(){disconnected=true;}
  }}});
  const room={ownerDocument:doc} as unknown as HTMLElement;
  const visibility:boolean[]=[];
  const stop=observeRunVisibility("web",room,visible=>visibility.push(visible));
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

test("从 Mac 的首页打开同 ID 的运行和模板时，按记录归属导航，掉线后也不会打开另一份", () => {
  const calls: unknown[] = [];
  const screen = (host: string) => (input: unknown) => { calls.push([host, input]); };
  const mac = { openScreen: screen("mac") };
  const remove = hostRpcSources.register("laptop", {
    openScreen: screen("laptop"), rpc: async () => { throw Error("unexpected RPC"); },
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
