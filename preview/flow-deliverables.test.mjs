import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test, { before } from "node:test";
import { createElement as h, useState } from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { parseHTML } from "linkedom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { links, setLink } from "../client/flow-geometry.ts";

// Supply the UI bindings normally provided by the Paseo host.
import { TextInput as NativeInput } from "react-native-web";
// React DOM initializes without browser change events here. Bridge the host input's onChangeText explicitly.
export const TextInput=props=>props.accessibilityLabel==="来源分支 A"
  ? h("input",{"aria-label":props.accessibilityLabel,value:props.value,onInput:e=>props.onChangeText(e.target.value),onChange:()=>{}})
  : h(NativeInput,props);
export const Icon = ({ name }) => h("span", { "data-icon": name });
export const Modal = undefined, useToast = () => ({});
let hosts=[];
export const useHosts=()=>hosts,useRpc=()=>async()=>({git:true,local:[],remote:[]});
export const getPaseoClient=()=>({projects:{list:async()=>({projects:[]})}});
// Keep the form's menus in the test document without a native modal or positioning surface.
export const Popover=({open,children})=>open?children:null, MenuLabel=({children})=>children, MenuField=()=>null;
let Deliverables, nodeStatusLabel, actionText, RunOverview, runAttention, FlowCanvas, FlowSurface, relayTone, nodeText, WorkFields;
before(async () => {
  const loader = registerHooks({
    resolve(specifier, context, next) {
      if (specifier === "@getpaseo/plugin/client/ui" ||
        (specifier === "@getpaseo/plugin/client" && context.parentURL?.endsWith("/flow-node-form.tsx")) ||
        (specifier === "./popover" && context.parentURL?.endsWith("/flow-node-form.tsx"))) return { url: import.meta.url, shortCircuit: true };
      return next(specifier === "react-native" ? "react-native-web" : specifier, context);
    },
  });
  try {
    ({ Deliverables } = await import("../client/flow-deliverables.tsx"));
    ({ WorkFields } = await import("../client/flow-node-form.tsx"));
    ({ FlowCanvas } = await import("../client/flow-canvas.tsx"));
    ({ FlowSurface, relayTone, nodeText } = await import("../client/flow-surface.tsx"));
    ({ nodeStatusLabel } = await import("../client/flow-ui.tsx"));
    ({ actionText, RunOverview, runAttention } = await import("../client/flow-run-overview.tsx"));
  } finally { loader.deregister(); }
});

test("节点状态区分回复、验收、判断与阻断，汇合和 Webhook 不要求人回复", () => {
  const label = (phase, extra = {}, kind = "agent") => nodeStatusLabel({ phase, visit: 1, launch: "none", ...extra }, kind);
  assert.equal(label("running", { questions: [{ text: "问题" }] }), "待回复");
  assert.equal(label("waiting"), "待回复");
  assert.equal(label("waiting", { pendingSubmission: { summary: "候选" } }), "待验收");
  assert.equal(label("blocked", {}, "human"), "待判断");
  assert.equal(label("blocked", { joinWaiting: true }, "human"), "等待汇合");
  assert.equal(label("blocked", {}, "webhook"), "等待事件");
  assert.equal(label("blocked"), "阻断");
});

