import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test from "node:test";
import { setTimeout as wait } from "node:timers/promises";
import { createElement as h } from "react";
import { createRoot } from "react-dom/client";
import { parseHTML } from "linkedom";
import { getRun } from "../shared/flow.ts";
import { currentTaskRequest } from "../client/flow-task-navigation.ts";

export { TextInput } from "react-native-web";
export const Icon=()=>null, Modal=undefined, useToast=()=>({});
export const Markdown=({children})=>h("article",null,children,h("a",{href:"#report"}));
export const useTranslation=undefined, defineTranslations=undefined;
let read;
export const useRpc=contract=>input=>{assert.equal(contract.name,getRun.name);return read(input);};

test("会话交付卡直接呈现完整 Markdown，点击定位本轮记录，失联或旧轮次不误跳",async t=>{
  const hooks=registerHooks({resolve(specifier,context,next){
    if(specifier==="@getpaseo/plugin/client" || specifier==="@getpaseo/plugin/client/ui")
      return {url:import.meta.url,shortCircuit:true};
    return next(specifier==="react-native"?"react-native-web":specifier,context);
  }});
  const {contributeDeliveryTimeline}=await import("../client/flow-delivery-timeline.tsx").finally(()=>hooks.deregister());
  const {window}=parseHTML("<html><body><main></main></body></html>"),doc=window.document;
  const before=globalThis.window;
  globalThis.window=window;
  const root=createRoot(doc.querySelector("main"));
  t.after(()=>{root.unmount();if(before)globalThis.window=before;else delete globalThis.window;});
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
