import assert from "node:assert/strict";
import test, {type TestContext} from "node:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { PaseoApi } from "./paseo-types";
import { badgesRpc, deliveryReview, joinWaitReason, nativeDeliveryReview, nativeDeliverySchema, unreachableNodes, type Database, type FlowNode, type NativeDelivery, type Run, type WorkNode } from "../shared/flow";
import { append, applyCrossing, applyRunIncrement, finish, flowIndex, makeRun, reachableNodes } from "./flow-engine";
import { restoreDeliveryReviews } from "./flow-delivery-review";
import { existingWorkspace } from "./flow-relay";
import { assignRound } from "./flow-contract";
import { FlowRuntime } from "./flow-runtime";
import { FlowStore } from "./flow-store";
import { requireWorkspaceArchive } from "../shared/workspace-archive";
import { otherGroupKey, sidebarRunGroups } from "../client/sidebar-runs";
import { currentRelay } from "../client/relay-sessions";

test("workspace cleanup keeps declined archives pending on Paseo 0.22 and accepts older acknowledgements", () => {
  const warnings = [{message:"Commit changes first"}];
  assert.throws(() => requireWorkspaceArchive({error:"Blocked", archivedAt:null, warnings}), /Blocked/);
  assert.throws(() => requireWorkspaceArchive({error:null, archivedAt:null, warnings}), /Commit changes first/);
  assert.throws(() => requireWorkspaceArchive({error:null, archivedAt:null}), /主机尚未确认归档/);
  assert.throws(() => requireWorkspaceArchive({error:null, canceled:true}), /主机尚未确认归档/);
  requireWorkspaceArchive({error:null, archivedAt:"2026-12-16T00:00:00Z"});
  requireWorkspaceArchive({error:null});
});

function work(id: string, ...next: string[]): WorkNode {
  return {id,name:id,kind:"agent",workspaceId:"agents-ws",profileId:"test",prompt:id,skill:"",join:"any",next,x:0,y:0};
}
function human(id: string, yes: string|null=null, no: string|null=null): Extract<FlowNode,{kind:"human"}> {
  return {id,name:id,kind:"human",yes,no,x:0,y:0};
}
function start(...nodes: FlowNode[]) {
  return makeRun({id:"diagram", name:"test", project:"project", entry:nodes[0].id, nodes, revision:1}, "key");
}

async function fixtures(t: TestContext, run: Run) {
  const dir = await mkdtemp(join(tmpdir(), "coco-review-test-"));
  const store = new FlowStore(join(dir, "state.json"));
  store.change(db => db.runs.push(run));
  const archives: string[] = [], workspaces: string[] = [], sent: string[] = [];
  const timeline = new Map<string,NativeDelivery>(), timelineFailures = new Set<string>();
  const active = new Set<string>();
  const fail = new Set<string>(), workspaceWarnings = new Set<string>();
  const api = {agents:{ref:(id: string) => ({
    refresh:async() => ({agent:{id, status:active.has(id)?"running":"idle", archivedAt:archives.includes(id)?"yes":null}}),
    archive:async() => {if(fail.has(id))throw Error("native archive failed");archives.push(id);return {archivedAt:"yes"};},
    timeline:{append:async(row:{id:string;data:NativeDelivery})=>{
      timeline.set(row.id,nativeDeliverySchema.parse(row.data));
      if(timelineFailures.has(id))throw Error("lost acknowledgement");
      return {seq:1,epoch:"native"};
    }},
    send:async(text:string)=>{sent.push(text);},
  })},workspaces:{ref:(id:string)=>({
    refresh:async()=>workspaces.includes(id)?null:{id},
    archive:async(...args:unknown[])=>{
      assert.deepEqual(args,[], "Flow must not force an archive past a host warning");
      if(workspaceWarnings.has(id))return {error:null,archivedAt:null,warnings:[{message:"Commit changes first"}]};
      workspaces.push(id);
      return {error:null};
    }
  })}} as unknown as PaseoApi;
  let runtime = new FlowRuntime(store, 0);
  runtime.attach(api);
  t.after(async()=>{runtime.dispose();await rm(dir,{recursive:true,force:true});});
  return {archives,workspaces,workspaceWarnings,active,fail,sent,timeline,timelineFailures,get runtime(){return runtime;},
    read:()=>runtime.store.run(run.id),
    reopen:()=>{runtime.dispose();runtime=new FlowRuntime(new FlowStore(join(dir,"state.json")),0);runtime.attach(api);}};
}

function legacySnapshot(run: Run) {
  const snapshot = structuredClone(run);
  for (const state of Object.values(snapshot.states)) {
    delete state.review;delete state.handoff;delete state.arriving;delete state.queuedHandoffs;
  }
  return snapshot;
}

