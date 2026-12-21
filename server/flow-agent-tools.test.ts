import assert from "node:assert/strict";
import test,{type TestContext} from "node:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AgentToolContext, AgentToolDefinition, PluginServerContext } from "@getpaseo/plugin/server";
import { publicRun, type WorkNode } from "../shared/flow";
import { flowAgentTools, registerAgentTools } from "./flow-agent-tools";
import { append, makeRun } from "./flow-engine";
import { appendDecisions } from "./flow-collaboration";
import { FlowRuntime } from "./flow-runtime";
import { FlowStore } from "./flow-store";
import type { PaseoApi } from "./paseo-types";

const readNames=["flow_status","flow_read_chat","flow_read_decisions","flow_read_node","flow_read_overview","flow_read_graph",
  "flow_read_inputs","flow_read_delivery","flow_read_search","flow_read_file"];
const writeNames=["flow_message","flow_declare","flow_wait","flow_block","flow_finish","flow_review"];
async function setup(t:TestContext) {
  const dir=await mkdtemp(join(tmpdir(),"flow-tools-")),file=join(dir,"store.json");
  const node:WorkNode={id:"write",kind:"agent",name:"编写",prompt:"任务原文",workspaceId:"ws",skill:"",x:0,y:0,join:"any",next:["gate"],
    constraints:[{kind:"text",value:"仅中文"}],encouragements:[{kind:"skill",value:"/read"}],
    deliverables:[{id:"item",name:"草案",des:"内容",criteria:["第一条"],check:{type:"file",extensions:[".md"]}}]};
  const seed=makeRun({id:"work",entry:"write",name:"设计",revision:1,goal:"整理资料",
    suggestedSubagents:[{profileId:"tea",purpose:"对照"},{profileId:"absent"}],
    nodes:[node,{kind:"human",id:"gate",x:1,y:1,name:"确认",yes:"end",no:"write",parallel:{yes:["side"]}},
      {...node,id:"end",next:[]},{...node,id:"side",next:[]}]},"run");
  const root=seed.states.write.agentId!;
  seed.states.write.launch="none";
  seed.states.write.rounds=[{round:5,workspace:"ws",visit:1}];
  append(seed,"user","用户","请用中文比对原稿");
  seed.messages.at(-1)!.target="write";
  const seq=seed.messages.at(-1)!.seq;
  const links=new Map<string,string>();
  const api={hosts:{list:async()=>({self:{serverId:"Mac"}})},
    config:{get:async()=>({config:{agentProfiles:[{id:"tea",name:"Lemon Tea",provider:"codex",systemPrompt:"neverLeak",options:{key:"hidden"}}]}})},
    agents:{ref:(id:string)=>({refresh:async()=>({agent:{id,labels:{"paseo.parent-agent-id":links.get(id)}}})})}} as unknown as PaseoApi;
  let runtime=new FlowRuntime(new FlowStore(file),0);
  runtime.attach(api);
  runtime.store.change(db=>db.runs.push(seed));
  runtime.store.update(seed.id,r=>appendDecisions(r,"write",root,1,[{sourceSeq:seq,text:"用中文"}]));
  t.after(async()=>{runtime.dispose();await rm(dir,{force:true,recursive:true});});
  const run=()=>runtime.store.run(seed.id);
  const owner=()=>runtime;
  const hooks=new Map<string,(payload:unknown,context:{paseo:PaseoApi})=>Promise<{tools:AgentToolDefinition[];appendSystemPrompt:string[]}|undefined>>();
  registerAgentTools({addHook:(name:string,hook:never)=>hooks.set(name,hook)} as unknown as PluginServerContext,owner);
  const fire=(name:string,data:unknown)=>hooks.get(name)!(data,{paseo:api});
  const agent=(id:string,parent=links.get(id))=>({id,parentAgentId:parent??null,workspaceId:"ws"});
  async function open(id:string,parent?:string,from="Mac",reason="create") {
    return fire("agent.open.before",{request:{agentId:id,workspaceId:"ws",purpose:"interactive",reason,
      tools:[],appendSystemPrompt:[],labels:parent?{"paseo.parent-agent-id":parent,"paseo.parent-server-id":from}:{}}});
  }
  async function child(id:string,parent=root) {
    const request=await open(id,parent);
    links.set(id,parent);
    await fire("agent.create.after",{agent:agent(id)});
    return request!;
  }
  function reopen() {
    runtime.dispose();runtime=new FlowRuntime(new FlowStore(file),0);runtime.attach(api);
  }
  const tools=flowAgentTools(owner);
  async function call(name:string,input:unknown={},who=root,parent=links.get(who)) {
    const tool=tools.all.find(tool=>tool.name===name)!;
    const result=await tool.execute(tool.input.parse(input),{agent:agent(who,parent),paseo:api,signal:new AbortController().signal} as AgentToolContext);
    return JSON.parse(result.text!);
  }
  return {tools,owner,child,open,reopen,call,run,root,seq,links,fire};
}

