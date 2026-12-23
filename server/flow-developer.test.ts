import assert from "node:assert/strict";
import test from "node:test";
import { DevUpdates, latestDev, managedRevision } from "./flow-developer";
import { alignDevHosts } from "../client/flow-dev-update";
import { devLatestRpc, devUpdateRpc, type DevTarget } from "../shared/flow-developer";
import { canSync, flowVersion, payloadForPeer, replicaProtocol, type ReplicaPayload } from "../shared/flow-replica";

const prev="a".repeat(40), sha="b".repeat(40);
const target={branch:"dev/1.7.10",revision:sha};

test("developer update is limited to the managed upstream Git source and newest numbered dev branch",()=>{
  const identity={kind:"git",pluginPath:".",remote:"https://github.com/YunXEE/paseo-flow.git"};
  const status=(patch:Partial<typeof identity>)=>managedRevision([{id:"paseo-flow",status:"running",
    installation:{identity:{...identity,...patch},currentRevision:prev}}]);
  assert.equal(status({}),prev);
  for(const patch of [{kind:"npm"},{kind:"directory"},{remote:"https://github.com/fork/paseo-flow.git"},{pluginPath:"test"}])
    assert.equal(status(patch),undefined);
  assert.deepEqual(latestDev([prev+"\trefs/heads/main",sha+"\trefs/heads/dev/1.7.10",prev+"\trefs/heads/dev/1.7.9",
    prev+"\trefs/heads/dev/2.0.0-fork"].join("\r\n")),target);
  assert.throws(()=>latestDev(prev+"\trefs/heads/main"));
  assert.equal(devUpdateRpc.input.safeParse({...target,revision:"main"}).success,false);
  assert.equal(devUpdateRpc.input.safeParse({...target,url:"other"}).success,false);
});

test("one click pins the same SHA across hosts, skips current copies and reports a rejected host",async()=>{
  const sent:DevTarget[]=[];
  let lookups=0;
  const host=(id:string,revision:string,fail=false)=>({id,revision,rpc:(async(method:{name:string},input:DevTarget)=>{
    if(method.name===devLatestRpc.name){lookups++;return target;}
    assert.equal(method.name,devUpdateRpc.name);
    sent.push(input);
    if(fail)throw Error("offline");
    return "queued";
  }) as never});
  assert.deepEqual(await alignDevHosts([host("laptop",prev),host("mac",prev),host("old",prev,true),host("updated",sha)]),
    {target,failed:["old"]});
  assert.equal(lookups,1);
  assert.deepEqual(sent,[target,target,target]);
});

test("update RPC verifies the target again, queues once and distinguishes failure from installation",async t=>{
  t.mock.timers.enable({apis:["setTimeout"]});
  const installs:string[]=[];
  const updates=new DevUpdates(async()=>prev,async()=>target,async revision=>{installs.push(revision!);throw Error("failed");});
  await assert.rejects(new DevUpdates(async()=>undefined,async()=>target).queue(target));
  await assert.rejects(updates.queue({...target,revision:prev}));
  assert.equal(await updates.queue(target),"queued");
  assert.equal(await updates.queue(target),"queued");
  assert.equal((await updates.status()).updating,sha);
  assert.deepEqual(installs,[]);
  t.mock.timers.tick(1000);await new Promise<void>(resolve=>setImmediate(resolve));
  assert.deepEqual(installs,[sha]);
  assert.deepEqual(await updates.status(),{revision:prev,updating:undefined,failed:sha});
  assert.equal(await new DevUpdates(async()=>sha,async()=>target).queue(target),"current");
});

test("Git compatibility preserves gates and local inputs while translating strict 1.7.1 handoffs",()=>{
  const peer={host:"B",version:"1.7.1",protocol:replicaProtocol};
  const h={agents:{x:1},direct:{x:1},suggestions:[]};
  const payload={version:flowVersion,protocol:replicaProtocol,graphRevision:3,states:{y:{handoff:h,arriving:{x:[null,h]},queuedHandoffs:[h]}},
    head:{graph:{nodes:[{deliverables:[{manualReview:true,criteria:["a"]}]}]}},crossings:[{direct:h.direct}]} as unknown as ReplicaPayload;
  assert(!canSync(peer));
  assert(canSync(peer,true));
  assert(!canSync({...peer,protocol:99},true));
  assert.throws(()=>payloadForPeer(payload,peer,false));
  const wire=payloadForPeer(payload,peer,true);
  assert.equal(wire.version,peer.version);
  assert.deepEqual(wire.head,payload.head);
  assert(!JSON.stringify(wire).includes('"direct"'));
  assert.deepEqual(wire.states.y.handoff?.agents,h.agents);
  assert.deepEqual(payload.states.y.handoff?.direct,h.direct);
  // Earlier releases also reject the graph revision, which they don't know.
  assert(!("graphRevision" in wire));
  const {graphRevision,...earlier}=payload;
  assert.deepEqual(payloadForPeer(payload,{...peer,development:true},true),earlier);
  assert.equal(payloadForPeer(payload,{...peer,version:flowVersion},false),payload);
});