const pullRequest=(id:string,yes:string|null,no:string|null=null,alsoYes:string[]=[]): Extract<FlowNode,{kind:"webhook"}> =>
  ({id,name:id,kind:"webhook",event:"either",pullRequest:{autoMerge:false},yes,no,...(alsoYes.length&&{parallel:{yes:alsoYes}}),x:0,y:0});
const opensPr=[{id:"pr",name:"PR",des:"",check:{type:"github-pr" as const}}];
const tree=(node:WorkNode):WorkNode=>({...node,worktree:{base:"main",branchName:node.id}});

/** What launching the tasks at work records: first their workspace, then, once Paseo has created the session, its round there. */
const launching=[(state:Run["states"][string],run:Run,node:WorkNode)=>{state.workspaceId??=existingWorkspace(run,node);},
  (state:Run["states"][string],run:Run)=>{if(state.workspaceId)assignRound(run,state,state.workspaceId);}]
  .map(step=>(run:Run)=>{for(const node of run.graph.nodes)if(node.kind==="agent"&&run.states[node.id].phase==="running")step(run.states[node.id],run,node);});
const launch=(run:Run)=>{for(const step of launching)step(run);};
/** Each row the sidebar shows for these workspaces: the node in front, its state, and its place in the relay. */
function sidebar(host:Awaited<ReturnType<typeof fixtures>>, ...workspaces:string[]) {
  return (archive=false)=>{
    const groups=sidebarRunGroups(workspaces.map((id,order)=>({key:id,id,hostId:"mac",status:"done",order})),
      [{host:"mac",badges:badgesRpc.output.parse(host.runtime.badges())}],
      [{host:"mac",runs:flowIndex(host.runtime.store.current).runs}],{archive});
    const rows=groups.flatMap(g=>g.rows.map(row=>[row.key,g.key===otherGroupKey?"其他工作区":row.badge?.nodeId,row.flowState?.state,
      row.relay?"接力 "+currentRelay(row.relay)?.relay?.position+"/"+row.relay.length:""]));
    if(!archive)assert(!rows.some(row=>row.includes("待归档")),"开关关闭时不能出现待归档");
    return rows;
  };
}

test("工作区的一生：运行中、待查看、PR 没结果时空闲、返工或收尾接力、最后看一次就隐藏", async t => {
  // The shape of a real run: a merged PR closes this plan and starts the next one.
  const run=start(tree(work("plan","impl")),{...work("impl","merge"),relay:"plan",deliverables:opensPr},pullRequest("merge","close","fix",["next"]),
    {...work("fix","merge"),relay:"impl"},{...work("close"),relay:"impl"},tree(work("next")));
  Object.assign(run.states.plan,{workspaceId:"plan-tree",worktreeBranch:"plan"});launch(run);
  const host=await fixtures(t,run), rows=sidebar(host,"plan-tree");
  const done=(node:string,visit:number,choice?:boolean)=>{
    host.runtime.store.update(run.id,r=>{finish(r,node,visit,node+" 完成",choice);});
    // The row names the node that took over, and its place in the relay, while its session is still starting.
    const taken=rows();
    for(const step of launching){host.runtime.store.update(run.id,step);assert.deepEqual(rows(),taken);}
  };
  const view=(node:string,visit=1)=>host.runtime.markViewed(run.id,node,visit);
  assert.deepEqual(rows(),[["plan-tree","plan","运行中",""]]);
  // The next session takes over at once, even though nobody opened the plan.
  done("plan",1);
  assert.deepEqual(rows(),[["plan-tree","impl","运行中","接力 2/2"]]);
  done("impl",1);
  assert.equal(host.read().states.merge.reason,"等待 GitHub PR 合并");
  assert.deepEqual(rows(),[["plan-tree","impl","待查看","接力 2/2"]]);
  // Whether a fix or the closing node comes next depends on the PR. Until then the workspace is idle.
  await view("impl");
  for(const archive of [false,true])assert.deepEqual(rows(archive),[["plan-tree","impl","空闲","接力 2/2"]]);
  done("merge",1,false);
  assert.deepEqual(rows(),[["plan-tree","fix","运行中","接力 3/3"]]);
  done("fix",1);
  assert.deepEqual(rows(),[["plan-tree","fix","待查看","接力 3/3"]]);
  await view("fix");
  assert.deepEqual(rows(),[["plan-tree","fix","空闲","接力 3/3"]]);
  done("merge",2,true);
  assert.deepEqual(rows(),[["plan-tree","close","运行中","接力 4/4"]]);
  done("close",1);
  assert.deepEqual(rows(),[["plan-tree","close","待查看","接力 4/4"]]);
  // One look ends it, although the plan was never opened and the run goes on with the next plan.
  await view("close");
  assert.equal(host.read().status,"active");
  assert.equal(host.read().states.plan.review?.viewed,false);
  assert.deepEqual(rows(),[]);
  assert.deepEqual(rows(true),[["plan-tree","close","待归档","接力 4/4"]]);
  await host.runtime.archiveWorkspace("plan-tree");
  assert.deepEqual(host.workspaces,["plan-tree"]);
});