test("待处理菜单与记录卡片共用本轮的状态和内容，阻断不会显示遗留提问", () => {
  const agent = { id: "a", kind: "agent", name: "图标修复", next: [] };
  const decision = { id: "b", kind: "human", name: "试玩范围\n是否包含引导关卡？", yes: null, no: null };
  const state = { phase: "blocked", visit: 1, reason: "无权限", requiredAction: "调整交付要求", questions: [{ text: "旧问题" }], queued: 0, arrivals: {} };
  assert.equal(actionText(agent, state), "调整交付要求");
  assert.equal(actionText(agent, { ...state, requiredAction: undefined }), "无权限");
  assert.equal(actionText(agent, { ...state, phase: "running" }), "旧问题");
  assert.equal(actionText(agent, { ...state, phase: "waiting", reason: "新的问题" }), "新的问题");
  assert.equal(actionText(agent, { ...state, phase: "waiting", pendingSubmission: { summary: "验收这份报告" } }), "验收这份报告");
  const gate = { phase: "blocked", visit: 1, reason: "等你判断", queued: 0, arrivals: {} };
  assert.equal(actionText(decision, gate), "是否包含引导关卡？");
  assert.equal(actionText(decision, { ...gate, joinWaiting: true }), "");

  const run = { status: "active", graph: { name: "测试", nodes: [agent, decision] }, states: { a: state, b: gate }, messages: [] };
  const markup = renderToStaticMarkup(h(RunOverview, { c, run, attention: runAttention(run), open: null }));
  const doc = parseHTML(markup).document;
  assert.equal(doc.querySelectorAll('[aria-haspopup="menu"]').length, 2);
  const blocked = doc.querySelector('[aria-label="阻断 · 1"]');
  assert.ok(blocked);
  assert.equal(blocked.querySelectorAll('[data-testid="flow-status-failed"]').length, 1);
  const waiting = doc.querySelector('[aria-label="待处理 · 1"]');
  assert.ok(waiting);
  assert.equal(waiting.querySelectorAll('[data-testid="flow-status-needs_input"]').length, 1);
});

const c = { surface0: "#fff", surface1: "#fafafa", surface2: "#eee", foreground: "#222",
  foregroundMuted: "#777", border: "#ddd", accent: "#20744a", statusSuccess: "#20744a" };
test("来源分支 A 可手填尚不存在的远端分支，连线不影响固定值",t=>{
  const {window}=parseHTML("<html><body><main></main></body></html>"),previous=globalThis.window;
  globalThis.window=window;
  const cache=new QueryClient(),doc=window.document,root=createRoot(doc.querySelector("main")),originalEvent=globalThis.Event;
  const previousDocument=globalThis.document;
  globalThis.Event=window.Event;
  globalThis.document=doc;
  t.after(()=>{
    root.unmount();cache.clear();globalThis.Event=originalEvent;
    if(previousDocument)globalThis.document=previousDocument;else delete globalThis.document;
    if(previous)globalThis.window=previous;else delete globalThis.window;
  });
  const plan={kind:"agent",name:"方案",id:"plan",next:["ui"],worktree:{base:"main",branchName:"dev/0.4.12"}};
  let node={kind:"agent",name:"界面",id:"ui",next:[],workspaceId:"",prompt:"",worktree:{projectId:"p",base:"main",branchName:"feat/ui"}};
  cache.setQueryData(["flow-git-branches","local",{projectId:"p"}],{git:true,local:[{name:"main",ref:"main"}],remote:[]});
  function render(){
    flushSync(()=>root.render(h(QueryClientProvider,{client:cache},h(WorkFields,{
      c,nodes:[plan,node],node,hostId:"local",profiles:{choices:[]},workspaces:[],edit:patch=>{node={...node,...patch};},
    }))));
  }
  const field=name=>doc.querySelector('[aria-label="'+name+'"]');
  const click=name=>flushSync(()=>field(name).dispatchEvent(Object.assign(new window.Event("click",{bubbles:true}),{altKey:false})));
  render();
  const input=field("来源分支 A");
  assert.equal(input.value,"main");
  input.value="dev/0.4.12";
  flushSync(()=>input.dispatchEvent(new window.Event("input",{bubbles:true})));
  plan.next=[];
  render();
  assert.equal(node.worktree.base,"dev/0.4.12");
  assert.equal(node.worktree.baseMode,"remote");
  assert.equal(node.worktree.branchName,"feat/ui");
  assert.ok(doc.body.textContent.includes("origin/master"));
  assert.ok(!doc.body.textContent.includes("仓库里没有"));
  plan.next=["ui"];
  click("选择来源分支 A");
  assert.equal(field("方案"),null);
  click("main");
  render();
  assert.equal(node.worktree.base,"main");
  assert.equal(node.worktree.baseMode,undefined);
});

