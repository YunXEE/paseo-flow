import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test, { before } from "node:test";
import { createElement as h, useState } from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { parseHTML } from "linkedom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { FlowChangeFeed } from "../client/flow-change-feed.ts";
import { hostRpcSources } from "../client/host-rpc.ts";
import { drawingSchema } from "../shared/flow.ts";
import { defaultFlowOptions } from "../shared/flow-settings.ts";

// Keep host controls in the document while exercising the real forms, buttons, queries and schema.
export const Icon=({name,size})=>h("i",{"data-icon":name,"data-size":size}), Modal=undefined, useToast=()=>({error:assert.fail});
export const Popover=({open,children})=>open?children:null,MenuLabel=({children})=>children,MenuField=()=>null;
let rpc=async()=>[];
export const useHosts=()=>[],useRpc=contract=>input=>rpc(contract,input),getPaseoClient=()=>({projects:{list:async()=>({projects:[]})}});
export const TextInput=({accessibilityLabel,ref,value,onChangeText,onBlur,editable,testID})=>
  h("input",{ref,value,"aria-label":accessibilityLabel,"data-testid":testID,disabled:editable===false,
    onInput:e=>onChangeText(e.target.value),onChange:()=>{},onBlur});
let settings;
export const useSettings=()=>settings;
export const SettingsCard=({children})=>h("div",null,children),SettingsSection=SettingsCard;
export const SettingsRow=({label,error,children})=>h("div",null,label,error,children);
export const SettingsSwitch=({label,value,disabled,onValueChange})=>h("button",{"aria-label":label,disabled,onClick:()=>onValueChange(!value)},String(value));
export const SettingsAction=()=>null, SettingsSelect=({label,value,options,disabled,onValueChange})=>h("div",null,options.map(o=>
  h("button",{key:o.value,"aria-label":label+" · "+o.label,"aria-pressed":o.value===value,disabled,onClick:()=>onValueChange(o.value)},o.label)));