test("接力序号：刚接手和启动失败的会话排最后，升级前没有轮次的排最前，同一会话重做不换位置", async t => {
  const run=start(work("old","a"),{...work("a","b"),relay:"old"},{...work("b","c"),relay:"a"},{...work("c"),relay:"b"});
  const step=(id:string,delivery:number,visits:number[],launch:"none"|"needed"="none")=>
    Object.assign(run.states[id],{agentId:id+"-agent",phase:"done",visit:visits.at(-1)??1,delivery,launch,rounds:visits.map(visit=>({visit,workspace:"tree",round:visit}))});
  const host=await fixtures(t,run);
  const order=()=>host.runtime.badges().filter(b=>b.relay).sort((a,b)=>a.relay!.position-b.relay!.position).map(b=>b.nodeId);
  const at=(change:()=>void)=>{host.runtime.store.update(run.id,current=>{change();current.states=structuredClone(run.states);});return order();};
  run.states.old.workspaceId="tree";
  // The run was upgraded after its first session. a was then sent back to work, after b had started.
  assert.deepEqual(at(()=>{step("old",1,[]);step("a",9,[1,3]);step("b",5,[2]);}),["old","a","b"]);
  assert.deepEqual(at(()=>{step("c",12,[],"needed");}),["old","a","b","c"]);
  assert.deepEqual(at(()=>{run.states.c.phase="blocked";run.states.c.launch="none";}),["old","a","b","c"]);
  assert.deepEqual(at(()=>{step("c",14,[4]);}),["old","a","b","c"]);
});

test("PR 一次通过就只剩收尾：返工不会再来，不留住工作区", async t => {
  const run=start(tree(work("impl","merge")),pullRequest("merge","close","fix",["next"]),{...work("fix","merge"),relay:"impl"},{...work("close"),relay:"impl"},tree(work("next")));
  (run.graph.nodes[0] as WorkNode).deliverables=opensPr;
  Object.assign(run.states.impl,{workspaceId:"tree",worktreeBranch:"impl"});
  finish(run,"impl",1,"提交 PR");finish(run,"merge",1,"已合并",true);launch(run);finish(run,"close",1,"收尾");
  const host=await fixtures(t,run), rows=sidebar(host,"tree");
  assert.deepEqual(rows(),[["tree","close","待查看","接力 2/2"]]);
  await host.runtime.markViewed(run.id,"close",1);
  assert.deepEqual([rows(),rows(true)],[[],[["tree","close","待归档","接力 2/2"]]]);
});

test("升级后第一次刷新就按新规则重算：旧版存下的待归档不再藏起还在等 PR 的工作区", async t => {
  const run=start({...tree(work("impl","merge")),deliverables:opensPr},pullRequest("merge","close"),{...work("close"),relay:"impl"});
  Object.assign(run.states.impl,{workspaceId:"tree",worktreeBranch:"impl"});
  finish(run,"impl",1,"提交 PR");
  const host=await fixtures(t,run), rows=sidebar(host,"tree");
  host.runtime.store.update(run.id,r=>{r.states.impl.review={visit:1,viewed:true,archive:"manual"};});
  host.reopen();
  assert.deepEqual(rows(),[]);
  await host.runtime.tick();
  assert.deepEqual(rows(),[["tree","impl","空闲",""]]);
});

test("没有后续节点的 PR 也要等结果；没写接力的返工回到提 PR 的工作区，结束后不进其他工作区", async t => {
  const run=start({...tree(work("impl","merge")),deliverables:opensPr},{...pullRequest("merge",null,"fix"),pullRequest:{autoMerge:false,node:"impl",item:"pr"}},work("fix","merge"));
  Object.assign(run.states.impl,{workspaceId:"tree",worktreeBranch:"impl"});
  finish(run,"impl",1,"提交 PR");
  const host=await fixtures(t,run), rows=sidebar(host,"tree");
  await host.runtime.markViewed(run.id,"impl",1);
  assert.deepEqual(rows(),[["tree","impl","空闲",""]]);
  host.runtime.store.update(run.id,r=>{finish(r,"merge",1,"要改",false);});
  assert.deepEqual(rows(),[["tree","fix","运行中",""]]);
  host.runtime.store.update(run.id,r=>{finish(r,"fix",1,"改好");});
  await host.runtime.markViewed(run.id,"fix",1);
  assert.equal(rows()[0][2],"空闲");
  host.runtime.store.update(run.id,r=>{finish(r,"merge",2,"已合并",true);});
  assert.deepEqual(rows(),[]);
});