test("运行中未开始的节点可换到其他参与主机，可能已开始的只留所在主机并说明原因",t=>{
  hosts=[{serverId:"mac",label:"Macbook",status:"online"},{serverId:"lap",label:"Laptop",status:"online"},{serverId:"other",label:"未参与",status:"online"}];
  t.after(()=>{hosts=[];});
  const {window}=parseHTML("<html><body><main></main></body></html>"),doc=window.document,root=createRoot(doc.querySelector("main"));
  const previous={window:globalThis.window,document:globalThis.document,Event:globalThis.Event};
  Object.assign(globalThis,{window,document:doc,Event:window.Event});
  const cache=new QueryClient();
  t.after(()=>{
    root.unmount();cache.clear();
    for(const [key,value] of Object.entries(previous))if(value)globalThis[key]=value;else delete globalThis[key];
  });
  const idle={phase:"pending",visit:0,agentId:null,arrivals:{}};
  const work=(id,next,remote)=>({kind:"agent",id,name:id,next,prompt:"",workspaceId:"",profileId:"p",...(remote&&{remote:{hostId:remote,mode:"new"}})});
  const nodes=[work("u",["n"],"lap"),work("n",[],"lap"),work("m",[])];
  const run={graph:{nodes},states:{u:{...idle,phase:"running",visit:1,agentId:"x"},n:idle,m:idle},
    replica:{home:"mac",self:"mac",hosts:["mac","lap"],owners:{u:"lap",n:"lap",m:"mac"},crossings:[],applied:[],peers:{}}};
  const patches=[];
  const show=(node,shown=run)=>flushSync(()=>root.render(h(QueryClientProvider,{client:cache},h(WorkFields,{key:node.id+!!shown.replica,
    c,nodes,node,hostId:"mac",run:shown,profiles:{choices:[]},workspaces:[],edit:patch=>patches.push(patch)}))));
  const field=name=>doc.querySelector('[aria-label="'+name+'"]');
  const click=name=>flushSync(()=>field(name).dispatchEvent(Object.assign(new window.Event("click",{bubbles:true}),{altKey:false})));
  show(nodes[2]);
  click("选择执行主机");
  assert(field("Macbook")&&field("Laptop"));
  assert.equal(field("未参与"),null);
  assert(!doc.body.textContent.includes("不能再更换主机"));
  click("Laptop");
  assert.deepEqual(patches.at(-1).remote,{hostId:"lap",mode:"new"});
  show(nodes[1]);
  click("选择执行主机");
  assert(field("Laptop"));
  assert.equal(field("Macbook"),null);
  assert(doc.body.textContent.includes("可能已经在这台主机上开始，不能再更换主机"));
  show(nodes[2],{graph:{nodes:[nodes[2]]},states:{m:idle}});
  assert(doc.body.textContent.includes("本次运行开始时只选了这台主机"));
});

function form(fields) {
  const items = [{ id: "a", name: "核查结论", des: "说明缺口", manualReview: false, ...fields },
    { id: "b", name: "动画片段索引", des: "来源版本", check: { type: "file" } }];
  const markup = renderToStaticMarkup(h(Deliverables, { c, items, change: () => assert.fail("render changed the graph") }));
  return parseHTML("<main>" + markup + "</main>").document.querySelector("main");
}

test("运行图窄栏保留圆圈 i 和完整说明，不占用应用按钮旁的文字空间", () => {
  const note="无前驱的新节点将在应用时启动";
  const html=renderToStaticMarkup(h(FlowCanvas,{c,selection:null,drawing:{id:"g",nodes:[]},removableLinks:[],
    note,trailing:h("button",null,"应用到本次运行")}));
  const root=parseHTML("<main>"+html+"</main>").document.querySelector("main");
  assert.ok(root.querySelector('[aria-label="'+note+'"][aria-expanded="false"] [data-icon="Info"]'));
  assert.ok(!root.textContent.includes(note));
  assert.ok(root.textContent.includes("应用到本次运行"));
});