const c={surface0:"#fff",surface1:"#fafafa",surface2:"#eee",foreground:"#222",foregroundMuted:"#777",border:"#ddd",accent:"#20744a",statusSuccess:"#20744a"};
let OverviewFields,RenameFlow,ProjectSettings,RunNavigator,GuidanceFields,RunChat,ChatComposer,FlowEditor,theme,ui;
before(async()=>{
  const loader=registerHooks({resolve(specifier,context,next){
    if(specifier==="@getpaseo/plugin/client/ui" ||
      (specifier==="@getpaseo/plugin/client" && /\/(flow-node-form|flow-skill-catalog|project-settings|flow-run-navigator|owner-rpc)\.tsx?$/.test(context.parentURL)) ||
      (specifier==="./popover"&&/\/(flow-guidance-fields|flow-node-form)\.tsx$/.test(context.parentURL)))
      return {url:import.meta.url,shortCircuit:true};
    return next(specifier==="react-native"?"react-native-web":specifier,context);
  }});
  try{
    theme=await import("../client/flow-theme.tsx");ui=await import("../client/flow-ui.tsx");
    ({OverviewFields,RenameFlow}=await import("../client/flow-overview-fields.tsx"));
    ({ProjectSettings}=await import("../client/project-settings.tsx"));
    ({RunNavigator}=await import("../client/flow-run-navigator.tsx"));
    ({GuidanceFields}=await import("../client/flow-guidance-fields.tsx"));
    ({RunChat}=await import("../client/flow-run-chat.tsx"));
    ({ChatComposer}=await import("../client/flow-chat-composer.tsx"));
    ({FlowEditor}=await import("../client/flow-editor.tsx"));
  }finally{loader.deregister();}
});
function mount(t,component){
  const {window}=parseHTML("<html><body><main></main></body></html>"),doc=window.document;
  const old={window:globalThis.window,document:globalThis.document,Event:globalThis.Event};
  Object.assign(globalThis,{window,document:doc,Event:window.Event});
  const root=createRoot(doc.querySelector("main")),cache=new QueryClient();
  t.after(()=>{
    root.unmount();cache.clear();
    for(const [k,v] of Object.entries(old)) if(v===undefined)delete globalThis[k];else globalThis[k]=v;
  });
  function render(){flushSync(()=>root.render(h(QueryClientProvider,{client:cache},h(component))));}
  const field=name=>doc.querySelector('[aria-label="'+name+'"]');
  function fire(name,event){
    const n=field(name);assert.ok(n,name+" in "+doc.body.textContent);
    flushSync(()=>n.dispatchEvent(Object.assign(new window.Event(event,{bubbles:true}),{altKey:false})));
  }
  const input=(name,value)=>{field(name).value=value;fire(name,"input");};
  // Lets answers from the host arrive, then draws what they changed.
  async function settle(){for(let i=0;i<3;i++)await new Promise(r=>setImmediate(r));render();}
  render();
  return {field,render,settle,input,fire,click:name=>fire(name,"click"),doc};
}
test("编辑通用设置后，可按优先级使用建议预设。取消、移除和重开保留各自的用途",t=>{
  let graph={id:"g",name:"Test",entry:null,nodes:[],revision:1};
  const profiles={choices:["Lemon Tea","Americano","Froyo"].map((name,i)=>({name,id:"id"+i,provider:"codex",systemPrompt:"private"})),loading:false,refresh:()=>{}};
  const {input,click,render,doc}=mount(t,()=>{
    const [g,set]=useState(graph);
    return h(OverviewFields,{c,profiles,graph:g,change:next=>{graph=next;set(next);}});
  });
  input("Flow 目标","验证迁移");
  for(const name of ["Lemon Tea","Americano","Froyo"]){click("选择建议子代理");click(name);}
  click("编辑 Lemon Tea 的用途");input("预设用途","交叉比对");click("保存用途");
  click("编辑 Lemon Tea 的用途");input("预设用途","不保存");click("取消");
  click("下移 Lemon Tea");click("上移 Froyo");click("移除 Americano");
  const stored=drawingSchema.parse(graph);
  assert.equal(stored.goal,"验证迁移");
  assert.deepEqual(stored.suggestedSubagents,[{profileId:"id2"},{profileId:"id0",purpose:"交叉比对"}]);
  assert(!JSON.stringify(stored).includes("private"));
  profiles.choices=[];render();assert.match(doc.body.textContent,/此主机缺少该预设/);
  click("移除 id2");click("移除 id0");assert.equal(graph.suggestedSubagents,undefined);
});
test("重命名取消时保留原名，空白不保存，确认后去掉首尾空格",t=>{
  const saved=[];let closed=0;
  const {click,field,input}=mount(t,()=>h(RenameFlow,{c,name:"原名",close:()=>closed++,save:v=>saved.push(v)}));
  input("Flow 名称","改名");click("取消");assert.equal(closed,1);assert.deepEqual(saved,[]);
  input("Flow 名称","  ");assert.equal(field("保存").getAttribute("aria-disabled"),"true");
  input("Flow 名称"," 新名字 ");click("保存");assert.deepEqual(saved,["新名字"]);
});
test("项目复核拒绝零和小数，离开输入框提交新值，停用保留分钟数",async t=>{
  const writes=[];
  settings={status:"ready",values:{...defaultFlowOptions,claims:true},revision:4,saving:false,
    async save(values,revision){assert.equal(revision,settings.revision);writes.push(values);settings.values=values;settings.revision++;return true;}};
  const {doc,input,fire,field,render,click}=mount(t,()=>h(ProjectSettings,{theme:{colors:c},host:{id:"local"}}));
  const name="复核时间（分钟）";
  assert.equal(field(name).value,"45");
  for(const v of ["","0","1.1"]){input(name,v);fire(name,"focusout");assert.match(doc.body.textContent,/正整数/);assert.deepEqual(writes,[]);}
  input(name,"60");fire(name,"focusout");await new Promise(r=>setImmediate(r));render();
  assert.equal(writes[0].reviewMinutes,60);assert(writes[0].claims);
  click("启用节点复核");await new Promise(r=>setImmediate(r));render();
  assert.equal(writes[1].reviewEnabled,false);assert.equal(writes[1].reviewMinutes,60);
  assert(field(name).disabled);
});
test("领航员默认关闭，间隔只收正整数，可选检查方向的预设；预设移除后仍标明",async t=>{
  t.after(()=>{rpc=async()=>[];});
  rpc=async()=>[{id:"tea",name:"Lemon Tea",provider:"codex"}];
  settings={status:"ready",values:{...defaultFlowOptions,navigatorProfile:"gone"},revision:1,saving:false,
    async save(values){settings.values=values;settings.revision++;return true;}};
  const {doc,input,fire,field,settle,click}=mount(t,()=>h(ProjectSettings,{theme:{colors:c},host:{id:"local"}}));
  const name="心跳间隔（分钟）";
  await settle();
  assert.equal(field(name).value,"30");assert(field(name).disabled);
  assert.equal(field("检查方向的预设 · 已移除的预设").getAttribute("aria-pressed"),"true");
  assert.equal(field("北极燕鸥图标").textContent,"false");assert(field("北极燕鸥图标").disabled);
  click("启用领航员");await settle();
  assert.equal(settings.values.navigator,true);assert(!field(name).disabled);
  assert(!field("北极燕鸥图标").disabled);
  click("北极燕鸥图标");await settle();
  assert.equal(settings.values.navigatorIcon,true);assert.equal(settings.values.navigator,true);
  input(name,"0");fire(name,"focusout");assert.match(doc.body.textContent,/正整数/);assert.equal(settings.values.navigatorMinutes,30);
  input(name,"20");fire(name,"focusout");await settle();
  assert.equal(settings.values.navigatorMinutes,20);
  click("检查方向的预设 · Lemon Tea");await settle();
  assert.equal(settings.values.navigatorProfile,"tea");assert.equal(settings.values.navigatorIcon,true);
  assert.equal(field("检查方向的预设 · 已移除的预设"),null);
  assert.equal(settings.values.reviewMinutes,45);
});
test("领航日志从新到旧列出心跳、动作和汇报，点节点名可跳到该节点",async t=>{
  t.after(()=>{rpc=async()=>[];});
  const at="2026-12-29T01:00:00.000Z",asked=[],picked=[];
  const entries=[
    {at,kind:"report",check:2,report:{summary:"A 在统一播放入口。",concerns:[{node:"a",concern:"改到了任务之外的场景。"}]}},
    {at,kind:"sleep",done:1,total:3,check:2,missed:1,rest:{kind:"quota",nodes:["a"],until:at},
      nodes:[{id:"a",name:"实现",state:"quota",until:at,error:"You've hit your 5-hour limit"}],quota:[{name:"Claude",window:"5h",remaining:0,resetsAt:at}]},
    {at,kind:"beat",resumed:true,done:1,total:3,nodes:[{id:"b",name:"审查",state:"reply",host:"PC"}],actions:["「实现」额度恢复，已叫醒会话继续"],problem:"这次没能检查方向：主机忙"}];
  rpc=async(contract,input)=>{asked.push([contract.name,input]);return {entries,more:asked.length===1,enabled:true,checks:false,asleep:{kind:"quota",nodes:["a"],until:at,since:at}};};
  const run={id:"r",status:"active",navigator:{beatAt:at},graph:{nodes:[{id:"a",name:"实现"},{id:"b",name:"审查"}]}};
  const {doc,settle,click}=mount(t,()=>h(RunNavigator,{c,host:"Mac",run,visible:true,select:id=>picked.push(id)}));
  await settle();
  assert.deepEqual(asked,[["flow.navigator-log",{run:"r",limit:40}]]);
  assert.deepEqual([...doc.querySelectorAll('[data-testid^="flow-navigator-"]')].map(n=>n.getAttribute("data-testid").slice(15)),["report","sleep","beat"]);
  const text=doc.body.textContent;
  for(const part of [/第 2 次检查的汇报/,/改到了任务之外的场景/,/等待额度恢复/,/5-hour limit/,/Claude 5h 0%/,/第 1 次检查没有汇报/,/有变化，继续记录/,/审查待回复PC/,
    /已叫醒会话继续/,/这次没能检查方向：主机忙/,/已完成 1\/3/,/休眠中/,/没有选择检查方向的预设/])assert.match(text,part);
  click("审查");assert.deepEqual(picked,["b"]);
  click("显示更早的日志");await settle();
  assert.deepEqual(asked[1][1],{run:"r",limit:160});
  assert.doesNotMatch(doc.body.textContent,/显示更早的日志/);
});
test("领航日志的汇报标明当时的状态；没有偏离但需要注意时，不说「没有发现偏离」",async t=>{
  t.after(()=>{rpc=async()=>[];});
  const report=(check,status,concerns=[])=>({at:"2026-12-30T0"+check+":00:00.000Z",kind:"report",check,status,report:{summary:"进展 "+check,concerns}});
  const entries=[report(5,"blocked",[{node:"a",concern:"停下后没有人会继续"}]),report(4,"blocked"),report(3,"attention"),report(2,"normal"),report(1)];
  rpc=async()=>({entries,more:false,enabled:true,checks:true});
  const run={id:"r",status:"active",navigator:{},graph:{nodes:[{id:"a",name:"实现"}]}};
  const {doc,settle}=mount(t,()=>h(RunNavigator,{c,host:"Mac",run,visible:true,select(){}}));
  await settle();
  const words=[...doc.querySelectorAll('[data-testid="flow-navigator-report"]')].map(card=>
    [/阻断|需要注意|正常/.exec(card.textContent)?.[0],/没有发现偏离/.test(card.textContent)]);
  assert.deepEqual(words,[["阻断",false],["阻断",true],["需要注意",false],["正常",true],[undefined,true]]);
});
test("另一台主机发起的运行在那台主机上有变化时，打开的领航日志立即重读",async t=>{
  let summary="第一次汇报";
  const feed=new FlowChangeFeed("PC"),off=hostRpcSources.register("PC",{flowChanges:feed,rpc:async()=>({more:false,enabled:true,checks:true,
    entries:[{at:"2026-12-30T01:00:00.000Z",kind:"report",check:1,status:"normal",report:{summary,concerns:[]}}]})});
  t.after(()=>{off();feed.dispose();});
  const run={id:"r",status:"active",graph:{nodes:[]},replica:{home:"PC",self:"Mac",hosts:["Mac","PC"],owners:{}}};
  const {doc,settle}=mount(t,()=>h(RunNavigator,{c,host:"Mac",run,visible:true,select(){}}));
  await settle();
  assert.match(doc.body.textContent,/第一次汇报/);
  summary="第二次汇报";feed.changed({run:"r"});
  // The feed gathers changes for 100 ms.
  await new Promise(r=>setTimeout(r,150));await settle();
  assert.match(doc.body.textContent,/第二次汇报/);
});
test("旧节点的鼓励开关默认关闭，已有的鼓励内容独立保留",t=>{
  const node={id:"a",name:"A",workspaceId:"ws",encouragements:[{kind:"text",value:"解释缺口"}]};
  let saved;
  const {field,doc,click}=mount(t,()=>{
    const [entry,set]=useState(node);
    return h(GuidanceFields,{c,node:entry,hostId:"local",only:"encouragements",edit:patch=>{saved={...entry,...patch};set(saved);}});
  });
  const toggle=field("鼓励使用子代理");
  assert.equal(toggle.getAttribute("role"),"switch");
  assert.equal(toggle.getAttribute("aria-checked"),"false");
  click("鼓励使用子代理");
  assert.equal(toggle.getAttribute("aria-checked"),"true");assert.equal(saved.encourageSubagents,true);
  assert.deepEqual(saved.encouragements,node.encouragements);
  click("鼓励使用子代理");
  assert.equal(toggle.getAttribute("aria-checked"),"false");assert.match(doc.body.textContent,/解释缺口/);
});