test("几个任务共用一个判断：已经判完的先隐藏，还没判的留着等你判断", async t => {
  const run=start(work("split","a","b"),tree(work("a","review")),tree(work("b","review")),human("review"));
  finish(run,"split",1,"拆分");
  for(const id of ["a","b"])Object.assign(run.states[id],{workspaceId:id+"-tree",worktreeBranch:id});
  finish(run,"a",1,"甲");
  const host=await fixtures(t,run), rows=sidebar(host,"a-tree","b-tree");
  await host.runtime.markViewed(run.id,"a",1);
  assert.deepEqual(rows(),[["a-tree","a","待判断",""],["b-tree","b","运行中",""]]);
  // b queues behind a at the same gate.
  host.runtime.store.update(run.id,r=>{finish(r,"b",1,"乙");});
  await host.runtime.markViewed(run.id,"b",1);
  assert.deepEqual(rows(),[["a-tree","a","待判断",""],["b-tree","b","空闲",""]]);
  host.runtime.store.update(run.id,r=>{finish(r,"review",1,"通过",true);});
  assert.deepEqual(rows().map(row=>row[0]),["b-tree"]);
});

test("独用的工作树看过就隐藏，同一次运行里别的工作树还在用不影响它；沿用的工作区还有后续节点时留在分组", async t => {
  const reuse=(node:WorkNode):WorkNode=>({...node,workspaceId:"mine",reuse:true});
  const run=start(tree(work("plan","first")),reuse(work("first","middle")),tree(work("middle","last")),reuse(work("last")));
  Object.assign(run.states.plan,{workspaceId:"plan-tree",worktreeBranch:"plan"});
  finish(run,"plan",1,"方案");
  const host=await fixtures(t,run), rows=sidebar(host,"plan-tree","mine");
  assert.deepEqual(rows(),[["plan-tree","plan","待查看",""],["mine","first","运行中",""]]);
  await host.runtime.markViewed(run.id,"plan",1);
  assert.deepEqual(rows(),[["mine","first","运行中",""]]);
  host.runtime.store.update(run.id,r=>{finish(r,"first",1,"第一步");Object.assign(r.states.middle,{workspaceId:"middle-tree",worktreeBranch:"middle"});});
  await host.runtime.markViewed(run.id,"first",1);
  assert.deepEqual(rows(),[["mine","first","空闲",""]]);
  host.runtime.store.update(run.id,r=>{finish(r,"middle",1,"第二步");finish(r,"last",1,"第三步");});
  await host.runtime.markViewed(run.id,"last",1);
  // The user chose this workspace. Once the run is done with it, it is an ordinary workspace again.
  assert.deepEqual(rows().map(row=>row.slice(0,3)),[["mine","其他工作区",undefined]]);
});

test("多主机运行：还在路上的交付留住工作区，另一台主机离线不会让已结束的工作区重新出现", () => {
  const nodes=[work("split","x","a"),work("x","y"),work("y","z"),work("z"),work("a","gate"),human("gate")];
  const run=makeRun({id:"diagram",name:"test",project:"project",entry:"split",nodes,revision:1},"key",
    {home:"A",self:"A",hosts:["A","B"],owners:{split:"A",x:"A",y:"B",z:"A",a:"A",gate:"B"},graphRevision:0,crossings:[],applied:[],peers:{B:{journal:0,applied:[]}}});
  const {crossings,peers}=run.replica!;
  const archive=(id:string)=>deliveryReview(run,id)?.archive;
  for(const id of ["x","z","a"])run.states[id].workspaceId=id+"-tree";
  finish(run,"split",1,"拆分");finish(run,"x",1,"甲");
  // Host B runs y, and its delivery comes back to z.
  peers.B.applied=crossings.map(c=>c.id);
  Object.assign(run.states.y,{phase:"done",visit:1,agentId:"y-agent"});
  crossings.push({id:"back",source:"y",port:"next",visit:1,targets:["z"],by:"B"});
  assert(applyCrossing(run,crossings.at(-1)!));
  finish(run,"z",1,"乙");
  assert.deepEqual([archive("x"),archive("z")],["manual","manual"]);
  // B is away: the gate there has not received a's delivery yet.
  finish(run,"a",1,"丙");
  assert.equal(archive("a"),"none");
  assert.deepEqual([archive("x"),archive("z")],["manual","manual"]);
});

test("接力沿用现有工作树里的新工作区时，创建者归档后仍认得是 Flow 建的工作区", async t => {
  const run=start(work("build","test"),{...work("test","next"),relay:"build"},work("next"));
  Object.assign(run.states.build,{workspaceId:"main",ownWorkspace:true});
  finish(run,"build",1,"ready");
  run.states.test.workspaceId="main";
  finish(run,"test",1,"verified");
  const host=await fixtures(t,run), rows=sidebar(host,"main");
  const marks=()=>host.runtime.badges().filter(b=>b.workspace==="main").map(b=>[b.nodeId,b.createdFor]);
  assert.deepEqual(marks(),[["build","build"],["test","build"]]);
  host.runtime.store.update(run.id,current=>{current.states.build.archived=true;});
  assert.deepEqual(marks(),[["test","build"]]);
  await host.runtime.markViewed(run.id,"test",1);
  assert.deepEqual([rows(),rows(true)],[[],[["main","test","待归档",""]]]);
});

