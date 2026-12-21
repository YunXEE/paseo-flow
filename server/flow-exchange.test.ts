import assert from "node:assert/strict";
import { createHash,randomUUID } from "node:crypto";
import { mkdtemp, mkdir,readFile,rm,stat,writeFile,chmod } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test,{type TestContext} from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import type { AgentToolContext, PluginServerContext } from "@getpaseo/plugin/server";
import type { PluginClientContext } from "@getpaseo/plugin/client";
import { HostRpcSources } from "../client/host-rpc";
import { relayDeliveries } from "../client/flow-exchange-relay";
import { type Drawing, type Replica, type Run, type WorkNode } from "../shared/flow";
import { exchangeServe, exchangeRequests, envelopeSchema, type Envelope, type Material } from "../shared/flow-exchange";
import { peerInfoRpc } from "../shared/flow-replica";
import { append,enter,finish,makeRun,recordBlock } from "./flow-engine";
import { ExchangeChannel } from "./flow-exchange-channel";
import { FlowExchange } from "./flow-exchange";
import { registerExchange } from "./flow-exchange-rpc";
import { flowAgentTools } from "./flow-agent-tools";
import { delivered,transferBytes,selectFile } from "./flow-materials";
import { FlowRuntime } from "./flow-runtime";
import { FlowStore } from "./flow-store";
import type { PaseoApi } from "./paseo-types";

function work(id:string,next:string[]=[]):WorkNode {
  return {kind:"agent",id,name:"节点 "+id,x:0,y:0,workspaceId:"ws",prompt:"内部任务",join:"any",next,skill:"",
    deliverables:[{id:"report",name:"报告",des:"说明",criteria:["给出事实"],manualReview:false,check:{type:"file"}}]};
}
function drawing(...nodes:WorkNode[]):Drawing {
  return {id:"template",name:"项目",revision:1,entry:nodes[0].id,nodes};
}
async function machine(t:TestContext,host:string) {
  const dir=await mkdtemp(join(tmpdir(),"flow-exchange-")),path=join(dir,"state.json");
  const api={hosts:{list:async()=>({self:{serverId:host}})},workspaces:{ref:()=>({directory:dir,refresh:async()=>({directory:dir})})},
    agents:{ref:(id:string)=>({refresh:async()=>({agent:{id,labels:{}}})})}} as unknown as PaseoApi;
  const runtime=new FlowRuntime(new FlowStore(path),0);
  runtime.attach(api);
  const add=(run:Run)=>{runtime.store.change(db=>db.runs.push(run));return run;};
  const session=add(makeRun(drawing(work("caller")),"session"));
  const run=()=>runtime.store.run(session.id);
  const agent=run().states.caller.agentId!;
  const exchange=runtime.exchange;
  type Definition={name:string;input:{parse:(i:unknown)=>unknown};output?:{parse:(o:unknown)=>unknown}};
  type Handler=(input:unknown,context:unknown)=>Promise<unknown>;
  const handlers=new Map<string,Handler>();
  const stop=registerExchange({handle:(contract:Definition,fn:Handler)=>handlers.set(contract.name,fn)} as unknown as PluginServerContext,()=>runtime,runtime);
  const served:Envelope[]=[];
  const transport={block:false,spoof:false};
  const rpc=(async(contract:Definition,input:unknown)=>{
    if (transport.block) throw Error("offline");
    if (contract.name===peerInfoRpc.name) return {...await runtime.peerInfo(),...(transport.spoof && {host:"rogue"})};
    if (contract.name===exchangeServe.name) served.push(envelopeSchema.parse(input));
    const fn=handlers.get(contract.name)!;
    const reply=await fn(contract.input.parse(structuredClone(input)),{paseo:api});
    return contract.output!.parse(structuredClone(reply));
  }) as PluginClientContext["rpc"];
  const subscribe=((contract:Definition,input:unknown,push:(event:unknown)=>void)=>{
    const controller=new AbortController();
    void handlers.get(contract.name)!(input,{paseo:api,push:async(event:unknown)=>push(event),signal:controller.signal});
    return {ready:Promise.resolve(),release:async()=>controller.abort()};
  }) as unknown as PluginClientContext["subscribe"];
  t.after(async()=>{stop();runtime.dispose();await rm(dir,{recursive:true,force:true});});
  async function snapshot(r:Run,node:string,body:string,summary="本轮已交付") {
    const sha=createHash("sha256").update(body).digest("hex"),s=r.states[node];
    const folder=runtime.store.evidenceDirectory;
    await mkdir(folder,{recursive:true});await writeFile(join(folder,sha),body);
    s.receipts.push({visit:s.visit,itemId:"report",value:"report.json",sha256:sha,bytes:Buffer.byteLength(body),
      source:{kind:"snapshot",sha},evidence:["事实见来源"]});
    s.rounds??=[];s.rounds.push({workspace:"ws",visit:s.visit,round:s.visit+2});
    finish(r,node,s.visit,summary);
    return sha;
  }
  async function independent(text:string,second?:string) {
    const r=makeRun(drawing(work("author",["next"]),work("next")),"report");
    const sha=await snapshot(r,"author",text);
    if (second!==undefined) {
      enter(r,"author",null);
      await snapshot(r,"author",second,"第二轮");
    }
    append(r,"user","用户","私密发言");
    r.states.next.pendingSubmission={id:"draft",summary:"私密草稿",visit:1};
    r.states.next.returned=[{candidate:{visit:1,summary:"私密旧稿"},note:"机密原因"}];
    r.states.next.artifacts=[{path:"hidden.txt",name:"hidden.txt",sha,mime:"text/plain",bytes:Buffer.byteLength(text),visit:1}];
    recordBlock(r,r.graph.nodes[1],"未提交");
    add(r);
    return {r,sha};
  }
  return {runtime,host,path,api,rpc,subscribe,exchange,served,transport,agent,run,independent,add,snapshot};
}

