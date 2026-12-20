import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test from "node:test";
import { setTimeout as wait } from "node:timers/promises";
import { createElement as h } from "react";
import { createRoot } from "react-dom/client";
import { parseHTML } from "linkedom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { getRun, markDeliveryViewed, reviseDelivery, humanAction } from "../shared/flow.ts";
import { currentTaskRequest } from "../client/flow-task-navigation.ts";

export { TextInput } from "react-native-web";
export const Icon=()=>null, Modal=undefined, HtmlFrame=Icon, useToast=()=>({}), openExternalUrl=()=>{};
export const Markdown=({children})=>h("article",null,children,h("a",{href:"#report"}));
export const useTranslation=undefined, defineTranslations=undefined;
let read,mark,revise;
export const useRpc=contract=>input=>{
  if(contract.name===humanAction.name || contract.name===reviseDelivery.name)return revise(input);
  if(contract.name===markDeliveryViewed.name)return mark(input);
  assert.equal(contract.name,getRun.name);return read(input);
};

async function mount(t,component){
  const hooks=registerHooks({resolve(specifier,context,next){
    if(specifier==="@getpaseo/plugin/client" || specifier==="@getpaseo/plugin/client/ui")
      return {url:import.meta.url,shortCircuit:true};
    return next(specifier==="react-native"?"react-native-web":specifier,context);
  }});
  const loaded=await import(component).finally(()=>hooks.deregister());
  const {window}=parseHTML("<html><body><main></main></body></html>"),doc=window.document;
  const before=globalThis.window,previousDocument=globalThis.document;
  globalThis.window=window;
  globalThis.document=doc;
  const root=createRoot(doc.querySelector("main"));
  t.after(()=>{
    root.unmount();
    if(before)globalThis.window=before;else delete globalThis.window;
    if(previousDocument)globalThis.document=previousDocument;else delete globalThis.document;
  });
  return {root,doc,window,...loaded};
}

test("交付要求改完直接应用，取消丢弃改动，直接确认整次交付",async t=>{
  const {root,doc,window,DeliveryDetails,Review}=await mount(t,"../client/flow-review.tsx");
  const item={id:"plan",name:"设计稿",des:"",manualReview:true,criteria:["正文上限","附图"]};
  const node={id:"a",kind:"agent",name:"设计",deliverables:[item],next:[]};
  const state={phase:"waiting",visit:2,requirementsVersion:3,pendingSubmission:{id:"draft"}};
  const run={id:"r",status:"active",states:{a:state},graph:{nodes:[node]}};
  const requests=[];
  revise=async input=>{requests.push(input);return true;};
  let refreshes=0;
  const props={c:{surface0:"#fff",surface1:"#fff",accent:"#20744a"},run,node,refresh:async()=>{refreshes++;}};
  const field=label=>doc.querySelector('[aria-label="'+label+'"]');
  async function click(label){
    for(let i=0;i<100&&!field(label);i++)await wait(10);
    assert.ok(field(label),doc.body.textContent);
    field(label).dispatchEvent(Object.assign(new window.Event("click",{bubbles:true}),{altKey:false}));
    await wait(0);
  }
  root.render(h(DeliveryDetails,props));
  await click("修改本次交付要求");
  await click("移除标准 2");
  await click("取消");
  assert.equal(requests.length,0);
  await click("修改本次交付要求");
  assert.doesNotMatch(doc.body.textContent,/修改原因|预览变更|维护者密钥/);
  await click("移除标准 2");
  await click("应用到本次运行");
  assert.deepEqual(requests,[{run:"r",node:"a",visit:2,version:3,candidate:"draft",items:[{...item,criteria:["正文上限"]}]}]);
  assert.equal(refreshes,1);
  root.render(h(Review,props));
  for(let i=0;i<100&&!field("确认交付");i++)await wait(10);
  assert.notEqual(field("确认交付").getAttribute("aria-disabled"),"true");
  assert.doesNotMatch(doc.body.textContent,/维护者密钥|验收 · 设计稿/);
  assert.equal(doc.querySelector('[role="checkbox"],[role="switch"]'),null);
  await click("确认交付");
  assert.deepEqual(requests.at(-1),{run:"r",node:"a",visit:2,submissionId:"draft",action:"accept"});
});

