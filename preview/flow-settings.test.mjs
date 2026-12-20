import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test, { before } from "node:test";
import { createElement as h, useState } from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { parseHTML } from "linkedom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { drawingSchema } from "../shared/flow.ts";
import { defaultFlowOptions } from "../shared/flow-settings.ts";

// Keep host controls in the document while exercising the real forms, buttons, queries and schema.
export const Icon=({name})=>h("i",{"data-icon":name}), Modal=undefined, useToast=()=>({error:assert.fail});
export const Popover=({open,children})=>open?children:null,MenuLabel=({children})=>children,MenuField=()=>null;
export const useHosts=()=>[],useRpc=()=>async()=>[],getPaseoClient=()=>({projects:{list:async()=>({projects:[]})}});
export const TextInput=({accessibilityLabel,ref,value,onChangeText,onBlur,editable,testID})=>
  h("input",{ref,value,"aria-label":accessibilityLabel,"data-testid":testID,disabled:editable===false,
    onInput:e=>onChangeText(e.target.value),onChange:()=>{},onBlur});
let settings;
export const useSettings=()=>settings;
export const SettingsCard=({children})=>h("div",null,children),SettingsSection=SettingsCard;
export const SettingsRow=({label,error,children})=>h("div",null,label,error,children);
export const SettingsSwitch=({label,value,disabled,onValueChange})=>h("button",{"aria-label":label,disabled,onClick:()=>onValueChange(!value)},String(value));
export const SettingsAction=()=>null, SettingsSelect=()=>null;
const c={surface0:"#fff",surface1:"#fafafa",surface2:"#eee",foreground:"#222",foregroundMuted:"#777",border:"#ddd",accent:"#20744a",statusSuccess:"#20744a"};
let OverviewFields,RenameFlow,ProjectSettings,GuidanceFields,RunChat;
before(async()=>{
  const loader=registerHooks({resolve(specifier,context,next){
    if(specifier==="@getpaseo/plugin/client/ui" ||
      (specifier==="@getpaseo/plugin/client" && /\/(flow-node-form|flow-skill-catalog|project-settings)\.tsx?$/.test(context.parentURL)) ||
      (specifier==="./popover"&&context.parentURL.endsWith("/flow-node-form.tsx")))
      return {url:import.meta.url,shortCircuit:true};
    return next(specifier==="react-native"?"react-native-web":specifier,context);
  }});
  try{
    ({OverviewFields,RenameFlow}=await import("../client/flow-overview-fields.tsx"));
    ({ProjectSettings}=await import("../client/project-settings.tsx"));
    ({GuidanceFields}=await import("../client/flow-guidance-fields.tsx"));
    ({RunChat}=await import("../client/flow-run-chat.tsx"));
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
  render();
  return {field,render,input,fire,click:name=>fire(name,"click"),doc};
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
  const {doc,input,fire,field,render,click}=mount(t,()=>h(ProjectSettings,{theme:{colors:c}}));
  const name="复核时间（分钟）";
  assert.equal(field(name).value,"30");
  for(const v of ["","0","1.1"]){input(name,v);fire(name,"focusout");assert.match(doc.body.textContent,/正整数/);assert.deepEqual(writes,[]);}
  input(name,"45");fire(name,"focusout");await new Promise(r=>setImmediate(r));render();
  assert.equal(writes[0].reviewMinutes,45);assert(writes[0].claims);
  click("启用节点复核");await new Promise(r=>setImmediate(r));render();
  assert.equal(writes[1].reviewEnabled,false);assert.equal(writes[1].reviewMinutes,45);
  assert(field(name).disabled);
});
test("旧节点的鼓励开关默认关闭，已有的鼓励内容独立保留",t=>{
  const node={id:"a",name:"A",workspaceId:"ws",encouragements:[{kind:"text",value:"解释缺口"}]};
  const {field,doc}=mount(t,()=>h(GuidanceFields,{c,node,hostId:"local",only:"encouragements",edit:()=>{}}));
  const toggle=field("鼓励使用子代理");
  assert.ok(toggle);assert.equal(toggle.checked||false,false);assert.match(doc.body.textContent,/解释缺口/);
});

test("复核分钟保存尚未完成时关掉复核，不丢开关也不覆盖并行设置",async t=>{
  let release;const writes=[];
  settings={status:"ready",values:{...defaultFlowOptions},revision:"v1",saving:false,
    async save(values,revision){
      writes.push({values,revision});
      if(writes.length===1)await new Promise(r=>{release=r;});
      settings.values=values;settings.revision="v"+(writes.length+1);return true;
    }};
  const {input,fire,field,render,click}=mount(t,()=>h(ProjectSettings,{theme:{colors:c}}));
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