type Machine=Awaited<ReturnType<typeof machine>>;
async function waitFor(fn:()=>boolean|Promise<boolean>) {
  const end=Date.now()+2000;
  while(!await fn()) {if(Date.now()>end) assert.fail("relay did not settle");await delay(5);}
}
async function connect(t:TestContext,...machines:Machine[]) {
  const sources=new HostRpcSources();
  for(const m of machines) sources.register(m.host,{rpc:m.rpc,openScreen(){},exchange:true});
  const stops=machines.map(m=>relayDeliveries(m.host,m.rpc,sources,m.subscribe));
  const disconnect=()=>stops.forEach(stop=>stop());
  t.after(disconnect);
  await waitFor(()=>machines.every(m=>machines.every(other=>other===m||m.exchange.channel.connected(other.host))));
  return disconnect;
}

test("通过同一 Paseo 客户端显式共享独立运行，中文原件、同名不同轮、子会话并发读取、撤销与拒绝旧授权",async t=>{
  const mac=await machine(t,"Mac"),pc=await machine(t,"Laptop"),other=await machine(t,"Other");
  const original=JSON.stringify({title:"多主机核对",details:[{text:"中文原件"}],notes:"材".repeat(160000)},null,2);
  const {r,sha}=await mac.independent(original,'{"title":"修订稿"}');
  await connect(t,mac,pc,other);
  const query={host:mac.host,run:r.id};
  await assert.rejects(pc.exchange.history(pc.run(),query),/权限/);
  await mac.exchange.share(r.id,pc.host,true);
  await waitFor(async()=>(await pc.exchange.catalog()).incoming.length===1);
  const packet=await mac.exchange.publish(pc.host);
  assert.equal(packet.grants.length,1);
  const token=packet.grants[0].token;
  assert(!JSON.stringify(await pc.exchange.catalog()).includes(token));
  await assert.rejects(other.exchange.history(other.run(),query),/权限/);
  const history=await pc.exchange.history(pc.run(),query);
  assert.deepEqual(history.records.map(item=>item.visit),[1,2]);
  assert.deepEqual(history.records.map(item=>item.round),[3,4]);
  assert(!JSON.stringify(history).match(/私密|机密|内部任务|中文原件|hidden\.txt/));
  assert(!JSON.stringify(history).includes(token));
  assert.equal(mac.served.filter(e=>e.op.type==="chunk").length,0);
  const [first,second]=history.records.map(r=>r.items[0].file!);
  assert.notEqual(first.fileRef,second.fileRef);assert.equal(first.sha256,sha);
  const search=await pc.exchange.search(pc.run(),"caller",{...query,keyword:"中文原件"});
  assert.equal(search.matches[0].host,mac.host);assert.equal(search.matches[0].line,5);
  assert.match(search.matches[0].snippet,/中文原件/);assert.equal(search.matches[0].fileRef,first.fileRef);
  assert.equal(mac.served.filter(e=>e.op.type==="chunk").length,0);
  const fileTool=flowAgentTools(()=>pc.runtime).readonly.find(t=>t.name==="flow_read_file")!;
  for(const id of ["child1","child2"])pc.runtime.noteChild(id,pc.agent,"ws");
  const before=pc.runtime.store.current;
  const paths=await Promise.all(["child1","child2",pc.agent].map(async id=>{
    const result=await fileTool.execute({fileRef:first.fileRef,jsonField:"details.0.text"},
      {paseo:pc.api,agent:{id,workspaceId:"ws",parentAgentId:id===pc.agent?null:pc.agent},signal:new AbortController().signal} as AgentToolContext);
    const file=JSON.parse(result.text!);
    assert.equal(file.value,"中文原件");assert.equal(file.visit,1);assert.equal(file.round,3);
    return file.path;
  }));
  assert.equal(pc.runtime.store.current,before);
  assert.equal(new Set(paths).size,1);
  assert.equal(mac.served.filter(e=>e.op.type==="chunk").length,Math.ceil(first.bytes/transferBytes));
  assert.equal(await readFile(paths[0],"utf8"),original);
  if(process.platform!=="win32")assert.equal((await stat(paths[0])).mode&0o222,0);
  const read=(fileRef:string)=>pc.exchange.read(pc.run(),"caller",pc.agent,{fileRef,startLine:1,endLine:1});
  assert.equal((await read(second.fileRef)).text,'{"title":"修订稿"}');
  assert.equal((await read(first.fileRef)).text,"{");
  await assert.rejects(pc.exchange.read(pc.run(),"caller",pc.agent,{fileRef:first.fileRef,jsonField:"__proto__"}),/不存在/);
  await assert.rejects(other.exchange.read(other.run(),"caller",other.agent,{fileRef:first.fileRef}),/权限/);
  const request=mac.served.find(e=>e.op.type==="chunk")!;
  for(const invalid of [{from:other.host},{run:mac.run().id},{token:randomUUID()},{to:pc.host}]) {
    assert.deepEqual((await mac.exchange.serve({...request,...invalid})).result,{type:"error",reason:"denied"});
  }
  await mac.exchange.share(r.id,pc.host,false);
  await waitFor(async()=>!(await pc.exchange.catalog()).incoming.length);
  assert.equal(await pc.exchange.receive(packet),false);
  assert.deepEqual((await mac.exchange.serve(request)).result,{type:"error",reason:"denied"});
  await assert.rejects(read(first.fileRef),/权限/);
  // A previously authorized user can keep exported bytes. Flow issues no new path after revocation.
  assert.equal(await readFile(paths[0],"utf8"),original);
});

