import assert from "node:assert/strict";
import { createHmac, randomUUID } from "node:crypto";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import type { PaseoApi } from "./paseo-types";
import { type Drawing, type FlowNode, type LocalWebhookEvent } from "../shared/flow";
import { FlowRuntime } from "./flow-runtime";
import { FlowStore } from "./flow-store";
import { evaluateWebhook } from "./flow-webhook";
import type { ReadCheck } from "./flow-external-decision";
import { selectMergeMethod, type PullRequestSnapshot } from "./flow-pr";
import { git } from "./git";

const human = (id:string):FlowNode => ({id,name:id,kind:"human",yes:null,no:null,x:300,y:0});
async function fixture(t:TestContext, nodes:FlowNode[], port?:number, check?:ReadCheck) {
  const dir=await mkdtemp(join(tmpdir(),"coco-local-hook-"));
  const file=join(dir,"state.json"), runtime=new FlowRuntime(new FlowStore(file),port,check);
  runtime.attach({} as PaseoApi);
  t.after(async()=>{runtime.dispose();await rm(dir,{recursive:true,force:true});});
  const drawing:Drawing={id:"demo",entry:"hook",name:"Webhook 试跑",revision:0,nodes};
  const saved=runtime.save(drawing);
  const start=(request:string)=>runtime.start(saved.id,saved.revision,request);
  const run=await start("first");
  const {url}=await runtime.externalWebhook(run,"hook",1);
  return {file,runtime,run,url,start};
}
const success:LocalWebhookEvent={type:"check",result:"success"};
const failure:LocalWebhookEvent={type:"check",result:"failure"};

test("GitHub 合并方式同时匹配仓库开关和每条分支规则",()=>{
  const repository={allow_merge_commit:true,allow_squash_merge:true,allow_rebase_merge:true};
  assert.equal(selectMergeMethod(repository,[["merge"]]),"merge");
  assert.equal(selectMergeMethod(repository,[["squash","rebase"],["squash"]]),"squash");
  assert.equal(selectMergeMethod({...repository,allow_squash_merge:false},[["squash","rebase"]]),"rebase");
  assert.equal(selectMergeMethod({...repository,allow_merge_commit:false},[["merge"]]),undefined);
});

test("签名事件以检查结果与完整评论指令选择分支",()=>{
  assert.equal(evaluateWebhook("check",success).result,"yes");
  assert.equal(evaluateWebhook("either",failure).result,"no");
  assert.equal(evaluateWebhook("either",{type:"check",result:"pending"}).result,"ignored");
  for (const body of ["普通评论","请检查 /flow yes","/flow yes later","/flow YES"]) {
    assert.equal(evaluateWebhook("comment",{type:"comment",body}).result,"ignored");
  }
  assert.equal(evaluateWebhook("comment",{type:"comment",body:"/flow yes"}).result,"yes");
  assert.equal(evaluateWebhook("check",{type:"comment",body:"/flow no"}).result,"ignored");
  assert.equal(evaluateWebhook("comment",success).result,"ignored");
});