test("Paseo 主会话 16 项，子孙会话仅 10 项，服务端逐项拒绝越权调用",async t=>{
  const f=await setup(t);
  assert.deepEqual((await f.open(f.root))?.tools.map(t=>t.name),[...readNames,...writeNames]);
  assert.equal(await f.open("unbound"),undefined);
  assert.equal(await f.open("cross",f.root,"Laptop"),undefined);
  assert.equal(await f.open("orphan","unknown"),undefined);
  await f.open("label-only",f.root);
  await assert.rejects(f.call("flow_status",{},"label-only",f.root),/读取权/);
  const child=await f.child("worker");
  assert.match(child.appendSystemPrompt.at(-1)!,/只读/);
  assert.deepEqual(child.tools.map(t=>t.name),readNames);
  assert.deepEqual((await f.child("grandchild","worker")).tools.map(t=>t.name),readNames);
  const before=f.owner().store.current;
  for (const who of ["worker","grandchild"]) {
    const status=await f.call("flow_status",{},who);
    assert.equal(status.readOnly,true);assert.equal(status.canSubmit,false);
    for (const name of writeNames) {
      await assert.rejects(f.call(name,{visit:1,summary:"试图交付",text:"聊天",paths:["a"],question:"回答？",requiredAction:"处理",review:1,goal:"目标",done:"进展",next:"下一步"},who),/主 Agent/);
    }
  }
  assert.equal(f.owner().store.current,before);
  assert(!JSON.stringify(publicRun(f.run())).includes("childBindings"));
  f.reopen();
  assert.equal((await f.call("flow_read_overview",{},"worker")).goal,"整理资料");
  assert.equal((await f.call("flow_status",{},"grandchild")).round,5);
  f.links.delete("worker");
  await assert.rejects(f.call("flow_status",{},"worker"),/读取权/);
  await assert.rejects(f.call("flow_status",{},"grandchild"),/读取权/);
  f.links.set("worker",f.root);
  await f.fire("agent.archive.after",{agent:{id:"worker"}});
  await assert.rejects(f.call("flow_status",{},"grandchild"),/读取权/);
  await f.child("stale");
  f.owner().store.update(f.run().id,r=>r.states.write.visit++);
  await assert.rejects(f.call("flow_status",{},"stale"),/读取权/);
});

test("只读工具按需查询，没有本地游标、隐藏配置、启动时全图注入或档案越权",async t=>{
  const f=await setup(t);
  await f.child("worker");
  const before=f.owner().store.current;
  for (const who of [f.root,"worker"]) {
    const query=(name:string,input:unknown={})=>f.call(name,input,who);
    const status=await query("flow_status");
    assert.equal(status.canSubmit,who===f.root);assert.equal(status.nodes.length,4);assert.equal(status.round,5);
    assert.equal((await query("flow_status",{node:"gate"})).kind,"human");
    const overview=await query("flow_read_overview");
    assert.deepEqual(overview,{goal:"整理资料",suggestedSubagents:[
      {profileId:"tea",name:"Lemon Tea",purpose:"对照",available:true},{profileId:"absent",available:false}]});
    const task=await query("flow_read_node");
    assert.equal(task.task,"任务原文");assert.equal(task.deliverables[0].check,undefined);
    assert.deepEqual((await query("flow_read_node",{includeChecks:true})).deliverables[0].check.extensions,[".md"]);
    const graph=await query("flow_read_graph");
    assert.deepEqual(graph.nodes[1].yes,["end","side"]);assert.equal(graph.links.length,4);
    assert(!JSON.stringify(graph).includes("任务原文"));
    const chat=await query("flow_read_chat",{keyword:"原稿",node:"write",seq:f.seq});
    assert.equal(chat.messages.length,1);assert.equal(chat.messages[0].seq,f.seq);
    assert(!chat.decisions && !chat.deliverables);
    const log=await query("flow_read_decisions",{keyword:"原稿",node:"write",sinceRevision:0});
    assert.equal(log.decisions[0].source.text,"请用中文比对原稿");
    assert.deepEqual((await query("flow_read_inputs")).inputs,[]);
    assert.deepEqual((await query("flow_read_delivery")).records,[]);
    assert.deepEqual((await query("flow_read_search",{keyword:"资料"})).matches,[]);
    await assert.rejects(query("flow_read_file",{fileRef:"0".repeat(64)}),/不属于/);
    await assert.rejects(query("flow_read_delivery",{run:"unrelated"}),/权限/);
    await assert.rejects(query("flow_read_node",{node:"__proto__"}),/找不到/);
  }
  assert.equal(f.owner().store.current,before);
  const id=f.run().decisions![0].id;
  f.owner().editDecision(f.run().id,"update",id,"中文原稿");
  assert.equal((await f.call("flow_read_decisions",{sinceRevision:1})).decisions[0].revision,2);
  f.owner().editDecision(f.run().id,"delete",id);
  const result=await f.call("flow_read_decisions",{sinceRevision:2});
  assert.equal(result.removed[0].id,id);assert.equal(result.decisions.length,0);
  assert(!JSON.stringify(result).includes("中文原稿"));
});