test("同一次多主机运行在两端按实际直连输入双向取原件，其他本机运行不能借用授权",async t=>{
  const mac=await machine(t,"Mac"),pc=await machine(t,"Laptop");
  const graph=drawing(work("A",["B"]),{...work("B",["C"]),remote:{hostId:pc.host,mode:"existing"}},work("C"));
  const replica:Replica={home:mac.host,self:mac.host,hosts:[mac.host,pc.host],owners:{A:mac.host,B:pc.host,C:mac.host},
    crossings:[],peers:{},graphRevision:0,applied:[]};
  const origin=makeRun(graph,"replica",replica);
  await mac.snapshot(origin,"A","第一台的输入\n甲");
  const {createReplica,receiveReplica,replicaUpdate}=await import("./flow-replica");
  const outgoing=replicaUpdate(origin,pc.host)!.payload;
  const copy=createReplica(outgoing,pc.host);
  receiveReplica(copy,outgoing);
  assert.equal(copy.states.B.visit,1);
  assert(copy.replica?.peers.Mac.syncedAt);
  const b=copy.states.B.agentId!;
  pc.add(copy);mac.add(origin);
  await connect(t,mac,pc);
  await assert.rejects(mac.exchange.share(origin.id,pc.host,true),/独立/);
  const list=await pc.exchange.inputs(copy,"B",b,1);
  const input=list.inputs[0];
  assert.equal(input.host,mac.host);assert.equal(input.node,"A");assert.equal(input.round,3);assert(input.fileRef);
  assert.equal((await pc.exchange.read(copy,"B",b,{fileRef:input.fileRef,startLine:2})).text,"甲");
  await assert.rejects(pc.exchange.read(pc.run(),"caller",pc.agent,{fileRef:input.fileRef}),/权限/);
  const matches=await pc.exchange.search(copy,"B",{keyword:"第一台"});
  assert.equal(matches.matches[0].node,"A");assert.equal(matches.matches[0].line,1);
  const next=structuredClone(copy);
  await pc.snapshot(next,"B","第二台的输入\n乙");
  pc.runtime.store.change(db=>db.runs[1]=next);
  const reply=replicaUpdate(next,mac.host)!.payload;
  mac.runtime.store.update(origin.id,r=>receiveReplica(r,reply));
  const updated=mac.runtime.store.run(origin.id);
  const c=updated.states.C.agentId!;
  const reverse=await mac.exchange.inputs(updated,"C",c,1);
  assert.deepEqual(reverse.inputs.map(item=>item.node),["B"]);
  assert.equal(reverse.inputs[0].host,pc.host);
  assert.equal((await mac.exchange.read(updated,"C",c,{fileRef:reverse.inputs[0].fileRef!,startLine:2})).text,"乙");
  assert.equal((await mac.exchange.search(updated,"C",{keyword:"第一台"})).matches.length,0);
  assert.equal((await mac.exchange.search(updated,"C",{keyword:"第一台",scope:"history"})).matches.length,1);
  const history=await mac.exchange.history(updated,{});
  assert.deepEqual(history.records.map(item=>item.host).sort(),[pc.host,mac.host]);
  assert.equal((await pc.exchange.catalog()).incoming.length,0);
});