test("两个起点各交一条 PR，阻断派修复，手动和自动合并都等 GitHub 确认后汇合",async t=>{
  const directory=await mkdtemp(join(tmpdir(),"coco-pr-flow-"));
  const file=join(directory,"state.json");
  const first="https://github.com/example/repo/pull/1", second="https://github.com/example/repo/pull/2";
  let sha:string;
  const statuses=new Map<string,PullRequestSnapshot>();
  const info=(mergeStateStatus:string,state:PullRequestSnapshot["state"]="OPEN"):PullRequestSnapshot=>({
    state,mergeStateStatus,isDraft:false,headRefOid:sha,baseRefName:"dev/1",
  });
  const merged:string[]=[];
  const github={
    async read(url:string){return statuses.get(url)!;},
    async merge(url:string,head:string,base:string){
      assert.equal(head,sha);assert.equal(base,"dev/1");merged.push(url);statuses.set(url,info("UNKNOWN","MERGED"));
    },
  };
  const runtime=new FlowRuntime(new FlowStore(file),0,undefined,github);
  t.after(async()=>{runtime.dispose();await rm(directory,{recursive:true,force:true});});
  const root=join(directory,"repo"), remote=join(directory,"remote.git");
  await mkdir(root);await mkdir(remote);
  await git(root,["init","-b","master"]);
  await git(root,["-c","user.name=Flow","-c","user.email=flow@example.invalid","commit","--allow-empty","-m","base"]);
  sha=(await git(root,["rev-parse","HEAD"])).trim();
  statuses.set(first,info("DIRTY")); statuses.set(second,info("CLEAN"));
  await git(remote,["init","--bare"]);
  await git(root,["remote","add","origin",remote]);
  await git(root,["push","origin","master"]);
  await git(root,["push","origin","HEAD:refs/heads/dev/1"]);
  const firstBranch="refactor/0.4.10-P001-stateflow-api-boundaries";
  const secondBranch="fix/parallel-second";
  const worktrees=new Map([["work",root]]);
  const agents=new Set<string>();
  const agentWorkspaces=new Map<string,string>();
  const workspace=(id:string)=>({id,directory:worktrees.get(id),refresh:async()=>({}),archive:async()=>{
    await git(root,["worktree","remove",worktrees.get(id)!]);
    worktrees.delete(id);
    return {error:null};
  },agents:{create:async({agentId}:{agentId:string})=>{
    agents.add(agentId);return {id:agentId};
  }}});
  runtime.attach({
    workspaces:{
      ref:(id:string)=>{
        const handle=workspace(id);
        return {...handle,agents:{create:async(input:{agentId:string})=>{
          agentWorkspaces.set(input.agentId,id);return handle.agents.create(input);
        }}};
      },
      create:async({source}:{source:{kind:string;refName:string;branchName:string}})=>{
        assert.equal(source.kind,"worktree");
        const id="isolated-"+worktrees.size, path=join(directory,id);
        await git(root,["worktree","add","-b",source.branchName,path,source.refName]);
        worktrees.set(id,path);return workspace(id);
      },
    },
    config:{get:async()=>({config:{agentProfiles:[{id:"profile",name:"Test",provider:"codex",model:"test"}]}})},
    agents:{list:async()=>({entries:[],pageInfo:{hasMore:false}}),
      ref:(agentId:string)=>({refresh:async()=>agents.has(agentId)?{agent:{}}:undefined,send:async()=>{}})},
  } as unknown as PaseoApi);
  const task=(id:string,next:string[],withPR=false):FlowNode=>({
    id,name:id,kind:"agent",next,x:0,y:0,workspaceId:"work",prompt:id,skill:"",profileId:"profile",join:"any",
    ...(withPR?{worktree:{base:"origin/dev/1",branchName:id==="first"?firstBranch:secondBranch,archiveOnMerge:id==="first"},
      deliverables:[{id:"pr",name:"PR",des:"",check:{type:"github-pr" as const}}]}:{}),
  });
  const gate=(id:string,autoMerge:boolean,no:string|null):FlowNode=>({
    id,name:id,kind:"webhook",event:"either",pullRequest:{autoMerge},yes:"next",no,x:0,y:0,
  });
  const saved=runtime.save({id:"parallel",name:"parallel",revision:0,entry:"first",entries:["first","second"],
    nodes:[task("first",["firstGate"],true),task("second",["secondGate"],true),gate("firstGate",true,"repair"),
      gate("secondGate",false,null),task("repair",["firstGate"]),{...task("next",[]),join:"all"} as FlowNode]});
  const run=await runtime.start(saved.id,saved.revision,"start");
  const state=()=>runtime.store.run(run).states;
  assert.equal(state().first.phase,"running");assert.equal(state().second.phase,"running");
  assert.equal(worktrees.size,3);
  assert.notEqual(state().first.workspaceId,state().second.workspaceId);
  assert.equal(state().first.worktreeBranch,firstBranch);
  assert.equal(state().second.worktreeBranch,secondBranch);
  assert.equal((await git(worktrees.get(state().first.workspaceId!)!,["branch","--show-current"])).trim(),firstBranch);
  assert.equal((await git(worktrees.get(state().second.workspaceId!)!,["branch","--show-current"])).trim(),secondBranch);
  const restored=new FlowRuntime(new FlowStore(file));
  t.after(()=>restored.dispose());
  for (const id of ["first","second"]) {
    const workspaceId=state()[id].workspaceId!;
    assert(restored.badges().some(badge=>badge.workspace===workspaceId&&badge.run===run&&badge.agent===state()[id].agentId));
  }
  assert.match(await git(root,["ls-remote","--heads","origin","refs/heads/dev/1"]),/refs\/heads\/dev\/1/);
  const deliver=(node:string,url:string)=>runtime.report(state()[node].agentId!,1,"交付",false,[],[],[{itemId:"pr",value:url}]);
  await assert.rejects(()=>deliver("first","https://github.com/example/repo/issues/1"),/PR 链接/);
  await deliver("first",first);
  await deliver("second",second);
  assert.equal(state().firstGate.lastExit,"no");
  assert.notEqual(state().repair.agentId,state().first.agentId);
  assert.equal(agentWorkspaces.get(state().repair.agentId!),state().first.workspaceId);
  assert.equal(state().secondGate.pullRequest?.mergeable,true);
  assert.deepEqual(merged,[]);
  statuses.set(first,info("CLEAN"));
  await runtime.readInputs(state().repair.agentId!,1);
  await runtime.report(state().repair.agentId!,1,"修复完成",false);
  assert.equal(state().repair.phase,"waiting");
  await runtime.confirmSubmission(run,"repair",1,state().repair.pendingSubmission!.id);
  assert.deepEqual(merged,[first]);
  assert.equal(state().firstGate.visit,2);
  assert.equal(state().firstGate.pullRequest?.url,first);
  assert.equal(state().next.visit,0);
  await runtime.mergePullRequest(run,"secondGate",1);
  assert.deepEqual(merged,[first,second]);
  assert.equal(state().next.visit,1);
  assert.equal(state().next.phase,"running");
  await runtime.tick();
  assert.equal(state().firstGate.pullRequest?.cleanup,"已清理本地 Worktree 和任务分支");
  assert.equal(worktrees.has(state().first.workspaceId!),false);
  assert.equal((await git(root,["branch","--list",firstBranch])).trim(),"");
});

