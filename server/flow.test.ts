import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { copyFile, mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { tmpdir } from "node:os";
import { realpathSync } from "node:fs";
import { join } from "node:path";
import type { PaseoAgentConfig, PaseoAgentSendOptions, PaseoApi } from "./paseo-types";
import { addOutputTarget, archiveFlowWorkspace, getRun, humanAction, listFlows, saveFlow, startFlow, catalogRpc, deliveryItemSchema, drawingSchema, nodeSchema, runGraphEditSchema, publicRun, readNodeGuidance, runNodeHosts, runNodeSettings, validateDrawing, withRelayWorkspaces, type Drawing, type FlowNode, type Run, type RunGraphEdit, type WorkNode } from "../shared/flow";
import { append, attachSuccessor, enter, finish, flowIndex, makeRun, recordBlock, runAttention, runRound } from "./flow-engine";
import { FlowStore } from "./flow-store";
import { migrateRetiredDecisions } from "../shared/flow-legacy";
import { FlowRuntime } from "./flow-runtime";
import { relayPending, relayWorkspace, sharedWorkspace } from "./flow-relay";
import type { AgentToolContext, PluginServerContext } from "@getpaseo/plugin/server";
import { flowAgentTools } from "./flow-agent-tools";
import { defaultFlowOptions } from "../shared/flow-settings";
import { contributeFlow, workspaceCatalog } from "./flow-plugin";
import { chatLog, flowChatPage } from "./flow-queries";
import { RemoteFlowWorker } from "./flow-remote-worker";
import { remoteWorkerRpc } from "../shared/flow-remote";
import { git, inGitWorkTree } from "./git";
import { commitFiles } from "./changes";
import { captureArtifact, readArtifact } from "./flow-artifacts";
import { launchConfig, profileChoices, snapshotProfiles } from "./flow-profiles";
import { collectDeliveries } from "./flow-deliveries";
import { workspaceSkills } from "./flow-skills";
import { skillsFromCommands } from "../shared/flow-skills";
import { flowVersion } from "../shared/flow-replica";

test("Flow catalog skips projectless, pathless, internal and archiving entries across Paseo 0.22 pages", async () => {
  const seen: (string|undefined)[] = [];
  const base = {id:"main", name:"main", projectId:"repo", projectDisplayName:"Repository", projectRootPath:"/repo", projectKind:"git"};
  const api = {workspaces:{list:async ({page}:{page:{cursor?:string}}) => {
    seen.push(page.cursor);
    return page.cursor ? {entries:[base, {...base, id:"second", title:"Fix", projectCustomName:"Custom", workspaceDirectory:"/fix"}],
      pageInfo:{hasMore:false}} : {entries:[{...base,projectId:null,workspaceDirectory:"/loose"}, {...base,projectRootPath:null},
      {...base,internal:true}, {...base,archivingAt:"now"}],pageInfo:{hasMore:true,nextCursor:"page2"}};
  }}} as unknown as PaseoApi;
  assert.deepEqual(catalogRpc.output.parse(await workspaceCatalog(api)), [
    {id:"main",name:"main",project:"repo",projectName:"Repository",cwd:"/repo",git:true},
    {id:"second",name:"Fix",project:"repo",projectName:"Custom",cwd:"/fix",git:true},
  ]);
  assert.deepEqual(seen, [undefined,"page2"]);
});

test("a missing or repeated workspace cursor cannot yield a partial Flow catalog", async () => {
  for (const nextCursor of [null, "same"]) {
    let calls = 0;
    const api = {workspaces:{list:async () => ({
      entries:[], pageInfo:{hasMore:++calls < 3, nextCursor},
    })}} as unknown as PaseoApi;
    await assert.rejects(workspaceCatalog(api), /工作区列表/);
    assert.equal(calls,nextCursor ? 2 : 1);
  }
});

test("workspace Skill suggestions ask a conversation of the chosen provider and keep only its skills", async () => {
  const seen: string[] = [];
  const api = {
    workspaces:{ref:() => ({refresh:async () => ({workspaceDirectory:"/repo/worktree"})})},
    config:{get:async () => ({config:{agentProfiles:[{id:"codex-profile", name:"Codex", provider:"codex"}]}})},
    agents:{
      list:async () => ({entries:[
        {agent:{id:"claude-chat", workspaceId:"ws", provider:"claude"}},
        {agent:{id:"codex-chat", workspaceId:"ws", provider:"codex"}},
      ], pageInfo:{hasMore:false}}),
      ref:(id:string) => ({commands:async () => {
        seen.push(id);
        return {error:null, commands:[
          {name:"review", kind:"command", description:"Review command", argumentHint:""},
          {name:"repo:animation", kind:"skill", description:"Animation from this worktree", argumentHint:""},
          {name:"other", description:"Untagged provider command", argumentHint:""},
        ]};
      }}),
    },
  } as unknown as PaseoApi;
  assert.deepEqual(await workspaceSkills(api,{workspaceId:"ws", profileId:"codex-profile"}), [{name:"repo:animation", description:"Animation from this worktree"}]);
  // Paseo doesn't list a draft agent's skills to plugins, so without a conversation of that provider there are none.
  assert.equal(await workspaceSkills(api,{workspaceId:"ws", provider:"opencode/some-model"}), null);
  await assert.rejects(workspaceSkills(api,{workspaceId:"ws", profileId:"removed"}), /已移除/);
  assert.deepEqual(seen, ["codex-chat"]);
  assert.deepEqual(skillsFromCommands({commands:[], error:null}), []);
  assert.throws(() => skillsFromCommands({commands:[], error:"Provider offline"}), /Provider offline/);
});
test("without a profile the catalog reads the most recent conversation in this workspace, or requests a provider", async () => {
  const seen: string[] = [];
  const api = {
    workspaces:{ref:() => ({refresh:async () => ({workspaceDirectory:"/same/path"})})},
    agents:{
      list:async () => ({entries:[
        {agent:{id:"other", workspaceId:"another"}},
        {agent:{id:"latest", workspaceId:"selected"}},
      ], pageInfo:{hasMore:false}}),
      ref:(id:string) => ({commands:async () => {
        seen.push(id);
        return {error:null, commands:[{kind:"skill", name:"session-skill", description:"local", argumentHint:""}]};
      }}),
    },
  } as unknown as PaseoApi;
  assert.deepEqual(await workspaceSkills(api,{workspaceId:"selected"}), [{name:"session-skill",description:"local"}]);
  assert.equal(await workspaceSkills(api,{workspaceId:"empty"}), null);
  assert.deepEqual(seen, ["latest"]);
});
const work=(id:string,...next:string[]):WorkNode=>({id,name:id,x:0,y:0,kind:"agent",join:"any",workspaceId:"ws",
  profileId:"standard",deliverables:[{id:"result",name:"实现提交",des:"提交本轮修改",check:{type:"commit"}}],prompt:id,skill:"",next});
const human=(id:string,yes:string|null,no:string|null):FlowNode=>({id,name:id,x:0,y:0,kind:"human",yes,no});
const graph=(...nodes:FlowNode[]):Drawing=>({id:"flow",project:"project",name:"示例",revision:0,entry:nodes[0]?.id??null,nodes});

test("Paseo 0.22 can decline post-merge worktree cleanup without reporting the workspace archived", async t => {
  const dir=await mkdtemp(join(tmpdir(),"flow-archive-warning-"));
  const repo=join(dir,"repo"), branch="task";
  const store=new FlowStore(join(dir,"state.json")),runtime=new FlowRuntime(store);
  t.after(async()=>{runtime.dispose();await rm(dir,{recursive:true,force:true});});
  await mkdir(repo);
  await git(repo,["init","-b",branch]);
  await git(repo,["-c","user.name=Flow","-c","user.email=flow@example.invalid","commit","--allow-empty","-m","base"]);
  const head=(await git(repo,["rev-parse","HEAD"])).trim();
  const run=makeRun(graph({...work("implement","gate"),worktree:{base:"main",archiveOnMerge:true},
    deliverables:[{id:"pr",name:"PR",des:"",check:{type:"github-pr" as const}}]},
    {id:"gate",kind:"webhook",name:"gate",event:"either",pullRequest:{autoMerge:false},yes:null,no:null,x:0,y:0}),"key");
  run.status="ready";
  Object.assign(run.states.implement,{phase:"done",workspaceId:"isolated",worktreeBranch:branch});
  run.states.gate.pullRequest={url:"https://github.com/example/repo/pull/1",head,cleanup:"pending"};
  store.change(db=>db.runs.push(run));
  let attempts=0;
  const host=native(repo).api;
  const ref=host.workspaces.ref.bind(host.workspaces);
  runtime.attach({...host,workspaces:{...host.workspaces,ref:(id:string)=>id==="isolated"?{
    directory:repo,refresh:async()=>({}),archive:async()=>{
      attempts++;
      return {error:null,archivedAt:null,warnings:[{message:"Keep this workspace"}]};
    },
  }:ref(id)}} as unknown as PaseoApi);
  await runtime.tick();
  assert.equal(attempts,1);
  assert.match(store.run(run.id).states.gate.pullRequest!.cleanup!,/清理 Worktree 未完成.*Keep this workspace/);
  assert.equal((await git(repo,["rev-parse","HEAD"])).trim(),head);
  await runtime.tick();
  assert.equal(attempts,1);
});
test("Flow invalidations follow durable writes, identify the changed run, and stop on release",async t=>{
  const root=await mkdtemp(join(tmpdir(),"flow-changes-"));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const file=join(root,"state.json"),store=new FlowStore(file),changes:(string|undefined)[]=[];
  const run=makeRun(graph(human("gate",null,null)),"signal");
  const warnings=t.mock.method(console,"warn",()=>{});
  const stopFailed=store.subscribe(()=>{throw Error("disconnected subscriber");});
  const stop=store.subscribe(id=>{
    assert.equal(new FlowStore(file).current.runs.length,store.current.runs.length);
    changes.push(id);
  });
  store.change(db=>db.runs.push(run));
  store.update(run.id,r=>{r.error="changed";});
  assert.throws(()=>store.update(run.id,()=>{throw Error("rollback");}),/rollback/);
  stop();stopFailed();store.clearRecords();
  assert.deepEqual(changes,[undefined,run.id]);
  assert.equal(warnings.mock.callCount(),2);
});

test("旧图可导入为人工判断，新建和追加拒绝量化节点",()=>{
  const gate={...human("gate","accepted","revise"),join:"all",parallel:{yes:["log"]}};
  const old={...gate,kind:"metric",workspaceId:"ws",rule:{mode:"atMost",threshold:10,unit:"ms",file:"old.json"}};
  const input={...graph(),nodes:[old]};
  assert.equal(nodeSchema.safeParse(old).success,false);
  assert.equal(drawingSchema.safeParse(input).success,false);
  assert.equal(runGraphEditSchema.safeParse({request:"append",nodes:[old],links:[],moves:[]}).success,false);
  assert.deepEqual(migrateRetiredDecisions(input),["gate"]);
  assert.deepEqual(drawingSchema.parse(input).nodes,[gate]);
  assert.deepEqual(migrateRetiredDecisions(input),[]);
});

test("旧运行保留已走分支，在途量化节点等待本人判断，重启不重复交接",async t=>{
  const dir=await mkdtemp(join(tmpdir(),"flow-retired-decision-"));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const drawing=graph(human("gate","accepted","revise"),human("accepted",null,null),human("revise",null,null));
  const waiting=makeRun(drawing,"waiting"), failed=makeRun(drawing,"failed"), finished=makeRun(drawing,"finished");
  Object.assign(waiting.states.gate,{phase:"running",launch:"needed"});
  Object.assign(failed.states.gate,{reason:"旧文件缺失",requiredAction:"请补齐文件"});
  finish(finished,"gate",1,"原始测量值 8 ms",true);
  finish(finished,"accepted",1,"已交接",true);
  finished.status="closed";
  const joinGraph=graph(work("start","a","b"),human("a","join",null),human("b","join",null),{...human("join",null,null),join:"all"});
  const joined=makeRun(joinGraph,"joined");
  finish(joined,"start",1,"开始");finish(joined,"a",1,"继续",true);finish(joined,"b",1,"跳过",false);
  const oldGraph=(g:Drawing)=>({...g,nodes:g.nodes.map(n=>
    n.id==="gate" || n.id==="join" ? {...n,kind:"metric",rule:{mode:"atMost",unit:"ms",threshold:10,file:"old.json"}} : n)});
  const file=join(dir,"state.json");
  const raw=JSON.stringify({version:1,portGridAligned:true,drawings:[oldGraph(drawing)],runs:[waiting,failed,finished,joined].map(r=>({...r,graph:oldGraph(r.graph)}))});
  await writeFile(file,raw);
  const store=new FlowStore(file), runtime=new FlowRuntime(store);
  runtime.attach(native(dir).api);t.after(()=>runtime.dispose());
  assert.equal(await readFile(file,"utf8"),raw);
  assert.deepEqual(store.current.drawings[0].nodes,drawing.nodes);
  assert.deepEqual(store.run(finished.id).messages,finished.messages);
  assert.deepEqual(store.run(finished.id).states,finished.states);
  assert.deepEqual(store.run(joined.id).states.join,joined.states.join);
  await runtime.tick();
  for(const run of [waiting,failed]){
    const state=store.run(run.id).states.gate;
    assert.equal(state.phase,"blocked");assert.equal(state.launch,"none");assert.equal(state.visit,1);
    assert.match(state.reason,/转为人工判断/);assert.equal(state.requiredAction,undefined);
    assert.deepEqual(store.run(run.id).messages,run.messages);
  }
  await runtime.action(waiting.id,"gate",1,"no","请核对数据");
  const reopened=new FlowStore(file).run(waiting.id);
  assert.equal(reopened.states.gate.lastExit,"no");assert.equal(reopened.states.revise.visit,1);
  assert.equal(reopened.states.accepted.visit,0);
  await assert.rejects(runtime.action(waiting.id,"gate",1,"yes"),/已经交接/);
  assert.deepEqual(new FlowStore(file).run(waiting.id),reopened);
});

async function acceptSummary(runtime:FlowRuntime,run:string,node:string) {
  const state=runtime.store.run(run).states[node];
  assert.equal(state.phase,"waiting");
  assert(state.pendingSubmission?.id);
  await runtime.confirmSubmission(run,node,state.visit,state.pendingSubmission.id);
}

test("从判断的空出口追加，不改回路、原节点位置、既有交付或模板",()=>{
  const template=graph(work("trace","review"),{...human("review",null,"trace"),x:280});
  const run=makeRun(template,"append-yes");
  finish(run,"trace",1,"复现");
  const visited=structuredClone(run.states.trace);
  const before=structuredClone(run);
  for (const [source,port] of [["trace","next"],["trace","yes"],["review","no"],["review","next"],["unknown","yes"]] as const) {
    assert.throws(()=>attachSuccessor(run,{source,port},work("follow")),/出口/);
  }
  const at={source:"review",port:"yes"} as const;
  assert.throws(()=>attachSuccessor(run,at,work("trace")),/全新/);
  assert.throws(()=>attachSuccessor(run,at,work("insert","trace")),/全新/);
  assert.throws(()=>attachSuccessor(run,at,{...work("follow"),prompt:" "}),/任务说明/);
  assert.deepEqual(run,before);
  attachSuccessor(run,at,human("measure",null,null));
  assert.deepEqual(run.graph.nodes.slice(0,2),[template.nodes[0],{...template.nodes[1],yes:"measure"}]);
  assert.deepEqual(run.states.trace,visited);
  assert.equal(template.nodes.length,2);
  assert.equal(run.states.measure.phase,"pending");
  finish(run,"review",1,"再查",false);
  assert.equal(run.states.trace.visit,2);
  assert.equal(run.states.measure.visit,0);
  finish(run,"trace",2,"再次交付");
  finish(run,"review",2,"采用",true);
  assert.equal(run.states.measure.from,"review");
  assert.equal(run.states.measure.visit,1);
  assert.equal(run.states.trace.agentId,visited.agentId);
});

test("已走过的末端可以继续，旧判断记录只交接最后一次实际采用的分支",()=>{
  for (const legacy of [false,true]) {
    const run=makeRun(graph(work("start","gate"),human("gate",null,null)),"legacy");
    finish(run,"start",1,"测量");finish(run,"gate",1,"不达标",false);
    if(legacy){delete run.states.gate.lastExit;for(const m of run.messages)delete m.visit;}
    assert.equal(run.status,"ready");
    attachSuccessor(run,{source:"gate",port:"yes"},human("unused",null,null));
    assert.equal(run.status,"ready");assert.equal(run.states.unused.visit,0);
    attachSuccessor(run,{source:"gate",port:"no"},human("review",null,null));
    assert.equal(run.status,"active");assert.equal(run.states.review.phase,"blocked");
    assert.equal(run.states.review.from,"gate");assert.equal(run.states.review.visit,1);
    assert.equal(run.states.gate.visit,1);
    for (const status of ["closing","closed"] as const){
      run.status=status;
      assert.throws(()=>attachSuccessor(run,{source:"review",port:"yes"},work("late")),/已结束/);
      assert.equal(run.states.late,undefined);
    }
  }
});

test("追加与交付串行，重试和重开只派发一次，另一客户端不能抢占已连出口",async t=>{
  const dir=await mkdtemp(join(tmpdir(),"flow-append-"));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const file=join(dir,"state.json"),store=new FlowStore(file),runtime=new FlowRuntime(store),host=native(dir);
  runtime.attach(host.api);t.after(()=>runtime.dispose());
  const trace:WorkNode={...work("trace"),deliverables:[{id:"trace",name:"结论文件",des:"HTML",check:{type:"file",extensions:["html"]}}]};
  const template=runtime.save(graph(trace));
  const id=await runtime.start(template.id,template.revision,"once");
  const parent=store.run(id).states.trace.agentId!;
  const at={source:"trace",port:"next"} as const;
  const child={...work("follow"),profileId:"other",deliverables:[]};
  host.profiles.push({...host.profiles[0],id:"other",model:"other-model"});
  // Deliver first so the last node moves to ready before the queued append.
  await writeFile(join(dir,"trace.html"),"<p>结论</p>");
  await Promise.all([runtime.report(parent,1,"结论",false,[],[],[{itemId:"trace",value:"trace.html"}]),runtime.appendNode(id,at,child),runtime.appendNode(id,at,child)]);
  await assert.rejects(runtime.appendNode(id,at,work("racer")),/出口/);
  const restored=new FlowStore(file).run(id);
  assert.deepEqual(restored.extensions,[{...at,node:"follow"}]);
  assert.deepEqual(store.current.drawings,[template]);
  assert.equal(restored.status,"active");assert.equal(restored.states.trace.visit,1);
  assert.equal(restored.states.trace.agentId,parent);assert.equal(restored.states.follow.visit,1);
  assert.equal(restored.states.follow.from,"trace");assert.equal(host.created.length,2);
  assert.equal(restored.profiles?.find(p=>p.id==="other")?.model,"other-model");
  const reopened=new FlowRuntime(new FlowStore(file));reopened.attach(host.api);t.after(()=>reopened.dispose());
  await reopened.appendNode(id,at,child);await reopened.tick();
  assert.equal(host.created.length,2);assert.equal(host.sent.filter(m=>m.id===restored.states.follow.agentId).length,1);
  assert.deepEqual(reopened.store.run(id),restored);
  await reopened.appendNode(id,{source:"follow",port:"next"},human("audit",null,null));
  assert.equal(reopened.store.run(id).states.audit.phase,"pending");
  await reopened.readInputs(restored.states.follow.agentId!,1);
  await reopened.report(restored.states.follow.agentId!,1,"完成",false);
  assert.equal(reopened.store.run(id).states.audit.phase,"blocked");
});
test("Flow 目标放在每个任务说明最前面，运行中改通用设置只影响之后启动的节点",async t=>{
  const dir=await mkdtemp(join(tmpdir(),"flow-goal-"));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const file=join(dir,"state.json"),host=native(dir);
  const runtime=new FlowRuntime(new FlowStore(file));runtime.attach(host.api);t.after(()=>runtime.dispose());
  const template=runtime.save({...graph({...work("spec"),deliverables:[]}),goal:"迁移动画并保持接线"});
  const id=await runtime.start(template.id,template.revision,"goal");
  const briefs=(agent:string)=>host.sent.filter(m=>m.id===agent).map(m=>m.text);
  const first=runtime.store.run(id).states.spec.agentId!;
  assert.match(briefs(first)[0],/^Flow 目标：\n迁移动画并保持接线\n流程触发 · Flow「示例」/);
  const before={goal:"迁移动画并保持接线"}, after={goal:"只核对接线",suggestedSubagents:[{profileId:"standard",purpose:"读日志"}]};
  await assert.rejects(runtime.applyGraph(id,{request:"stale",nodes:[],links:[],moves:[],overview:{before:{goal:"旧目标"},after}}),/通用设置已在别处更新/);
  await runtime.applyGraph(id,{request:"goal",moves:[],links:[],nodes:[{...work("check"),deliverables:[]}],overview:{before,after}});
  await runtime.tick();
  const run=runtime.store.run(id);
  assert.equal(run.graph.goal,"只核对接线");
  assert.deepEqual(run.graph.suggestedSubagents,after.suggestedSubagents);
  assert(run.messages.some(m=>m.text==="更新运行图 · 新增 1 个节点，更新 Flow 目标，更新建议子代理"));
  // A task that starts after the edit opens with the new goal; the running one is not sent it again.
  assert.match(briefs(run.states.check.agentId!)[0],/^Flow 目标：\n只核对接线\n流程触发 · /);
  assert.deepEqual(briefs(first).filter(text=>text.includes("Flow 目标")),[briefs(first)[0]]);
  // An empty goal leaves the brief as it was.
  await runtime.applyGraph(id,{request:"clear",nodes:[{...work("plain"),deliverables:[]}],links:[],moves:[],overview:{before:after,after:{}}});
  await runtime.tick();
  const cleared=runtime.store.run(id);
  assert.equal(cleared.graph.goal,undefined);
  assert.equal(cleared.graph.suggestedSubagents,undefined);
  assert.match(briefs(cleared.states.plain.agentId!)[0],/^流程触发 · /);
});
test("全图一次接入独立任务和共同后继，主机重开后保留 Profile、历史和派发次数",async t=>{
  const dir=await mkdtemp(join(tmpdir(),"flow-full-graph-"));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const file=join(dir,"state.json"),host=native(dir);
  const runtime=new FlowRuntime(new FlowStore(file));runtime.attach(host.api);t.after(()=>runtime.dispose());
  const template=runtime.save(graph({...work("spec"),deliverables:[]}));
  const id=await runtime.start(template.id,template.revision,"original");
  const originalAgent=runtime.store.run(id).states.spec.agentId!;
  await runtime.report(originalAgent,1,"设计已交付",false);
  await acceptSummary(runtime,id,"spec");
  const before=structuredClone(runtime.store.run(id));
  assert.equal(before.status,"ready");
  const edit:RunGraphEdit={request:"add-review",moves:[],nodes:[
    {...work("test"),profileId:"test-profile",deliverables:[]},
    {...work("review"),profileId:"test-profile",join:"all",deliverables:[]},
  ],links:[{source:"spec",port:"next",target:"review"},{source:"test",port:"next",target:"review"}]};
  await assert.rejects(runtime.applyGraph(id,edit),/Profile/);
  assert.deepEqual(runtime.store.run(id),before);
  host.profiles.push({...host.profiles[0],id:"test-profile",model:"validation"});
  await Promise.all([runtime.applyGraph(id,edit),runtime.applyGraph(id,structuredClone(edit))]);
  const applied=runtime.store.run(id);
  assert.equal(applied.graphEdits?.length,1);
  assert.equal(applied.profiles?.filter(p=>p.id==="test-profile" && p.model==="validation").length,1);
  assert.deepEqual(applied.states.spec,before.states.spec);
  assert.equal(applied.states.review.visit,0);
  assert.deepEqual(applied.states.review.arrivals,{spec:1});
  assert.equal(applied.states.test.visit,1);
  assert.deepEqual(host.created,[originalAgent,applied.states.test.agentId]);
  runtime.dispose();
  const reopened=new FlowRuntime(new FlowStore(file));reopened.attach(host.api);t.after(()=>reopened.dispose());
  await reopened.applyGraph(id,edit);
  await reopened.report(applied.states.test.agentId!,1,"验证已交付",false);
  await acceptSummary(reopened,id,"test");
  const reviewed=reopened.store.run(id);
  assert.equal(reviewed.states.review.visit,1);
  assert.deepEqual(host.created,[originalAgent,applied.states.test.agentId,reviewed.states.review.agentId]);
  await reopened.report(reviewed.states.review.agentId!,1,"验收结果",false);
  await acceptSummary(reopened,id,"review");
  assert.equal(reopened.store.run(id).status,"ready");
  assert.deepEqual(reopened.store.current.drawings,[template]);
});

test("未开始的任务从运行图修改，重开后第一次派发采用新说明、约束和 Profile",async t=>{
  const dir=await mkdtemp(join(tmpdir(),"flow-edit-pending-"));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const file=join(dir,"state.json"), host=native(dir);
  const runtime=new FlowRuntime(new FlowStore(file));
  runtime.attach(host.api);
  t.after(()=>runtime.dispose());
  const template=runtime.save(graph({...work("start","later"),deliverables:[]},{...work("later"),deliverables:[]}));
  const id=await runtime.start(template.id,template.revision,"edit-before-start");
  const before=runNodeSettings(template.nodes[1]);
  if(before.kind!=="agent") throw Error("Expected pending Agent node");
  const after={...before,profileId:"next",prompt:"检验交付内容",constraints:[{kind:"text" as const,value:"记录样本版本"}]};
  const edit:RunGraphEdit={request:"update-future-task",nodes:[],moves:[],links:[],updates:[{node:"later",before,after}]};
  await assert.rejects(runtime.applyGraph(id,edit),/Profile/);
  host.profiles.push({...host.profiles[0],id:"next",model:"review-model"});
  await runtime.applyGraph(id,edit);
  assert.equal(runtime.store.run(id).states.later.visit,0);
  assert.equal(host.created.length,1);
  runtime.dispose();
  const reopened=new FlowRuntime(new FlowStore(file));
  reopened.attach(host.api);
  t.after(()=>reopened.dispose());
  const run=reopened.store.run(id);
  assert.deepEqual(runNodeSettings(run.graph.nodes[1]),after);
  await reopened.report(run.states.start.agentId!,1,"上游已交付",false);
  await acceptSummary(reopened,id,"start");
  const later=reopened.store.run(id).states.later;
  assert.equal(later.visit,1);
  assert.equal((host.configs[1] as {provider:string}).provider,"omp/review-model");
  const messages=host.sent.filter(message=>message.id===later.agentId);
  assert.equal(messages.length,1);
  assert.match(messages[0].text,/检验交付内容/);
  assert.match(messages[0].text,/记录样本版本/);
  await assert.rejects(reopened.applyGraph(id,{...edit,request:"too-late"}),/已经开始/);
  assert.deepEqual(reopened.store.current.drawings,[template]);
});

test("工作台首页跨项目收录流程与运行，保留按项目查询和启动时的图版本",()=>{
  const a=graph(work("a","gate"),human("gate",null,"a"));
  const b={...graph(work("b")),id:"g2",project:"p2"};
  const first=makeRun(a,"one"),second=makeRun(b,"two");
  finish(first,"a",1,"已交付");second.status="closed";
  const db={version:1 as const,drawings:[{...a,name:"改名后的模板"},b],runs:[first,second]};
  const index=flowIndex(db);
  assert.equal(index.drawings.length,2);
  assert.deepEqual(index.runs.map(r=>[r.name,r.project,r.status,r.completed,r.total,r.decisions]),
    [[b.name,"p2","closed",0,1,0],[a.name,"project","active",1,2,1]]);
  assert.deepEqual(flowIndex(db,"p2").runs,[index.runs[0]]);
  assert.deepEqual(flowIndex(db,"other"),{drawings:[],runs:[]});
  assert.equal(first.messages.at(-1)?.visit,1);
});
test("运行的轮次是交付次数；只有一个节点等你时列出它的状态，否则数待处理和阻断",()=>{
  const run=makeRun(graph(work("a","b"),work("b","gate"),human("gate",null,"b")),"round");
  assert.equal(runRound(run),1);
  assert.deepEqual(runAttention(run),{waiting:0,blocked:0});
  finish(run,"a",1,"第一次");
  run.states.b.phase="blocked";run.states.b.visit=1;
  assert.deepEqual(runAttention(run),{waiting:0,blocked:1,urgent:"阻断"});
  run.states.gate.phase="blocked";run.states.gate.visit=1;
  assert.deepEqual(runAttention(run),{waiting:1,blocked:1});
  run.states.b.phase="done";
  assert.deepEqual(runAttention(run),{waiting:1,blocked:0,urgent:"待判断"});
  append(run,"system","Flow","已交付 · 第二次","a");
  run.messages.at(-1)!.visit=2;
  assert.equal(runRound(run),2);
  assert.deepEqual(flowIndex({version:1,drawings:[],runs:[run]}).runs.map(r=>[r.round,r.waiting,r.blocked,r.urgent]),[[2,1,0,"待判断"]]);
  run.status="closed";
  assert.deepEqual(runAttention(run),{waiting:0,blocked:0});
});
test("原生提问和 Flow 提问均待回复，提交候选后显示待验收",()=>{
  const run=makeRun(graph(work("a")),"attention");
  const s=run.states.a;
  s.questions=[{id:"q",visit:s.visit,text:"选择范围"}];
  assert.deepEqual(runAttention(run),{waiting:1,blocked:0,urgent:"待回复"});
  s.questions=undefined;
  s.phase="waiting";
  assert.deepEqual(runAttention(run),{waiting:1,blocked:0,urgent:"待回复"});
  s.pendingSubmission={visit:s.visit,summary:"提交候选"};
  assert.deepEqual(runAttention(run),{waiting:1,blocked:0,urgent:"待验收"});
});
test("旧主机可读取包含无项目 Flow 的完整列表，兼容字段只出现在旧响应里",()=>{
  const {project: _legacyProject,...unscoped}=graph(work("start"));
  const legacy={...graph(work("legacy")),id:"legacy"};
  const run=makeRun(unscoped,"new");
  const saved={...makeRun(legacy,"old"),workspaceId:"ws"};
  const db={version:1 as const,drawings:[legacy,unscoped],runs:[saved,run]};

  const previous=flowIndex(db,undefined,1);
  assert.deepEqual(previous.drawings.map(d=>[d.id,d.project]),[["legacy","project"],["flow","flow"]]);
  assert.deepEqual(previous.runs.map(r=>[r.id,r.project,r.workspaceId]),[[run.id,"flow",""],[saved.id,"project","ws"]]);
  assert.deepEqual(flowIndex(db,"flow",1),{drawings:[],runs:[]});

  const current=flowIndex(db,undefined,2);
  assert.equal(current.drawings[1].project,undefined);
  assert.equal(current.runs[0].project,undefined);
  assert.equal(current.runs[0].workspaceId,undefined);
  assert.equal(db.runs[1].graph.project,undefined);
});
test("并行分发、汇合、不选中的分支、用户关闭边界",()=>{
  const g=graph(work("entry","art","code"),work("art","accept"),human("accept","merge","art"),work("code","merge"),{...work("merge"),join:"all"});
  validateDrawing(g,true);
  const r=makeRun(g,"once");
  finish(r,"entry",1,"准备");finish(r,"code",1,"代码");
  assert.equal(r.states.merge.phase,"pending");
  const artist=r.states.art.agentId;finish(r,"art",1,"视觉一");finish(r,"accept",1,"再调",false);
  assert.equal(r.states.art.agentId,artist);assert.equal(r.states.art.visit,2);
  assert.throws(()=>finish(r,"accept",1,"过期",true));finish(r,"art",2,"视觉二");finish(r,"accept",2,"通过",true);
  assert.equal(r.states.merge.phase,"running");finish(r,"merge",1,"合并");
  assert.equal(r.status,"ready");assert.equal(r.ended,null);
});
test("画布允许保存草图；运行前检查悬空引用和不可达节点",()=>{
  validateDrawing(graph());
  assert.throws(()=>validateDrawing(graph(),true));
  assert.throws(()=>validateDrawing(graph(work("a","missing")),true));
  assert.throws(()=>validateDrawing(graph(work("a"),work("unreachable")),true));
});

function native(cwd:string, workspaces=new Map([["ws",{directory:cwd,projectId:"project"}]]), modelForDirectory=(_cwd:string)=>"native-default"){
  const members=new Map<string,{id:string;status:string;archivedAt:string|null;labels:Record<string,string>}>();
  type Send=PaseoAgentSendOptions & {id:string;text:string};
  const created:string[]=[], archived:string[]=[], sent:Send[]=[], attempts:Send[]=[];
  const configs:PaseoAgentConfig[]=[], createdIn:string[]=[], ownWorkspaces:string[]=[], archivedWorkspaces:string[]=[];
  // A node's own workspace sits in the checkout of the workspace its settings name. Tests read placement by that workspace.
  const parents=new Map<string,string>();
  const profiles=[{id:"standard",name:"程序开发",provider:"omp",model:"vendor/test",modeId:"code",thinkingOptionId:"max",
    featureValues:{format:"old",keep:true},options:{format:"native"},notes:"private-notes"}];
  function member(id:string, labels:Record<string,string>={}){members.set(id,{id,status:"running",archivedAt:null,labels});}
  const agentRef=(id:string)=>({id,refresh:async()=>members.has(id)?{agent:members.get(id)}:null,
    send:async(text:string,o:PaseoAgentSendOptions)=>{
      const message={id,text,...o};
      attempts.push(message);
      if(!sent.some(m=>m.messageId===o.messageId))sent.push(message);
    },
    archive:async()=>{archived.push(id);const a=members.get(id)!;a.archivedAt="now";return {archivedAt:a.archivedAt};}});
  const api={config:{get:async()=>({config:{agentProfiles:profiles}})},hosts:{list:async()=>({self:{serverId:"local"},hosts:[]})},
    providers:{listModels:async(_provider:string,options:{cwd:string})=>({models:[{id:"other"},{id:modelForDirectory(options.cwd),isDefault:true}]})},
    agents:{ref:agentRef,list:async()=>({entries:[...members.values()].map(agent=>({agent})),pageInfo:{hasMore:false}})},
    workspaces:{ref:(id:string)=>{
      const workspace=workspaces.get(id);
      return {...workspace,refresh:async()=>workspace?{...workspace,...(archivedWorkspaces.includes(id)&&{archivingAt:"now"})}:null,agents:{create:async(o:{agentId:string;labels:Record<string,string>;config:PaseoAgentConfig})=>{
        member(o.agentId,o.labels);created.push(o.agentId);createdIn.push(parents.get(id)??id);configs.push(o.config);return agentRef(o.agentId);
      }},archive:async()=>{archivedWorkspaces.push(id);return {error:null,archivedAt:"now"};}};
    },create:async({source,idempotencyKey}:{source:{kind:string;path:string;projectId?:string};idempotencyKey:string})=>{
      assert.equal(source.kind,"directory");
      const parent=[...workspaces].find(([key,w])=>w.directory===source.path&&!parents.has(key))?.[0];
      assert(parent,"node workspace outside a known checkout");
      const id="node-"+idempotencyKey;
      if(!workspaces.has(id)){workspaces.set(id,{...workspaces.get(parent)!});parents.set(id,parent);ownWorkspaces.push(id);}
      return {id,directory:source.path};
    }}} as unknown as PaseoApi;
  return {api,member,created,createdIn,archived,sent,attempts,configs,profiles,ownWorkspaces,archivedWorkspaces,parents};
}

async function pluginHost(t: TestContext, legacy = false) {
  const dir = await mkdtemp(join(tmpdir(), "flow-rpc-"));
  const service = native(dir), store = new FlowStore(join(dir,"state.json"));
  type Handler = (input: unknown, context: {paseo: PaseoApi}) => unknown;
  const handlers = new Map<string, Handler>();
  const reads = t.mock.fn(async () => ({providers:[]}));
  Object.assign(service.api.providers, {listUsage:reads});
  t.mock.timers.enable({apis:["setInterval"]});
  const plugin = contributeFlow({
    ...(!legacy && {paseo:service.api}),
    registerSettings:() => ({
      read:async () => ({status:"ready", values:{...defaultFlowOptions,navigator:true}}),
      subscribe:() => () => {},
    }),
    addHook:() => {},
    handle:({name}: {name:string}, handler: Handler) => handlers.set(name,handler),
  } as unknown as PluginServerContext,store);
  t.after(async () => { plugin.dispose(); await rm(dir,{recursive:true,force:true}); });
  // A 0.23 request loses its client immediately on return, even for the owner.
  const invoke = async (name: string, input: unknown, api: PaseoApi) => {
    const {proxy,revoke} = Proxy.revocable(api,{});
    try { return await handlers.get(name)!(input,{paseo:legacy ? api : proxy}); }
    finally { revoke(); }
  };
  const tick = async () => {
    t.mock.timers.tick(5000);
    await new Promise<void>(resolve => setImmediate(resolve));
  };
  return {dir,store,invoke,tick,service,reads};
}

test("Paseo 0.23 keeps simultaneous RPCs separate and runs the next Navigator heartbeat as the plugin",async t=>{
  const {dir,invoke,tick,service,store,reads} = await pluginHost(t);
  const first = native(dir), second = native(dir);
  await invoke(saveFlow.name,graph(work("build")),first.api);
  // Both starts wait for the same launch lock. Each must create and message its own session.
  const launch = (request:string, api:PaseoApi) => invoke(startFlow.name,{flow:"flow",revision:1,request},api);
  await Promise.all([launch("one",first.api),launch("two",second.api)]);
  const [one,two] = store.current.runs;
  assert.deepEqual(first.sent.map(m=>m.id),[one.states.build.agentId]);
  assert.deepEqual(second.sent.map(m=>m.id),[two.states.build.agentId]);
  assert.equal(service.created.length,0);
  await invoke(getRun.name,{run:one.id},second.api);
  await tick();
  assert.equal(reads.mock.callCount(),1);
  assert.deepEqual(store.current.runs.map(r=>!!r.navigator?.beatAt),[true,true]);
});

test("重置会话经插件接口执行，说明可以不填，重试仍须填写",async t=>{
  const {dir,invoke,store} = await pluginHost(t), caller = native(dir);
  await invoke(saveFlow.name,graph(work("build")),caller.api);
  const {id} = await invoke(startFlow.name,{flow:"flow",revision:1,request:"reset"},caller.api) as {id:string};
  const old = store.run(id).states.build.agentId!;
  store.update(id,run=>recordBlock(run,run.graph.nodes[0],"提示词不允许"));
  const input = {run:id,node:"build",visit:1,action:"reset"};
  assert.equal(humanAction.input.safeParse({...input,action:"retry"}).success,false);
  assert.equal(await invoke(humanAction.name,humanAction.input.parse(input),caller.api),true);
  const {agentId,phase} = store.run(id).states.build;
  assert.deepEqual([phase,caller.archived,caller.created],["running",[old],[old,agentId]]);
});

test("Paseo 0.23 does not retry a denied workspace operation as the plugin",async t=>{
  const {dir,invoke,service} = await pluginHost(t);
  const denied = native(dir);
  denied.api.workspaces.ref = () => { throw Error("workspace access denied"); };
  await assert.rejects(invoke(archiveFlowWorkspace.name,{workspace:"ws"},denied.api),/workspace access denied/);
  assert.deepEqual(service.archivedWorkspaces,[]);
  const owner = native(dir);
  await invoke(archiveFlowWorkspace.name,{workspace:"ws"},owner.api);
  assert.deepEqual(owner.archivedWorkspaces,["ws"]);
});

test("Paseo 0.23 resumes before any RPC and dispatches after an acknowledged decision with the service client",async t=>{
  const {dir,invoke,tick,service,store,reads} = await pluginHost(t);
  const caller = native(dir);
  const saved = makeRun(graph(human("choose","next",null),work("next")),"restored");
  saved.profiles = await snapshotProfiles(caller.api,[work("next")],new Map([["ws",dir]]));
  store.change(db=>db.runs.push(saved));
  await tick();
  assert.equal(reads.mock.callCount(),1);
  await invoke(humanAction.name,{run:saved.id,node:"choose",visit:1,action:"yes",waitForDispatch:false},caller.api);
  await new Promise<void>(resolve => setImmediate(resolve));
  assert.equal(caller.created.length,0);
  assert.deepEqual(service.sent.map(m=>m.id),[store.run(saved.id).states.next.agentId]);
  assert.equal(store.run(saved.id).states.next.launch,"none");
});

test("Paseo 0.21 and 0.22 start the background loop with their shared handler client",async t=>{
  const {invoke,tick,store,service,reads} = await pluginHost(t,true);
  store.change(db=>db.runs.push(makeRun(graph(human("choose",null,null)),"legacy")));
  await tick();
  assert.equal(reads.mock.callCount(),0);
  await invoke(listFlows.name,{},service.api);
  await tick();
  assert.equal(reads.mock.callCount(),1);
});

// Observe the existing workspace mock, including calls made by a remote worker.
function recordWorkspaceTitles(t:TestContext,api:PaseoApi) {
  const create=t.mock.method(api.workspaces,"create");
  return ()=>create.mock.calls.map(call=>call.arguments[0].title);
}

// A run started before runs of several hosts existed. Its tasks on other hosts still go through the remote worker.
async function startLegacy(runtime:FlowRuntime, api:PaseoApi, saved:Drawing, key:string) {
  const {project:_project,...drawing}=saved;
  const run=makeRun(drawing,key);
  const local=drawing.nodes.filter((n):n is WorkNode=>n.kind==="agent" && !n.remote);
  const directories=new Map(local.map(n=>[n.workspaceId,(api.workspaces.ref(n.workspaceId) as unknown as {directory:string}).directory]));
  if(local.length)run.profiles=await snapshotProfiles(api,local,directories);
  runtime.store.change(db=>db.runs.push(run));
  await runtime.tick();
  return run.id;
}
function withPeer(origin:PaseoApi, originId:string, peer:PaseoApi, peerId:string):PaseoApi {
  return {...origin,hosts:{list:async()=>({self:{serverId:originId},hosts:[]}),client:async(serverId:string)=>{
    assert.equal(serverId,peerId);
    return {...peer,dispose:async()=>{}};
  }}} as unknown as PaseoApi;
}

test("删除模板保留运行快照和群聊，清除缓存移除本机 Flow 记录及预览",async t=>{
  const dir=await mkdtemp(join(tmpdir(),"flow-clear-cache-"));
  const file=join(dir,"state.json"), runtime=new FlowRuntime(new FlowStore(file),0);
  t.after(async()=>{runtime.dispose();await rm(dir,{recursive:true,force:true});});
  const template=runtime.save(graph(work("task")));
  runtime.save({...template,name:"更新的模板"});
  runtime.save({...graph(work("other")),id:"other-flow"});
  const run=makeRun(template,"original");
  append(run,"user","用户","已核对测试输出");
  const fixture=join(dir,"evidence.txt");
  await writeFile(fixture,"original workspace file");
  const preview=await captureArtifact(runtime.store.evidenceDirectory,dir,"evidence.txt",1);
  run.states.task.artifacts.push(preview);
  runtime.store.change(db=>db.runs.push(run));
  const workerState=join(dir,"remote","state.json");
  await mkdir(join(dir,"remote"));
  await writeFile(workerState,"worker data");

  assert.throws(()=>runtime.deleteTemplate(template.id,template.revision),/模板已更新/);
  assert(runtime.deleteTemplate(template.id,template.revision+1));
  assert(runtime.deleteTemplate(template.id,template.revision+1));
  const durable=new FlowStore(file);
  assert.deepEqual(durable.current.drawings.map(d=>d.id),["other-flow"]);
  assert.equal(durable.run(run.id).graph.name,template.name);
  assert.equal(durable.run(run.id).messages.at(-1)?.text,"已核对测试输出");
  assert.equal(durable.run(run.id).status,"active");
  assert.equal((await readArtifact(durable.evidenceDirectory,preview,0)).total,preview.bytes);
  assert.throws(()=>runtime.clearCache(),/尚未结束的 Flow/);
  assert.deepEqual(new FlowStore(file).current,durable.current);

  await runtime.close(run.id);
  assert.deepEqual(runtime.clearCache(),{templates:1,runs:1,previewsCleared:true});
  assert.deepEqual(flowIndex(new FlowStore(file).current),{drawings:[],runs:[]});
  await assert.rejects(readFile(join(runtime.store.evidenceDirectory,preview.sha)),{code:"ENOENT"});
  assert.equal(await readFile(fixture,"utf8"),"original workspace file");
  assert.equal(await readFile(workerState,"utf8"),"worker data");
  assert.deepEqual(runtime.clearCache(),{templates:0,runs:0,previewsCleared:true});
});

test("删除模板与运行启动并发时，未登记的运行不会在删除后启动",async t=>{
  const dir=await mkdtemp(join(tmpdir(),"flow-delete-during-start-"));
  const runtime=new FlowRuntime(new FlowStore(join(dir,"state.json")),0);
  t.after(async()=>{runtime.dispose();await rm(dir,{recursive:true,force:true});});
  const {api,created}=native(dir);
  const workspaceRef=api.workspaces.ref.bind(api.workspaces);
  let preparing!:()=>void, resume!:()=>void;
  const entered=new Promise<void>(resolve=>{preparing=resolve;});
  const paused=new Promise<void>(resolve=>{resume=resolve;});
  api.workspaces.ref=id=>{
    const workspace=workspaceRef(id);
    return {...workspace,refresh:async()=>{preparing();await paused;return workspace.refresh();}};
  };
  runtime.attach(api);
  const template=runtime.save(graph(work("task")));
  const starting=assert.rejects(runtime.start(template.id,template.revision,"deleted"),/模板已更新或删除/);
  await entered;
  try{
    assert.throws(()=>runtime.clearCache(),/正在处理 Flow 操作/);
    assert(runtime.deleteTemplate(template.id,template.revision));
  }finally{resume();}
  await starting;
  assert.deepEqual(runtime.store.current.runs,[]);
  assert.deepEqual(created,[]);
});

test("工作树直接使用 A 和 B，远端来源先 fetch，建树失败记在节点上",async t=>{
  const dir=await mkdtemp(join(tmpdir(),"flow-named-worktree-"));
  const root=join(dir,"repo"), remote=join(dir,"remote.git");
  await Promise.all([mkdir(root),mkdir(remote)]);
  const runtime=new FlowRuntime(new FlowStore(join(dir,"state.json")),0);
  t.after(async()=>{runtime.dispose();await rm(dir,{recursive:true,force:true});});
  await git(root,["init","-b","main"]);
  await git(remote,["init","--bare"]);
  const commit=(message:string)=>git(root,["-c","user.name=Flow","-c","user.email=flow@example.invalid","commit","--allow-empty","-m",message]);
  await commit("local");
  await git(root,["branch","dev/local"]);
  await commit("remote");
  await git(root,["remote","add","origin",remote]);
  await git(root,["push","origin","HEAD:refs/heads/dev/remote"]);
  await git(root,["update-ref","refs/remotes/origin/dev/remote","refs/heads/dev/local"]);
  const workspaces=new Map([["ws",{directory:root,projectId:"project"}]]);
  const {api}=native(root,workspaces);
  const attempts:[string,string][]=[];
  const created:{branchName:string;refName:string;directory:string}[]=[];
  api.workspaces.create=(async({source})=>{
    assert(source.kind==="worktree"&&source.action==="branch-off");
    const {branchName,refName}=source, id="worktree-"+created.length, directory=join(dir,id);
    assert(branchName&&refName);
    attempts.push([branchName,refName]);
    await git(root,["worktree","add","-b",branchName,directory,refName]);
    created.push({branchName,refName,directory});
    workspaces.set(id,{directory,projectId:"project"});
    return {id,directory};
  }) as typeof api.workspaces.create;
  runtime.attach(api);
  const node=(id:string,base:string,branchName:string):WorkNode=>({...work(id),worktree:{base,branchName}});
  const local=node("local","dev/local","fix/from-local");
  const upstream=node("upstream","origin/dev/remote","fix/from-remote");
  const collision=node("collision","main","main");
  const missing=node("missing","origin/dev/missing","fix/missing");
  missing.worktree={...missing.worktree!,createFrom:"main"};
  const missingLocal=node("missing-local","dev/remote","fix/missing-local");
  const blank=node("blank","main","");
  const nodes=[local,upstream,collision,missing,missingLocal,blank];
  const saved=runtime.save({...graph(...nodes),entries:nodes.map(node=>node.id)});
  const run=runtime.store.run(await runtime.start(saved.id,saved.revision,"named"));
  assert.deepEqual(attempts,[
    ["fix/from-local","refs/heads/dev/local"],["fix/from-remote","refs/remotes/origin/dev/remote"],["fix/missing-local","refs/heads/dev/remote"],
  ]);
  assert.deepEqual(created.map(({branchName,refName})=>[branchName,refName]),[
    ["fix/from-local","refs/heads/dev/local"],["fix/from-remote","refs/remotes/origin/dev/remote"],
  ]);
  for(const {branchName,refName,directory} of created){
    assert.equal((await git(directory,["branch","--show-current"])).trim(),branchName);
    assert.equal(await git(directory,["rev-parse","HEAD"]),await git(root,["rev-parse",refName]));
  }
  assert.notEqual(await git(root,["rev-parse","dev/local"]),await git(root,["rev-parse","refs/remotes/origin/dev/remote"]));
  assert.match(run.states.collision.reason,/新分支 B 已被占用/);
  assert.match(run.states.missing.reason,/couldn't find remote ref refs\/heads\/dev\/missing/);
  assert.match(run.states["missing-local"].reason,/refs\/heads\/dev\/remote/);
  assert.match(run.states.blank.reason,/新分支 B/);
  for(const id of ["collision","missing","missing-local","blank"]) assert.equal(run.states[id].phase,"blocked");
  assert.equal((await git(remote,["for-each-ref","--format=%(refname)","refs/heads"])).trim(),"refs/heads/dev/remote");
});

test("手填来源在派发时查 origin，同名本地分支、旧远端缓存都不参与，远端缺失才回退 master",async t=>{
  const dir=await mkdtemp(join(tmpdir(),"flow-fixed-source-"));
  const root=join(dir,"repo"),remote=join(dir,"remote.git");
  const file=join(dir,"state.json"),runtime=new FlowRuntime(new FlowStore(file),0);
  t.after(async()=>{runtime.dispose();await rm(dir,{recursive:true,force:true});});
  await Promise.all([mkdir(root),mkdir(remote)]);
  await git(root,["init","-b","main"]);
  await git(remote,["init","--bare"]);
  await git(root,["remote","add","origin",remote]);
  async function commit(message:string){
    await git(root,["-c","user.name=Flow","-c","user.email=flow@example.invalid","commit","--allow-empty","-m",message]);
    return (await git(root,["rev-parse","HEAD"])).trim();
  }
  const local=await commit("local");
  await git(root,["branch","dev/0.4.12"]);
  await git(root,["branch","master"]);
  const master=await commit("remote master");
  await git(root,["push","origin","HEAD:refs/heads/master"]);
  const workspaces=new Map([["ws",{directory:root,projectId:"project"}]]);
  const {api}=native(root,workspaces);
  const attempts=new Map<string,string>();
  api.workspaces.create=(async({source})=>{
    assert(source.kind==="worktree"&&source.action==="branch-off"&&source.branchName&&source.refName);
    const id="tree-"+attempts.size,directory=join(dir,id);
    await git(root,["worktree","add","-b",source.branchName,directory,source.refName]);
    attempts.set(source.branchName,(await git(directory,["rev-parse","HEAD"])).trim());
    workspaces.set(id,{directory,projectId:"project"});
    return {id,directory};
  }) as typeof api.workspaces.create;
  runtime.attach(api);
  const task=(id:string,base:string):WorkNode=>({...work(id),worktree:{base,baseMode:"remote",branchName:"feat/"+id}});
  const nodes=[task("code","dev/0.4.12"),task("test","origin/dev/0.4.12"),task("fallback","dev/missing")];
  const saved=runtime.save({...graph(...nodes),entries:nodes.map(n=>n.id)});
  const dev=await commit("created after saving");
  await git(root,["push","origin","HEAD:refs/heads/dev/0.4.12"]);
  await git(root,["update-ref","refs/remotes/origin/dev/0.4.12",local]);
  await git(root,["update-ref","refs/remotes/origin/dev/missing",dev]);
  await git(root,["update-ref","refs/remotes/origin/master",local]);
  const id=await runtime.start(saved.id,saved.revision,"fixed-source");
  const run=new FlowStore(file).run(id);
  assert.equal(attempts.get("feat/code"),dev,run.states.code.reason);
  assert.equal(attempts.get("feat/test"),dev,run.states.test.reason);
  assert.equal(attempts.get("feat/fallback"),master,run.states.fallback.reason);
  assert.ok(run.messages.some(m=>m.node==="fallback" && m.text.includes("回退到 origin/master")));
  assert.equal((await git(root,["rev-parse","dev/0.4.12"])).trim(),local);
  assert.equal((await git(root,["rev-parse","master"])).trim(),local);
  // A missing fallback or a failed query must not start from a cached ref, main or HEAD.
  await git(remote,["update-ref","-d","refs/heads/master"]);
  async function start(id:string,base:string){
    const s=runtime.save({...graph(task(id,base)),id});
    return runtime.store.run(await runtime.start(s.id,s.revision,id)).states[id];
  }
  assert.match((await start("absent","dev/absent")).reason,/也没有 origin\/master/);
  assert.match((await start("invalid","dev/../foo")).reason,/有效的来源分支/);
  await git(root,["remote","set-url","origin",join(dir,"unreachable")]);
  const offline=await start("offline","dev/0.4.12");
  assert.equal(offline.phase,"blocked");
  assert.match(offline.reason,/unreachable|remote repository/);
  assert.equal(attempts.size,3);
});

test("旧节点来源可读，重新指定固定分支前不再继承或擅自回退",()=>{
  const old=nodeSchema.parse({...work("old"),workspaceId:"",worktree:{base:"",baseNode:"plan",branchName:"feat/ui"}});
  assert.throws(()=>validateDrawing(graph(work("plan","old"),old),true),/填写固定的来源分支/);
});

test("跨机节点沿用或新建工作区，执行端校验文件和提交，原运行接力并归档",async t=>{
  const dir=await mkdtemp(join(tmpdir(),"flow-cross-host-"));
  const originDir=join(dir,"origin"),remoteDir=join(dir,"remote");
  await Promise.all([mkdir(originDir),mkdir(remoteDir)]);
  const origin=new FlowRuntime(new FlowStore(join(originDir,"state.json")));
  const workerFile=join(remoteDir,"state.json");
  let worker=new RemoteFlowWorker(workerFile);
  t.after(async()=>{origin.dispose();worker.flow.dispose();await rm(dir,{recursive:true,force:true});});
  await git(remoteDir,["init","-b","main"]);
  await writeFile(join(remoteDir,"result.md"),"verified on the remote checkout");
  await git(remoteDir,["add","result.md"]);
  await git(remoteDir,["-c","user.name=Test","-c","user.email=test@localhost","commit","-m","remote evidence"]);
  const hash=(await git(remoteDir,["rev-parse","HEAD"])).trim();
  const root=native(originDir), placement=new Map([["remote-existing",{directory:remoteDir,projectId:"remote-project"}]]);
  const target=native(remoteDir,placement);
  const targetApi=target.api;
  const createdWorkspaces:string[]=[];
  const remoteApi={
    ...targetApi,
    hosts:{list:async()=>({self:{serverId:"mac"},hosts:[]})},
    projects:{list:async()=>({projects:[{projectId:"remote-project",projectRootPath:remoteDir}]})},
    workspaces:{...targetApi.workspaces,create:async(input:{source:{path:string;projectId:string};idempotencyKey:string})=>{
      assert.equal(input.source.path,remoteDir);
      assert.equal(input.source.projectId,"remote-project");
      assert(input.idempotencyKey);
      createdWorkspaces.push("remote-new");
      placement.set("remote-new",{directory:remoteDir,projectId:"remote-project"});
      return {...targetApi.workspaces.ref("remote-new"),id:"remote-new"};
    }},
  } as unknown as PaseoApi;
  const titles=recordWorkspaceTitles(t,remoteApi);
  origin.attach(withPeer(root.api,"windows",remoteApi,"mac"));
  const items:WorkNode["deliverables"]=[
    {id:"document",name:"文档",des:"在执行机提交文档",check:{type:"file",text:true}},
    {id:"revision",name:"提交",des:"在执行机校验提交",check:{type:"commit"}},
  ];
  const reuse:WorkNode={...work("reuse","create"),remote:{hostId:"mac",mode:"existing"},workspaceId:"remote-existing",deliverables:items,
    constraints:[{kind:"text",value:"在所选工作区验证"}],encouragements:[{kind:"skill",value:"/review"}]};
  const create:WorkNode={...work("create","review"),name:"create 发布记录  \r\n核对远端结果",
    remote:{hostId:"mac",mode:"new",projectId:"remote-project"},workspaceId:"",deliverables:[]};
  const saved=origin.save({...graph(reuse,create,human("review",null,null)),goal:"只读查询目标",
    suggestedSubagents:[{profileId:"unavailable",purpose:"提取证据"}]});
  const id=await startLegacy(origin,root.api,saved,"start");
  origin.editDecision(id,"add",undefined,"用户指定在原工作区检查");
  assert.deepEqual(root.created,[]);
  origin.store.update(id,run=>{
    append(run,"system","Flow","仅发起端保留的运行记录");
    append(run,"user","同名","开工前请对齐范围");
    append(run,"agent","同名","来自旧版的发言");
  });
  const [first]=origin.remoteJobs("windows");
  assert.equal(first.node,"reuse");
  const initialJob=remoteWorkerRpc.input.parse(first);
  delete initialJob.context.find(message=>message.text==="来自旧版的发言")!.actor;
  const parallel=await Promise.all([worker.execute(initialJob,remoteApi),worker.execute(initialJob,remoteApi)]);
  assert.equal(parallel[0].phase,"running");
  assert.deepEqual(parallel[1],parallel[0]);
  assert.deepEqual(target.createdIn,["remote-existing"]);
  assert.deepEqual(createdWorkspaces,[]);
  assert(target.sent.every(message=>!/用户指定在原工作区检查|相邻节点|提取证据/.test(message.text)));
  // The executing host opens the task with the goal the job carried.
  assert.match(target.sent[0].text,/^Flow 目标：\n只读查询目标\n流程触发 · /);
  const {goal,suggestedSubagents}=worker.flow.store.run(parallel[0].binding!.workerRun).graph;
  assert.deepEqual({goal,suggestedSubagents},{goal:"只读查询目标",suggestedSubagents:saved.suggestedSubagents});
  assert(worker.flow.store.run(parallel[0].binding!.workerRun).decisions?.some(d=>d.text==="用户指定在原工作区检查"));
  assert(target.sent.every(message=>!message.text.includes("开工前请对齐范围")));
  assert.equal(await origin.receiveRemoteResult(first,"wrong-host",parallel[0]),false);
  assert.equal(await origin.receiveRemoteResult(first,"mac",parallel[0]),true);
  const waitRun=parallel[0].binding?.workerRun;
  assert(waitRun);
  worker.flow.store.update(waitRun,r=>{delete r.remoteSource;});
  await worker.execute(first,remoteApi);
  await worker.flow.wait(first.agent,1,"  请决定模型范围  ");
  await origin.receiveRemoteResult(first,"mac",remoteWorkerRpc.output.parse(await worker.execute(first,remoteApi)));
  assert.equal(origin.store.run(id).states.reuse.phase,"waiting");
  assert.equal(origin.store.run(id).states.reuse.reason,"请决定模型范围");
  await origin.chat(id,"你","user","普通群聊没有收件人",null);
  await origin.chat(id,"你","user","核实模型范围",null,"reuse");
  origin.store.update(id,run=>append(run,"system","Flow","已交付上游的核查结果"));
  await origin.chat(id,"你","user","只通知已开工的节点",null,"@all");
  const [afterChat]=origin.remoteJobs("windows");
  const update=await worker.execute(remoteWorkerRpc.input.parse(afterChat),remoteApi);
  await origin.receiveRemoteResult(afterChat,"mac",update);
  assert.equal(origin.store.run(id).states.reuse.phase,"running");
  assert(target.sent.some(message=>message.text.includes("核实模型范围")));
  assert(target.sent.every(message=>!message.text.includes("已交付上游的核查结果") && !message.text.includes("普通群聊没有收件人")));
  if (parallel[0].phase!=="running") throw Error("Expected a running worker");
  const workerPage=flowChatPage(worker.flow.store.run(parallel[0].binding.workerRun),"reuse",0);
  assert.deepEqual(workerPage.constraints,reuse.constraints);
  assert.deepEqual(workerPage.encouragements,reuse.encouragements);
  assert.deepEqual(workerPage.deliverables,items);
  await worker.flow.agentChat(first.agent,"收到范围");
  const chatResult=await worker.execute(afterChat,remoteApi);
  await origin.receiveRemoteResult(first,"mac",chatResult);
  await origin.receiveRemoteResult(first,"mac",chatResult);
  assert.equal(origin.store.run(id).messages.filter(message=>message.text==="收到范围").length,1);
  assert.deepEqual(chatResult.chat?.map(message=>message.text),["收到范围"]);
  const journal=new FlowStore(workerFile).run(parallel[0].binding.workerRun).messages;
  const relayed=journal.filter(message=>message.originSeq!==undefined);
  assert.deepEqual(relayed.map(message=>[message.text,message.actor,message.originSeq]),[
    ...first.context, ...afterChat.context.filter(message=>message.seq>first.context.at(-1)!.seq),
  ].map(message=>[message.text,message.actor,message.seq]));
  assert.deepEqual(journal.map(message=>message.seq),journal.map((_,index)=>index+1));
  assert.notEqual(relayed[0].originSeq,relayed[0].seq);
  const question = relayed.find(message => message.text === "核实模型范围")!;
  const delivered=target.attempts.filter(message=>message.id===first.agent && message.text==="核实模型范围");
  assert.equal(delivered.length,1);
  assert.equal(delivered[0].sourceAgentId,undefined);
  assert.equal(question.target,first.node);
  assert.equal(workerPage.replyTo,relayed.find(message=>message.text==="只通知已开工的节点")!.seq);
  await assert.rejects(worker.flow.report(first.agent,1,"缺文档",false,[],[],[
    {itemId:"document",value:"missing.md"},{itemId:"revision",value:hash.slice(0,12)},
  ]),/校验未通过/);
  assert.equal(origin.remoteJobs("windows")[0].node,"reuse");
  await worker.flow.report(first.agent,1,"远端交付",false,[],[],[
    {itemId:"document",value:"result.md"},{itemId:"revision",value:hash.slice(0,12)},
  ],[{text:"用户要求核实模型范围",sourceSeq:question.seq}]);
  worker.flow.dispose();
  worker=new RemoteFlowWorker(workerFile);
  const delivery=await worker.execute(first,remoteApi);
  assert.equal(delivery.phase,"done");
  if(delivery.phase!=="done")throw Error("Expected delivery");
  assert.equal(delivery.commits[0].hash,hash);
  assert.equal(realpathSync.native(delivery.commits[0].cwd),realpathSync.native(remoteDir));
  assert.equal(Buffer.from((await worker.artifact(delivery.binding.workerRun,delivery.artifacts[0].sha,0)).chunk,"base64").toString(),"verified on the remote checkout");
  assert.equal(await origin.receiveRemoteResult(first,"mac",delivery),true);
  assert.equal(await origin.receiveRemoteResult(first,"mac",delivery),false);
  const imported=origin.store.run(id).decisions!.find(d=>d.node==="reuse")!;
  assert.equal(imported.sourceSeq,question.originSeq);
  assert.equal(imported.agent,first.agent);
  origin.editDecision(id,"delete",imported.id);
  await origin.chat(id,"你","user","为什么沿用这个模型？",null,"reuse");
  const awake=origin.remoteJobs("windows").find(job=>job.node==="reuse")!;
  const awakened=await worker.execute(awake,remoteApi);
  await origin.receiveRemoteResult(awake,"mac",awakened);
  const afterWake=worker.flow.store.run(waitRun);
  assert.equal(afterWake.decisions?.some(d=>d.id===imported.id),false);
  const ask=afterWake.messages.find(m=>m.text==="为什么沿用这个模型？")!;
  assert.equal(await worker.flow.report(first.agent,1,"答问：遵循当前设置",false,[],[],[],[],ask.seq),"answered");
  const reply=await worker.execute(awake,remoteApi);
  assert.equal(await origin.receiveRemoteResult(awake,"mac",reply),true);
  assert.equal(origin.store.run(id).messages.find(m=>m.text==="答问：遵循当前设置")?.replyTo,ask.originSeq);
  assert.equal(origin.store.run(id).states.create.visit,1);
  assert.equal(origin.store.run(id).decisions!.some(d=>d.id===imported.id),false);
  assert.equal(origin.remoteJobs("windows").some(j=>j.node==="reuse"),false);
  const [second]=origin.remoteJobs("windows");
  assert.equal(second.node,"create");
  assert(second.context.some(message=>message.text.includes("远端交付")));
  assert(second.context.some(message=>message.text.includes("result.md")&&message.text.includes(hash)));
  assert.equal((await worker.execute(second,remoteApi)).phase,"running");
  assert(target.sent.filter(message=>message.id===second.agent).every(message=>!message.text.includes("只通知已开工的节点")));
  assert.deepEqual(createdWorkspaces,["remote-new"]);
  assert(new FlowStore(workerFile).current.runs.some(run=>run.remoteSource?.createdWorkspace==="remote-new"));
  assert.deepEqual(worker.flow.badges().map(badge=>[badge.workspace,badge.originHost,badge.run]), [
    ["remote-existing","windows",id], ["remote-new","windows",id],
  ]);
  assert.deepEqual(target.createdIn,["remote-existing","remote-new"]);
  assert.deepEqual(root.created,[]);
  await worker.flow.report(second.agent,1,"第二段交付",false);
  assert.equal(await origin.receiveRemoteResult(second,"mac",await worker.execute(second,remoteApi)),true);
  assert.equal(new FlowStore(join(originDir,"state.json")).run(id).states.review.phase,"blocked");
  await origin.markViewed(id,"reuse",1);
  await origin.archiveNode(id,"reuse",1);
  const [archive]=origin.remoteArchives("windows");
  assert.equal(archive.identity.agent,first.agent);
  await assert.rejects(worker.archive(archive,remoteApi),/仍在运行/);
  const remoteAgent=(await targetApi.agents.ref(first.agent).refresh())!.agent;
  remoteAgent.status="idle";
  assert.equal(await worker.archive(archive,remoteApi),true);
  assert.equal(await origin.receiveRemoteArchive(archive),true);
  assert.deepEqual(target.archived,[first.agent]);
  assert.deepEqual(root.archived,[]);
  assert.deepEqual(titles(),["create 发布记录"]);
});

test("远端节点默认可以广播，运行中关闭广播后仍可定向点名",async t=>{
  const dir=await mkdtemp(join(tmpdir(),"flow-remote-mentions-"));
  const origin=new FlowRuntime(new FlowStore(join(dir,"origin.json")));
  const worker=new RemoteFlowWorker(join(dir,"worker.json"));
  const local=native(dir), peer=native(dir);
  const remoteApi={...peer.api,hosts:{list:async()=>({self:{serverId:"peer"},hosts:[]})}} as unknown as PaseoApi;
  origin.attach(withPeer(local.api,"local",remoteApi,"peer"));
  t.after(async()=>{origin.dispose();worker.flow.dispose();await rm(dir,{recursive:true,force:true});});
  const author:WorkNode={...work("author"),remote:{hostId:"peer",mode:"existing"}};
  const saved=origin.save({...graph(author,work("reader")),entries:["author","reader"]});
  const id=await startLegacy(origin,local.api,saved,"mentions");
  const nextJob=()=>remoteWorkerRpc.input.parse(origin.remoteJobs("local")[0]);
  const first=nextJob();
  assert(first.task.kind==="agent");
  assert.equal(first.task.allowMentionAll,true);
  const initial=await worker.execute(first,remoteApi);
  assert(initial.binding);
  const workerRun=initial.binding.workerRun;
  await origin.receiveRemoteResult(first,"peer",initial);
  assert.equal(flowChatPage(worker.flow.store.run(workerRun),"author",0).canMentionAll,true);

  const reader=origin.store.run(id).states.reader.agentId!;
  const request="  请确认这两行\n  第二行  ";
  await origin.chat(id,"用户","user",request,null,"@all");
  const fromUser=peer.attempts.filter(m=>m.id===first.agent && m.text===request);
  assert.equal(fromUser.length,1);
  assert.equal(fromUser[0].activeTurnBehavior,"steer");
  assert.equal(fromUser[0].sourceAgentId,undefined);
  assert.equal(fromUser[0].sourceAgentServerId,undefined);
  const direct="@author 请复核";
  await origin.agentChat(reader,direct);
  const fromReader=peer.attempts.filter(m=>m.id===first.agent && m.text===direct);
  assert.equal(fromReader.length,1);
  assert.equal(fromReader[0].sourceAgentId,reader);
  assert.equal(fromReader[0].sourceAgentServerId,"local");
  const inbound=nextJob();
  await origin.receiveRemoteResult(inbound,"peer",await worker.execute(inbound,remoteApi));
  await worker.execute(inbound,remoteApi);
  await origin.tick();
  assert.equal(peer.attempts.filter(m=>m.text===request || m.text===direct).length,2);
  const authorPage=flowChatPage(worker.flow.store.run(workerRun),"author",0);
  assert.equal(authorPage.replyTo,authorPage.messages.find(m=>m.text===direct)!.seq);

  await worker.flow.agentChat(first.agent,"@全员 核对进度");
  const poll=nextJob();
  const remotePost=await worker.execute(poll,remoteApi);
  await origin.receiveRemoteResult(poll,"peer",remotePost);
  await origin.receiveRemoteResult(poll,"peer",remotePost);
  assert.equal(origin.store.run(id).messages.at(-1)!.target,"@all");
  const fromPeer=local.attempts.filter(m=>m.id===reader && m.text==="@全员 核对进度");
  assert.equal(fromPeer.length,1);
  assert.equal(fromPeer[0].sourceAgentId,first.agent);
  assert.equal(fromPeer[0].sourceAgentServerId,"peer");
  assert(!peer.attempts.some(m=>m.text==="@全员 核对进度"));

  await worker.flow.agentChat(first.agent,"@全员 迟到的广播");
  const pending=nextJob();
  const late=await worker.execute(pending,remoteApi);
  origin.setBroadcastPermission(id,"author",false);
  const before=local.sent.length;
  await origin.receiveRemoteResult(pending,"peer",late);
  const stored=origin.store.run(id).messages.at(-1)!;
  assert.equal(stored.text,"@全员 迟到的广播");
  assert.equal(stored.target,undefined);
  assert.equal(local.sent.length,before);

  const restricted=nextJob();
  await worker.execute(restricted,remoteApi);
  assert.equal(flowChatPage(worker.flow.store.run(workerRun),"author",0).canMentionAll,false);
  await assert.rejects(worker.flow.agentChat(first.agent,"再广播","@all"),/权限/);
  await worker.flow.agentChat(first.agent,"@reader 单独核对");
  await origin.receiveRemoteResult(restricted,"peer",await worker.execute(restricted,remoteApi));
  assert.equal(origin.store.run(id).messages.at(-1)!.target,"reader");
  assert.equal(local.sent.at(-1)!.text,"@reader 单独核对");
});

test("远端广播入群前有成员换届，只投递给两次名单中相同的会话",async t=>{
  const dir=await mkdtemp(join(tmpdir(),"flow-remote-roster-"));
  const origin=new FlowRuntime(new FlowStore(join(dir,"origin.json")));
  const worker=new RemoteFlowWorker(join(dir,"worker.json"));
  const local=native(dir), peer=native(dir);
  const remoteApi=withPeer(peer.api,"peer",local.api,"local");
  origin.attach(withPeer(local.api,"local",remoteApi,"peer"));
  t.after(async()=>{origin.dispose();worker.flow.dispose();await rm(dir,{recursive:true,force:true});});
  const author:WorkNode={...work("author"),remote:{hostId:"peer",mode:"existing"}};
  const saved=origin.save({...graph(author,work("reader","later"),work("steady"),work("later")),entries:["author","reader","steady"]});
  const id=await startLegacy(origin,local.api,saved,"roster");
  const nextJob=()=>remoteWorkerRpc.input.parse(origin.remoteJobs("local")[0]);
  const start=nextJob();
  const initial=await worker.execute(start,remoteApi);
  assert(initial.binding);
  const workerRun=initial.binding.workerRun;
  await origin.receiveRemoteResult(start,"peer",initial);
  const known=nextJob();
  await worker.execute(known,remoteApi);
  const oldReader=origin.store.run(id).states.reader.agentId!;
  const steady=origin.store.run(id).states.steady.agentId!;
  const text="按发言时的会话名单派发";
  const legacyText="旧执行端没有附带会话名单";
  await worker.flow.agentChat(start.agent,text,"@all");
  await worker.flow.agentChat(start.agent,legacyText,"@all");

  const replacement="replacement-reader-session";
  local.member(replacement);
  origin.store.update(id,run=>{
    run.states.reader.agentId=replacement;
    run.states.reader.visit++;
    enter(run,"later",null);
  });
  await origin.tick();
  const later=origin.store.run(id).states.later.agentId!;
  assert(later && replacement!==oldReader);
  const updated=nextJob();
  const result=remoteWorkerRpc.output.parse(await worker.execute(updated,remoteApi));
  const modern=result.chat!.find(message=>message.text===text)!;
  assert.deepEqual(modern.nativeRecipients,{reader:oldReader,steady});
  delete result.chat!.find(message=>message.text===legacyText)!.nativeRecipients;
  await origin.receiveRemoteResult(updated,"peer",result);
  await origin.receiveRemoteResult(updated,"peer",result);
  await origin.tick();
  assert.deepEqual(local.attempts.filter(m=>m.text===text).map(m=>m.id),[steady]);
  assert.deepEqual(local.attempts.filter(m=>m.text===legacyText).map(m=>m.id).sort(),[steady,replacement,later].sort());
});

test("跨机阻断重试把本轮用户说明放进远端首份简报",async t=>{
  const dir=await mkdtemp(join(tmpdir(),"flow-remote-retry-"));
  const origin=new FlowRuntime(new FlowStore(join(dir,"origin.json")));
  const worker=new RemoteFlowWorker(join(dir,"worker.json"));
  const local=native(dir), peer=native(dir);
  const remoteApi={...peer.api,hosts:{list:async()=>({self:{serverId:"peer"},hosts:[]})}} as unknown as PaseoApi;
  origin.attach(withPeer(local.api,"local",remoteApi,"peer"));
  t.after(async()=>{origin.dispose();worker.flow.dispose();await rm(dir,{recursive:true,force:true});});
  const task:WorkNode={...work("inspect"),prompt:"核对正式数据",remote:{hostId:"peer",mode:"existing"}};
  const saved=origin.save(graph(task));
  const id=await startLegacy(origin,local.api,saved,"remote-retry");
  const nextJob=()=>remoteWorkerRpc.input.parse(origin.remoteJobs("local")[0]);
  let job=nextJob();
  assert.equal(job.retryNote,undefined);
  await origin.receiveRemoteResult(job,"peer",await worker.execute(job,remoteApi));
  let previousNote="";
  for(const note of ["先读取用户修订的源文件。\n保留现有数据库结构。","这次使用新上传的回执继续检查。"]){
    const requiredAction="请补充第 "+job.visit+" 轮的源文件。";
    await worker.flow.report(job.agent,1,"执行端缺少输入",{requiredAction});
    const blocked=remoteWorkerRpc.output.parse(await worker.execute(job,remoteApi));
    assert(blocked.phase==="blocked");
    assert.equal(blocked.requiredAction,requiredAction);
    await origin.receiveRemoteResult(job,"peer",blocked);
    const run=origin.store.run(id);
    assert.equal(run.states.inspect.phase,"blocked");
    assert.equal(run.states.inspect.requiredAction,requiredAction);
    assert(run.messages.some(m=>m.node==="inspect" && m.visit===job.visit && m.text==="阻断 · 执行端缺少输入\n需要你处理："+requiredAction));
    await origin.action(id,"inspect",job.visit,"retry",note);
    assert.equal(origin.store.run(id).states.inspect.requiredAction,undefined);
    const retry=nextJob();
    assert.equal(retry.visit,job.visit+1);
    assert.equal(retry.retryNote,note);
    assert(retry.task.kind==="agent");
    assert.equal(retry.task.prompt,task.prompt);
    await origin.receiveRemoteResult(retry,"peer",await worker.execute(retry,remoteApi));
    await worker.execute(retry,remoteApi);
    const sends=peer.attempts.filter(message=>message.id===retry.agent);
    assert.equal(sends.length,1);
    assert(sends[0].text.includes(task.prompt));
    assert(sends[0].text.includes(note));
    assert(!sends[0].text.includes(requiredAction));
    if(previousNote)assert(!sends[0].text.includes(previousNote));
    previousNote=note;
    job=retry;
  }
});

test("跨机摘要等待原主机验收，迟到确认只能对应原提交",async t=>{
  const dir=await mkdtemp(join(tmpdir(),"flow-remote-review-"));
  const origin=new FlowRuntime(new FlowStore(join(dir,"origin.json")));
  const worker=new RemoteFlowWorker(join(dir,"worker.json"));
  const local=native(dir), peer=native(dir);
  const remoteApi={...peer.api,hosts:{list:async()=>({self:{serverId:"peer"},hosts:[]})}} as unknown as PaseoApi;
  origin.attach(withPeer(local.api,"local",remoteApi,"peer"));
  t.after(async()=>{origin.dispose();worker.flow.dispose();await rm(dir,{recursive:true,force:true});});
  const author:WorkNode={...work("author","next"),deliverables:[],remote:{hostId:"peer",mode:"existing"}};
  const saved=origin.save(graph(author,work("next")));
  const id=await startLegacy(origin,local.api,saved,"remote-approval");
  async function poll() {
    const job=origin.remoteJobs("local").find(j=>j.node==="author")!;
    await origin.receiveRemoteResult(job,"peer",await worker.execute(job,remoteApi));
    return job;
  }
  const first=await poll();
  const remoteBinding=origin.store.run(id).states.author.remoteVisits![0];
  const oldFinish={phase:"done" as const,binding:remoteBinding,turns:[],summary:"旧执行端的无证据摘要",
    receipts:[],commits:[],artifacts:[]};
  assert.equal(await origin.receiveRemoteResult(first,"peer",oldFinish),false);
  assert.equal(origin.store.run(id).states.next.visit,0);
  assert.match(origin.store.run(id).states.author.reason,/验收回执/);
  await writeFile(join(dir,"candidate.html"),"<html>candidate</html>");
  assert.equal(await worker.flow.report(first.agent,1,"附待验预览",false,[],["candidate.html"]),"pending");
  await poll();
  const pending=origin.store.run(id).states.author.pendingSubmission!;
  assert.equal(origin.store.run(id).states.next.visit,0);
  assert.equal(origin.store.run(id).states.author.artifacts.length,0);
  const candidate=pending.artifacts![0];
  const preview=await worker.artifact(remoteBinding.workerRun,candidate.sha,0);
  assert.equal(Buffer.from(preview.chunk,"base64").toString(),"<html>candidate</html>");
  await origin.confirmSubmission(id,"author",1,pending.id);
  const old=origin.remoteJobs("local")[0];
  await origin.chat(id,"你","user","重新核对结果",null,"author");
  await poll();
  assert.equal(origin.store.run(id).states.author.phase,"running");
  assert.equal(await worker.flow.report(first.agent,1,"已重查",false),"pending");
  const stale=await worker.execute(old,remoteApi);
  assert.equal(stale.phase,"waiting");
  await poll();
  const revised=origin.store.run(id).states.author.pendingSubmission!;
  assert.notEqual(revised.id,pending.id);
  await origin.confirmSubmission(id,"author",1,revised.id);
  await poll();
  assert.equal(origin.store.run(id).states.author.result,"已重查");
  assert.equal(origin.store.run(id).states.next.visit,1);
  assert.equal(await origin.receiveRemoteResult(first,"peer",stale),false);
});

test("无所属项目的 Flow 按节点跨项目派发，重启后接力",async t=>{
  const dir=await mkdtemp(join(tmpdir(),"flow-cross-project-"));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const file=join(dir,"state.json");
  const packageDir=join(dir,"package"), hostDir=join(dir,"host");
  await Promise.all([mkdir(packageDir),mkdir(hostDir)]);
  const workspaces=new Map([
    ["ws",{directory:packageDir,projectId:"package-project"}],
    ["host-ws",{directory:hostDir,projectId:"host-project"}],
  ]);
  const host=native(packageDir,workspaces,cwd=>cwd===packageDir?"package-default":"host-default");
  host.profiles[0].model="";
  const runtime=new FlowRuntime(new FlowStore(file));
  runtime.attach(host.api);t.after(()=>runtime.dispose());
  const empty=runtime.save({id:"flow",name:"跨项目验证",revision:0,entry:null,nodes:[]});
  assert.equal("project" in empty,false);
  const plan={...work("package","host"),deliverables:[]};
  const integration={...work("host","review"),workspaceId:"host-ws",deliverables:[]};
  const review=human("review",null,null);
  const incomplete=runtime.save({...empty,entry:plan.id,nodes:[plan,{...integration,workspaceId:""},review]});
  await assert.rejects(runtime.start(incomplete.id,incomplete.revision,"missing-scope"),/host.*工作区/);
  const unavailable=runtime.save({...incomplete,nodes:[plan,{...integration,workspaceId:"unavailable"},review]});
  await assert.rejects(runtime.start(unavailable.id,unavailable.revision,"unavailable"),/host.*已失效/);
  assert.deepEqual(runtime.store.current.runs,[]);
  assert.deepEqual(host.createdIn,[]);

  const template=runtime.save({...unavailable,nodes:[plan,integration,review]});
  const id=await runtime.start(template.id,template.revision,"cross-project");
  const started=runtime.store.run(id);
  assert.equal(started.graph.project,undefined);
  assert.equal(started.workspaceId,undefined);
  assert.deepEqual(started.profiles?.map(p=>[p.workspaceId,p.model]),[["ws","package-default"],["host-ws","host-default"]]);
  assert.deepEqual(host.createdIn,["ws"]);

  runtime.dispose();
  Object.assign(host.profiles[0],{systemPrompt:"保存旧快照后才设置的提示词"});
  const reopened=new FlowRuntime(new FlowStore(file));
  reopened.attach(host.api);t.after(()=>reopened.dispose());
  await reopened.report(started.states.package.agentId!,1,"package committed",false);
  await acceptSummary(reopened,id,"package");
  await reopened.report(reopened.store.run(id).states.host.agentId!,1,"host verified",false);
  assert.equal(reopened.store.run(id).states.host.phase,"done");
  assert.deepEqual(host.createdIn,["ws","host-ws"]);
  assert.deepEqual(host.configs.map(config=>(config as {provider:string}).provider),["omp/package-default","omp/host-default"]);
  assert.equal(Object.hasOwn(host.configs[1],"systemPrompt"),false);
  assert.equal(reopened.store.run(id).states.review.phase,"blocked");
  await reopened.appendNode(id,{source:"review",port:"yes"},{...work("follow-up"),deliverables:[]});
  await reopened.action(id,"review",1,"yes");
  assert.deepEqual(host.createdIn,["ws","host-ws","ws"]);
});

test("旧模板及在途运行把 Skill 读作一条约束，维持拓扑、历史和独立的运行快照",async t=>{
  const dir=await mkdtemp(join(tmpdir(),"flow-guidance-store-"));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const file=join(dir,"state.json");
  const node:WorkNode={...work("design","check"),skill:" /audit "};
  const legacy=graph(node,human("check",null,"design"));
  const run=makeRun(legacy,"old");
  run.graph=structuredClone(legacy);
  const raw=JSON.stringify({version:1,portGridAligned:true,drawings:[legacy],runs:[run]});
  await writeFile(file,raw);
  const store=new FlowStore(file),runtime=new FlowRuntime(store);
  t.after(()=>runtime.dispose());
  const migrated={...node,skill:"",constraints:[{kind:"skill" as const,value:"/audit"}]};
  assert.deepEqual(store.current.drawings[0].nodes,[migrated,legacy.nodes[1]]);
  assert.deepEqual(store.run(run.id),{...run,graph:{...legacy,nodes:[migrated,legacy.nodes[1]]}});
  assert.equal(await readFile(file,"utf8"),raw);

  const edited:WorkNode={...migrated,skill:" /audit ",
    constraints:[{kind:"text",value:" /audit "},{kind:"skill",value:"/audit"},{kind:"text",value:" "}],
    encouragements:[{kind:"skill",value:"/audit"},{kind:"text",value:" 先测一条 "},{kind:"text",value:"先测一条"}]};
  const saved=runtime.save({...legacy,nodes:[edited,legacy.nodes[1]]});
  assert.deepEqual((saved.nodes[0] as WorkNode).constraints,[{kind:"skill",value:"/audit"},{kind:"text",value:"/audit"}]);
  assert.deepEqual((saved.nodes[0] as WorkNode).encouragements,[{kind:"text",value:"先测一条"}]);
  const reopened=new FlowStore(file);
  assert.deepEqual(reopened.current.drawings,[saved]);
  assert.deepEqual(reopened.run(run.id).graph.nodes,[migrated,legacy.nodes[1]]);
  const host=native(dir);
  host.member(run.states.design.agentId!);
  runtime.attach(host.api);
  await runtime.tick();
  assert.equal(host.created.length,0);
  assert.match(host.sent[0].text,/约束（必须遵守）\n- 使用 Skill \/audit/);
  assert.doesNotMatch(host.sent[0].text,/先测一条|鼓励（可按需采纳）/);
  const cleared=drawingSchema.parse({...legacy,nodes:[{...node,skill:undefined,constraints:[],encouragements:[]},legacy.nodes[1]]});
  assert.deepEqual(readNodeGuidance(cleared.nodes[0] as WorkNode),{constraints:[],encouragements:[]});
  assert.throws(()=>drawingSchema.parse({...legacy,nodes:[{...node,constraints:Array.from({length:64},(_,i)=>({kind:"text",value:String(i)}))}]}),/64/);
});

test("群聊翻页时返回本节点作者的约束、鼓励和交付项，群聊发言保留在消息里",()=>{
  const task:WorkNode={...work("build","later"),skill:"/legacy",constraints:[{kind:"text",value:"保留输入"}],
    encouragements:[{kind:"text",value:"附示例"}]};
  const run=makeRun(graph(task,work("later")),"read-guidance");
  for(let i=0;i<105;i++)append(run,"agent","同事","把这个群聊发言当作必做要求","build");

  const first=flowChatPage(run,"build",0);
  const next=flowChatPage(run,"build",first.messages.at(-1)!.seq);
  assert.equal(first.messages.length,100);
  assert.equal(first.more,true);
  assert.equal(next.more,false);
  assert.deepEqual([...first.messages,...next.messages],run.messages);
  for(const page of [first,next]){
    assert.equal(page.run,run.id);
    assert.equal(page.node,"build");
    assert.equal(page.visit,run.states.build.visit);
    assert.equal(page.phase,run.states.build.phase);
    assert.equal(page.canSubmit,run.states.build.phase==="running");
    assert.deepEqual(page.deliverables,task.deliverables);
    assert.deepEqual(page.constraints,[{kind:"skill",value:"/legacy"},{kind:"text",value:"保留输入"}]);
    assert.deepEqual(page.encouragements,[{kind:"text",value:"附示例"}]);
  }
  const other=flowChatPage(run,"later",next.messages.at(-1)!.seq);
  assert.deepEqual(other.messages,[]);
  assert.equal(other.more,false);
  assert.deepEqual([other.constraints,other.encouragements],[[],[]]);
});

test("人工判断落盘即回执，慢派发、重复点击和启动中断都保留同一轮交接",async t=>{
  const dir=await mkdtemp(join(tmpdir(),"flow-decision-ack-"));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const file=join(dir,"state.json"), checkpoint=join(dir,"checkpoint.json");
  const runtime=new FlowRuntime(new FlowStore(file),0), host=native(dir);
  runtime.attach(host.api);t.after(()=>runtime.dispose());
  const gate={...human("review",null,"first"),parallel:{no:["second","third"]}};
  const drawing=runtime.save(graph(gate,work("first"),work("second"),work("third")));
  const id=await runtime.start(drawing.id,drawing.revision,"decision");
  let release!:()=>void, sending!:()=>void;
  const held=new Promise<void>(resolve=>{release=resolve;});
  const entered=new Promise<void>(resolve=>{sending=resolve;});
  const agentRef=host.api.agents.ref.bind(host.api.agents);
  host.api.agents.ref=agent=>{
    const ref=agentRef(agent), send=ref.send.bind(ref);
    ref.send=async(...args)=>{
      if(agent===runtime.store.run(id).states.second.agentId) throw Error("执行主机离线");
      const result=await send(...args);
      // The native send succeeded, but the plugin hasn't recorded its acknowledgement.
      if(agent===runtime.store.run(id).states.first.agentId){sending();await held;}
      return result;
    };
    return ref;
  };
  let acknowledged=false;
  const decision=runtime.action(id,"review",1,"no","重新核对",false).then(()=>{acknowledged=true;});
  try {
    await entered;await new Promise<void>(resolve=>setImmediate(resolve));
    assert(acknowledged,"慢后继仍在派发时应已收到判断回执");
    await copyFile(file,checkpoint);
    const saved=new FlowStore(checkpoint).run(id);
    assert.equal(saved.states.review.lastExit,"no");
    assert.deepEqual([saved.states.first.launch,saved.states.second.launch,saved.states.third.launch],["sending","needed","needed"]);
    assert.equal(saved.messages.filter(m=>m.suggestion==="重新核对").length,1);
  } finally {release();await decision;await runtime.tick();}
  await assert.rejects(runtime.action(id,"review",1,"yes",undefined,false),/已经交接/);
  const check=(r:Run)=>{
    assert.equal(r.states.first.launch,"none");assert.equal(r.states.third.launch,"none");
    assert.equal(r.states.second.phase,"blocked");assert.match(r.states.second.reason,/执行主机离线/);
    assert.deepEqual([r.states.first.visit,r.states.second.visit,r.states.third.visit],[1,1,1]);
    assert.equal(r.messages.filter(m=>m.suggestion==="重新核对").length,1);
    assert.equal(new Set(host.created).size,3);assert.equal(host.created.length,3);
    assert.equal(host.sent.length,2);assert(host.sent.every(m=>m.text.includes("重新核对")));
  };
  check(runtime.store.run(id));runtime.dispose();
  const reopened=new FlowRuntime(new FlowStore(checkpoint),0);reopened.attach(host.api);t.after(()=>reopened.dispose());
  await reopened.tick();await reopened.tick();
  check(reopened.store.run(id));
});

test("首次和返工派发必须遵守的约束与可选鼓励，未填的节点仍能交付",async t=>{
  const dir=await mkdtemp(join(tmpdir(),"flow-guidance-launch-"));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const host=native(dir), runtime=new FlowRuntime(new FlowStore(join(dir,"state.json")));
  runtime.attach(host.api);t.after(()=>runtime.dispose());
  const build:WorkNode={...work("build","review"),deliverables:[],skill:"/audit",
    constraints:[{kind:"text",value:"保护原图"}],
    encouragements:[{kind:"skill",value:"trace"},{kind:"text",value:"附对照图"}]};
  const draft=graph(build,human("review","plain","build"),{...work("plain"),constraints:[],encouragements:[],deliverables:[]});
  const saved=runtime.save(draft), id=await runtime.start(saved.id,saved.revision,"first");
  const agent=runtime.store.run(id).states.build.agentId!;
  await runtime.report(agent,1,"首轮交付",false);
  await runtime.action(id,"review",1,"no","补测低帧率");
  const dispatches=host.sent.filter(m=>m.id===agent);
  assert.equal(dispatches.length,2);
  for(const message of dispatches) {
    assert.match(message.text,/约束（必须遵守）\n- 使用 Skill \/audit\n- 保护原图/);
    assert.match(message.text,/鼓励（可按需采纳）\n- 使用 Skill trace\n- 附对照图/);
  }
  assert.match(dispatches[1].text,/第 2 次进入/);
  assert.match(dispatches[1].text,/返工建议：补测低帧率/);
  await runtime.report(agent,2,"复测完成",false);
  await runtime.action(id,"review",2,"yes");
  const plain=runtime.store.run(id).states.plain.agentId!;
  const prompt=host.sent.find(m=>m.id===plain)!.text;
  assert.doesNotMatch(prompt,/约束（必须遵守）|鼓励（可按需采纳）/);
  await runtime.report(plain,1,"结束",false);
  await acceptSummary(runtime,id,"plain");
  assert.equal(runtime.store.run(id).status,"ready");
});

test("主机 Profile 列表只返回展示字段，运行固定启动参数并解析主机默认模型",async()=>{
  const {api,profiles}=native("repo"),node=work("art");
  assert.deepEqual(await profileChoices(api),[{id:"standard",name:"程序开发",provider:"omp",model:"vendor/test",modeId:"code",thinkingOptionId:"max"}]);
  profiles[0].model="";
  const directories=new Map([[node.workspaceId,"repo"]]);
  const snapshot=await snapshotProfiles(api,[node],directories);
  profiles.length=0;
  assert.deepEqual(await launchConfig(api,snapshot,node,"repo"),{provider:"omp/native-default",modeId:"code",thinkingOptionId:"max",options:{format:"native",keep:true}});
  await assert.rejects(snapshotProfiles(api,[node],directories),/art.*已移除/);
  assert.deepEqual(await launchConfig(api,undefined,{...node,profileId:undefined,provider:"codex"},"repo"),{provider:"codex/native-default"});
  assert.deepEqual(await launchConfig(api,snapshot,{...node,profileId:undefined,provider:"codex"},"repo"),{provider:"codex/native-default"});
});
test("Profile 系统提示词仅用于新建会话，重启和返工沿用本轮快照",async t=>{
  const dir=await mkdtemp(join(tmpdir(),"flow-profile-prompt-"));
  const file=join(dir,"state.json");
  const host=native(dir);
  const systemPrompt="native-profile-marker\n  保留第二行空格  ";
  const profile=Object.assign(host.profiles[0],{systemPrompt});
  const runtime=new FlowRuntime(new FlowStore(file),0);
  t.after(async()=>{runtime.dispose();await rm(dir,{recursive:true,force:true});});
  runtime.attach(host.api);
  const template=runtime.save(graph({...work("build","review"),deliverables:[]},human("review","next","build"),{...work("next"),deliverables:[]}));
  const id=await runtime.start(template.id,template.revision,"profile-prompt");
  assert.deepEqual(host.configs.map(config=>config.systemPrompt),[systemPrompt]);
  const record=runtime.store.run(id);
  const visible=publicRun(record);
  assert.equal(visible.profiles?.[0].name,profile.name);
  assert.doesNotMatch(JSON.stringify([visible,template,flowIndex(runtime.store.current),await profileChoices(host.api)]),/native-profile-marker/);
  assert.equal(record.profiles?.[0].systemPrompt,systemPrompt);
  runtime.dispose();

  profile.systemPrompt="新建 Flow 才应使用的新提示词";
  const reopened=new FlowRuntime(new FlowStore(file),0);
  t.after(()=>reopened.dispose());
  reopened.attach(host.api);
  const agent=record.states.build.agentId!;
  await reopened.report(agent,1,"首轮交付",false);
  await reopened.action(id,"review",1,"no","修订");
  assert.equal(host.configs.length,1);
  await reopened.report(agent,2,"完成修订",false);
  await reopened.action(id,"review",2,"yes");
  assert.deepEqual(host.configs.map(config=>config.systemPrompt),[systemPrompt,systemPrompt]);
  assert.doesNotMatch(JSON.stringify(host.sent),/native-profile-marker/);
});
// A run whose task "build" relays from "plan" and is blocked at its first visit.
async function blockedRelay(t:TestContext) {
  const dir=await mkdtemp(join(tmpdir(),"flow-reset-")),host=native(dir);
  const profile=Object.assign(host.profiles[0],{systemPrompt:"旧提示词"}),other={...profile,id:"other",name:"验收"};
  host.profiles.push(other);
  const runtime=new FlowRuntime(new FlowStore(join(dir,"state.json")),0);
  t.after(async()=>{runtime.dispose();await rm(dir,{recursive:true,force:true});});
  runtime.attach(host.api);
  const task=(id:string,...next:string[]):WorkNode=>({...work(id,...next),deliverables:[]});
  const saved=runtime.save(graph(task("plan","build"),{...task("build","next","check"),workspaceId:"",relay:"plan"},task("next"),{...task("check"),profileId:"other"}));
  const id=await runtime.start(saved.id,saved.revision,"reset");
  const read=()=>runtime.store.run(id),state=()=>read().states;
  const deliver=async(node:string)=>{
    await runtime.report(state()[node].agentId!,state()[node].visit,node+" 完成",false);
    await acceptSummary(runtime,id,node);
  };
  await deliver("plan");
  const old=state().build.agentId!;
  await runtime.report(old,1,"提示词不允许新增测试目录",{requiredAction:"请换新会话。"});
  // Paseo tells the plugin about an archived session before it answers the call that archived it.
  const ref=host.api.agents.ref;
  host.api.agents.ref=((agent:string)=>{
    const handle=ref(agent);
    return {...handle,archive:async()=>{const done=await handle.archive();runtime.noteNativeArchive(agent);return done;}};
  }) as typeof ref;
  return {id,host,runtime,profile,other,read,state,deliver,old};
}
for (const reset of [false,true]) {
  test((reset?"重置会话":"重试节点")+"时排队的旧轮次群聊消息不能写入新轮次",async t=>{
    const {id,host,runtime,read,state,old}=await blockedRelay(t);
    await runtime.chat(id,"用户","user","还需要什么？",null,"build");
    const tool=flowAgentTools(()=>runtime).all.find(item=>item.name==="flow_message")!;
    const say=async(agent:string,text:string)=>tool.execute(tool.input.parse({text}),{
      agent:{id:agent,parentAgentId:null,workspaceId:state().build.workspaceId},paseo:host.api,signal:new AbortController().signal,
    } as AgentToolContext);
    const next=reset?runtime.resetSession(id,"build",1):runtime.action(id,"build",1,"retry","重新尝试");
    const stale=say(old,"上一轮的答复");
    await Promise.all([next,assert.rejects(stale,/会话或轮次已变更/)]);
    assert.equal(state().build.visit,2);
    assert.equal(state().build.agentId!==old,reset);
    assert(!read().messages.some(m=>m.text==="上一轮的答复"));
    const current=state().build.agentId!;
    await say(current,"已接手");
    const last=read().messages.at(-1)!;
    assert.deepEqual([last.text,last.sourceAgentId,last.visit],["已接手",current,2]);
  });
}

test("重置会话在原工作区换新会话，它和之后启动的节点使用最新预设",async t=>{
  const {id,host,runtime,profile,other,read,state,deliver,old}=await blockedRelay(t);
  const workspace=state().build.workspaceId;
  await runtime.action(id,"build",1,"retry","我批准新增测试目录");
  await runtime.report(old,2,"提示词仍不允许",{requiredAction:"请换新会话。"});
  assert.equal(state().build.agentId,old);
  // Both presets change while the run is going. Only the one the reset node uses is read again.
  profile.systemPrompt=other.systemPrompt="新提示词";
  for(const [node,visit] of [["build",1],["plan",1],["next",0]] as const)await assert.rejects(runtime.resetSession(id,node,visit),/可重试/);
  assert.deepEqual(host.archived,[]);

  const sends=host.sent.length;
  await runtime.resetSession(id,"build",2);
  const fresh=state().build.agentId!;
  assert.notEqual(fresh,old);
  assert.deepEqual(host.archived,[old]);
  assert.deepEqual(host.archivedWorkspaces,[]);
  assert.equal(state().build.workspaceId,workspace);
  assert.deepEqual([state().build.phase,state().build.visit,state().build.archived],["running",3,false]);
  assert.deepEqual(runtime.badges().filter(b=>b.nodeId==="build").map(b=>[b.agent,b.workspace,b.relay?.position]),[[fresh,workspace,2]]);
  assert(read().messages.some(m=>m.node==="build"&&m.visit===3&&m.by==="用户"&&m.text==="重置会话"));

  // The new session is told where to read what the old one was blocked on and what the user already approved.
  const brief=host.sent.slice(sends).find(m=>m.id===fresh)!.text;
  assert.match(brief,/之前的会话已归档.*flow_read_chat\(node="build"\)/);
  assert.doesNotMatch(brief,/重试说明|我批准/);
  const log=chatLog(read(),"build",{node:"build",after:0,contextOnly:false}).messages.map(m=>m.text);
  assert(log.some(text=>text.startsWith("阻断 · 提示词不允许新增测试目录")) && log.includes("重试说明 · 我批准新增测试目录"));

  await assert.rejects(runtime.report(old,3,"旧会话交付",false));
  await assert.rejects(runtime.resetSession(id,"build",2),/可重试/);
  assert.deepEqual(host.archived,[old]);
  await deliver("build");
  assert.deepEqual(host.created,["plan","build","next","check"].flatMap(node=>node==="build"?[old,fresh]:[state()[node].agentId!]));
  assert.deepEqual(host.configs.map(config=>config.systemPrompt),["旧提示词","旧提示词","新提示词","新提示词","旧提示词"]);
});
test("重置会话的说明写入新会话的任务；预设已从 Paseo 移除时沿用本次运行的设置并留下记录",async t=>{
  const {id,host,runtime,read,state,old}=await blockedRelay(t);
  host.profiles.length=0;
  await runtime.resetSession(id,"build",1,"  按方案第二条继续  ");
  const fresh=state().build.agentId!;
  assert.deepEqual([host.archived,host.created.at(-1),host.configs.at(-1)!.systemPrompt],[[old],fresh,"旧提示词"]);
  assert.match(host.sent.at(-1)!.text,/用户给本轮的重试说明：\n按方案第二条继续\n/);
  assert.deepEqual(read().messages.filter(m=>m.visit===2&&m.node==="build").map(m=>m.text),
    ["重置会话 · 按方案第二条继续","Agent Profile「程序开发」已从 Paseo 移除，新会话沿用本次运行保存的设置"]);
});
test("归档没有确认或会话不属于本节点时，重置不改动运行；手动归档过的会话重试后换新会话",async t=>{
  const {id,host,runtime,read,state,old}=await blockedRelay(t);
  const before=structuredClone(read()),ref=host.api.agents.ref,labels=(await ref(old).refresh())!.agent.labels as Record<string,string>;
  labels["flow.node"]="plan";
  await assert.rejects(runtime.resetSession(id,"build",1),/归属/);
  labels["flow.node"]="build";
  host.api.agents.ref=((agent:string)=>({...ref(agent),archive:async()=>({archivedAt:null})})) as unknown as typeof ref;
  await assert.rejects(runtime.resetSession(id,"build",1),/尚未确认归档/);
  host.api.agents.ref=ref;
  assert.deepEqual(read(),before);
  assert.deepEqual(host.archived,[]);

  await ref(old).archive();
  runtime.noteNativeArchive(old);
  await runtime.action(id,"build",1,"retry","接着做");
  assert.notEqual(state().build.agentId,old);
  assert.deepEqual([state().build.phase,host.created.at(-1)],["running",state().build.agentId]);
});
test("重置后新会话没建成，再重试时仍说明之前的会话已归档，之后的重试不再重复",async t=>{
  const {id,host,runtime,state,old}=await blockedRelay(t);
  const ref=host.api.workspaces.ref;
  host.api.workspaces.ref=((workspace:string)=>({...ref(workspace),agents:{create:async()=>{throw Error("模型不可用");}}})) as unknown as typeof ref;
  await runtime.resetSession(id,"build",1);
  assert.deepEqual([state().build.phase,state().build.reason,host.archived],["blocked","模型不可用",[old]]);
  host.api.workspaces.ref=ref;
  await runtime.action(id,"build",2,"retry","再启动一次");
  const fresh=state().build.agentId!,briefs=()=>host.sent.filter(m=>m.id===fresh).map(m=>/之前的会话已归档/.test(m.text));
  assert.deepEqual([host.created.at(-1),briefs()],[fresh,[true]]);
  await runtime.report(fresh,3,"缺素材",{requiredAction:"请补素材。"});
  await runtime.action(id,"build",3,"retry","素材已补");
  assert.deepEqual([state().build.agentId,briefs()],[fresh,[true,false]]);
});
test("会话还没建成就阻断的节点，重置后按最新预设启动",async t=>{
  const dir=await mkdtemp(join(tmpdir(),"flow-reset-start-")),host=native(dir);
  const runtime=new FlowRuntime(new FlowStore(join(dir,"state.json")),0);
  t.after(async()=>{runtime.dispose();await rm(dir,{recursive:true,force:true});});
  const ref=host.api.workspaces.ref;
  host.api.workspaces.ref=(id=>{
    const workspace=ref(id as string);
    return {...workspace,agents:{create:async(o:Parameters<typeof workspace.agents.create>[0])=>{
      if(o.config.provider!=="omp/fixed")throw Error("模型不可用");
      return workspace.agents.create(o);
    }}};
  }) as typeof ref;
  runtime.attach(host.api);
  const saved=runtime.save(graph({...work("build"),deliverables:[]})),id=await runtime.start(saved.id,saved.revision,"broken-model");
  const state=()=>runtime.store.run(id).states.build;
  assert.deepEqual([state().phase,state().reason],["blocked","模型不可用"]);
  host.profiles[0].model="fixed";
  await runtime.action(id,"build",1,"retry","再试一次");
  assert.deepEqual([state().phase,state().reason],["blocked","模型不可用"]);
  await runtime.resetSession(id,"build",2);
  assert.deepEqual([state().phase,host.created,host.archived],["running",[state().agentId],[]]);
  assert.doesNotMatch(host.sent.at(-1)!.text,/之前的会话已归档/);
});
test("旧版 Provider 草图能打开和保存；新运行选用 Profile，已添加的交付项需命名",()=>{
  const node=work("art"),draft={...node,provider:"codex",profileId:undefined,deliverables:undefined};
  validateDrawing(graph(draft));
  assert.throws(()=>validateDrawing(graph(draft),true),/Agent Profile/);
  validateDrawing(graph({...node,deliverables:[]}),true);
  assert.throws(()=>validateDrawing(graph({...node,profileId:undefined}),true),/Agent Profile/);
  assert.throws(()=>validateDrawing(graph({...node,deliverables:[{id:"one",name:" ",des:""}]}),true),/命名/);
});
test("远端节点按工作区模式提示缺项，新建模式只需要项目和 Profile",()=>{
  const node:WorkNode={...work("接口对接调整"),workspaceId:"",remote:{hostId:"mac",mode:"existing"}};
  assert.throws(()=>validateDrawing(graph(node),true),{message:/选择执行工作区$/});
  assert.throws(()=>validateDrawing(graph({...node,worktree:{base:"main",branchName:"fix/a"}}),true),{message:/选择新建工作树的项目$/});
  const draft:WorkNode={...node,remote:{hostId:"mac",mode:"new"}};
  validateDrawing(graph(draft));
  assert.throws(()=>validateDrawing(graph(draft),true),{message:/选择新建工作区所在的工作树$/});
  const configured:WorkNode={...draft,remote:{hostId:"mac",mode:"new",projectId:"project-1"}};
  validateDrawing(graph(configured),true);
  // Flow 1.6.3 stores the chosen checkout instead of the project alone.
  validateDrawing(graph({...draft,checkout:{projectId:"project-1",path:"/Users/me/project"}}),true);
  assert.throws(()=>validateDrawing(graph({...configured,profileId:undefined}),true),{message:/选择 Paseo Agent Profile$/});
});
test("接力只接同一主机上、排在前面的任务节点；沿用须选工作区；运行前接力节点取来源的工作区",()=>{
  const relay=(id:string,source:string,...next:string[]):WorkNode=>({...work(id,...next),workspaceId:"",relay:source});
  validateDrawing(graph(work("A","B"),relay("B","A")),true);
  assert.deepEqual(withRelayWorkspaces([{...work("A","B"),workspaceId:"repo"},relay("B","A","C"),relay("C","B")]).map(n=>(n as WorkNode).workspaceId),
    ["repo","repo","repo"]);
  assert.throws(()=>validateDrawing(graph(work("A","B"),relay("B","")),true),{message:/请为「B」选择接力节点$/});
  assert.throws(()=>validateDrawing(graph(work("A","B"),relay("B","missing")),true),/接力节点已不存在/);
  assert.throws(()=>validateDrawing(graph(work("A","B","C"),relay("B","C"),work("C")),true),/「B」须排在接力节点「C」之后/);
  assert.throws(()=>validateDrawing(graph(work("A","B"),relay("B","B")),true),/须排在接力节点「B」之后/);
  assert.throws(()=>validateDrawing(graph(work("A","B"),relay("B","C","C"),relay("C","B","B")),true),/接力关系形成了循环/);
  assert.throws(()=>validateDrawing(graph(work("A","B"),{...relay("B","A"),remote:{hostId:"mac",mode:"existing" as const}}),true),/接力只能沿用同一主机上节点的工作区/);
  assert.throws(()=>validateDrawing(graph({...work("A","B"),workspaceId:"",remote:{hostId:"mac",mode:"new" as const,projectId:"p"}},relay("B","A")),true),
    /接力只能沿用同一主机上节点的工作区/);
  validateDrawing(graph({...work("A","B"),workspaceId:"",remote:{hostId:"mac",mode:"new" as const,projectId:"p"}},{...relay("B","A"),remote:{hostId:"mac",mode:"existing" as const}}),true);
  assert.throws(()=>validateDrawing(graph({...work("A"),reuse:true,worktree:{base:"main",branchName:"fix/a"}}),true),/同时选择了沿用工作区和新建工作树/);
  assert.throws(()=>validateDrawing(graph({...work("A"),workspaceId:"",reuse:true}),true),{message:/选择执行工作区$/});
  // A dangling relay saves as a draft.
  validateDrawing(graph(work("A"),relay("B","missing")));

  const run=makeRun(graph(work("A","B"),relay("B","A")),"relay-unit");
  assert.throws(()=>relayWorkspace(run,run.graph.nodes[1] as WorkNode),/接力节点「A」还没有工作区/);
  const reusing=makeRun(graph({...work("A","B"),reuse:true},relay("B","A")),"relay-reuse");
  assert.equal(relayWorkspace(reusing,reusing.graph.nodes[1] as WorkNode),"ws");
  run.states.A.workspaceId="own";run.states.A.ownWorkspace=true;
  assert.equal(relayWorkspace(run,run.graph.nodes[1] as WorkNode),"own");
  assert.equal(relayPending(run,"A"),true);
  assert.deepEqual(sharedWorkspace(run,"A"),{workspace:"own",owner:"A",release:false});
  run.status="closed";
  assert.equal(relayPending(run,"A"),false);
  assert.deepEqual(sharedWorkspace(run,"A"),{workspace:"own",owner:"A",release:true});
});
test("接力节点在前一节点的工作区继续，沿用节点在所选工作区运行；最后一个使用者归档时才关闭工作区",async t=>{
  const dir=await mkdtemp(join(tmpdir(),"flow-relay-"));
  const runtime=new FlowRuntime(new FlowStore(join(dir,"state.json")),0);
  t.after(async()=>{runtime.dispose();await rm(dir,{recursive:true,force:true});});
  const mock=native(dir);
  const titles=recordWorkspaceTitles(t,mock.api);
  runtime.attach(mock.api);
  const task=(id:string,...next:string[]):WorkNode=>({...work(id,...next),deliverables:[]});
  const saved=runtime.save(graph(task("A","B","C"),{...task("B"),workspaceId:"",relay:"A"},{...task("C"),reuse:true}));
  const id=await runtime.start(saved.id,saved.revision,"relay");
  const state=()=>runtime.store.run(id).states;
  const own=state().A.workspaceId!;
  assert.equal(state().A.ownWorkspace,true);
  assert.equal((runtime.store.run(id).graph.nodes[1] as WorkNode).workspaceId,"ws");
  const a=state().A.agentId!;
  // Without a checked deliverable or a gate after it, the user accepts each submission.
  const submit=async(node:string,agent:string)=>{
    assert.equal(await runtime.report(agent,1,node+" 完成",false),"pending");
    await runtime.confirmSubmission(id,node,1,state()[node].pendingSubmission!.id!);
  };
  await submit("A",a);
  const b=state().B.agentId!, c=state().C.agentId!;
  assert.equal(state().B.workspaceId,own);
  assert.equal(state().B.ownWorkspace,undefined);
  assert.equal(state().C.workspaceId,"ws");
  assert.equal(state().C.ownWorkspace,undefined);
  assert.deepEqual(mock.ownWorkspaces,[own]);
  assert(mock.sent.find(m=>m.id===a)?.text.includes("在绑定工作区 "+own+" 执行。新增分支"));
  assert(mock.sent.find(m=>m.id===b)?.text.includes("在绑定工作区 "+own+" 执行。本节点接力「A」，在它的工作区里继续。"));
  assert(mock.sent.find(m=>m.id===c)?.text.includes("在绑定工作区 ws 执行。新增分支"));
  assert.equal(runtime.badges().find(row=>row.agent===b)?.workspace,own);
  const byAgent = (agent:string) => runtime.badges().find(row => row.agent === agent)?.relay;
  assert.deepEqual(byAgent(a), {source:"A", position:1, summary:"A 完成"});
  assert.equal(byAgent(b)?.position,2);
  assert.equal(byAgent(c),undefined);

  await runtime.markViewed(id,"A",1);
  (await mock.api.agents.ref(a).refresh())!.agent.status="idle";
  await runtime.archiveNode(id,"A",1);
  assert.deepEqual(mock.archived,[a]);
  assert.deepEqual(mock.archivedWorkspaces,[]);
  assert.equal(state().A.workspaceKept,true);
  assert.equal(byAgent(b),undefined);

  await submit("B",b);
  await runtime.markViewed(id,"B",1);
  (await mock.api.agents.ref(b).refresh())!.agent.status="idle";
  await runtime.archiveNode(id,"B",1);
  assert.deepEqual(mock.archived,[a,b]);
  assert.deepEqual(mock.archivedWorkspaces,[own]);
  assert.equal(state().A.workspaceKept,undefined);

  // Flow never closes a workspace it only reused.
  await submit("C",c);
  await runtime.markViewed(id,"C",1);
  (await mock.api.agents.ref(c).refresh())!.agent.status="idle";
  await runtime.archiveNode(id,"C",1);
  assert.deepEqual(mock.archivedWorkspaces,[own]);
  assert.deepEqual(titles(),["A"]);
});
test("接力节点未启动就结束运行时，为它保留的工作区随运行结束关闭",async t=>{
  const dir=await mkdtemp(join(tmpdir(),"flow-relay-close-"));
  const runtime=new FlowRuntime(new FlowStore(join(dir,"state.json")),0);
  t.after(async()=>{runtime.dispose();await rm(dir,{recursive:true,force:true});});
  const mock=native(dir);
  runtime.attach(mock.api);
  const task=(id:string,...next:string[]):WorkNode=>({...work(id,...next),deliverables:[]});
  const saved=runtime.save(graph(task("A","gate"),human("gate","B",null),{...task("B"),workspaceId:"",relay:"A"}));
  const id=await runtime.start(saved.id,saved.revision,"relay-close");
  const state=()=>runtime.store.run(id).states;
  const a=state().A.agentId!, own=state().A.workspaceId!;
  await runtime.report(a,1,"A 完成",false);
  await runtime.markViewed(id,"A",1);
  (await mock.api.agents.ref(a).refresh())!.agent.status="idle";
  await runtime.archiveNode(id,"A",1);
  assert.deepEqual(mock.archivedWorkspaces,[]);
  assert.equal(state().A.workspaceKept,true);
  await runtime.close(id);
  assert.equal(state().B.agentId,null);
  assert.deepEqual(mock.archivedWorkspaces,[own]);
  assert.equal(state().A.workspaceKept,undefined);
});
test("旧草图可追加判断后继，保存重开后只派发所选出口的全部节点",async t=>{
  const cwd=await mkdtemp(join(tmpdir(),"flow-canvas-"));
  t.after(()=>rm(cwd,{recursive:true,force:true}));
  const file=join(cwd,"state.json");
  const old={...graph(work("start","look"),human("look","end","start"),work("end")),revision:7,systemId:"old"};
  const previous=makeRun(old,"previous");
  await writeFile(file,JSON.stringify({version:1,drawings:[old],runs:[previous]}));
  const runtime=new FlowRuntime(new FlowStore(file));t.after(()=>runtime.dispose());
  const g=runtime.store.current.drawings[0];
  const nodes=g.nodes.map(n=>n.id==="look"
    ? addOutputTarget(addOutputTarget({...n,x:-600,y:720},"yes","also-end"),"no","also-retry") : n);
  const changed=runtime.save({...g,nodes:[...nodes,work("also-end"),work("also-retry")]});
  const reopened=new FlowStore(file).current;
  assert.equal(changed.revision,8);assert.deepEqual(reopened.drawings,[changed]);
  assert.equal(reopened.runs[0].graph.revision,7);assert.deepEqual(reopened.runs[0].graph.nodes,old.nodes);
  const saved=reopened.drawings[0];
  validateDrawing(saved,true);
  for (const choice of [true,false]) {
    const run=makeRun(saved,choice?"yes":"no");
    finish(run,"start",1,"交付待判断");
    finish(run,"look",1,choice?"通过":"返回修改",choice);
    assert.equal(run.states.end.visit,choice?1:0);
    assert.equal(run.states["also-end"].visit,choice?1:0);
    assert.equal(run.states.start.visit,choice?1:2);
    assert.equal(run.states["also-retry"].visit,choice?0:1);
  }
});
test("旧模板和运行快照只校正一次网格偏移，浏览不写盘，之后自由摆放可原样保存",async t=>{
  const dir=await mkdtemp(join(tmpdir(),"flow-port-grid-"));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const file=join(dir,"state.json");
  const template=graph({...work("a","decision"),y:-276},{...human("decision",null,"a"),x:444,y:-288});
  const run=makeRun(template,"old-grid");
  const old=JSON.stringify({version:1,drawings:[template],runs:[run]});
  await writeFile(file,old);
  const store=new FlowStore(file);
  assert.equal(await readFile(file,"utf8"),old);
  const repaired=structuredClone(template);
  repaired.nodes[1].y=-292;
  assert.deepEqual(store.current.drawings,[repaired]);
  assert.deepEqual(store.run(run.id),{...run,graph:repaired});
  store.update(run.id,r=>{r.graph.nodes[1].y=-288;});
  const reopened=new FlowStore(file);
  assert.deepEqual(reopened.run(run.id),run);
  assert.deepEqual(reopened.current.drawings,[repaired]);
});
test("节点、群聊、分支与人工归档在重启后保持身份；关联已推送提交仍能按确切版本审阅",async t=>{
  const cwd=await mkdtemp(join(tmpdir(),"flow-test-"));
  t.after(()=>rm(cwd,{force:true,recursive:true}));
  assert.equal(await inGitWorkTree(cwd),false);
  const repo=join(cwd,"repo");await mkdir(repo);await git(repo,["init","-b","main"]);await writeFile(join(repo,"demo.cs"),"one\n");
  const sub=join(repo,"nested");await mkdir(sub);assert.equal(await inGitWorkTree(repo),true);assert.equal(await inGitWorkTree(sub),true);
  await git(repo,["add","demo.cs"]);await git(repo,["-c","user.name=Test","-c","user.email=test@localhost","commit","-m","fixture"]);
  const hash=(await git(repo,["rev-parse","HEAD"])).trim();await git(repo,["update-ref","refs/remotes/origin/main",hash]);
  const mock=native(repo),file=join(cwd,"state.json");
  let runtime=new FlowRuntime(new FlowStore(file));t.after(()=>runtime.dispose());runtime.attach(mock.api);
  const g=runtime.save(graph(work("split","A","B"),work("A","user"),work("B"),human("user","review","A"),human("review",null,"A")));
  assert.throws(()=>runtime.save({...g,revision:0}));
  const id=await runtime.start(g.id,g.revision,"launch-once");
  assert.equal(await runtime.start(g.id,g.revision,"launch-once"),id);
  const state=()=>runtime.store.run(id).states;
  const receipt=[{itemId:"result",value:hash}];
  const main=state().split.agentId!;await runtime.report(main,1,"分发",false,[],[],receipt);
  const a=state().A.agentId!, b=state().B.agentId!;
  assert(!mock.sent.some(m=>m.id===a&&m.text.includes("实现提交 · "+hash)));
  assert(flowChatPage(runtime.store.run(id),"A",0).messages.some(m=>m.text.includes("实现提交 · "+hash)));
  assert.equal(mock.created.length,3);assert.notEqual(a,b);
  await runtime.agentChat(a,"普通群聊");await runtime.tick();
  assert(!mock.sent.some(m=>m.text.includes("普通群聊")));
  await runtime.agentChat(a,"请核对参数","B");await runtime.tick();
  const question = runtime.store.run(id).messages.find(message => message.text === "请核对参数")!;
  assert.equal(question.target,"B");
  const sends=mock.attempts.filter(m=>m.id===b&&m.text==="请核对参数");
  assert.equal(sends.length,1);
  assert.equal(sends[0].sourceAgentId,a);
  assert.equal(flowChatPage(runtime.store.run(id),"B",0).replyTo,question.seq);
  assert(!mock.sent.some(m=>m.id===main&&m.text.includes("请核对参数")));
  runtime.onTurn(a,"turn1",true);runtime.onTurn(a,"turn1",true);assert.equal(runtime.badges().find(x=>x.agent===a)?.round,1);
  await runtime.readInputs(a,1);await runtime.readInputs(b,1);
  await runtime.report(b,1,"B 完成",false,[],[],receipt);
  await runtime.report(a,1,"A 第一版",false,[hash],[],receipt);assert.equal(state().A.commits.length,1);assert.equal(state().A.commits[0].hash,hash);assert.equal(state().user.phase,"blocked");
  const reviewed=await commitFiles(repo,hash);
  assert.equal(reviewed.files[0].path,"demo.cs");
  assert.equal(mock.archived.length,0);
  runtime.dispose();runtime=new FlowRuntime(new FlowStore(file));runtime.attach(mock.api);
  await runtime.action(id,"user",1,"no","把第一版的提交补充完整");assert.equal(state().A.agentId,a);assert.equal(state().A.visit,2);
  await assert.rejects(runtime.report(a,1,"旧交付",false));
  await runtime.report(a,2,"缺素材",{requiredAction:"请补充缺少的素材。"});
  const beforeRetry=structuredClone(runtime.store.run(id));
  const sendsBefore=mock.sent.length;
  for(const invalid of [undefined,""," \n\t ","字".repeat(4001)]) {
    await assert.rejects(runtime.action(id,"A",2,"retry",invalid),/重试说明/);
    assert.deepEqual(runtime.store.run(id),beforeRetry);
    assert.equal(mock.sent.length,sendsBefore);
  }
  const retryNote="请使用刚补齐的素材。\n逐项核对原方案。";
  await runtime.action(id,"A",2,"retry","  "+retryNote+"  ");
  await assert.rejects(runtime.action(id,"A",2,"retry","重复提交"),/可重试/);
  assert.equal(state().A.visit,3);
  const retryRecords=new FlowStore(file).run(id).messages.filter(m=>m.node==="A"&&m.visit===3&&m.text.includes(retryNote));
  assert.equal(retryRecords.length,1);assert.equal(retryRecords[0].by,"用户");
  assert.deepEqual(mock.sent.slice(sendsBefore).filter(m=>m.text.includes(retryNote)).map(m=>m.id),[a]);
  await runtime.readInputs(a,3);
  await runtime.report(a,3,"A 完成",false,[],[],receipt);await runtime.action(id,"user",2,"yes");
  assert.equal(state().review.phase,"blocked");
  await runtime.action(id,"review",1,"yes");assert.equal(runtime.store.run(id).status,"ready");
  // Nothing can send work back: every delivered task waits to be archived, and no session is archived yet.
  assert.equal(state().A.review?.archive,"manual");
  assert.equal(state().B.review?.archive,"manual");
  assert(runtime.badges().some(row=>row.agent===a&&row.pendingArchive));
  assert.deepEqual(mock.archived,[]);
  // Each node worked in its own workspace in the checkout of "ws", and that workspace leaves with the node's session.
  const own=state().A.workspaceId!;
  assert.equal(state().A.ownWorkspace,true);
  assert.equal(mock.parents.get(own),"ws");
  assert.notEqual(state().B.workspaceId,own);
  await runtime.markViewed(id,"A",state().A.review!.visit);
  (await mock.api.agents.ref(a).refresh())!.agent.status="idle";
  await runtime.archiveNode(id,"A",state().A.review!.visit);
  assert.deepEqual(mock.archived,[a]);
  assert.deepEqual(mock.archivedWorkspaces,[own]);
  mock.member("unrelated");
  await runtime.close(id);await runtime.close(id);
  assert.equal(runtime.store.run(id).status,"closed");
  // 结束运行 archives the other sessions, running or not, and the workspaces Flow made for them. The chosen one stays.
  assert.deepEqual([...mock.archived].sort(),[a,b,main].sort());
  assert.deepEqual([...mock.archivedWorkspaces].sort(),[own,state().B.workspaceId!,state().split.workspaceId!].sort());
  assert(!mock.archivedWorkspaces.includes("ws"));
  assert(!runtime.badges().some(row=>row.run===id));
  assert.throws(()=>runtime.required("unrelated"));await assert.rejects(runtime.chat(id,"你","user","already closed",null));
});
test("逐项核对文档、视频、Commit，缺项和错类不会推进；交付记录随运行保留",async t=>{
  const cwd=await mkdtemp(join(tmpdir(),"flow-handoff-"));t.after(()=>rm(cwd,{recursive:true,force:true}));
  await git(cwd,["init","-b","main"]);await writeFile(join(cwd,"design.md"),"视觉要求");
  await git(cwd,["add","design.md"]);await git(cwd,["-c","user.name=Test","-c","user.email=test@localhost","commit","-m","design"]);
  const hash=(await git(cwd,["rev-parse","HEAD"])).trim();
  const file=join(cwd,"state.json"),runtime=new FlowRuntime(new FlowStore(file)),mock=native(cwd);
  runtime.attach(mock.api);t.after(()=>runtime.dispose());
  const node:WorkNode={...work("art"),deliverables:[
    {id:"spec",name:"设计文档",des:"请给我 Markdown 文档链接",check:{type:"file",extensions:[".md"],text:true}},
    {id:"demo",name:"跑动演示",des:"交付游戏内演示",check:{type:"file",extensions:[".mp4"]}},
    {id:"code",name:"实现版本",des:"交付可审阅的提交",check:{type:"commit"}}]};
  const drawing=runtime.save(graph(node)),id=await runtime.start(drawing.id,drawing.revision,"report");
  const state=()=>runtime.store.run(id).states.art,agent=state().agentId!;
  assert.deepEqual(mock.configs[0],{provider:"omp/vendor/test",modeId:"code",thinkingOptionId:"max",options:{format:"native",keep:true}});
  assert.match(mock.sent[0].text,/设计文档、跑动演示、实现版本/);
  assert.doesNotMatch(mock.sent[0].text,/请给我 Markdown 文档链接|"id":"demo"|"check"/);
  assert.deepEqual(flowChatPage(runtime.store.run(id),"art",0,true).deliverables,node.deliverables);
  const files=[{itemId:"spec",value:"[设计说明](design.md#section)"},{itemId:"code",value:hash.slice(0,12)}];
  const report=(video:string)=>runtime.report(agent,1,"交付",false,[],[],[...files,{itemId:"demo",value:video}]);
  await assert.rejects(runtime.report(agent,1,"口头完成",false,[],[],files),/跑动演示/);
  await assert.rejects(report("design.md"),/跑动演示.*\.mp4/);
  await assert.rejects(report("missing.mp4"));await assert.rejects(report("../outside.mp4"));
  assert.equal(state().phase,"running");assert.deepEqual(state().receipts,[]);
  await writeFile(join(cwd,"demo.mp4"),"fixture-video-bytes");
  await writeFile(join(cwd,"fake.md"),Buffer.from([0x89,0x50,0x4e,0x47,0x00,0xff]));
  await assert.rejects(runtime.report(agent,1,"交付",false,[],[],[{itemId:"spec",value:"fake.md"},files[1],{itemId:"demo",value:"demo.mp4"}]),/设计文档.*校验未通过/);
  await report("demo.mp4");
  const reopened=new FlowStore(file).run(id);
  assert.equal(reopened.status,"ready");assert.deepEqual(reopened.states.art.receipts.map(v=>v.itemId),["spec","demo","code"]);
  assert.equal(reopened.states.art.receipts[2].value,hash);assert.match(reopened.states.art.receipts[1].sha256!,/^[0-9a-f]{64}$/);
  const preview=reopened.states.art.artifacts.find(a=>a.path==="design.md")!;
  await writeFile(join(cwd,"design.md"),"下一轮修改");
  assert.equal(reopened.states.art.receipts[0].source?.kind,"git");
  assert.equal(reopened.states.art.receipts[1].source?.kind,"snapshot");
  const oldText=await runtime.artifact(id,preview.sha,0);
  assert.equal(Buffer.from(oldText.chunk,"base64").toString(),"视觉要求");
});
test("自定义 name/des JSON 无须写 ID 或校验器，原样传递说明，值和 ID 均能回读",async()=>{
  const item=deliveryItemSchema.parse({name:"道具轮廓选择",des:"用自己的话说明最后选了哪份草图"});
  const second=deliveryItemSchema.parse({name:"认可的色板"});
  assert.ok(item.id);assert.notEqual(item.id,second.id);
  const g=graph({...work("art"),deliverables:[item,second]});
  assert.deepEqual(drawingSchema.parse(JSON.parse(JSON.stringify(g))),g);
  const value="采用右边第二张；刀尖轮廓更清晰";
  const result=await collectDeliveries("",[item],[{itemId:item.id,value}],2);
  assert.deepEqual(result.receipts,[{itemId:item.id,value,visit:2}]);
  const link=deliveryItemSchema.parse({name:"评审链接",check:{type:"url",extensions:["md"]}});
  const checkUrl=(value:string)=>collectDeliveries("",[link],[{itemId:link.id,value}],1);
  assert.equal((await checkUrl("[评审](https://example.com/doc.MD?rev=2)")).receipts[0].value,"https://example.com/doc.MD?rev=2");
  await assert.rejects(checkUrl("https://example.com/movie.mp4?name=doc.md"),/评审链接/);
});
test("命令校验使用作者配置和工作区，交付值仅从 stdin 到达，非零退出保留具体原因",async t=>{
  const dir=await mkdtemp(join(tmpdir(),"coco-check-"));t.after(()=>rm(dir,{recursive:true,force:true}));
  const script="import fs from 'node:fs';const {name,des,value,visit}=JSON.parse(fs.readFileSync(0,'utf8'));if(name!=='我的审查'||des!=='自定义'||visit!==2||value!==process.argv[2]){console.error('格式不合要求');process.exit(1)}";
  await writeFile(join(dir,"validate.mjs"),script);
  const value="text && not-a-command / 草稿";
  const item=deliveryItemSchema.parse({name:"我的审查",des:"自定义",check:{type:"command",program:process.execPath,args:["validate.mjs",value]}});
  const check=(v:string)=>collectDeliveries(dir,[item],[{itemId:item.id,value:v}],2);
  assert.equal((await check(value)).receipts[0].value,value);
  await assert.rejects(check("其他结果"),/我的审查.*格式不合要求/);
});
test("美术预览固定到交付时内容，重做同一文件仍能取回旧版本",async t=>{
  const dir=await mkdtemp(join(tmpdir(),"flow-review-"));t.after(()=>rm(dir,{recursive:true,force:true}));
  const evidence=join(dir,"previews"),filename=join(dir,"候选.html");
  await writeFile(filename,"<h1>第一版</h1>");
  const a=await captureArtifact(evidence,dir,"候选.html",1);
  await writeFile(filename,"<h1>第二版</h1>");
  const b=await captureArtifact(evidence,dir,"候选.html",2);
  assert.notEqual(a.sha,b.sha);assert.equal(Buffer.from((await readArtifact(evidence,a,0)).chunk,"base64").toString(),"<h1>第一版</h1>");
  await assert.rejects(captureArtifact(evidence,dir,"../outside.js",1));
});

type Host = {id:string; runtime:FlowRuntime; mock:ReturnType<typeof native>};
async function linkedHosts(t:{after:(fn:()=>Promise<void>)=>void}, name:string, ids:string[]) {
  const hosts:Host[]=[];
  for (const id of ids) {
    const dir=await mkdtemp(join(tmpdir(),"flow-replica-"+name+"-"+id+"-"));
    const runtime=new FlowRuntime(new FlowStore(join(dir,"state.json")),0);
    const mock=native(dir,new Map([["ws"+id,{directory:dir,projectId:"project"}]]));
    runtime.attach({...mock.api,hosts:{list:async()=>({self:{serverId:id},hosts:[]})}} as unknown as PaseoApi);
    t.after(async()=>{runtime.dispose();await rm(dir,{recursive:true,force:true});});
    hosts.push({id,runtime,mock});
  }
  return hosts;
}
const twoHosts=async(t:Parameters<typeof linkedHosts>[0],name:string)=>await linkedHosts(t,name,["A","B"]) as [Host,Host];
// Waits for the work a host scheduled after it took a peer's copy.
const settled=(runtime:FlowRuntime,run:string)=>runtime.locked(run,async()=>{});
// What a Paseo client connected to both hosts relays between them.
async function relay(...hosts:Host[]) {
  for (let round=0; round<12; round++) {
    let moved=false;
    for (const source of hosts) for (const target of hosts) {
      if (source===target) continue;
      for (const update of source.runtime.replicaPull([target.id])) {
        if (!await target.runtime.receiveReplica(update.payload)) continue;
        await source.runtime.acknowledgeReplica(update.run,update.peer,update.hash,update.journal);
        moved=true;
      }
    }
    for (const host of hosts) for (const run of host.runtime.store.current.runs) await settled(host.runtime,run.id);
    if (!moved) return;
  }
  throw Error("两台主机的副本没有收敛");
}
const task=(id:string,...next:string[]):WorkNode=>({...work(id,...next),workspaceId:"wsA",deliverables:[]});
const place=(node:FlowNode,host:string)=>({...node,workspaceId:"ws"+host,remote:host==="A"?undefined:{hostId:host,mode:"existing" as const}}) as WorkNode;
const onB=(node:WorkNode)=>place(node,"B");

for (const [retry,idle] of [[true,true],[true,false],[false,true],[false,false]]) {
  test("跨主机重连只向原轮次的工作中会话发送方向提醒 · "+(retry?"重试":"原轮次")+(idle?"空闲":"工作中"),async t=>{
    const [a,b]=await twoHosts(t,"reminder");
    const saved=a.runtime.save({...graph(task("X"),onB(task("Y"))),entries:["X","Y"]});
    const id=await a.runtime.start(saved.id,saved.revision,"reminder",undefined,["A","B"]);
    await relay(a,b);
    const read=()=>b.runtime.store.run(id), agent=read().states.Y.agentId!;
    a.runtime.store.update(id,run=>a.runtime.remind(run,"Y","原轮次的方向提醒"));
    if(retry){
      await b.runtime.report(agent,1,"连接中断",{requiredAction:"请重试"});
      await b.runtime.action(id,"Y",1,"retry","已恢复连接");
      assert.equal(read().states.Y.visit,2);
      assert.equal(read().states.Y.agentId,agent);
    }
    // The host knows the turn ended, but Flow hasn't received the idle hook.
    const current=await b.mock.api.agents.ref(agent).refresh();
    if(idle)Object.assign(current!.agent,{status:"idle"});
    await relay(a,b);
    await b.runtime.tick();
    const reminder=read().messages.find(m=>m.text==="原轮次的方向提醒")!;
    const expected=!retry&&!idle;
    assert.equal(b.mock.sent.filter(m=>m.text===reminder.text).length,expected?1:0);
    assert.equal(reminder.deliveredTo?.Y,expected?1:undefined);
    if(!expected)assert(reminder.skippedRecipients?.includes("Y"));
    await a.runtime.chat(id,"用户","user","普通点名",null,"Y");
    await relay(a,b);
    assert(b.mock.sent.some(m=>m.id===agent&&m.text==="普通点名"));
  });
}

test("多主机运行：每台主机只推进自己的节点，跨主机交接、群聊点名和决策在副本间同步",async t=>{
  const [a,b]=await twoHosts(t,"advance");
  const saved=a.runtime.save(graph(task("X","Y"),onB(task("Y","G")),human("G","Z","Y"),task("Z")));
  await assert.rejects(a.runtime.start(saved.id,saved.revision,"single"),/开始运行时请选择这些主机/);
  const id=await a.runtime.start(saved.id,saved.revision,"multi",undefined,["A","B"]);
  const onA=()=>a.runtime.store.run(id), atB=()=>b.runtime.store.run(id);
  assert.deepEqual(onA().replica?.owners,{X:"A",Y:"B",G:"B",Z:"A"});
  assert.deepEqual(flowIndex(a.runtime.store.current).runs[0].replica,{home:"A",hosts:["A","B"]});
  await relay(a,b);
  assert.equal(atB().replica?.self,"B");
  assert.equal(atB().states.X.phase,"running");
  assert.equal(b.mock.created.length,0);

  const x=onA().states.X.agentId!;
  assert.equal(await a.runtime.report(x,1,"X 完成",false),"pending");
  await a.runtime.confirmSubmission(id,"X",1,onA().states.X.pendingSubmission!.id!);
  // Only the host that runs Y enters it.
  assert.equal(onA().states.Y.phase,"pending");
  assert.equal(onA().status,"active");
  await relay(a,b);
  const y=atB().states.Y.agentId!;
  assert.deepEqual(b.mock.created,[y]);
  assert.equal(b.mock.createdIn[0],"wsB");
  assert.equal(onA().states.Y.agentId,y);
  assert.equal(onA().states.Y.phase,"running");

  await a.runtime.chat(id,"用户","user","@Y 请按方案甲实现",null);
  const asked=onA().messages.at(-1)!;
  assert.equal(asked.target,"Y");
  await relay(a,b);
  assert(b.mock.sent.some(m=>m.id===y && m.text==="@Y 请按方案甲实现"));
  assert(!a.mock.sent.some(m=>m.text==="@Y 请按方案甲实现"));
  const imported=atB().messages.find(m=>m.text==="@Y 请按方案甲实现")!;
  assert.deepEqual(imported.author,{host:"A",seq:asked.seq});

  assert.equal(await b.runtime.report(y,1,"Y 完成",false,[],[],[],[{text:"使用方案甲",sourceSeq:imported.seq}]),"submitted");
  assert.equal(atB().states.G.phase,"blocked");
  await assert.rejects(a.runtime.action(id,"G",1,"no","重做"),/在主机 B 上运行/);
  // B keeps going on its own while A doesn't hear from it.
  await b.runtime.action(id,"G",1,"no","改用缓存");
  assert.equal(atB().states.Y.visit,2);
  assert(b.mock.sent.some(m=>m.id===y && m.text.includes("改用缓存")));
  assert.equal(await b.runtime.report(y,2,"Y 返工完成",false),"submitted");
  await b.runtime.action(id,"G",2,"yes");
  assert.equal(onA().states.Z.phase,"pending");
  assert.equal(a.mock.created.length,1);

  await relay(a,b);
  assert.equal(onA().states.Z.phase,"running");
  assert.equal(a.mock.created.length,2);
  assert.deepEqual(onA().decisions?.map(d=>[d.text,d.sourceSeq]),[["使用方案甲",asked.seq]]);
  const z=onA().states.Z.agentId!;
  await a.runtime.report(z,1,"Z 完成",false);
  await a.runtime.confirmSubmission(id,"Z",1,onA().states.Z.pendingSubmission!.id!);
  await relay(a,b);
  assert.equal(onA().status,"ready");
  assert.equal(atB().status,"ready");
  const ready=(run:Run)=>run.messages.filter(m=>m.text==="本次路径已完成，等待你手动结束").length;
  assert.equal(ready(onA()),1);
  assert.equal(ready(atB()),1);

  await assert.rejects(b.runtime.applyGraph(id,{request:"edit",nodes:[],links:[],moves:[]}),/发起本次运行的主机 A/);
  await b.runtime.close(id);
  await relay(a,b);
  assert.equal(onA().status,"closed");
  assert.equal(atB().status,"closed");
  for (const run of [onA(),atB()]) {
    assert.equal(run.messages.filter(m=>m.text==="手动结束本次运行").length,1);
    assert.equal(run.messages.filter(m=>m.text==="本次运行已结束").length,1);
  }
  assert.deepEqual(a.runtime.replicaPull(["B"]),[]);
});

test("多主机运行：汇合等两台主机的前驱都交付，副本版本不同时拒绝同步，被释放的主机可以离开",async t=>{
  const [a,b]=await twoHosts(t,"join");
  const drawing={...graph(task("P","J"),onB(task("Q","J")),{...task("J","H"),join:"all" as const},human("H",null,"R"),onB(task("R"))),entries:["P","Q"]};
  const saved=a.runtime.save(drawing);
  const id=await a.runtime.start(saved.id,saved.revision,"join",undefined,["A","B"]);
  const onA=()=>a.runtime.store.run(id), atB=()=>b.runtime.store.run(id);
  assert.equal(onA().states.Q.phase,"pending");
  const [update]=a.runtime.replicaPull(["B"]);
  await assert.rejects(b.runtime.receiveReplica({...update.payload,version:"0.0.0"}),/Flow 版本是 0\.0\.0/);
  await relay(a,b);
  assert.equal(atB().states.Q.phase,"running");
  const p=onA().states.P.agentId!, q=atB().states.Q.agentId!;
  await a.runtime.report(p,1,"P 完成",false);
  await a.runtime.confirmSubmission(id,"P",1,onA().states.P.pendingSubmission!.id!);
  assert.equal(onA().states.J.phase,"pending");
  assert.deepEqual(onA().states.J.arrivals,{P:1});
  await relay(a,b);
  await b.runtime.report(q,1,"Q 完成",false);
  await b.runtime.confirmSubmission(id,"Q",1,atB().states.Q.pendingSubmission!.id!);
  await relay(a,b);
  assert.equal(onA().states.J.phase,"running");
  assert.deepEqual(onA().states.J.handoff?.agents,{P:1,Q:1});
  assert.equal(onA().replica?.owners.H,"A");
  // R on B can still be reached through the gate's "no".
  assert.throws(()=>b.runtime.clearCache(),/尚未结束/);
  await a.runtime.report(onA().states.J.agentId!,1,"J 完成",false);
  await a.runtime.action(id,"H",1,"yes");
  await relay(a,b);
  assert.deepEqual(b.runtime.clearCache(),{templates:0,runs:1,previewsCleared:true});
  assert.deepEqual(b.runtime.store.current.departed,[id]);
  await relay(a,b);
  assert.equal(b.runtime.store.current.runs.length,0);
});

test("多主机运行：运行图只在发起主机修改，新节点只能放在本次运行的主机上，交接给它所在的主机",async t=>{
  const [a,b]=await twoHosts(t,"append");
  const saved=a.runtime.save({...graph(task("X"),onB(task("W"))),entries:["X","W"]});
  const solo=a.runtime.save({...graph(task("S")),id:"solo"});
  const single=await a.runtime.start(solo.id,solo.revision,"solo");
  await assert.rejects(a.runtime.appendNode(single,{source:"S",port:"next"},onB(task("N"))),/开始时只选了这台主机/);
  const id=await a.runtime.start(saved.id,saved.revision,"append",undefined,["A","B"]);
  const onA=()=>a.runtime.store.run(id), atB=()=>b.runtime.store.run(id);
  await relay(a,b);
  await b.runtime.report(atB().states.W.agentId!,1,"W 完成",false);
  await b.runtime.confirmSubmission(id,"W",1,atB().states.W.pendingSubmission!.id!);
  const x=onA().states.X.agentId!;
  await a.runtime.report(x,1,"X 完成",false);
  await a.runtime.confirmSubmission(id,"X",1,onA().states.X.pendingSubmission!.id!);
  await relay(a,b);
  assert.equal(onA().status,"ready");
  await assert.rejects(a.runtime.appendNode(id,{source:"X",port:"next"},{...task("C"),remote:{hostId:"C",mode:"existing" as const},workspaceId:"wsC"}),/不在本次运行的主机里/);
  await assert.rejects(b.runtime.appendNode(id,{source:"X",port:"next"},onB(task("N"))),/发起本次运行的主机 A/);
  await a.runtime.appendNode(id,{source:"X",port:"next"},onB(task("N")));
  assert.equal(onA().replica?.owners.N,"B");
  assert.equal(onA().states.N.phase,"pending");
  assert.equal(onA().status,"active");
  await relay(a,b);
  assert.deepEqual(atB().graph.nodes.map(n=>n.id),["X","W","N"]);
  assert.equal(atB().states.N.phase,"running");
  assert.deepEqual(atB().states.N.handoff?.agents,{X:1});
  assert(b.mock.created.includes(atB().states.N.agentId!));
  assert.equal(onA().states.N.phase,"running");
});

// Changes the host of a node in the running graph, as 执行主机 does in the node's settings.
async function moveNode(home:Host,run:string,node:string,host:string) {
  const current=home.runtime.store.run(run).graph.nodes.find(n=>n.id===node)!;
  await home.runtime.applyGraph(run,{request:randomUUID(),nodes:[],links:[],moves:[],
    updates:[{node,before:runNodeSettings(current),after:runNodeSettings(place(current,host))}]});
}
async function deliverNode(host:Host,run:string,node:string) {
  const state=()=>host.runtime.store.run(run).states[node];
  await host.runtime.report(state().agentId!,state().visit,node+" 完成",false);
  // A human gate after the node reviews its delivery instead.
  if (state().pendingSubmission) await acceptSummary(host.runtime,run,node);
}

test("更换执行主机：未开始的节点可以在参与主机间来回换，后面的判断随它走，开始后固定",async t=>{
  const [a,b]=await twoHosts(t,"move");
  const saved=a.runtime.save(graph(task("X","N"),task("N","G"),human("G","Z","N"),task("Z")));
  const id=await a.runtime.start(saved.id,saved.revision,"move",undefined,["A","B"]);
  const onA=()=>a.runtime.store.run(id), atB=()=>b.runtime.store.run(id);
  await relay(a,b);
  assert.deepEqual(runNodeHosts(onA(),"N","A"),["A","B"]);
  assert.deepEqual(runNodeHosts(onA(),"X","A"),["A"]);
  await assert.rejects(moveNode(a,id,"N","C"),/不在本次运行的主机里/);
  await moveNode(a,id,"N","B");
  assert.deepEqual(onA().replica?.owners,{X:"A",N:"B",G:"B",Z:"A"});
  await relay(a,b);
  assert.deepEqual(atB().replica?.owners,onA().replica?.owners);
  await moveNode(a,id,"N","A");
  assert.deepEqual(onA().replica?.owners,{X:"A",N:"A",G:"A",Z:"A"});
  await moveNode(a,id,"N","B");
  await relay(a,b);
  assert.equal(b.mock.created.length,0);

  await deliverNode(a,id,"X");
  // This host already handed over to N, though nothing has reached B yet.
  assert.deepEqual(runNodeHosts(onA(),"N","A"),["B"]);
  await assert.rejects(moveNode(a,id,"N","A"),/「N」或它的前驱可能已经开始/);
  await relay(a,b);
  assert.equal(atB().states.N.phase,"running");
  assert.deepEqual(atB().states.N.handoff?.agents,{X:1});
  assert.deepEqual(b.mock.created,[atB().states.N.agentId]);
  assert.equal(a.mock.created.length,1);
  assert.deepEqual(runNodeHosts(onA(),"N","A"),["B"]);
  await assert.rejects(moveNode(a,id,"N","A"),/节点已经开始/);
  await deliverNode(b,id,"N");
  await b.runtime.action(id,"G",1,"yes");
  await relay(a,b);
  assert.equal(onA().states.Z.phase,"running");
  await deliverNode(a,id,"Z");
  await relay(a,b);
  assert.equal(onA().status,"ready");
  assert.equal(atB().status,"ready");
});

test("更换执行主机：汇合节点已收到和还在路上的交付都跟到新主机，只启动一次",async t=>{
  for (const order of ["P 先交付","Q 先交付","Q 的交付还没同步"]) {
    const [a,b]=await twoHosts(t,"move-join");
    const drawing={...graph(task("P","J"),onB(task("Q","J")),{...task("J"),join:"all" as const}),entries:["P","Q"]};
    const saved=a.runtime.save(drawing);
    const id=await a.runtime.start(saved.id,saved.revision,"move-join",undefined,["A","B"]);
    const onA=()=>a.runtime.store.run(id), atB=()=>b.runtime.store.run(id);
    await relay(a,b);
    if (order!=="Q 先交付") await deliverNode(a,id,"P");
    if (order!=="P 先交付") await deliverNode(b,id,"Q");
    if (order!=="Q 的交付还没同步") await relay(a,b);
    assert.deepEqual(onA().states.J.arrivals,order==="Q 先交付"?{Q:1}:{P:1},order);
    await moveNode(a,id,"J","B");
    await relay(a,b);
    if (order==="Q 先交付") await deliverNode(a,id,"P");
    if (order==="P 先交付") await deliverNode(b,id,"Q");
    await relay(a,b);
    assert.equal(atB().states.J.phase,"running",order);
    assert.equal(atB().states.J.visit,1,order);
    assert.equal(atB().states.J.queued,0,order);
    assert.deepEqual(atB().states.J.arrivals,{P:0,Q:0},order);
    assert.deepEqual(atB().states.J.handoff?.agents,{P:1,Q:1},order);
    assert.equal(a.mock.created.length,1,order);
    await deliverNode(b,id,"J");
    await relay(a,b);
    assert.equal(onA().status,"ready",order);
  }
});

test("更换执行主机：前驱按旧位置发出的交接，由新主机补上",async t=>{
  for (const source of ["B","C"]) {
    const hosts=await linkedHosts(t,"move-race",["A","B","C"]), [a,b,c]=hosts;
    const saved=a.runtime.save({...graph(place(task("U","N"),source),task("N")),entries:["U"]});
    const id=await a.runtime.start(saved.id,saved.revision,"move-race",undefined,["A","B","C"]);
    await relay(...hosts);
    await deliverNode(source==="B"?b:c,id,"U");
    // C's handover reaches B while B still believes that A runs N.
    if (source==="C") await relay(b,c);
    await moveNode(a,id,"N","B");
    await relay(...hosts);
    const state=b.runtime.store.run(id).states.N;
    assert.equal(state.phase,"running",source);
    assert.equal(state.visit,1,source);
    assert.deepEqual(state.handoff?.agents,{U:1},source);
    assert.deepEqual([a,c].map(host=>host.runtime.store.run(id).states.N.phase),["running","running"],source);
    await deliverNode(b,id,"N");
    await relay(...hosts);
    for (const host of hosts) assert.equal(host.runtime.store.run(id).status,"ready",source+" "+host.id);
  }
});

test("更换执行主机：另一台主机可能已启动的节点不能换，只等发起主机交付的可以",async t=>{
  const [a,b]=await twoHosts(t,"move-away");
  const drawing={...graph(task("X","M"),onB(task("M","N")),onB(task("N")),onB(task("U","V")),onB(task("V"))),entries:["X","U"]};
  const saved=a.runtime.save(drawing);
  const id=await a.runtime.start(saved.id,saved.revision,"move-away",undefined,["A","B"]);
  const onA=()=>a.runtime.store.run(id), hosts=(node:string)=>runNodeHosts(onA(),node,"A");
  // U was handed to B at the start, so V may be running there before A hears of it.
  assert.deepEqual([hosts("U"),hosts("V")],[["B"],["B"]]);
  await relay(a,b);
  await deliverNode(b,id,"U");
  await assert.rejects(moveNode(a,id,"V","A"),/「V」或它的前驱可能已经开始/);
  assert.deepEqual([hosts("M"),hosts("N")],[["A","B"],["A","B"]]);
  await moveNode(a,id,"N","A");
  await deliverNode(a,id,"X");
  assert.deepEqual([hosts("M"),hosts("N")],[["B"],["A","B"]]);
  await relay(a,b);
  await deliverNode(b,id,"M");
  await relay(a,b);
  assert.equal(onA().states.N.phase,"running");
  assert(a.mock.created.includes(onA().states.N.agentId!));
  assert.equal(b.runtime.store.run(id).graph.nodes.find(n=>n.id==="N")?.kind,"agent");
  // Only the starting host edits the graph, so its copy alone offers other hosts.
  assert.deepEqual(runNodeHosts(b.runtime.store.run(id),"N","B"),["A"]);
});

test("更换执行主机：还没拿到新运行图的旧主机不收新图上的交接，节点只在新主机启动",async t=>{
  const hosts=await linkedHosts(t,"move-stale",["A","B","C"]), [a,b,c]=hosts;
  const saved=a.runtime.save(graph(task("X","U"),place(task("U","N"),"C"),place(task("N"),"B")));
  const id=await a.runtime.start(saved.id,saved.revision,"move-stale",undefined,["A","B","C"]);
  await relay(...hosts);
  await moveNode(a,id,"N","A");
  await deliverNode(a,id,"X");
  await relay(a,c);
  await deliverNode(c,id,"U");
  const [update]=c.runtime.replicaPull(["B"]);
  assert.equal(await b.runtime.receiveReplica(update.payload),false);
  assert.equal(b.runtime.store.run(id).states.N.phase,"pending");
  await relay(...hosts);
  assert.equal(b.mock.created.length,0);
  for (const host of hosts) {
    const {N}=host.runtime.store.run(id).states;
    assert.deepEqual([N.phase,N.visit,N.agentId],["running",1,a.runtime.store.run(id).states.N.agentId],host.id);
  }
});

test("Git 主机接收旧版副本仍验证协议、主机和交付权",async t=>{
  const [a,b]=await twoHosts(t,"mixed");
  const graphA=a.runtime.save(graph(task("P","Q"),onB(task("Q"))));
  const id=await a.runtime.start(graphA.id,graphA.revision,"mixed",undefined,["A","B"]);
  const [{payload}]=a.runtime.replicaPull(["B"]);
  const legacy={...payload,version:"1.7.1"};
  await assert.rejects(b.runtime.receiveReplica(legacy),/Flow 版本/);
  b.runtime.useDevelopment(async()=>true);
  await assert.rejects(b.runtime.receiveReplica({...legacy,protocol:99}),/Flow 版本/);
  assert.equal(await b.runtime.receiveReplica(legacy),true);
  await settled(b.runtime,id);
  await assert.rejects(b.runtime.receiveReplica({...legacy,from:"unrelated"}),/不属于来源主机/);
  assert.equal(b.runtime.store.run(id).states.Q.phase,"pending");
});

test("副本同步使用的 Flow 版本号与插件版本一致",async()=>{
  const manifest=JSON.parse(await readFile(join(process.cwd(),"package.json"),"utf8")) as {version:string};
  assert.equal(flowVersion,manifest.version);
});

test("选择工作树的节点在所选项目的工作树里新建工作区；工作树不在项目里时不能开始",async t=>{
  const dir=await mkdtemp(join(tmpdir(),"flow-checkout-")), root=join(dir,"repo"), linked=join(dir,"repo-feature");
  await mkdir(root);
  const git=(...args:string[])=>execFileSync("git",["-C",root,...args],{encoding:"utf8"});
  git("init","-b","main");git("config","user.email","flow@example.invalid");git("config","user.name","Flow");
  await writeFile(join(root,"a.txt"),"a");git("add",".");git("commit","-m","a");git("worktree","add","-b","feature",linked);
  const runtime=new FlowRuntime(new FlowStore(join(dir,"state.json")),0);
  t.after(async()=>{runtime.dispose();await rm(dir,{recursive:true,force:true});});
  // Paseo knows the linked worktree's directory; the mock only creates workspaces in known directories.
  const mock=native(root,new Map([["ws",{directory:root,projectId:"project"}],["wt",{directory:linked,projectId:"project"}]]));
  const titles=recordWorkspaceTitles(t,mock.api);
  const api={...mock.api,projects:{list:async()=>({projects:[{projectId:"project",projectRootPath:root,projectKind:"git",projectDisplayName:"Repo"}]})}} as unknown as PaseoApi;
  runtime.attach(api);
  const picked=(path:string):WorkNode=>({...work("A"),workspaceId:"",deliverables:[],checkout:{projectId:"project",path}});
  assert.throws(()=>validateDrawing(graph({...picked(linked),workspaceId:"ws"}),true),/多种执行工作区/);
  const missing=runtime.save(graph(picked(join(dir,"gone"))));
  await assert.rejects(runtime.start(missing.id,missing.revision,"gone"),/选择的工作树已不存在/);
  const saved=runtime.save({...graph({...picked(linked),name:" \t\r\n  07 坐火交互 \t\r\n核对进入与中断"}),revision:missing.revision});
  const id=await runtime.start(saved.id,saved.revision,"checkout");
  const state=runtime.store.run(id).states.A;
  assert.equal(state.ownWorkspace,true);
  assert.equal(mock.parents.get(state.workspaceId!),"wt");
  assert.equal(state.phase,"running");
  assert.equal(runtime.badges()[0].node,"07 坐火交互 \t\r\n核对进入与中断");
  assert.deepEqual(titles(),["07 坐火交互"]);
});

test("新建工作树从所选项目的仓库分出，来源分支按项目读取，非 Git 项目没有分支",async t=>{
  const dir=await mkdtemp(join(tmpdir(),"flow-project-worktree-")), root=join(dir,"repo");
  await mkdir(root);
  await git(root,["init","-b","main"]);
  await git(root,["-c","user.name=Flow","-c","user.email=flow@example.invalid","commit","--allow-empty","-m","a"]);
  await git(root,["branch","dev"]);
  const runtime=new FlowRuntime(new FlowStore(join(dir,"state.json")),0);
  t.after(async()=>{runtime.dispose();await rm(dir,{recursive:true,force:true});});
  // The host has no workspace of the repository yet: the project alone is the source.
  const workspaces=new Map<string,{directory:string;projectId:string}>();
  const mock=native(root,workspaces);
  const sources:string[]=[];
  mock.api.workspaces.create=(async({source})=>{
    assert(source.kind==="worktree"&&source.action==="branch-off"&&source.cwd&&source.branchName&&source.refName);
    sources.push(source.cwd);
    const id="worktree", directory=join(dir,id);
    await git(root,["worktree","add","-b",source.branchName,directory,source.refName]);
    workspaces.set(id,{directory,projectId:"project"});
    return {id,directory};
  }) as typeof mock.api.workspaces.create;
  const titles=recordWorkspaceTitles(t,mock.api);
  const api={...mock.api,projects:{list:async()=>({projects:[
    {projectId:"project",projectRootPath:root,projectKind:"git",projectDisplayName:"Repo"},
    {projectId:"notes",projectRootPath:dir,projectKind:"non_git",projectDisplayName:"Notes"},
  ]})}} as unknown as PaseoApi;
  runtime.attach(api);
  assert.deepEqual((await runtime.gitBranches({projectId:"project"})).local.map(branch=>branch.name).sort(),["dev","main"]);
  assert.deepEqual(await runtime.gitBranches({projectId:"notes"}),{git:false,local:[],remote:[]});
  const node:WorkNode={...work("A"),workspaceId:"",deliverables:[],worktree:{base:"refs/heads/dev",branchName:"fix/a",projectId:"project"}};
  assert.throws(()=>validateDrawing(graph({...node,workspaceId:"ws"}),true),/多种执行工作区/);
  assert.throws(()=>validateDrawing(graph({...node,worktree:{base:"main",branchName:"fix/a"}}),true),/选择新建工作树的项目$/);
  const saved=runtime.save(graph({...node,name:"06 轻击与重击\n核对蓄力与接招"}));
  const state=runtime.store.run(await runtime.start(saved.id,saved.revision,"project-worktree")).states.A;
  assert.equal(sources.length,1);
  assert.equal(state.workspaceId,"worktree");
  assert.equal(state.worktreeBranch,"fix/a");
  assert.equal((await git(join(dir,"worktree"),["branch","--show-current"])).trim(),"fix/a");
  assert.equal(await git(join(dir,"worktree"),["rev-parse","HEAD"]),await git(root,["rev-parse","dev"]));
  assert.deepEqual(titles(),["06 轻击与重击"]);
});

test("运行中单独修改或新增接力节点，能换上本次运行没用过的预设，前一节点用哪种工作区都可以",async t=>{
  const dir=await mkdtemp(join(tmpdir(),"flow-relay-profile-")), root=join(dir,"repo"), linked=join(dir,"repo-feature");
  t.after(()=>rm(dir,{recursive:true,force:true}));
  await mkdir(root);
  await git(root,["init","-b","main"]);
  await git(root,["-c","user.name=Flow","-c","user.email=flow@example.invalid","commit","--allow-empty","-m","a"]);
  await git(root,["worktree","add","-b","feature",linked]);
  const places:[string,Partial<WorkNode>,string][]=[
    ["新建工作树",{workspaceId:"",worktree:{base:"refs/heads/main",branchName:"fix/a",projectId:"project"}},root],
    ["选择工作树",{workspaceId:"",checkout:{projectId:"project",path:linked}},linked],
    ["选择工作区",{workspaceId:"wt"},linked],
  ];
  for(const [name,place,folder] of places)await t.test(name,async t=>{
    const workspaces=new Map([["ws",{directory:root,projectId:"project"}],["wt",{directory:linked,projectId:"project"}]]);
    // A profile without a model gets its provider's default for the folder, so the model shows which folder was asked.
    const host=native(root,workspaces,cwd=>"default:"+cwd), create=host.api.workspaces.create;
    host.api.workspaces.create=(async input=>{
      if(input.source.kind!=="worktree")return create(input);
      assert(input.source.action==="branch-off"&&input.source.branchName&&input.source.refName);
      const directory=join(dir,"made");
      await git(root,["worktree","add","-b",input.source.branchName,directory,input.source.refName]);
      workspaces.set("made",{directory,projectId:"project"});
      return {id:"made",directory};
    }) as typeof create;
    const runtime=new FlowRuntime(new FlowStore(join(dir,randomUUID()+".json")),0);
    t.after(()=>runtime.dispose());
    runtime.attach({...host.api,projects:{list:async()=>({projects:[{projectId:"project",projectRootPath:root,projectKind:"git",projectDisplayName:"Repo"}]})}} as unknown as PaseoApi);
    const task=(id:string,...next:string[]):WorkNode=>({...work(id,...next),deliverables:[]});
    const relay=(id:string,source:string,...next:string[]):WorkNode=>({...task(id,...next),workspaceId:"",relay:source});
    const saved=runtime.save(graph(task("start","plan"),{...task("plan","build"),...place},relay("build","plan","fix"),relay("fix","build")));
    const id=await runtime.start(saved.id,saved.revision,name);
    const state=()=>runtime.store.run(id).states;
    const change=(node:string,patch:Partial<WorkNode>)=>{
      const before=runNodeSettings(runtime.store.run(id).graph.nodes.find(n=>n.id===node)!);
      return runtime.applyGraph(id,{request:randomUUID(),nodes:[],links:[],moves:[],updates:[{node,before,after:{...before,...patch} as typeof before}]});
    };
    const other=(id:string,model:string)=>host.profiles.push({...host.profiles[0],id,name:id,model});
    other("strong","vendor/strong");other("plain","");other("added","");other("appended","");

    await change("build",{profileId:"strong"});
    await change("fix",{profileId:"plain"});
    await runtime.applyGraph(id,{request:"add",nodes:[{...relay("check","build"),profileId:"added"}],links:[{source:"fix",port:"next",target:"check"}],moves:[]});
    await runtime.appendNode(id,{source:"check",port:"next"},{...relay("last","plan"),profileId:"appended"});
    const models=()=>Object.fromEntries(runtime.store.run(id).profiles!.map(p=>[p.id,p.model]));
    assert.deepEqual(models(),{standard:"vendor/test",strong:"vendor/strong",plain:"default:"+folder,added:"default:"+folder,appended:"default:"+folder});

    // 重置会话 drops the run's copy of a profile, so even a relay that keeps the profile needs a new one.
    await change("fix",{profileId:"standard"});
    await runtime.report(state().start.agentId!,1,"旧提示词不允许",{requiredAction:"请换新会话。"});
    await runtime.resetSession(id,"start",1);
    await change("fix",{prompt:"核对返工"});
    await change("fix",{profileId:"plain"});

    for(const node of ["start","plan","build","fix","check"]){
      await runtime.report(state()[node].agentId!,state()[node].visit,node+" 完成",false);
      await acceptSummary(runtime,id,node);
    }
    assert.deepEqual(host.configs.map(config=>config.provider),["omp/vendor/test","omp/vendor/test","omp/vendor/test","omp/vendor/strong",
      ...Array(3).fill("omp/default:"+folder)]);
    for(const node of ["build","fix","check","last"])assert.equal(state()[node].workspaceId,state().plan.workspaceId);
    assert.match(host.sent.find(m=>m.id===state().fix.agentId)!.text,/核对返工/);
  });
});

test("异地主机按当前提交改本次要求，重放旧副本、改图和连续点确认不会退回历史状态",async t=>{
  const [a,b]=await twoHosts(t,"review-revision");
  const initial={id:"paper",name:"说明",des:"",manualReview:true};
  const saved=a.runtime.save(graph({...onB(task("X","Y")),deliverables:[initial]},task("Y")));
  const id=await a.runtime.start(saved.id,saved.revision,"review-revision",undefined,["A","B"]);
  const run=(h:Host)=>h.runtime.store.run(id);
  await relay(a,b);
  const x=run(b).states.X.agentId!;
  const result=[{itemId:"paper",value:"带来源位置的文档"}];
  assert.equal(await b.runtime.report(x,1,"首稿",false,[],[],result),"pending");
  const old=structuredClone(b.runtime.replicaPull(["A"])[0].payload);
  await relay(a,b);
  const candidate=run(a).states.X.pendingSubmission!.id!;
  const next=[{...initial,name:"修订后的说明",criteria:["覆盖 10 个示例"]}];
  await assert.rejects(a.runtime.revise(id,"X",1,1,next,candidate),/那台主机/);
  await b.runtime.revise(id,"X",1,1,next,candidate);
  const queued=structuredClone(b.runtime.replicaPull(["A"])[0].payload);
  // The home host can update graph settings while the owner's requirements are in flight.
  a.runtime.setBroadcastPermission(id,"X",true);
  await relay(a,b);
  const check=(host:Host)=>{
    const n=run(host).graph.nodes.find(n=>n.id==="X") as WorkNode;
    assert.deepEqual(n.deliverables,next);assert.equal(n.allowMentionAll,true);
    assert.equal(run(host).states.X.requirementsVersion,2);
    assert.equal(run(host).states.X.returned?.[0].candidate.id,candidate);
  };
  check(a);check(b);
  await a.runtime.receiveReplica(old);await settled(a.runtime,id);check(a);
  assert.equal(run(a).states.X.pendingSubmission,undefined);
  await assert.rejects(b.runtime.confirmSubmission(id,"X",1,candidate),/变化/);
  assert.equal(await b.runtime.report(x,1,"补交",false,[],[],[{...result[0],evidence:["附录 A 中的 10 份示例"]}],[],undefined,2),"pending");
  await relay(a,b);
  const last=run(a).states.X.pendingSubmission!.id!;
  assert.notEqual(last,candidate);
  await a.runtime.receiveReplica(queued);await settled(a.runtime,id);
  assert.equal(run(a).states.X.pendingSubmission!.id,last);
  const accept=()=>b.runtime.confirmSubmission(id,"X",1,last);
  assert.equal((await Promise.allSettled([accept(),accept()])).filter(r=>r.status==="fulfilled").length,1);
  await relay(a,b);
  await a.runtime.receiveReplica(queued);await settled(a.runtime,id);
  assert.equal(run(a).states.X.phase,"done");
  assert.equal(run(a).states.X.approvals?.[0].version,2);
  assert.equal(run(a).states.Y.visit,1);
  assert.equal(a.mock.created.length,1);
  assert.deepEqual((a.runtime.store.current.drawings[0].nodes[0] as WorkNode).deliverables,[initial]);
});