test("原生对话展示真实交付，重连复用同一行，旧轮和其他会话不能代读", async t => {
  const run=start(work("task","gate"),human("gate",null,"task"));
  const host=await fixtures(t,run), agent=run.states.task.agentId!;
  host.timelineFailures.add(agent);
  await host.runtime.report(agent,1,"交付正文",false);
  const first=[...host.timeline.values()][0];
  assert.equal(first.summary,"已交付 · 交付正文");
  assert.equal(first.agent,agent);
  assert.equal(nativeDeliveryReview(host.read(),agent,first)?.viewed,false);
  assert.equal(nativeDeliveryReview(host.read(),"another-session",first),undefined);
  assert.equal(nativeDeliveryReview(host.read(),agent,{...first,seq:first.seq+1}),undefined);
  assert.equal(nativeDeliveryReview(host.read(),agent,{...first,summary:"other"}),undefined);
  host.reopen();host.timelineFailures.clear();await host.runtime.tick();
  assert.equal(host.timeline.size,1);
  assert(!host.read().messages.some(m=>m.pendingTimelineAgent));
  assert.equal(host.read().states.task.review?.viewed,false);
  await host.runtime.action(run.id,"gate",1,"no","补测");
  assert.equal(nativeDeliveryReview(host.read(),agent,first),undefined);
  await host.runtime.report(agent,2,"第二次交付",false);
  assert.equal(host.timeline.size,2);
  assert.equal(nativeDeliveryReview(host.read(),agent,first),undefined);
  const second=[...host.timeline.values()][1];
  assert.equal(nativeDeliveryReview(host.read(),agent,second)?.visit,2);
  await host.runtime.markViewed(run.id,"task",second.visit);
  await host.runtime.action(run.id,"gate",2,"yes");
  // Nothing can send work back to the task: it waits to be archived, and its session stays open until the run ends.
  assert.equal(deliveryReview(host.read(),"task")?.archive,"manual");
  assert.deepEqual(host.archives,[]);
});

test("主机已归档的会话从待归档列表移除并保留未读事实", async t => {
  const run=start(work("task","gate"),human("gate"));
  finish(run,"task",1,"交付");finish(run,"gate",1,"通过",true);
  const host=await fixtures(t,run), agent=run.states.task.agentId!;
  host.archives.push(agent);
  await host.runtime.tick();
  assert.deepEqual(host.archives,[agent]);
  assert.deepEqual(host.read().states.task.review,{visit:1,viewed:false,archive:"archived"});
  assert(!host.runtime.badges().some(row=>row.agent===agent));
});

test("逻辑不可达的节点计为完成：判断后没走的分支直接算进已完成，新连线回来就恢复", () => {
  const run=start(work("plan","gate"),human("gate","release","fix"),work("release"),work("fix","refix"),work("refix"));
  const row=()=>flowIndex({drawings:[],runs:[run]} as unknown as Database).runs[0];
  assert.deepEqual([row().progress?.done,row().completed,row().total],[0,0,5]);
  finish(run,"plan",1,"方案");
  // Until the decision is made, either branch may run.
  assert.deepEqual([row().progress?.done,row().total],[1,5]);
  finish(run,"gate",1,"通过",true);
  assert.deepEqual([...unreachableNodes(run)].sort(),["fix","refix"]);
  assert.deepEqual([row().progress?.done,row().progress?.running,row().completed,row().total],[4,1,4,5]);
  // A new link from the working release brings the fix back, and with it the node after it.
  applyRunIncrement(run,{request:"back",nodes:[],links:[{source:"release",port:"next",target:"fix"}],moves:[]});
  assert.deepEqual([...unreachableNodes(run)],[]);
  assert.equal(row().progress?.done,2);
  finish(run,"release",1,"发布");
  finish(run,"fix",1,"修复");finish(run,"refix",1,"复修");
  assert.equal(run.status,"ready");
  assert.deepEqual([row().progress?.done,row().total],[5,5]);
});

test("待归档是不可达：没有未完成节点能把工作送回的已交付任务才待归档，新连线回来就复活", () => {
  const run=start(work("plan","review"),human("review","build","plan"),work("build"));
  finish(run,"plan",1,"方案");
  // The review can still send the plan back.
  assert.equal(deliveryReview(run,"plan")?.archive,"none");
  assert.deepEqual([...reachableNodes(run)].sort(),["build","plan","review"]);
  finish(run,"review",1,"通过",true);
  assert.equal(deliveryReview(run,"plan")?.archive,"manual");
  // A new link from the working build back to the plan makes the plan reachable again.
  applyRunIncrement(run,{request:"back",nodes:[],links:[{source:"build",port:"next",target:"plan"}],moves:[]});
  assert.equal(deliveryReview(run,"plan")?.archive,"none");
  finish(run,"build",1,"构建");
  assert.equal(run.states.plan.phase,"running");
  assert.equal(deliveryReview(run,"build")?.archive,"none");
  // The plan works again and can lead back to the build.
  finish(run,"plan",2,"第二版");
  assert.equal(deliveryReview(run,"plan")?.archive,"none");

  const line=start(work("a","b"),work("b"));
  finish(line,"a",1,"上游");
  assert.equal(deliveryReview(line,"a")?.archive,"manual");
  finish(line,"b",1,"下游");
  // The run is quiet: every delivered task waits to be archived.
  assert.equal(line.status,"ready");
  assert.deepEqual(["a","b"].map(id=>deliveryReview(line,id)?.archive),["manual","manual"]);
});