function relayManually(channel:ExchangeChannel,source:FlowExchange,host:string,intercept:(packet:Envelope)=>"drop"|"corrupt"|void=()=>{}) {
  const working=new Set<string>();
  async function move() {
    for (const message of channel.list([host])) {
      if (working.has(message.id)) continue;
      working.add(message.id);
      const action=intercept(message);
      if (action==="drop") continue;
      const reply=await source.serve(message);
      if (action==="corrupt" && reply.result.type==="chunk") {
        const bytes=Buffer.from(reply.result.chunk,"base64");
        bytes[0]^=1;
        reply.result.chunk=bytes.toString("base64");
      }
      assert.equal(channel.answer({...reply,from:"spoof"}),false);
      channel.answer(reply);
    }
  }
  return channel.subscribe(()=>void move());
}

test("断线续传从核实的偏移恢复，重启后标注离线副本，未取齐材料与缺失主机分开报告",async t=>{
  const mac=await machine(t,"Mac"),pc=await machine(t,"Laptop");
  const body="续传".repeat(82000);
  const {r}=await mac.independent(body,"尚未读取");
  await mac.exchange.receive(await pc.exchange.publish(mac.host));
  await mac.exchange.share(r.id,pc.host,true);
  const packet=await mac.exchange.publish(pc.host);
  const x=new FlowExchange(pc.runtime,120);
  t.after(()=>x.dispose());
  await x.receive(packet);
  const offsets:number[]=[];
  const stop=relayManually(x.channel,mac.exchange,mac.host,req=>{
    if(req.op.type==="chunk"){
      offsets.push(req.op.offset);
      if(req.op.offset===transferBytes)return "drop";
    }
  });
  const query={host:mac.host,run:r.id};
  const files=(await x.history(pc.run(),query)).records.map(entry=>entry.items[0].file!);
  await assert.rejects(x.read(pc.run(),"caller",pc.agent,{fileRef:files[0].fileRef}),/暂不可用/);
  assert.deepEqual(offsets,[0,transferBytes]);assert.equal(x.access.downloads.length,1);
  stop();x.dispose();
  const reopened=new FlowRuntime(new FlowStore(pc.path),0);
  reopened.attach(pc.api);
  t.after(()=>reopened.dispose());
  const y=reopened.exchange;
  assert.equal(y.access.downloads.length,1);
  const resumed:number[]=[];
  const release=relayManually(y.channel,mac.exchange,mac.host,req=>{if(req.op.type==="chunk")resumed.push(req.op.offset);});
  await y.receive(packet);
  await waitFor(()=>!y.access.downloads.length);
  release();reopened.dispose();
  assert.deepEqual(resumed,[transferBytes,2*transferBytes]);
  const offline=new FlowRuntime(new FlowStore(pc.path),0);offline.attach(pc.api);
  t.after(()=>offline.dispose());
  const z=offline.exchange,run=offline.store.run(pc.run().id);
  const cached=await z.read(run,"caller",pc.agent,{fileRef:files[0].fileRef});
  assert(cached.cached && cached.offline);assert.equal(cached.visit,1);
  assert.equal(await readFile(cached.path,"utf8"),body);
  await assert.rejects(z.read(run,"caller",pc.agent,{fileRef:files[1].fileRef}),/暂不可用/);
  const partial=await z.search(run,"caller",{...query,keyword:"续传"});
  assert.deepEqual(partial.missingHosts,["Mac"]);assert(partial.matches.length && partial.truncated);
  const absent=await z.search(run,"caller",{...query,keyword:"尚未读取"});
  assert.deepEqual(absent.missingHosts,["Mac"]);assert.equal(absent.unavailable[0].visit,2);
  assert.deepEqual((await z.history(run,query)).cachedHosts,["Mac"]);
  await chmod(cached.path,0o600);await writeFile(cached.path,"x".repeat(cached.bytes));
  await assert.rejects(z.read(run,"caller",pc.agent,{fileRef:files[0].fileRef}),/SHA-256/);
});