test("签名外部投递按运行和轮次交接，回路和主机重启后旧事件仍然只生效一次", async t => {
  const node:FlowNode = {id:"hook", name:"部署判断", kind:"webhook", event:"check", source:{kind:"custom", topic:"build"}, yes:"hook", no:null, x:0,y:0};
  const {runtime,run,file,url} = await fixture(t,[node],0);
  const unknown = await fetch(new URL("/webhook/removed",url));
  assert.deepEqual([unknown.status,await unknown.json()],[404,{error:"找不到这个 Webhook"}]);
  const key = (await runtime.externalWebhook(run,"hook",1,"secret")).secret!;
  const send = (address:string, body:string, id:string) => fetch(address,{method:"POST",body,headers:{
    "content-type":"application/json", "x-coco-delivery":id, "x-coco-signature-256":"sha256="+createHmac("sha256",key).update(body).digest("hex"),
  }});
  const envelope = (result:string, at=new Date().toISOString()) => JSON.stringify({type:"check",result,at});
  assert.equal((await send(url,envelope("failure",new Date(0).toISOString()),randomUUID())).status,200);
  assert.equal(runtime.store.run(run).states.hook.visit,1);
  const body = envelope("success"), id=randomUUID();
  await Promise.all([send(url,body,id),send(url,body,id)]);
  assert.equal(runtime.store.run(run).states.hook.visit,2);
  runtime.dispose();
  const restored = new FlowRuntime(new FlowStore(file),0);
  t.after(()=>restored.dispose());
  const restoredUrl=(await restored.externalWebhook(run,"hook",2)).url;
  assert.equal((await send(restoredUrl,body,randomUUID())).status,200);
  assert.equal(restored.store.run(run).states.hook.visit,2);
  await send(restoredUrl,envelope("failure"),randomUUID());
  assert.equal(restored.store.run(run).status,"ready");
  assert.equal(restored.store.run(run).states.hook.lastExit,"no");
  assert.equal(restored.store.run(run).webhookReceipts?.length,2);
});

