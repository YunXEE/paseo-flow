import assert from "node:assert/strict";
import test from "node:test";
import type { PluginClientContext } from "@getpaseo/plugin/client";
import { adoptHostRpcSources,contributeHostRpc,HostRpcSources,hostRpcSources,relayReplicas,servePeerOpenPanel } from "./host-rpc";
import { remotePendingRpc,remoteResultRpc,remoteWorkerRpc } from "../shared/flow-remote";
import { flowChanged } from "../shared/flow";
import { flowVersion,peerInfoRpc,replicaProtocol,replicaAckRpc,replicaPullRpc,replicaPushRpc } from "../shared/flow-replica";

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
      if (contract.name===replicaPullRpc.name) return []; // No replicated runs on this host.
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

test("a client carries each host's replica copy to the peer it names and acknowledges only what the peer took",async t=>{
  t.mock.timers.enable({apis:["setTimeout","setInterval"]});
  t.mock.method(console,"warn",()=>{});
  const sources=new HostRpcSources();
  const payload={run:"r",protocol:replicaProtocol,version:flowVersion} as never;
  let offline=true, owed=true;
  const pulls:unknown[]=[], pushes:string[]=[], acks:unknown[]=[];
  const home=async (contract:{name:string},input:unknown)=>{
    if (contract.name===replicaPullRpc.name) {pulls.push(input);return owed?[{run:"r",peer:"b",payload,hash:"h1",journal:3,more:false}]:[];}
    assert.equal(contract.name,replicaAckRpc.name);acks.push(input);owed=false;return true;
  };
  let emit!:(originChanged:boolean)=>void;
  const feed={live:true,observe(listener:(originChanged:boolean)=>void){emit=listener;return ()=>{};}};
  sources.register("a",{openScreen(){},rpc:home as never});
  const stop=relayReplicas("a",home as never,feed as never,sources);
  t.after(stop);
  await flush();
  assert.deepEqual(pulls,[]); // Nobody else is connected yet.
  sources.register("b",{openScreen(){},rpc:(async (contract:{name:string})=>{
    if(contract.name===peerInfoRpc.name)return {host:"b",version:flowVersion,protocol:replicaProtocol};
    assert.equal(contract.name,replicaPushRpc.name);pushes.push("b");
    if (offline) throw Error("peer restarting");
    return true;
  }) as never});
  await flush();await flush();
  assert.deepEqual([pulls,pushes,acks],[[{peers:["b"]}],["b"],[]]);
  offline=false;t.mock.timers.tick(3000);await flush();await flush();await flush();
  assert.deepEqual(acks,[{run:"r",peer:"b",hash:"h1",journal:3}]);
  const settled=pulls.length;t.mock.timers.tick(9000);await flush();
  assert.equal(pulls.length,settled); // Nothing owed and the live feed is quiet: no polling.
  emit(true);await flush();
  assert.equal(pulls.length,settled+1); // A write on this host wakes the relay.
});

test("a registry an older Flow made keeps its hosts and gains the methods this version calls",()=>{
  // Flow 1.5.8 registry: the same fields, without list().
  class Older {
    private hosts=new Map<string,unknown>(); private listeners=new Set<(host:string)=>void>();
    get(host:string) { return (this.hosts.get(host) as {rpc?:unknown}|undefined)?.rpc; }
    register(host:string,commands:unknown) { this.hosts.set(host,commands); for (const l of this.listeners) l(host); return ()=>{this.hosts.delete(host);}; }
  }
  const older=new Older();
  older.register("laptop",{rpc:"laptop-rpc"});
  const adopted=adoptHostRpcSources(older as never);
  assert.ok(adopted===(older as unknown));
  assert.deepEqual(adopted.list(),["laptop"]);
  const seen:string[]=[];adopted.subscribe(host=>seen.push(host));
  adopted.register("macbook",{openScreen(){},rpc:(async()=>true) as never});
  assert.deepEqual([adopted.list(),seen],[["laptop","macbook"],["macbook"]]);
  const current=new HostRpcSources();
  assert.ok(adoptHostRpcSources(current)===current);
});