test("分块内容与摘要不符时没有可读缓存，重试从头核验，空文件和 LFS 指针区分",async t=>{
  const mac=await machine(t,"Mac"),pc=await machine(t,"Laptop");
  const {r}=await mac.independent('{"a/b":[2]}',"");
  await mac.exchange.receive(await pc.exchange.publish(mac.host));
  await mac.exchange.share(r.id,pc.host,true);
  await pc.exchange.receive(await mac.exchange.publish(pc.host));
  let corrupt=true;
  const stop=relayManually(pc.exchange.channel,mac.exchange,mac.host,req=>req.op.type==="chunk"&&corrupt?"corrupt":undefined);
  t.after(stop);
  const [first,second]=(await pc.exchange.history(pc.run(),{host:mac.host,run:r.id})).records.map(m=>m.items[0].file!);
  const read=()=>pc.exchange.read(pc.run(),"caller",pc.agent,{fileRef:first.fileRef,jsonField:"/a~1b/0"});
  await assert.rejects(read(),/SHA-256/);
  assert.equal(pc.exchange.access.downloads.length,0);
  await assert.rejects(pc.exchange.transfer.cached(pc.exchange.access.grants(pc.host)[0],first),/暂不可用/);
  corrupt=false;assert.equal((await read()).value,2);
  const empty=await pc.exchange.read(pc.run(),"caller",pc.agent,{fileRef:second.fileRef});
  assert.equal(empty.bytes,0);
  assert.equal(await readFile(empty.path,"utf8"),"");
  const pointer=structuredClone(r);
  pointer.states.author.receipts[0].source={kind:"lfs",oid:"0".repeat(64),size:4200,path:"file"};
  const lfs=delivered(pointer,mac.host)[0].items[0];
  assert.equal(lfs.file,undefined);assert.match(lfs.unavailable!,/LFS/);
});

