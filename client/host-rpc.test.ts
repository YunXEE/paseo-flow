import assert from "node:assert/strict";
import test from "node:test";
import type { PluginClientContext } from "@getpaseo/plugin/client";
import { contributeHostRpc,hostRpcSources } from "./host-rpc";
import { remotePendingRpc,remoteResultRpc,remoteWorkerRpc } from "../shared/flow-remote";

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
  const unpeer=hostRpcSources.register(peer,{openPanel(){},openScreen(){},rpc:async (contract)=>{
    assert.equal(contract.name,remoteWorkerRpc.name);
    if (++attempts<=2) throw Error("peer offline");
    return {phase:"running"} as never;
  }});
  const client={
    paseo:{hosts:{list:async()=>{if (++discovery===1) throw Error("cold");return {self:{serverId:origin}};}}},
    openPanel(){},openScreen(){},addKeybinding(){},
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