test("约束和鼓励共用行尾菜单，编辑和移除只作用于选中的条目",t=>{
  const initial={id:"a",name:"A",workspaceId:"ws",constraints:[{kind:"text",value:"保留"},{kind:"text",value:"待编辑"}],
    encouragements:[{kind:"text",value:"说明差异"}]};
  let node=initial;
  const {field,click,input}=mount(t,()=>{
    const [entry,set]=useState(initial);
    return h(GuidanceFields,{c,node:entry,hostId:"local",edit:patch=>{node={...entry,...patch};set(node);}});
  });
  assert.equal(field("移除约束 2"),null);
  click("约束 2 的操作");click("编辑约束 2");input("编辑第 2 条约束","已编辑");click("收起此项");
  assert.deepEqual(node.constraints.map(e=>e.value),["保留","已编辑"]);
  click("约束 2 的操作");click("鼓励");
  assert.equal(field("移除约束 2"),null);
  click("鼓励 1 的操作");click("移除鼓励 1");
  assert.equal(node.encouragements.length,0);assert.equal(node.constraints.length,2);
  assert.ok(field("添加鼓励"));click("约束");assert.ok(field("添加约束"));
});

test("输入 / 后，没有可用或匹配的 Skill 时有说明，读取失败时显示原因并可重试",async t=>{
  t.after(()=>{rpc=async()=>[];});
  rpc=async()=>{throw Error("主机忙");};
  const {doc,input,click,settle}=mount(t,()=>{
    const [node,set]=useState({id:"a",name:"A",workspaceId:"ws"});
    return h(GuidanceFields,{c,node,hostId:"local",cwd:"/repo",only:"constraints",edit:patch=>set(old=>({...old,...patch}))});
  });
  const name="编辑第 1 条约束";
  click("添加约束");input(name,"/");await settle();
  assert.match(doc.body.textContent,/主机忙/);
  rpc=async()=>[];
  click("重新读取 Skill");await settle();
  assert.match(doc.body.textContent,/当前 Workspace 没有可用的 Skill。/);
  input(name,"/审查");
  assert.match(doc.body.textContent,/没有匹配的 Skill。/);
});

