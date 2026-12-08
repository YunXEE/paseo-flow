import assert from "node:assert/strict";
import test from "node:test";
import type { PluginClientContext } from "@getpaseo/plugin/client";
import { contributeHostRpc,hostRpcSources,servePeerOpenPanel } from "./host-rpc";
import { remotePendingRpc,remoteResultRpc,remoteWorkerRpc } from "../shared/flow-remote";
import { flowChanged } from "../shared/flow";

const flush=()=>new Promise<void>(resolve=>setImmediate(resolve));

test("host registration retries cold startup, resumes the same visit after a peer error, and releases timers",async t=>{
  t.mock.timers.enable({apis:["setTimeout","setInterval"]});
  const warnings=t.mock.method(console,"warn",()=>{});
  const origin="relay-origin", peer="relay-peer";
  const identity={origin,run:"r",node:"n",agent:"a",visit:2};
  const job={...identity,target:{hostId:peer}};
  let discovery=0, attempts=0, reads=0;
  const results:unknown[]=[];
  const acknowledgements:string[]=[];
  const unpeer=hostRpcSources.register(peer,{openScreen(){},rpc:async (contract)=>{
    assert.equal(contract.name,remoteWorkerRpc.name);
    if (++attempts<=2) throw Error("peer offline");
    return {phase:"running"} as never;
  }});
  const client={
    paseo:{hosts:{list:async()=>{if (++discovery===1) throw Error("cold");return {self:{serverId:origin}};}}},
    openPanel(){assert.fail("this installation never calls the retired openPanel");},openScreen(){},workspaceLayout(){},
    async rpc(contract:{name:string},input:unknown) {
      if (contract.name===remotePendingRpc.name) {reads++;return {jobs:results.length?[]:[job],archives:[]};}
      assert.equal(contract.name,remoteResultRpc.name);results.push(input);return true;
    },
  } as unknown as PluginClientContext;
  const stop=contributeHostRpc(client,host=>acknowledgements.push(host));
  t.after(()=>{stop();unpeer();});
  await flush();assert.equal(hostRpcSources.get(origin),undefined);
  t.mock.timers.tick(3000);await flush();
  assert.deepEqual(acknowledgements,[origin]);assert.equal(hostRpcSources.getCommands(origin)?.taskPanelParams,true);
  assert.equal(typeof hostRpcSources.getCommands(origin)?.openPanel,"function"); // Flow 1.5.0 to 1.5.2 peers still call it.
  t.mock.timers.tick(3000);await flush();
  assert.equal(warnings.mock.callCount(),2); // One discovery error and one peer outage.
  t.mock.timers.tick(3000);await flush();
  assert.equal(attempts,3);
  assert.deepEqual(results,[{identity,hostId:peer,result:{phase:"running"}}]);
  stop();const before=reads;t.mock.timers.tick(30000);await flush();
  assert.equal(reads,before);assert.equal(hostRpcSources.get(origin),undefined);
});

test("unloading before identity resolves never registers a stale installation",async()=>{
  let finish!:(reply:unknown)=>void;
  const client={paseo:{hosts:{list:()=>new Promise(resolve=>{finish=resolve;})}}} as unknown as PluginClientContext;
  const stop=contributeHostRpc(client,()=>assert.fail("stale host"));
  stop();finish({self:{serverId:"unloaded"}});await flush();
  assert.equal(hostRpcSources.get("unloaded"),undefined);
});

test("a live idle relay sleeps, origin writes wake it, and a disconnected feed resumes polling",async t=>{
  t.mock.timers.enable({apis:["setTimeout","setInterval"]});
  t.mock.method(console,"warn",()=>{});
  let reads=0,releases=0,subscriptions=0;
  let emit!:(event:{run?:string;worker?:boolean})=>void,close!:()=>void;
  const client={
    paseo:{hosts:{list:async()=>({self:{serverId:"idle-origin"}})}},openScreen(){},workspaceLayout(){},
    subscribe(contract:{name:string},_input:unknown,callback:typeof emit,options:{onClosed:(result:object)=>void}) {
      assert.equal(contract.name,flowChanged.name);subscriptions++;
      emit=callback;close=()=>options.onClosed({error:Error("link lost")});
      return {ready:Promise.resolve(),release:async()=>{releases++;}};
    },
    async rpc(contract:{name:string}) { assert.equal(contract.name,remotePendingRpc.name);reads++;return {jobs:[],archives:[]}; },
  } as unknown as PluginClientContext;
  const stop=contributeHostRpc(client);
  await flush();emit({});t.mock.timers.tick(100);await flush();
  const baseline=reads;t.mock.timers.tick(30000);await flush();
  assert.equal(reads,baseline);
  emit({run:"worker",worker:true});t.mock.timers.tick(100);await flush();assert.equal(reads,baseline);
  emit({run:"origin"});t.mock.timers.tick(100);await flush();assert.equal(reads,baseline+1);
  close();await flush();const offline=reads;t.mock.timers.tick(3000);await flush();
  assert.ok(reads>offline);assert.equal(subscriptions,2);
  emit({});t.mock.timers.tick(100);await flush();const restored=reads;
  t.mock.timers.tick(30000);await flush();assert.equal(reads,restored);
  stop();assert.equal(releases,1);assert.equal(hostRpcSources.get("idle-origin"),undefined);
});

test("Flow 1.5.0 to 1.5.2 peers open panels here through the layout API",()=>{
  const calls:unknown[]=[];let visible=false;
  const layout={
    open:(target:unknown,options:unknown)=>{calls.push(["open",target,options]);return {tabId:"t",paneId:"dock"};},
    get:()=>({panes:[],tabs:[],focusedPaneId:null,focusedTabId:null,explorer:{visible}}),
    explorer:{show(){calls.push(["show"]);visible=true;},hide(){},toggle(){}},
  };
  const open=servePeerOpenPanel({workspaceLayout:id=>{calls.push(["layout",id]);return layout as never;}});
  open("flow-task",{workspaceId:"w",location:"explorer"});
  open("agent-changes",{workspaceId:"w",agentId:"a"});
  assert.deepEqual(calls,[
    ["layout","w"],["open",{panelId:"flow-task"},{placement:{type:"explorer"}}],["show"],
    ["layout","w"],["open",{panelId:"agent-changes",params:{agentId:"a"}},undefined],
  ]);
});
