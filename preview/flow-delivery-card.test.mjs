import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test from "node:test";
import { setTimeout as wait } from "node:timers/promises";
import { createElement as h } from "react";
import { createRoot } from "react-dom/client";
import { parseHTML } from "linkedom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { getRun, markDeliveryViewed, reviseDelivery, humanAction } from "../shared/flow.ts";

export { TextInput } from "react-native-web";
export const Icon=()=>null, Modal=undefined, HtmlFrame=Icon, useToast=()=>({}), openExternalUrl=()=>{};
export const Markdown=({children})=>h("article",null,children,h("a",{href:"#report"}));
export const useTranslation=undefined, defineTranslations=undefined;
export const useHosts=()=>[], useWorkspace=()=>null, getPaseoClient=()=>({}), copyText=async()=>{};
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
// Call it after mount: Flow's modules only take the bindings above once its hooks have loaded them.
async function english(t){
  const {attachI18n}=await import("../client/i18n.ts");
  attachI18n({i18n:{locale:"en"}});
  t.after(()=>attachI18n({i18n:{locale:"zh-CN"}}));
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
  const {currentTaskRequest}=await import("../client/flow-task-navigation.ts");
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

test("原生问题只在 Paseo 原会话答复，右侧任务页不出现问题卡或回复入口",async t=>{
  const {root,doc,DeliveryDetails}=await mount(t,"../client/flow-review.tsx");
  const node={id:"a",kind:"agent",name:"核对",next:[]};
  const state={agentId:"same-id",phase:"running",visit:2,questions:[
    {id:"old",visit:1,text:"上一轮问题"},{id:"now",visit:2,text:"选择哪个版本？"}]};
  const run={id:"r",status:"active",states:{a:state},graph:{nodes:[node]},replica:{self:"Mac",owners:{a:"Laptop"}}};
  root.render(h(DeliveryDetails,{c:{surface0:"#fff",surface1:"#fff",accent:"#20744a"},run,node,refresh:async()=>{}}));
  await t.waitFor(()=>assert.match(doc.body.textContent,/交付要求 v1/));
  assert.doesNotMatch(doc.body.textContent,/选择哪个版本|上一轮问题|待回复|原会话回复|回复并继续/);
  assert.equal(doc.querySelector('[aria-label="在原会话回复"]'),null);
  assert.equal(doc.querySelector("textarea"),null);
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

test("英文界面里，要求更新后的退回稿显示英文说明，用户填写的退回原因保持原样",async t=>{
  const {root,doc,DeliveryDetails}=await mount(t,"../client/flow-review.tsx");
  await english(t);
  const node={id:"a",kind:"agent",name:"设计",next:[]};
  const returned=["交付要求已更新至 v2","修改","交付要求已更新至 v2，请补附录"].map((note,i)=>({candidate:{id:"d"+i,visit:1,summary:"草稿"},note}));
  const run={id:"r",status:"active",states:{a:{phase:"running",visit:1,requirementsVersion:2,returned}},graph:{nodes:[node]}};
  root.render(h(DeliveryDetails,{c:{surface0:"#fff",surface1:"#fff",accent:"#20744a"},run,node,refresh:async()=>{}}));
  const notes=()=>[...doc.querySelectorAll('[aria-label^="Returned · "]')].map(n=>n.getAttribute("aria-label").slice(11));
  await t.waitFor(()=>assert.equal(notes().length,3));
  assert.deepEqual(notes(),["Requirements updated to v2","修改","交付要求已更新至 v2，请补附录"]);
});

test("英文界面里，结束运行时没能归档的提示显示英文",async t=>{
  const {root,doc,TaskPanel}=await mount(t,"../client/flow-task-panel.tsx");
  await english(t);
  const cache=new QueryClient();
  t.after(()=>cache.clear());
  const node={id:"build",kind:"agent",name:"执行",x:0,y:0,join:"any",workspaceId:"ws",prompt:"",next:[]};
  const state={phase:"done",visit:1,agentId:"a",launch:"none",turns:[],arrivals:{},queued:0,receipts:[],commits:[],artifacts:[],archived:false};
  read=async()=>({id:"r",status:"closing",graph:{id:"f",name:"发布",entry:"build",nodes:[node]},states:{build:state},messages:[],
    error:"结束运行时有会话或工作区没能归档，Flow 每分钟重试一次：会话 a：主机尚未确认归档"});
  const layout={subscribe:()=>()=>{},get:()=>({panes:[{id:"side",kind:"explorer"}],tabs:[],explorer:{visible:true}})};
  root.render(h(QueryClientProvider,{client:cache},h(TaskPanel,{client:{workspaceLayout:()=>layout},host:{id:"test"},workspaceId:"ws",
    tab:{state:undefined,setState(){}},theme:{colors:{surface0:"#111",foreground:"#fff"}},layout:{platform:"web",compact:false},
    params:{run:"r",agent:"a",view:"records"}})));
  await t.waitFor(()=>assert.match(doc.body.textContent,/Run log/));
  assert.match(doc.body.textContent,/Some sessions or workspaces couldn't be archived when the run ended\. Flow retries every minute: session a: The host hasn't confirmed archiving/);
});

test("重置会话先说清去向，说明可以不填，确认后面板转到新会话；重试仍要写说明",async t=>{
  const {root,doc,window,TaskPanel}=await mount(t,"../client/flow-task-panel.tsx");
  const cache=new QueryClient();
  t.after(()=>cache.clear());
  const node={id:"build",kind:"agent",name:"执行",x:0,y:0,join:"any",workspaceId:"ws",profileId:"standard",prompt:"",skill:"",next:[],deliverables:[]};
  let state={phase:"blocked",visit:2,agentId:"old",launch:"none",reason:"提示词不允许",requiredAction:"请换新会话",turns:[],
    arrivals:{},queued:0,receipts:[],commits:[],artifacts:[],archived:false};
  read=async()=>({id:"r",status:"active",graph:{id:"f",name:"发布",entry:"build",nodes:[node]},states:{build:state},messages:[],
    profiles:[{id:"standard",name:"程序开发"}]});
  const requests=[],opened=[],routes=[];
  let compact=false;
  revise=async input=>{requests.push(input);state={...state,phase:"running",visit:3,agentId:"new",reason:""};return true;};
  const explorer={id:"side",kind:"explorer"},layout={open:panel=>opened.push(panel),focus(){},close(){},subscribe:()=>()=>{},
    get:()=>({panes:[explorer],tabs:[],explorer:{visible:true}}),explorer:{show(){},hide(){}}};
  const render=agent=>root.render(h(QueryClientProvider,{client:cache},h(TaskPanel,{client:{workspaceLayout:()=>layout},host:{id:"test"},workspaceId:"ws",
    tab:{state:undefined,setState(){}},theme:{colors:{surface0:"#111",foreground:"#fff"}},layout:{platform:"web",compact},
    navigation:{openAgent:to=>routes.push(to),openWorkspace(){}},params:{run:"r",agent,view:"records"}})));
  const button=name=>doc.querySelector('[role="button"][aria-label="'+name+'"]');
  async function click(name){
    await t.waitFor(()=>assert(button(name),doc.body.textContent));
    button(name).dispatchEvent(Object.assign(new window.Event("click",{bubbles:true}),{altKey:false}));
  }
  render("old");
  await click("重试本节点");
  await t.waitFor(()=>assert.equal(button("确认重试")?.getAttribute("aria-disabled"),"true"));
  await click("取消");
  await click("重置会话");
  await t.waitFor(()=>assert.match(doc.body.textContent,/原工作区和改动保留。.*「程序开发」的最新设置/));
  assert.match(doc.body.textContent,/若预设已移除，新会话会沿用本次运行保存的设置，包括服务商和运行模式/);
  await click("确认重置");
  const task={panelId:"flow-task",params:{run:"r",agent:"new",view:"records"}};
  await t.waitFor(()=>assert.deepEqual(opened,[{panelId:"paseo/agent",params:{agentId:"new"}},task]));
  assert.deepEqual(requests,[{run:"r",node:"build",visit:2,action:"reset",suggestion:undefined}]);
  render("new");
  await t.waitFor(()=>{
    assert.match(doc.body.textContent,/执行记录/);
    assert.doesNotMatch(doc.body.textContent,/找不到这个 Agent|重置会话/);
  });

  // A phone routes to the new session and shows its task in the one overlay.
  await english(t);
  state={...state,phase:"blocked",reason:"素材缺失"};compact=true;opened.length=0;
  await cache.invalidateQueries();
  render("new");
  revise=async()=>{state={...state,phase:"running",visit:4,agentId:"newer",reason:""};return true;};
  await click("Reset session");
  await t.waitFor(()=>assert.match(doc.body.textContent,/If the profile was removed, the new session uses the settings saved for this run, including the provider and mode/));
  await click("Reset");
  await t.waitFor(()=>assert.deepEqual([routes,opened],[[{agentId:"newer",serverId:"test"}],[{...task,params:{...task.params,agent:"newer"}}]]));
});