test("复核分钟保存尚未完成时关掉复核，不丢开关也不覆盖并行设置",async t=>{
  let release;const writes=[];
  settings={status:"ready",values:{...defaultFlowOptions},revision:"v1",saving:false,
    async save(values,revision){
      writes.push({values,revision});
      if(writes.length===1)await new Promise(r=>{release=r;});
      settings.values=values;settings.revision="v"+(writes.length+1);return true;
    }};
  const {input,fire,field,render,click}=mount(t,()=>h(ProjectSettings,{theme:{colors:c},host:{id:"local"}}));
  const name="复核时间（分钟）";
  input(name,"75");fire(name,"focusout");
  assert.equal(writes.length,1);
  settings.saving=true;render();
  click("启用节点复核");
  assert.equal(writes.length,1);
  assert(field(name).disabled);
  release();await new Promise(r=>setImmediate(r));
  settings.values={...settings.values,lfs:true};settings.saving=false;render();
  await new Promise(r=>setImmediate(r));render();
  assert.equal(writes.length,2);
  assert.deepEqual(writes[1],{revision:"v2",values:{...defaultFlowOptions,reviewEnabled:false,reviewMinutes:75,lfs:true}});
  assert.equal(field(name).value,"75");
});

test("群聊从完整历史检索内容或作者，定位自动展开，返回最新并保留原序号入口",t=>{
  const messages=Array.from({length:83},(_,index)=>({seq:index+1,node:"a",by:"记录",
    actor:"system",text:"第 "+index+" 条",at:"2026-12-10T00:00:00Z"}));
  messages[0]={...messages[0],text:"旧消息\nAnimator 修复记录"};
  messages[1]={...messages[1],actor:"agent",by:"移动端",text:"窄屏复验通过"};
  const {input,doc,click,field}=mount(t,()=>{
    const [finding,toggle]=useState(true);
    return h(RunChat,{c,nodes:[],messages,finding,all:false,showAll:()=>{},closeSearch:()=>toggle(false),
      header:h("button",{"aria-label":"检索",onClick:()=>toggle(true)})},()=>null);
  });
  assert.doesNotMatch(doc.body.textContent,/Animator/);
  input("搜索群聊","无匹配");assert.match(doc.body.textContent,/没有匹配/);
  input("搜索群聊","animator");click("定位到消息 #1");assert.equal(field("搜索群聊"),null);
  assert.match(doc.body.textContent,/Animator 修复记录/);
  click("返回最新");assert.doesNotMatch(doc.body.textContent,/Animator/);
  click("检索");input("搜索群聊","移动端");click("定位到消息 #2");
  assert.match(doc.body.textContent,/窄屏复验通过/);
  click("检索");input("搜索群聊","#79");click("定位到消息 #79");
  assert.match(doc.body.textContent,/第 78 条/);assert.doesNotMatch(doc.body.textContent,/窄屏复验通过/);
});