test("Paseo 0.22 declines workspace cleanup after agent archival, then retries only the workspace after restart", async t => {
  const run=start(work("task"));
  const state=run.states.task;
  state.ownWorkspace=true;
  state.workspaceId="owned";
  finish(run,"task",1,"delivery");
  const host=await fixtures(t,run);
  await host.runtime.markViewed(run.id,"task",1);
  host.workspaceWarnings.add("owned");
  await assert.rejects(host.runtime.archiveNode(run.id,"task",1),/Commit changes first/);
  assert.deepEqual(host.archives,[state.agentId]);
  assert.deepEqual(host.workspaces,[]);
  host.reopen();
  const pending=deliveryReview(host.read(),"task");
  assert.equal(pending?.archive,"manual");
  assert.match(pending?.error??"",/Commit changes first/);
  assert(!host.read().states.task.archived);
  host.workspaceWarnings.clear();
  await host.runtime.archiveNode(run.id,"task",1);
  assert.deepEqual(host.archives,[state.agentId]);
  assert.deepEqual(host.workspaces,["owned"]);
  assert.deepEqual(deliveryReview(host.read(),"task"),{visit:1,viewed:true,archive:"archived"});
});

test("待归档的会话可以先看后手动归档，失败可重试；结束运行不重复归档", async t => {
  const run=start(work("task","review"),human("review","second"),human("second"));
  finish(run,"task",1,"delivery");
  const host=await fixtures(t,run), agent=run.states.task.agentId!;
  await assert.rejects(host.runtime.archiveNode(run.id,"task",1),/请先查看/);
  await host.runtime.action(run.id,"review",1,"yes");
  assert.equal(deliveryReview(host.read(),"task")?.archive,"manual");
  assert(host.runtime.badges().some(row=>row.agent===agent&&row.pendingArchive&&row.unviewed));
  await host.runtime.markViewed(run.id,"task",1);
  host.reopen();await host.runtime.tick();
  assert.deepEqual(host.archives,[]);
  assert(host.runtime.badges().some(row=>row.agent===agent&&row.pendingArchive&&!row.unviewed));
  host.fail.add(agent);
  await assert.rejects(host.runtime.archiveNode(run.id,"task",1),/native archive failed/);
  assert.match(deliveryReview(host.read(),"task")!.error!,/native archive failed/);
  host.fail.clear();
  await host.runtime.archiveNode(run.id,"task",1);
  await host.runtime.archiveNode(run.id,"task",1);
  assert.deepEqual(host.archives,[agent]);
  assert.equal(host.read().states.task.result,"delivery");
  assert.equal(deliveryReview(host.read(),"task")?.archive,"archived");
  await host.runtime.close(run.id);
  assert.deepEqual(host.archives,[agent]);
});

test("结束运行直接归档全部会话和子孙会话，运行中、未查看都不拦；失败的留到下次重试", async t => {
  const run=start(work("task","approve"),human("approve"),work("other"));
  finish(run,"task",1,"delivery");
  const host=await fixtures(t,run), agent=run.states.task.agentId!, other=run.states.other.agentId ?? "";
  host.runtime.store.update(run.id,r=>{r.states.other.agentId="other-session";r.states.other.ownWorkspace=true;r.states.other.workspaceId="flow-made";});
  host.runtime.noteChild("unread-child",agent);
  host.runtime.noteChild("unread-grandchild","unread-child");
  host.active.add(agent);host.fail.add("other-session");
  await host.runtime.close(run.id);
  assert.equal(other,"");
  assert.deepEqual(host.archives.sort(),[agent,"unread-child","unread-grandchild"].sort());
  assert.deepEqual(host.workspaces,["flow-made"]);
  assert.deepEqual(host.read().archivePending,["agent:other-session"]);
  assert.match(host.read().error,/没能归档/);
  assert.equal(host.read().states.task.archived,true);
  host.reopen();host.fail.clear();
  await host.runtime.tick();
  assert(host.archives.includes("other-session"));
  assert.deepEqual(host.read().archivePending,[]);
  assert.equal(host.read().error,"");
  assert(!host.runtime.badges().length);
});