test("监听由调用者的请求启动时，之后到达的投递仍用插件自己的 client", async t => {
  const node:FlowNode = {id:"hook", name:"部署判断", kind:"webhook", event:"check", source:{kind:"custom", topic:"build"}, yes:null, no:null, x:0,y:0};
  const {runtime,run,file} = await fixture(t,[node],0);
  // The fixture started its listener without a caller. After a restart, the caller's request is the first to need one.
  runtime.dispose();
  const restored = new FlowRuntime(new FlowStore(file),0), plugin = {} as PaseoApi, caller = {} as PaseoApi;
  t.after(()=>restored.dispose());
  restored.attach(plugin);
  const {url,secret} = await restored.asCaller(caller,()=>restored.externalWebhook(run,"hook",1,"secret"));
  const used:unknown[] = [];
  restored.store.subscribe(()=>used.push(restored["api"]));
  const body = JSON.stringify({...success,at:new Date().toISOString()});
  const reply = await fetch(url,{method:"POST",body,headers:{
    "content-type":"application/json", "x-coco-delivery":randomUUID(), "x-coco-signature-256":"sha256="+createHmac("sha256",secret!).update(body).digest("hex"),
  }});
  assert.equal(reply.status,200);
  assert.equal(restored.store.run(run).states.hook.lastExit,"yes");
  assert.equal(used[0],plugin);
});

test("核对已开展的 GitHub Actions 只读真实来源状态，进行中留在原处，完成才交接", async t => {
  const source = {kind:"github" as const,repo:"example/repo",pr:0,check:"",actor:"",runId:100};
  const node:FlowNode = {id:"hook", name:"CI", kind:"webhook", event:"check",source,yes:"verified",no:null,x:0,y:0};
  let done = false;
  const {runtime,run} = await fixture(t,[node,human("verified")],0,async actual=>{
    assert.deepEqual(actual,source);
    return {sha:"a".repeat(40),result:done?"success":"pending",detail:done?"success":"in_progress",url:"https://github.com/example/repo/actions/runs/100"};
  });
  assert.equal((await runtime.externalWebhook(run,"hook",1,"check")).result,"ignored");
  assert.equal(runtime.store.run(run).states.verified.visit,0);
  done=true;
  assert.equal((await runtime.externalWebhook(run,"hook",1,"check")).result,"yes");
  assert.equal(runtime.store.run(run).states.verified.phase,"blocked");
  assert.match(runtime.store.run(run).states.hook.result,/GitHub 实时核对/);
});

test("签名 Actions 投递只推动等待这个运行的 Flow，重投只交接一次", async t => {
  const source = {kind:"github" as const, repo:"example/repo", pr:0, runId:101, check:"", actor:""};
  const node:FlowNode = {id:"hook", name:"CI", kind:"webhook", event:"check", source, yes:"pass", no:"fail", x:0, y:0};
  const {runtime, run, url} = await fixture(t, [node, human("pass"), human("fail")], 0);
  const {secret} = await runtime.externalWebhook(run,"hook",1,"secret");
  const state = () => runtime.store.run(run);
  const at = new Date().toISOString();
  function send(id:number, action:string, delivery=randomUUID()) {
    const body = JSON.stringify({action, repository:{full_name:"example/repo"}, workflow_run:{
      id, name:"CI", status:action, conclusion:action === "completed" ? "success" : null,
      head_sha:"3".repeat(40), updated_at:at, pull_requests:[],
    }});
    return fetch(url, {method:"POST", body, headers:{
      "content-type":"application/json", "x-github-event":"workflow_run", "x-github-delivery":delivery,
      "x-hub-signature-256":"sha256=" + createHmac("sha256",secret!).update(body).digest("hex"),
    }});
  }
  assert.equal((await send(102,"completed")).status, 200);
  assert.equal((await send(101,"in_progress")).status, 200);
  assert.equal(state().states.hook.phase, "blocked");
  const delivery = randomUUID();
  assert.equal((await send(101,"completed",delivery)).status, 200);
  assert.equal((await send(101,"completed",delivery)).status, 200);
  assert.equal(state().states.hook.lastExit, "yes");
  assert.equal(state().states.pass.visit, 1);
  assert.equal(state().states.fail.visit, 0);
  assert.equal(state().webhookReceipts?.length, 1);
  assert.match(state().states.hook.result, /GitHub · example\/repo · Actions #101/);
});