test("模板和运行页共用一行页头：返回库在前，名称居中，操作在同一行末尾",t=>{
  let backs=0;
  const graph={id:"g",name:"示例 1.0",revision:29,entry:null,nodes:[]};
  const profiles={choices:[],loading:false,refresh:()=>{}};
  const {doc,click}=mount(t,()=>h(FlowEditor,{c,host:"h",drawing:graph,update:()=>{},workspaces:[],profiles,dirty:false,saving:false,onSave:()=>{},
    onBack:()=>backs++,notices:h("p",{"data-testid":"notice"},"草稿提示"),actions:h("button",{"aria-label":"运行此 Flow"},"运行此 Flow")}));
  const headers=doc.querySelectorAll('[data-testid="flow-page-header"]');
  assert.equal(headers.length,1);
  const order=[...headers[0].querySelectorAll('[aria-label]')].map(n=>n.getAttribute("aria-label"));
  assert.deepEqual(order.filter(l=>["返回库","重命名 Flow","通用设置","运行此 Flow"].includes(l)),["返回库","重命名 Flow","通用设置","运行此 Flow"]);
  assert.match(headers[0].textContent,/示例 1\.0/);
  // The notices sit under the header, and nothing else repeats the name or 返回库.
  assert.equal(headers[0].nextElementSibling.getAttribute("data-testid"),"notice");
  assert.equal(doc.querySelectorAll('[aria-label="返回库"]').length,1);
  assert.equal(doc.body.textContent.split("示例 1.0").length,2);
  click("返回库");assert.equal(backs,1);
});