test("历史交付只对已有格式提供预览，旧 CSV 即便被标成文本也只显示路径",async t=>{
  const {root,doc,SubmissionEvidence}=await mount(t,"../client/flow-node-history.tsx");
  const node={kind:"agent",id:"a",deliverables:[{id:"sheet",name:"映射表",check:{type:"file"}}]};
  const receipt={itemId:"sheet",value:"Docs/list.csv",sha256:"a".repeat(64)};
  const csv={path:receipt.value,name:"list.csv",mime:"text/plain",sha:receipt.sha256,bytes:200,visit:2};
  const record={visit:2,receipts:[receipt],artifacts:[
    csv,{...csv,name:"spoof.txt"},{...csv,path:"report.png",name:"report.png",mime:"text/plain"},
    {...csv,path:"shot.png",name:"shot.png",mime:"image/png",sha:"b".repeat(64)}
  ]};
  root.render(h(SubmissionEvidence,{node,record,c:{surface0:"#fff"},run:{id:"r",states:{a:{visit:2}}}}));
  await t.waitFor(()=>assert.match(doc.body.textContent,/Docs\/list\.csv/));
  assert.deepEqual(Array.from(doc.querySelectorAll('[role="button"]'),x=>x.getAttribute("aria-label")),["预览 shot.png"]);
});

test("会话交付卡直接呈现完整 Markdown，点击定位本轮记录，失联或旧轮次不误跳",async t=>{
  const {root,doc,window,contributeDeliveryTimeline}=await mount(t,"../client/flow-delivery-timeline.tsx");
  const panels=[];
  let visible=false,reads=0;
  const {Component}=contributeDeliveryTimeline({
    addTimelineRenderer:renderer=>renderer,
    workspaceLayout:workspace=>({
      open:(panel,options)=>panels.push({workspace,panel,options}),
      get:()=>({explorer:{visible}}),explorer:{show(){visible=true;}},
    }),
  });
  const body="**检查完成**，见 [清单](docs/report.md)。"+"保留后续结论。".repeat(35)+"\n\n- SHA-256 "+"a".repeat(64)+"\n\n末段";
  const data={run:"r",agent:"a",node:"task",visit:2,seq:9,title:"核查\n副标题",summary:"已交付 · "+body};
  const render=(entry)=>root.render(h(Component,{host:{id:"test"},agentId:"a",item:{data:entry},
    timestamp:new Date(2026,1,1,9,8),theme:{colors:{surface0:"#fff"}}}));
  const state={phase:"done",agentId:"a",workspaceId:"ws",visit:2,review:{visit:2,archive:"manual",viewed:false}};
  read=async params=>{
    reads++;
    assert.deepEqual(params,{run:"r"});
    return {id:"r",states:{task:state},messages:[{actor:"system",node:"task",visit:2,seq:9,text:data.summary}]};
  };
  const eventually=async check=>{
    for(let n=0;n<100;n++){if(check())return;await wait(10);}
    assert.fail(doc.body.textContent);
  };
  const button=()=>doc.querySelector('[role="button"]');
  const click=(target=button())=>target.dispatchEvent(Object.assign(new window.Event("click",{bubbles:true}),{altKey:false}));
  render(data);
  await eventually(button);
  assert.equal(doc.querySelectorAll('[role="button"]').length,1);
  assert.equal(doc.body.textContent,"核查 · 第 2 次交付09:08已交付"+body);
  assert.doesNotMatch(doc.body.textContent,/归档|待查看|副标题/);
  assert.equal(doc.querySelector("article").textContent,body);
  click(doc.querySelector("article a"));
  assert.equal(reads,0);
  click();
  await eventually(()=>visible);
  const target={run:"r",node:"task",agent:"a",visit:2,view:"records"};
  assert.deepEqual(panels,[{workspace:"ws",panel:{panelId:"flow-task",params:target},options:{placement:{type:"explorer"}}}]);
  assert.deepEqual(currentTaskRequest("test","ws"),target);
  assert.equal(reads,1);

  state.visit=3;state.review.visit=3;
  click();
  await eventually(()=>reads===2);
  assert.equal(doc.querySelector("article").textContent,body);
  read=async()=>{reads++;throw Error("offline");};
  render({...data,seq:10,summary:"提交待验 · "+body});
  await eventually(()=>doc.body.textContent.includes("待验收"));
  click();
  await eventually(()=>reads===3);
  assert.equal(doc.querySelector("article").textContent,body);
  assert.equal(panels.length,1);
  assert.doesNotMatch(doc.body.textContent,/归档/);
});