test("旧轮次引用旧交付定义，应用新要求、修改同名文件和未完成候选不污染已共享版本",async t=>{
  const mac=await machine(t,"Mac");
  const {r}=await mac.independent("旧轮次","新轮次");
  const n=r.graph.nodes[0] as WorkNode,s=r.states.author;
  const before=structuredClone(n.deliverables!);
  n.deliverables![0].name="新版本";
  s.revisions=[{version:1,visit:2,before,after:n.deliverables!,reason:"更新"}];
  s.requirementsVersion=2;
  const list=delivered(r,mac.host);
  assert.deepEqual(list.map(m=>[m.requirementsVersion,m.items[0].name]),[[1,"报告"],[2,"新版本"]]);
  assert(!list.some(r=>r.node==="next"));
  assert.deepEqual(delivered(r,mac.host,{itemId:"report",round:4}).map(r=>r.visit),[2]);
  const ref=list[0].items[0].file!.fileRef;
  const result=await mac.exchange.read(r,"author",s.agentId!,{fileRef:ref,startLine:1});
  assert.equal(result.text,"旧轮次");
  await assert.rejects(selectFile(result,{startLine:1,jsonField:"a"}),/请选择/);
  await assert.rejects(selectFile(result,{startLine:3,endLine:1}),/结束行/);
});

test("共享预览沿用已有附件格式。CSV 即使被标为文本也不取回，图片经校验读取，撤销后拒绝缓存",async t=>{
  const origin=await machine(t,"origin"),viewer=await machine(t,"viewer");
  const r=makeRun(drawing(work("author",["next"]),work("next")),"example");
  const content="a,b\n1,2\n";
  const sha=await origin.snapshot(r,"author",content);
  const state=r.states.author,bytes=Buffer.byteLength(content);
  state.receipts[0].value="table.csv";
  state.artifacts.push({path:"table.csv",name:"table.csv",visit:1,mime:"text/plain",sha,bytes});
  const png=Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=","base64");
  const image=createHash("sha256").update(png).digest("hex");
  await writeFile(join(origin.runtime.store.evidenceDirectory,image),png);
  state.artifacts.push({path:"image.png",name:"image.png",visit:1,mime:"image/png",sha:image,bytes:png.length});
  origin.add(r);
  await connect(t,origin,viewer);
  await origin.exchange.share(r.id,viewer.host,true);
  await waitFor(async()=>(await viewer.exchange.catalog()).incoming.length===1);
  const record=(await viewer.exchange.browse(origin.host,r.id)).records[0];
  const csvRef=record.items[0].file!.fileRef, pngRef=record.attachments[0].fileRef;
  await assert.rejects(viewer.exchange.preview(csvRef,0),/没有内置预览/);
  assert.equal(origin.served.filter(e=>e.op.type==="chunk").length,0);
  const part=await viewer.exchange.preview(pngRef,0);
  assert.deepEqual(Buffer.from(part.chunk,"base64"),png);
  assert.equal(part.total,png.length);
  await origin.exchange.share(r.id,viewer.host,false);
  await waitFor(async()=>(await viewer.exchange.catalog()).incoming.length===0);
  await assert.rejects(viewer.exchange.preview(pngRef,0),/权限/);
});