test("运行中的通用设置可只读回看：目标原文、建议子代理和用途，没有编辑控件",t=>{
  let backs=0;
  const graph={id:"g",name:"Test",entry:null,nodes:[],revision:1,goal:"迁移动画\n保留接线",suggestedSubagents:[{profileId:"a",purpose:"读日志"}]};
  const profiles={choices:[{id:"a",name:"Lemon Tea",provider:"codex"}],loading:false,refresh:()=>{}};
  const {doc,field,click}=mount(t,()=>h(OverviewFields,{c,profiles,graph,readOnly:true,back:()=>backs++,backTitle:"返回任务",change:assert.fail}));
  assert.equal(doc.querySelector('[data-testid="flow-goal"]').textContent,"迁移动画\n保留接线");
  assert.equal(field("Flow 目标"),null);
  assert.match(doc.body.textContent,/Lemon Tea读日志/);
  for(const name of ["选择建议子代理","编辑 Lemon Tea 的用途","移除 Lemon Tea"])assert.equal(field(name),null,name);
  click("返回任务");assert.equal(backs,1);
});

test("@ 名单首行写「全员」不带 @，和下面按名字列出的会话一致",t=>{
  const {doc}=mount(t,()=>h(ChatComposer,{c,draft:"@",write:()=>{},select:()=>{},recipients:[{id:"a",name:"审查"}],
    avatar:()=>null,closed:false,busy:false,send:()=>{}}));
  const items=[...doc.querySelectorAll('[aria-label="@ 名单"] [role="menuitem"]')].map(n=>n.getAttribute("aria-label"));
  assert.deepEqual(items,["全员","审查"]);
  assert.match(doc.querySelector('[aria-label="@ 名单"]').textContent,/^全员所有会话/);
});