test("节点记录复用会话交付卡，历史轮次与当前交付都不显示归档栏，查看只记录本轮",async t=>{
  const {root,doc,window,NodeHistory}=await mount(t,"../client/flow-node-history.tsx");
  const cache=new QueryClient(),seen=[];
  t.after(()=>cache.clear());
  mark=async input=>{seen.push(input);return true;};
  const node={kind:"agent",id:"task",name:"07 坐火交互\n核对进入与中断"};
  const body="正文".repeat(150)+"\n\n**结论** [报告](report.md) "+"a".repeat(64);
  const messages=[1,2].map(visit=>({actor:"system",seq:visit,node:node.id,by:node.name,
    visit,at:new Date(2026,1,1,9,8).toISOString(),text:"已交付 · "+(visit===2?body:"旧轮次")}));
  const render=(archive,viewed,readingVisit)=>{
    const state={agentId:"a",phase:"done",visit:2,receipts:[],commits:[],artifacts:[],review:{visit:2,viewed,archive}};
    root.render(h(QueryClientProvider,{client:cache},h("section",{"data-state":archive},h(NodeHistory,{
      host:"test",c:{surface0:"#111",foreground:"#fff"},run:{id:"r",messages,states:{task:state}},
      node,active:true,readingVisit,onReadVisit:()=>{}}))));
  };
  const click=el=>el.dispatchEvent(Object.assign(new window.Event("click",{bubbles:true}),{altKey:false}));
  const current=()=>doc.querySelector('[data-testid="coco-current-delivery"]');
  render("manual",false,2);
  await t.waitFor(()=>assert(current()));
  assert.doesNotMatch(doc.body.textContent,/归档|待查看|已查看/);
  assert.equal(current().textContent,"07 坐火交互 · 第 2 次交付09:08已交付"+body);
  assert.equal(doc.querySelector("article").textContent,body);
  click(doc.querySelector("article a"));
  assert.deepEqual(seen,[]);
  click(doc.querySelector("article"));
  await t.waitFor(()=>assert.deepEqual(seen,[{run:"r",node:"task",visit:2}]));
  for(const archive of ["none","manual","queued","archived"]){
    render(archive,true,2);
    await t.waitFor(()=>assert(doc.querySelector('[data-state="'+archive+'"]')));
    assert.doesNotMatch(doc.body.textContent,/归档|待查看|已查看/);
  }
  render("manual",true,1);
  await t.waitFor(()=>assert.match(doc.body.textContent,/07 坐火交互 · 第 1 次交付09:08已交付旧轮次/));
  assert.equal(seen.length,1);
});

test("原生问题按工作区轮次过滤，回到节点执行主机的原会话，不用 Flow 回复代答",async t=>{
  const {root,doc,window,DeliveryDetails}=await mount(t,"../client/flow-review.tsx");
  const node={id:"a",kind:"agent",name:"核对",next:[]};
  const state={agentId:"same-id",phase:"running",visit:2,questions:[
    {id:"old",visit:1,text:"上一轮问题"},{id:"now",visit:2,text:"选择哪个版本？"}]};
  const run={id:"r",status:"active",states:{a:state},graph:{nodes:[node]},replica:{self:"Mac",owners:{a:"Laptop"}}};
  const opened=[];
  const render=openAgent=>root.render(h(DeliveryDetails,{
    c:{surface0:"#fff",surface1:"#fff",accent:"#20744a"},run,node,host:"Mac",openAgent,refresh:async()=>{}}));
  const button=()=>doc.querySelector('[aria-label="在原会话回复"]');
  render(input=>opened.push(input));
  for(let i=0;i<100&&!button();i++)await wait(10);
  assert.match(doc.body.textContent,/选择哪个版本/);
  assert.doesNotMatch(doc.body.textContent,/上一轮问题|回复并继续/);
  button().dispatchEvent(Object.assign(new window.Event("click",{bubbles:true}),{altKey:false}));
  assert.deepEqual(opened,[{serverId:"Laptop",agentId:"same-id"}]);
  render(undefined);
  for(let i=0;i<100&&button();i++)await wait(10);
  assert.match(doc.body.textContent,/请在 Paseo 原会话回复/);
  assert.equal(button(),null);
});
test("退回稿展示提交时的标题与标准，后续改要求不重写同轮旧证据",async t=>{
  const {root,doc,window,DeliveryDetails}=await mount(t,"../client/flow-review.tsx");
  const before=[{id:"p",name:"原要求",criteria:["旧标准"]}],after=[{id:"p",name:"新版",criteria:["新标准"]}];
  const node={id:"a",kind:"agent",name:"设计",next:[],deliverables:after};
  const state={phase:"running",visit:1,requirementsVersion:2,revisions:[{version:1,visit:1,before,after}],
    returned:[{candidate:{id:"draft",visit:1,requirementsVersion:1,summary:"第一版",receipts:[
      {itemId:"p",visit:1,value:"内容",evidence:["附录第 3 页"]}]},note:"补充来源"}]};
  const run={id:"r",status:"active",states:{a:state},graph:{nodes:[node]}};
  root.render(h(DeliveryDetails,{c:{surface0:"#fff",surface1:"#fff",accent:"#20744a"},run,node,refresh:async()=>{}}));
  const more=()=>doc.querySelector('[aria-label="退回稿 · 补充来源"]');
  for(let i=0;i<100&&!more();i++)await wait(10);
  more().dispatchEvent(Object.assign(new window.Event("click",{bubbles:true}),{altKey:false}));
  for(let i=0;i<100&&!doc.body.textContent.includes("原要求");i++)await wait(10);
  assert.match(doc.body.textContent,/原要求旧标准附录第 3 页/);assert.doesNotMatch(doc.body.textContent,/新版|新标准/);
});