test("否必填建议，经过中间判断和较长群聊也会准确送达下一次返工；查看凭据不得跨轮", async t => {
  const run=start(work("task","decide"),human("decide",null,"wait"),human("wait","task"));
  finish(run,"task",1,"initial");
  const host=await fixtures(t,run);
  await host.runtime.markViewed(run.id,"task",1);
  for(const text of [undefined,"   "]) await assert.rejects(host.runtime.action(run.id,"decide",1,"no",text),/返工建议/);
  await host.runtime.action(run.id,"decide",1,"no","补上边界样本");
  host.runtime.store.update(run.id,r=>{for(let i=0;i<25;i++)append(r,"user","你","补充说明 "+i);});
  host.reopen();
  await host.runtime.action(run.id,"wait",1,"yes");
  const state=host.read().states.task;
  assert.equal(state.visit,2);assert.equal(state.phase,"running");assert.deepEqual(host.archives,[]);
  assert(host.sent.some(m=>m.includes("来自「decide」的返工建议：补上边界样本")));
  const suggestion=host.read().messages.find(m=>m.suggestion);
  assert.equal(suggestion?.node,"decide");assert.equal(suggestion?.visit,1);assert.equal(suggestion?.suggestion,"补上边界样本");
  await assert.rejects(host.runtime.markViewed(run.id,"task",1),/当前已完成/);
  await host.runtime.report(state.agentId!,2,"new delivery",false);
  assert.equal(deliveryReview(host.read(),"task")?.viewed,false);
  await assert.rejects(host.runtime.markViewed(run.id,"task",1),/当前已完成/);
  await host.runtime.action(run.id,"decide",2,"yes");
  assert.equal(deliveryReview(host.read(),"task")?.archive,"manual");
  assert.deepEqual(host.archives,[]);
});

test("旧存档只对实际肯定路径的最新交付恢复待归档，旧整体归档回执继续有效", () => {
  const run=start(work("start","a","other"),work("a","review"),human("review",null,"a"),work("other"));
  finish(run,"start",1,"split");
  finish(run,"other",1,"unrelated");
  finish(run,"a",1,"first");
  finish(run,"review",1,"no",false);
  finish(run,"a",2,"latest");
  const rejected=legacySnapshot(run);restoreDeliveryReviews(rejected);
  assert.deepEqual(deliveryReview(rejected,"a"),{visit:2,viewed:false,archive:"none"});
  finish(run,"review",2,"passed",true);
  const accepted=legacySnapshot(run);restoreDeliveryReviews(accepted);
  assert.deepEqual(deliveryReview(accepted,"a"),{visit:2,viewed:false,archive:"manual"});
  assert.equal(deliveryReview(accepted,"other")?.archive,"none");
  const closed=legacySnapshot(run);closed.status="closed";append(closed,"system","Flow","本次运行会话已归档");
  restoreDeliveryReviews(closed);
  assert.equal(deliveryReview(closed,"a")?.archive,"archived");
});

test("旧版汇合返工丢掉的上游按历史恢复为手动归档，晚读无法补作通过前已读", () => {
  const run = start(work("plan"));
  finish(run,"plan",1,"方案");
  applyRunIncrement(run,{request:"verify",nodes:[{...work("verify"),join:"all"},work("unrelated")],
    links:[{source:"plan",port:"next",target:"verify"}],moves:[]});
  applyRunIncrement(run,{request:"gate",nodes:[{...human("gate"),join:"all"}],
    links:[{source:"verify",port:"next",target:"gate"},{source:"gate",port:"no",target:"verify"}],moves:[]});
  finish(run,"unrelated",1,"并行交付");
  finish(run,"verify",1,"首次交付");finish(run,"gate",1,"返工",false);
  append(run,"system","Flow",joinWaitReason,"verify");
  finish(run,"verify",2,"再次交付");finish(run,"gate",2,"通过",true);

  const partial=structuredClone(run);
  partial.states.plan.review={visit:1,viewed:true,archive:"none"};
  partial.states.verify.handoff={agents:{},suggestions:[]};
  partial.states.gate.handoff={agents:{verify:2},suggestions:[]};
  delete partial.states.verify.arriving;
  restoreDeliveryReviews(partial);
  assert.equal(partial.states.gate.handoff?.agents.plan,1);
  assert.equal(partial.states.verify.handoff?.agents.plan,1);
  assert.deepEqual(partial.states.plan.review,{visit:1,viewed:true,archive:"manual"});
  // Nothing is left to work: the unrelated delivery is unreachable too.
  assert.equal(partial.states.unrelated.review?.archive,"manual");
  const once=structuredClone(partial);restoreDeliveryReviews(partial);assert.deepEqual(partial,once);
});