test("群聊消息间距收紧，相连的流程记录排成紧凑列表",t=>{
  const at="2026-12-10T00:00:00Z";
  const record=seq=>({seq,node:"a",by:"0.4.12 发布候选",actor:"system",text:"工作树来源",at});
  const messages=[{seq:1,node:"a",by:"A",actor:"agent",text:"开始",at},record(2),record(3),record(4)];
  const {doc}=mount(t,()=>h(RunChat,{c,nodes:[],messages,finding:false,all:false,showAll:()=>{},closeSearch:()=>{},header:null},()=>null));
  assert.match(doc.querySelector('[data-testid="flow-chat-scroll"] > div').getAttribute("style"),/gap:8px/);
  const rows=[2,3,4].map(seq=>doc.querySelector('[aria-label="流程记录 #'+seq+' · 0.4.12 发布候选"]').style);
  // The first record keeps the room's gap from the message above; each that follows another record sits 2px below it.
  assert.ok(!rows[0].marginTop);
  assert.deepEqual(rows.slice(1).map(r=>r.marginTop),["-6px","-6px"]);
  assert.deepEqual(rows.map(r=>[r.paddingTop,r.paddingBottom]),[["2px","2px"],["2px","2px"],["2px","2px"]]);
});

test("自动复核在群聊里标明由系统发起，汇报成卡片，未汇报的复核单独标出",t=>{
  const at="2026-12-10T00:00:00Z";
  const request=(seq,review)=>({seq,node:"a",by:"Flow",actor:"system",visit:1,at,
    text:"系统自动复核 · 第 "+review+" 次 · Agent 已独自工作 45 分钟",autoReview:{visit:1,review,minutes:45}});
  const messages=[request(1,1),{seq:2,node:"a",by:"A",actor:"agent",visit:1,at,text:"系统自动复核汇报 · 第 1 次",
    autoReview:{visit:1,review:1,report:{goal:"读懂源码结构",done:"列出了模块",next:"补反例",drift:"任务没说要不要改测试"}}},
    request(3,2),request(4,3)];
  let states={a:{visit:1,phase:"running"}};
  const {doc,render}=mount(t,()=>h(RunChat,{c,nodes:[],messages,states,finding:false,all:false,showAll:()=>{},closeSearch:()=>{},header:null},()=>null));
  const marks=()=>[...doc.querySelectorAll("[data-testid^='flow-review-']")].map(node=>node.getAttribute("data-testid"));
  assert.deepEqual(marks(),["flow-review-reported","flow-review-drift","flow-review-missed","flow-review-waiting"]);
  assert.match(doc.body.textContent,/系统自动复核 · 第 3 次 · Agent 已独自工作 45 分钟等待汇报/);
  for(const text of ["系统自动复核 · 第 1 次","理解的目标","读懂源码结构","已完成","列出了模块","下一步","补反例","偏离与疑问","任务没说要不要改测试"])
    assert.ok(doc.body.textContent.includes(text),text);
  // Once the node delivers, a review still without a report stays marked as missed.
  states={a:{visit:1,phase:"done"}};render();
  assert.deepEqual(marks(),["flow-review-reported","flow-review-drift","flow-review-missed","flow-review-missed"]);
});

