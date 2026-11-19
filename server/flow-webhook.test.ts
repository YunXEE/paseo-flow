import assert from "node:assert/strict";
import { createHmac, randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import type { PaseoApi } from "@getpaseo/client";
import { type Drawing, type FlowNode, type LocalWebhookEvent, type WebhookMode } from "../shared/flow";
import { FlowRuntime } from "./flow-runtime";
import { FlowStore } from "./flow-store";
import { evaluateWebhook } from "./flow-webhook";
import type { ReadCheck } from "./flow-external-decision";

const hook = (event:WebhookMode="either", yes:string|null=null, no:string|null=null):FlowNode => ({
  id:"hook",name:"模拟回调",kind:"webhook",event,yes,no,x:0,y:0,
});
const human = (id:string):FlowNode => ({id,name:id,kind:"human",yes:null,no:null,x:300,y:0});
async function fixture(t:TestContext, nodes:FlowNode[], port?:number, check?:ReadCheck) {
  const dir=await mkdtemp(join(tmpdir(),"coco-local-hook-"));
  const file=join(dir,"state.json"), runtime=new FlowRuntime(new FlowStore(file),port,check);
  const workspace={refresh:async()=>{},directory:dir,projectId:"trial"};
  runtime.attach({workspaces:{ref:()=>workspace}} as unknown as PaseoApi);
  t.after(async()=>{runtime.dispose();await rm(dir,{recursive:true,force:true});});
  const drawing:Drawing={id:"demo",project:"trial",entry:"hook",name:"Webhook 试跑",revision:0,nodes};
  const saved=runtime.save(drawing);
  const start=(request:string)=>runtime.start(saved.id,saved.revision,"ws",request);
  const run=await start("first");
  const first=nodes[0];
  const {url}=first.kind==="webhook" && first.source ? await runtime.externalWebhook(run,"hook",1) : await runtime.localWebhook(run,"hook",1);
  return {file,runtime,run,url,start};
}
const post=(url:string,body:unknown,headers:Record<string,string>={})=>fetch(url,{
  method:"POST",headers:{"content-type":"application/json",...headers},body:JSON.stringify(body),
});
const success:LocalWebhookEvent={type:"check",result:"success"};
const failure:LocalWebhookEvent={type:"check",result:"failure"};

test("模拟测试与整条评论指令决定分支，其他事件继续等",()=>{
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

test("测试页、工作台模拟和命令行 POST 使用同一运行的接收地址",async t=>{
  const {runtime,run,url,start}=await fixture(t,[hook("either","pass","fail"),human("pass"),human("fail")],0);
  const page=await fetch(url);
  assert.match(await page.text(),/测试通过[\s\S]*模拟评论/);
  assert.equal(new URL(url).hostname,"127.0.0.1");
  const show=()=>runtime.store.run(run);
  assert.equal(show().states.hook.phase,"blocked");
  assert.equal((await post(url,{type:"comment",body:"刚跑完"})).status,202);
  assert.equal((await post(url,{type:"check",result:"pending"})).status,202);
  assert.equal(show().states.pass.visit,0);
  await assert.rejects(()=>runtime.action(run,"hook",1,"retry"),/重试/);
  await assert.rejects(()=>runtime.action(run,"hook",1,"yes"),/人工判断/);
  const second=await start("second");
  const results=await Promise.all([post(url,success),post(url,success)]);
  for (const r of results) {assert.equal(r.status,200);const receipt=await r.json();assert.equal(receipt.result,"yes");assert.equal(receipt.nextNode,"pass");}
  assert.match(await (await fetch(url)).text(),/Flow 已交接到「pass」/);
  assert.equal(show().states.pass.visit,1);
  assert.equal(show().states.fail.phase,"pending");
  assert.equal(show().messages.filter(m=>m.node==="hook"&&m.text.startsWith("是")).length,1);
  assert.equal(runtime.store.run(second).states.hook.phase,"blocked");
  assert.equal((await post(url,failure)).status,409);
  const comment=await runtime.localWebhook(second,"hook",1,{type:"comment",body:"  /flow no  "});
  assert.equal(comment.result,"no");
  assert.equal(runtime.store.run(second).states.fail.phase,"blocked");
  assert.equal(runtime.store.run(second).states.hook.result,"本地 Webhook · 评论 /flow no");
  assert.equal(runtime.store.run(second).states.pass.phase,"pending");
});

test("回路每次有独立网址，重启后原主机接续，其他主机无法使用同一投递",async t=>{
  const first=await fixture(t,[hook("check","hook",null)]);
  const other=await fixture(t,[hook("check","hook",null)],0);
  const crossHost=new URL(new URL(first.url).pathname,other.url);
  assert.equal((await post(crossHost.href,success)).status,404);
  assert.equal((await post(first.url,success)).status,200);
  assert.equal(first.runtime.store.run(first.run).states.hook.visit,2);
  assert.equal((await post(first.url,success)).status,410);
  const before=await first.runtime.localWebhook(first.run,"hook",2);
  first.runtime.dispose();
  const restart=new FlowRuntime(new FlowStore(first.file));
  t.after(()=>restart.dispose());
  const after=await restart.localWebhook(first.run,"hook",2);
  assert.equal(after.url,before.url);
  assert.equal((await post(after.url,failure)).status,200);
  assert.equal(restart.store.run(first.run).status,"ready");
  assert.equal(restart.store.run(first.run).states.hook.lastExit,"no");
});

test("无效网址、跨来源、错误体积与格式、过期节点均无法推进",async t=>{
  const {runtime,run,url}=await fixture(t,[hook()],0);
  const wrong=new URL(url);
  wrong.pathname=wrong.pathname.replace(/[^/]+$/,"00000000-0000-4000-8000-000000000000");
  assert.equal((await post(wrong.href,success)).status,404);
  assert.equal((await post(url,success,{origin:"https://unrelated.example"})).status,403);
  assert.equal((await post(url,success,{"content-type":"text/plain"})).status,415);
  assert.equal((await post(url,{type:"other"})).status,422);
  assert.equal((await post(url,{body:"x".repeat(5000)})).status,413);
  assert.equal(runtime.store.run(run).states.hook.phase,"blocked");
  runtime.store.update(run,r=>{r.status="closed";});
  assert.equal((await post(url,success)).status,410);
  assert.equal(runtime.store.run(run).states.hook.lastExit,undefined);
});

test("签名外部投递按运行和轮次交接，回路和主机重启后旧事件仍然只生效一次", async t => {
  const node:FlowNode = {id:"hook", name:"部署判断", kind:"webhook", event:"check", source:{kind:"custom", topic:"build"}, yes:"hook", no:null, x:0,y:0};
  const {runtime,run,file,url} = await fixture(t,[node],0);
  await assert.rejects(() => runtime.localWebhook(run,"hook",1,success), /外部签名/);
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
