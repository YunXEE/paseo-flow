import test from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { setTimeout as wait } from "node:timers/promises";
import { createElement as h } from "react";
import { createRoot } from "react-dom/client";
import { parseHTML } from "linkedom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { flowVersion } from "../shared/flow-replica.ts";
import { hostRpcSources } from "../client/host-rpc.ts";
import { devLatestRpc, devStatusRpc, devUpdateRpc } from "../shared/flow-developer.ts";

const hosts=["a","b"].map(serverId=>({serverId,label:serverId,status:"online"}));
export const useHosts=()=>hosts;
export const SettingsCard=({children})=>h("div",null,children), SettingsSection=SettingsCard;
export const SettingsRow=({label,hint})=>h("div",null,label,hint),SettingsSwitch=SettingsRow;
export const SettingsAction=({onPress,disabled,actionLabel})=>h("button",{disabled,onClick:onPress},actionLabel);

test("the developer action waits for both hosts and reports the installed revisions, not queue receipts", async t=>{
  const hooks=registerHooks({resolve(specifier,context,next){
    if(specifier==="@getpaseo/plugin/client" || specifier==="@getpaseo/plugin/client/ui")
      return {url:import.meta.url,shortCircuit:true};
    return next(specifier==="react-native"?"react-native-web":specifier,context);
  }});
  const { DeveloperSettings }=await import("../client/flow-developer.tsx").finally(()=>hooks.deregister());
  const {window}=parseHTML("<html><body><main></main></body></html>");
  const before=globalThis.window;
  globalThis.window=window;
  const doc=window.document,root=createRoot(doc.querySelector("main")),cache=new QueryClient();
  t.after(()=>{root.unmount();cache.clear();if(before)globalThis.window=before;else delete globalThis.window;});
  const {promise,resolve}=Promise.withResolvers();
  const target={branch:"dev/"+flowVersion,revision:"c".repeat(40)},sent=[];
  let upgraded=false;
  const rpc=host=>async(method,input)=>{
    if(method.name===devStatusRpc.name){
      if(host==="b")await promise;
      return {host,version:flowVersion,revision:upgraded?target.revision:host.repeat(40)};
    }
    if(method.name===devLatestRpc.name)return target;
    assert.equal(method.name,devUpdateRpc.name);
    sent.push([host,input]);
    return "queued";
  };
  t.after(hostRpcSources.register("b",{rpc:rpc("b")}));
  const eventually=async predicate=>{
    for(let n=0;n<100;n++){if(predicate())return;await wait(10);}
    assert.fail(doc.body.textContent);
  };
  root.render(h(QueryClientProvider,{client:cache},h(DeveloperSettings,{
    host:{id:"a",label:"a"},client:{rpc:rpc("a")},theme:{colors:{foregroundMuted:"#888"}},
  })));
  const button=()=>doc.querySelector("button");
  await eventually(()=>doc.body.textContent.includes("aaaaaaaa"));
  assert(button().disabled);
  resolve();
  await eventually(()=>button() && !button().disabled);
  button().click();
  await eventually(()=>sent.length===2 && doc.body.textContent.includes(target.branch));
  assert.deepEqual(sent,[["a",target],["b",target]]);
  assert(!doc.body.textContent.includes("已对齐"));
  upgraded=true;
  await cache.invalidateQueries({queryKey:["flow-dev-status"]});
  await eventually(()=>doc.body.textContent.split("已对齐").length===3);
});