test("交付编辑器只展开首项，举证说明默认隐藏且图标有可访问名称", () => {
  const root = form({ criteria: ["核对来源\n和版本", "报告缺口"] });
  assert.equal(root.textContent.split("核查结论").length, 2);
  assert.ok(root.querySelector('[aria-label="Agent 逐条举证"] [data-icon="Info"]'));
  assert.ok(!root.textContent.includes("Agent 逐条举证"));
  assert.equal(root.querySelectorAll("textarea").length, 3);
  const description = root.querySelector('textarea[aria-label="交付说明"]');
  assert.equal(description.textContent, "说明缺口");
  assert.equal(description.style.minHeight, "140px");
  assert.equal(root.querySelector('[aria-label="验收标准 1"]').textContent, "核对来源\n和版本");
  assert.ok(root.querySelector('[aria-label="移除标准 2"]'));
  assert.ok(root.querySelector('[aria-label="展开交付项 2"]'));
  assert.ok(!root.textContent.includes("来源版本"));
});

test("达到标准上限时禁止继续添加，只展开当前校验的参数，仍可单独要求人工验收", () => {
  const root = form({ criteria: Array.from({ length: 16 }, (_, i) => "第 " + (i + 1) + " 项"),
    check: { type: "github-actions", repo: "owner/repo", workflow: ".github/workflows/ci.yml", jobs: ["win", "mac"] },
    manualReview: true });
  assert.ok(root.querySelector('[aria-label="最多 16 条标准"][aria-disabled="true"]'));
  assert.ok(root.querySelector('[aria-label="工作流文件路径"]'));
  assert.equal(root.querySelector('[aria-label="必需任务名称（每行一个）"]').textContent, "win\nmac");
  assert.ok(!root.querySelector('[aria-label="可执行程序"]'));
  assert.ok(root.querySelector('[role="switch"][aria-label="人工验收"][aria-checked="true"]'));
});

test("画布共用段同时高亮，反拖只断开指定连线，接线和大图移动的预览与落点一致", t => {
  const { window } = parseHTML("<html><body><main></main></body></html>");
  const previous = globalThis.window;
  globalThis.window = window;
  const root = createRoot(window.document.querySelector("main"));
  t.after(() => {
    root.unmount();
    if (previous === undefined) delete globalThis.window;
    else globalThis.window = previous;
  });
  const node = (id, x, y, next = []) => ({ id, name: id, x, y, kind: "agent", next });
  const nodes = [node("A", 0, 120, ["B","C"]), node("B", 432, 0), node("C", 432, 240),
    ...Array.from({length:22}, (_,i) => node("extra"+i, 900, i*120))];
  let drawing;
  const opened = [];
  function Canvas() {
    const [g, update] = useState({id:"g", nodes, entry:"A"});
    const [selection, select] = useState(null);
    drawing = g;
    return h(FlowCanvas, { c, selection, select, drawing:g, removableLinks:links(g.nodes), open:id => opened.push(id),
      move:positions => update({...g, nodes:g.nodes.map(n => ({...n, ...positions.get(n.id)}))}),
      connect:edge => { update(setLink(g,edge)); select(edge); },
      disconnect:edge => { update(setLink(g,edge,true)); select(null); } });
  }
  flushSync(() => root.render(h(Canvas)));
  const stage = window.document.querySelector('[data-testid="flow-drawing-surface"]');
  stage.setPointerCapture = () => {};
  stage.getBoundingClientRect = () => ({left:0,top:0});
  const pointer = (type,x,y) => flushSync(() => stage.dispatchEvent(Object.assign(new window.Event("pointer"+type),
    {pointerId:1,button:0,clientX:x,clientY:y})));
  const arrows = () => [...stage.querySelectorAll('[data-testid="flow-wire-arrow"]')];
  const wires = () => [...stage.firstElementChild.children].map(el => el.outerHTML);
  const off = arrows()[0].style.borderLeftColor;
  pointer("down",240,154); pointer("up",240,154);
  assert.equal(arrows().filter(a => a.style.borderLeftColor !== off).length,2);
  pointer("down",385,34); pointer("up",385,34);
  assert.equal(arrows().filter(a => a.style.borderLeftColor !== off).length,1);
  pointer("down",432,34); pointer("move",168,154); pointer("up",168,154);
  assert.deepEqual(drawing.nodes[0].next,["C"]);
  pointer("down",168,154); pointer("move",432,34);
  assert.equal(arrows().length,2);
  assert.deepEqual(drawing.nodes[0].next,["C"]);
  const connected = wires();
  pointer("up",432,34);
  assert.deepEqual(wires(),connected);
  const frames = [], previousFrame = globalThis.requestAnimationFrame;
  globalThis.requestAnimationFrame = fn => frames.push(fn);
  t.after(() => {
    if (previousFrame === undefined) delete globalThis.requestAnimationFrame;
    else globalThis.requestAnimationFrame = previousFrame;
  });
  pointer("down",470,270);
  const beforeMove = wires();
  pointer("move",482,300); pointer("move",494,318);
  assert.equal(frames.length,1);
  flushSync(frames.shift());
  const moved = wires();
  assert.notDeepEqual(moved,beforeMove);
  pointer("up",494,318);
  assert.equal(drawing.nodes[2].x,456);
  assert.deepEqual(wires(),moved);
  pointer("down",494,318); pointer("move",568,318); pointer("cancel",568,318);
  flushSync(frames.shift());
  assert.deepEqual(wires(),moved);
  // Only a click on one node opens it. Links, drags and a cancelled press do not.
  assert.deepEqual(opened,[]);
  pointer("down",494,318); pointer("move",495,319); pointer("up",495,319);
  assert.deepEqual(opened,["C"]);
  assert.equal(drawing.nodes[2].x,456);
});