test("旧存档中排队的判断按轮次取交付，事后新增的边不能追认为曾经审批", () => {
  const run = start(work("task","approve","rework"), human("approve"), human("rework",null,"task"));
  finish(run,"task",1,"one");
  finish(run,"rework",1,"redo",false);
  finish(run,"task",2,"two");
  const saved = legacySnapshot(run);
  restoreDeliveryReviews(saved);
  saved.states.task.review!.viewed = true;
  assert.equal(saved.states.approve.handoff?.agents.task,1);
  finish(saved,"approve",1,"first only",true);
  assert.equal(deliveryReview(saved,"task")?.archive,"none");
  assert.equal(saved.states.approve.handoff?.agents.task,2);
  finish(saved,"approve",2,"second",true);
  // The rework gate still waits and can send the task back.
  assert.equal(deliveryReview(saved,"task")?.archive,"none");

  const edited = start(work("first","other","expected"),work("other"),work("expected","gate"),human("gate"));
  finish(edited,"first",1,"fan out");
  finish(edited,"other",1,"independent");
  finish(edited,"expected",1,"actual");
  finish(edited,"gate",1,"accepted",true);
  applyRunIncrement(edited,{request:"added-later",nodes:[],links:[{source:"other",port:"next",target:"gate"}],moves:[]});
  const old = legacySnapshot(edited);
  restoreDeliveryReviews(old);
  assert.equal(deliveryReview(old,"expected")?.archive,"manual");
  assert.equal(deliveryReview(old,"other")?.archive,"none");
});

test("已经归档的节点返工时使用新会话，保留先前的交付历史", async t => {
  const run=start(work("task","approve"),human("approve","follow"),human("follow",null,"task"));
  finish(run,"task",1,"first delivery");
  const host=await fixtures(t,run), first=run.states.task.agentId!;
  await host.runtime.markViewed(run.id,"task",1);
  await host.runtime.action(run.id,"approve",1,"yes");
  assert.deepEqual(host.archives,[]);
  await host.runtime.archiveNode(run.id,"task",1);
  assert.deepEqual(host.archives,[first]);
  await host.runtime.action(run.id,"follow",1,"no","核对第二批结果");
  const second=host.read().states.task;
  assert.notEqual(second.agentId,first);assert.equal(second.visit,2);assert.equal(second.phase,"running");
  const endedBeforeFirstDelivery = structuredClone(host.read());
  endedBeforeFirstDelivery.status = "closed";
  assert.equal(deliveryReview(endedBeforeFirstDelivery,"task"),undefined);
  assert(host.sent.some(text=>text.includes("来自「follow」的返工建议：核对第二批结果")));
  await host.runtime.report(second.agentId!,2,"second delivery",false);
  assert.deepEqual(deliveryReview(host.read(),"task"),{visit:2,viewed:false,archive:"none"});
  assert(host.read().messages.some(m=>m.visit===1 && m.text==="已交付 · first delivery"));
  assert.deepEqual(host.archives,[first]);
});

test("半途结束时正在返工的会话也归档；用户选的工作区留着，旧存档按交付恢复", async t => {
  const run=start(work("task","gate"),human("gate",null,"task"));
  finish(run,"task",1,"one");finish(run,"gate",1,"redo",false);
  finish(run,"task",2,"two");finish(run,"gate",2,"redo again",false);
  const host=await fixtures(t,run), agent=run.states.task.agentId!;
  host.active.add(agent);
  await assert.rejects(host.runtime.markViewed(run.id,"task",2),/当前已完成/);
  await host.runtime.close(run.id);host.reopen();
  assert.equal(host.read().states.task.visit,3);
  assert.deepEqual(host.archives,[agent]);
  assert.equal(host.read().states.task.archived,true);
  assert.deepEqual(host.workspaces,[]);
  assert(!host.runtime.badges().some(row=>row.agent===agent));
  await host.runtime.archiveWorkspace("agents-ws");
  assert.deepEqual(host.workspaces,["agents-ws"]);

  const old=legacySnapshot(run);old.status="closed";
  const delivery=old.messages.find(m=>m.node==="task"&&m.visit===2&&m.text.startsWith("已交付 · "))!;
  restoreDeliveryReviews(old);
  assert.deepEqual(deliveryReview(old,"task"),{visit:delivery.visit,viewed:false,archive:"manual"});
});

test("归档工作区按 Agent 的实际工作区检查未读，同一工作区并发交付优先登记", async t => {
  const run=start({...work("task"),deliverables:[{id:"url",name:"成果链接",des:"交付页面",check:{type:"url" as const}}]});
  const host=await fixtures(t,run);
  await host.runtime.archiveWorkspace("launch-ws");
  const report=host.runtime.report(run.states.task.agentId!,1,"delivery",false,[],[],[{itemId:"url",value:"https://example.com/result"}]);
  const archive=host.runtime.archiveWorkspace("agents-ws");
  await report;
  await assert.rejects(archive,/未查看/);
  assert.deepEqual(host.workspaces,["launch-ws"]);
  await host.runtime.markViewed(run.id,"task",1);
  await host.runtime.archiveWorkspace("agents-ws");
  assert.deepEqual(host.workspaces,["launch-ws","agents-ws"]);
});