test("Paseo 主题分别控制界面、正文、代码和触屏密度，窄面板不强制切换",t=>{
  const media={matches:false,addEventListener(_,fn){this.sync=fn;},removeEventListener(_,fn){assert.equal(fn,this.sync);}};
  const old=globalThis.matchMedia;globalThis.matchMedia=()=>media;
  t.after(()=>{if(old)globalThis.matchMedia=old;else delete globalThis.matchMedia;});
  const sizes={base:18,sm:15,content:19,code:16};
  const {doc,field}=mount(t,()=>h(theme.FlowTheme,{theme:{colors:c,fontSize:sizes}},
    h(theme.Text,{testID:"small",style:{fontSize:12}},"A"),
    h(theme.Text,{testID:"content",style:{fontSize:15,lineHeight:21}},"B"),
    h(theme.Text,{testID:"code",style:{fontSize:12,fontFamily:ui.mono}},"C"),
    h(ui.Button,{c,size:"sm",title:"Small",icon:"Check",onPress:()=>{}}),
    h(ui.Button,{c,title:"Normal",icon:"Check",onPress:()=>{}}),
    h(ui.ToggleRow,{c,value:true,title:"Always",disabled:true,onChange:assert.fail})));
  const text=id=>doc.querySelector('[data-testid="'+id+'"]').style;
  assert.equal(text("small").fontSize,"15px");
  assert.equal(text("content").fontSize,"19px");
  assert.equal(text("content").lineHeight,"27px");
  assert.equal(text("code").fontSize,"16px");assert.equal(text("code").lineHeight,"24px");
  const dimensions=()=>[field("Small").style.minHeight,field("Normal").style.minHeight,field("Always").style.width,field("Always").style.height,
    ...Array.from(doc.querySelectorAll("[data-icon]"),x=>x.getAttribute("data-size"))];
  assert.deepEqual(dimensions(),["28px","32px","34px","20px","12","14"]);
  flushSync(()=>{media.matches=true;media.sync();});
  assert.deepEqual(dimensions(),["32px","44px","44px","26px","14","18"]);
  assert.equal(field("Always").getAttribute("aria-checked"),"true");
  assert.equal(field("Always").getAttribute("aria-disabled"),"true");
});

test("默认浅深主题使用 Paseo 的描边与侧栏状态值，完成圆点和文字使用各自的颜色",()=>{
  const light={...c,surface0:"#ffffff",surface2:"#f4f4f5",foreground:"#1a1a1e",statusSuccess:"#3e704a"};
  const dark={...c,surface0:"#181B1A",surface2:"#272A29",foreground:"#fafafa",statusSuccess:"#6cb17b"};
  const sample=c=>{const t=ui.tokens(c);return [t.raised,t.highlight,t.hover,t.selected,t.outline,t.focus,ui.phaseTones(c).done]};
  assert.deepEqual(sample(light),["#e4e4e7","#f3f3f3","#e5e5e6","#d4d4d5","rgba(26,26,30,0.09)","rgba(26,26,30,0.18)","#299f51"]);
  assert.deepEqual(sample(dark),["#434645","#222423","#1f2120","#282a29","rgba(250,250,250,0.059)","rgba(250,250,250,0.109)","#35c264"]);
  assert.equal(ui.phaseTone(light,{phase:"done"}),light.statusSuccess);
  assert.equal(ui.nodeStatus({phase:"blocked"},"webhook"),"running");
  assert.equal(ui.nodeStatus({phase:"blocked"},"human"),"needs_input");
  assert.equal(ui.fieldStyle(dark,{size:"sm",touch:true,fontSize:26}).paddingVertical,0);
});
