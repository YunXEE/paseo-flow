import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test from "node:test";
import { setTimeout as wait } from "node:timers/promises";
import { createElement as h } from "react";
import { createRoot } from "react-dom/client";
import { parseHTML } from "linkedom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { sharedDeliveries, shareDelivery, browseDeliveries, deliveryPreview } from "../shared/flow-exchange.ts";
import { hostRpcSources } from "../client/host-rpc.ts";

export const TextInput=({accessibilityLabel,ref,value,onChangeText})=>
  h("input",{ref,value,"aria-label":accessibilityLabel,onInput:e=>onChangeText(e.target.value),onChange:()=>{}});
export const Icon=()=>null, Modal=undefined, HtmlFrame=Icon, useToast=()=>({}), openExternalUrl=()=>{};
export const Markdown=({children})=>h("article",null,children,h("a",{href:"#report"}));
export const useTranslation=undefined, defineTranslations=undefined;
export const useRpc=()=>()=>assert.fail("unexpected local RPC");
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


const target={viewer:"viewer",host:"origin",run:"r",name:"样例运行"};
const c={surface0:"#fff",surface1:"#fafafa",surface2:"#eee",border:"#ddd",foreground:"#222",foregroundMuted:"#777",accent:"#20744a"};
async function setup(t,component,originRpc,viewerRpc){
  const ui=await mount(t,"../client/flow-shared.tsx");
  const {doc,window,root}=ui;
  const sources=[["origin","Mac",originRpc],["viewer","Laptop",viewerRpc]].map(([id,label,rpc])=>{
    const owner={exchange:true,rpc};t.after(hostRpcSources.register(id,owner));return {id,label,owner};
  });
  const cache=new QueryClient();t.after(()=>cache.clear());
  root.render(h(QueryClientProvider,{client:cache},h(ui[component],{target,c,sources,close:()=>{}})));
  const field=name=>doc.querySelector('[aria-label="'+name+'"]');
  async function until(check){
    for(let n=0;n<150;n++){if(check())return;await wait(10);}
    assert.fail(doc.body.textContent);
  }
  async function click(name){
    await until(()=>field(name)&&field(name).getAttribute("aria-disabled")!=="true");
    // The button takes presses only after an effect that runs once it is drawn as enabled.
    for(let n=0;n<3;n++)await new Promise(r=>setImmediate(r));
    field(name).dispatchEvent(Object.assign(new window.Event("click",{bubbles:true}),{altKey:false}));
    await wait(20);
  }
  return {doc,window,field,until,click};
}
test("只给指定主机授权，取消撤销不发送命令，确认后撤销",async t=>{
  let outgoing=[];const requests=[];
  const {click,until,doc}=await setup(t,"ShareDialog",async(contract,input)=>{
    if(contract.name===sharedDeliveries.name)return {outgoing,incoming:[]};
    assert.equal(contract.name,shareDelivery.name);requests.push(input);
    outgoing=input.enabled?[{run:input.run,to:input.to}]:[];
    return true;
  },assert.fail);
  await click("只读共享给此主机");
  await until(()=>doc.body.textContent.includes("已共享"));
  await click("撤销共享");await click("取消");assert.equal(requests.length,1);
  await click("撤销共享");await until(()=>doc.body.textContent.includes("已经取走的副本"));
  await click("撤销共享");await until(()=>doc.body.textContent.includes("尚未共享"));
  assert.deepEqual(requests,[true,false].map(enabled=>({run:"r",to:"viewer",enabled})));
});
test("共享记录里 CSV 只显示文件名，已有文本附件按需内联打开，搜索按轮次定位",async t=>{
  const queries=[],reads=[];
  const body="收到的文本",bytes=Buffer.byteLength(body);
  const file=(name,ref,mime)=>({name,fileRef:ref,mime,sha256:ref,bytes});
  const record={name:"交付人",node:"n",visit:1,round:3,requirementsVersion:1,at:new Date().toISOString(),
    summary:"第一版",items:[{itemId:"table",name:"表格",receipt:{value:"data.csv"},file:file("data.csv","csv","text/plain")}],
    attachments:[file("note.txt","txt","text/plain")],commits:[]};
  const {doc,field,click,until,window}=await setup(t,"DeliveryBrowser",assert.fail,async(contract,input)=>{
    if(contract.name===deliveryPreview.name){
      reads.push(input);return {total:bytes,next:bytes,chunk:Buffer.from(body).toString("base64")};
    }
    assert.equal(contract.name,browseDeliveries.name);queries.push(input);
    return {records:[record,{...record,visit:2,round:4,summary:"第二版",items:[],attachments:[]}],
      matches:input.keyword?[{node:"n",visit:2,field:"file",line:4,snippet:"匹配的句子"}]:[],unavailable:[]};
  });
  await until(()=>field("预览 note.txt"));assert.match(doc.body.textContent,/data.csv/);
  assert.equal(field("预览 data.csv"),null);assert.equal(reads.length,0);
  await click("预览 note.txt");await until(()=>doc.body.textContent.includes(body));
  assert.deepEqual(reads,[{fileRef:"txt",offset:0}]);
  await click("预览 note.txt");await until(()=>!doc.body.textContent.includes(body));
  const input=field("搜索交付物");input.value="句子";input.dispatchEvent(new window.Event("input",{bubbles:true}));
  await wait(5);await click("搜索");await until(()=>doc.body.textContent.includes("匹配的句子"));
  assert.equal(queries.at(-1).keyword,"句子");assert.doesNotMatch(doc.body.textContent,/第一版/);
  assert.match(doc.body.textContent,/第二版/);
});