test("运行页进度把逻辑不可达的节点计为完成，总数不变", () => {
  const fresh = { phase: "pending", visit: 0, queued: 0, arrivals: {}, receipts: [] };
  const nodes = [{ id: "plan", kind: "agent", name: "方案", next: ["gate"] }, { id: "gate", kind: "human", name: "判断", yes: "ship", no: "fix" },
    { id: "ship", kind: "agent", name: "发布", next: [] }, { id: "fix", kind: "agent", name: "修复", next: [] }];
  const run = { status: "active", graph: { name: "测试", nodes }, messages: [], states: {
    plan: { ...fresh, phase: "done", visit: 1 }, gate: { ...fresh, phase: "done", visit: 1 }, ship: { ...fresh, phase: "running", visit: 1 }, fix: fresh } };
  const markup = renderToStaticMarkup(h(RunOverview, { c, run, attention: runAttention(run), open: null }));
  const text = parseHTML("<!doctype html><html><body>" + markup + "</body></html>").document.body.textContent;
  assert.match(text, /3\/4/);
});

test("只有真正接力的节点用橙红色写明接力，不加边条，被接力的源节点不带", () => {
  const node = (id, x, extra = {}) => ({ id, name: id, x, y: 0, kind: "agent", next: [], ...extra });
  const nodes = [node("source", 0), node("first", 300, { relay: "source" }), node("second", 600, { relay: "first" }), node("alone", 900)];
  const markup = renderToStaticMarkup(h(FlowSurface, { c, size: { width: 1400, height: 400 }, camera: { x: 20, y: 100, zoom: 1 }, nodes, routes: [],
    selection: null, entry: ["source"], preview: null, target: null }));
  const doc = parseHTML("<!doctype html><html><body>" + markup + "</body></html>").document;
  for (const id of ["first", "second"]) {
    const mark = doc.querySelector('[data-testid="flow-relay-' + id + '"]');
    assert.ok(mark, id);
    assert.equal(relayTone, "#F44920");
    assert.match(mark.getAttribute("style"), /rgba\(244,73,32/);
    // The mark is the label itself, with no edge bar.
    assert.match(mark.textContent, /^接力/);
  }
  for (const id of ["source", "alone"]) assert.equal(doc.querySelector('[data-testid="flow-relay-' + id + '"]'), null);
  assert.equal(doc.body.textContent.match(/接力/g)?.length, 2);
});

test("选中统一用节点外的虚线框表示，远近一致，节点自身边框不变", () => {
  const nodes = [{ id: "a", name: "a", x: 0, y: 0, kind: "agent", next: [] }, { id: "b", name: "b", x: 300, y: 0, kind: "human", yes: null, no: null }];
  const draw = (zoom, selection) => parseHTML("<!doctype html><html><body>" + renderToStaticMarkup(h(FlowSurface, { c, size: { width: 900, height: 400 },
    camera: { x: 40, y: 120, zoom }, nodes, routes: [], selection, entry: ["a"], preview: null, target: null })) + "</body></html>").document;
  for (const zoom of [1, .4]) {
    const doc = draw(zoom, { nodes: ["a", "b"] });
    for (const id of ["a", "b"]) assert.match(doc.querySelector('[data-testid="flow-selected-' + id + '"]').getAttribute("style"), /border-(top-)?style:dashed/);
  }
  const plain = draw(1, null).body.innerHTML, picked = draw(1, { node: "a" });
  assert.equal(draw(1, null).querySelector('[data-testid^="flow-selected-"]'), null);
  // The node's own border is the same whether or not it is selected.
  const border = doc => [...doc.querySelectorAll("div")].map(el => el.getAttribute("style") ?? "").find(style => /radius:8px/.test(style) && !/dashed/.test(style));
  assert.equal(border(picked), border(parseHTML("<!doctype html><html><body>" + plain + "</body></html>").document));
});

test("节点文字缩小到可读字号后不再变小，放不下三个字才隐藏，两种画布同一规则", () => {
  const sizes = { base: 14, sm: 12 };
  assert.deepEqual(nodeText("agent", 1, sizes), { name: 14, caption: 12, nameLine: 19, captionLine: 16, withCaption: true, lines: 2 });
  // Half size: the name stops at 11px, the status line still fits above one line of name.
  assert.deepEqual(nodeText("agent", .5, sizes), { name: 11, caption: 10, nameLine: 15, captionLine: 13, withCaption: true, lines: 1 });
  // Without a status line the name takes the height the caption would have used.
  assert.equal(nodeText("agent", .55, sizes, false).lines, 2);
  assert.equal(nodeText("agent", .55, sizes).lines, 1);
  const small = nodeText("agent", .24, sizes);
  assert.equal(small.name, 11);
  assert.equal(small.withCaption, false);
  assert.equal(nodeText("agent", .2, sizes), null);
  assert.ok(nodeText("human", .27, sizes));
  assert.equal(nodeText("human", .25, sizes), null);

  const nodes = [{ id: "a", name: "需求分析", x: 0, y: 0, kind: "agent", next: [] }, { id: "b", name: "是否通过", x: 300, y: 0, kind: "human", yes: null, no: null }];
  const states = { a: { phase: "running", visit: 1, queued: 0, arrivals: {} }, b: { phase: "pending", visit: 0, queued: 0, arrivals: {} } };
  const draw = (zoom, extra = {}) => parseHTML("<!doctype html><html><body>" + renderToStaticMarkup(h(FlowSurface, { c, size: { width: 900, height: 400 },
    camera: { x: 40, y: 120, zoom }, nodes, routes: [], selection: null, entry: ["a"], preview: null, target: null, states, ...extra })) + "</body></html>").document;
  const half = draw(.5);
  assert.match(half.querySelector('[data-testid="flow-node-text-a"]').textContent, /需求分析/);
  assert.match(half.querySelector('[data-testid="flow-node-text-a"]').textContent, new RegExp(nodeStatusLabel(states.a, "agent")));
  assert.match(half.querySelector('[data-testid="flow-node-text-a"] div[dir="auto"]:last-child').getAttribute("style"), /font-size:11px/);
  const far = draw(.24);
  assert.match(far.querySelector('[data-testid="flow-node-text-a"]').textContent, /^需求分析$/);
  assert.equal(far.querySelector('[data-testid="flow-node-text-b"]'), null);
  const tiny = draw(.2);
  assert.equal(tiny.querySelector('[data-testid^="flow-node-text-"]'), null);
  assert.equal(tiny.querySelector('[data-testid="flow-node-peek"]'), null);
  // The node under the pointer shows its name and status beside it once the tile holds no text.
  const peek = draw(.2, { peek: "a" }).querySelector('[data-testid="flow-node-peek"]');
  assert.match(peek.textContent, /需求分析/);
  assert.match(peek.textContent, new RegExp(nodeStatusLabel(states.a, "agent")));
  assert.equal(draw(1, { peek: "a" }).querySelector('[data-testid="flow-node-peek"]'), null);
});

test("缩得太小时悬停节点显示名称，移开或离开画布即收起", t => {
  const { window } = parseHTML("<html><body><main></main></body></html>");
  const previous = globalThis.window;
  globalThis.window = window;
  const root = createRoot(window.document.querySelector("main"));
  t.after(() => {
    root.unmount();
    if (previous === undefined) delete globalThis.window;
    else globalThis.window = previous;
  });
  const drawing = { id: "g", entry: "A", nodes: [{ id: "A", name: "整理需求", x: 0, y: 120, kind: "agent", next: [] }] };
  flushSync(() => root.render(h(FlowCanvas, { c, selection: null, select: () => {}, drawing, removableLinks: [] })));
  const stage = window.document.querySelector('[data-testid="flow-drawing-surface"]');
  stage.setPointerCapture = () => {};
  stage.getBoundingClientRect = () => ({ left: 0, top: 0 });
  const send = (type, init) => flushSync(() => stage.dispatchEvent(Object.assign(new window.Event(type), { pointerId: 1, button: 0, ...init })));
  const card = () => stage.querySelector('[data-testid="flow-node-peek"]');
  // Hovering a readable node adds nothing.
  send("pointermove", { clientX: 40, clientY: 150 });
  assert.equal(card(), null);
  // Zoom out around the corner until the tile is a few pixels wide.
  for (let i = 0; i < 2; i++) send("wheel", { clientX: 0, clientY: 0, deltaY: 800, deltaMode: 0 });
  send("pointermove", { clientX: 5, clientY: 9 });
  assert.match(card().textContent, /整理需求/);
  send("pointermove", { clientX: 400, clientY: 300 });
  assert.equal(card(), null);
  send("pointermove", { clientX: 5, clientY: 9 });
  assert.ok(card());
  send("pointerleave", { clientX: -1, clientY: -1 });
  assert.equal(card(), null);
  // A press hides it so it does not cover a drag.
  send("pointermove", { clientX: 5, clientY: 9 });
  send("pointerdown", { clientX: 5, clientY: 9 });
  assert.equal(card(), null);
});

test("本地文件使用独立后缀输入与文本开关，校验说明只在请求时显示", () => {
  const root = form({ check: { type: "file", extensions: [".md", ".txt"], text: true } });
  assert.equal(root.querySelector('input[aria-label="允许的后缀（可选）"]').getAttribute("value"), ".md, .txt");
  assert.ok(root.querySelector('[role="switch"][aria-label="要求文本内容"][aria-checked="true"]'));
  assert.ok(root.querySelector('[aria-label="校验说明"][aria-expanded="false"] [data-icon="Info"]'));
  assert.ok(!root.textContent.includes("检查工作区里的实际文件"));
  assert.ok(root.querySelector('[role="switch"][aria-label="人工验收"][aria-checked="false"]'));
});

test("校验说明随校验方式出现，网址不显示本地文件的文本开关", () => {
  assert.ok(!form({}).querySelector('[aria-label="校验说明"]'));
  const root = form({ check: { type: "url" } });
  assert.ok(root.querySelector('[aria-label="校验说明"]'));
  assert.ok(!root.querySelector('[aria-label="要求文本内容"]'));
  assert.ok(!root.textContent.includes("检查 HTTP(S)"));
});
