import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import type { PaseoApi } from "@getpaseo/client";
import type { Drawing, FlowNode, WorkNode } from "../shared/flow";
import { append, makeRun } from "./flow-engine";
import { FlowRuntime } from "./flow-runtime";
import { FlowStore } from "./flow-store";

const agentNode=(id:string,next:string[]=[]):WorkNode=>({
  id,name:id,x:0,y:0,kind:"agent",join:"any",workspaceId:"ws",prompt:"执行 "+id,skill:"",next,
});

async function fixture(t:TestContext,nodes:FlowNode[],entries=[nodes[0].id]) {
  const directory=await mkdtemp(join(tmpdir(),"flow-collaboration-"));
  const path=join(directory,"state.json");
  const graph:Drawing={id:"template",name:"协作",revision:1,entry:entries[0],entries,nodes};
  const seed=makeRun(graph,"start");
  const store=new FlowStore(path);
  append(seed,"user","维护者","测试聊天频道旧消息");
  store.change(db=>db.runs.push(seed));
  const sent:{agent:string;text:string;messageId?:string}[]=[];
  const archived=new Set<string>();
  const api={workspaces:{ref:()=>({directory,refresh:async()=>({directory})})},agents:{ref:(agent:string)=>({
    refresh:async()=>({agent:{id:agent,status:"idle",archivedAt:archived.has(agent)?"2026-01-01":null}}),
    send:async(text:string,options:{messageId?:string})=>{sent.push({agent,text,messageId:options.messageId});}
  })}} as unknown as PaseoApi;
  let runtime=new FlowRuntime(store,0);
  runtime.attach(api);
  t.after(async()=>{runtime.dispose();await rm(directory,{recursive:true,force:true});});
  const run=()=>runtime.store.run(seed.id);
  const id=(node:string)=>run().states[node].agentId!;
  function reopen(){
    runtime.dispose();runtime=new FlowRuntime(new FlowStore(path),0);runtime.attach(api);return runtime;
  }
  return {runtime,run,id,seed:seed.id,sent,reopen,archived,directory};
}

test("Flow 回合总带当前判据与相邻图，普通群聊不推送，旧存档可定向点名及答问",async t=>{
  const a=agentNode("A",["B"]), b=agentNode("B"), c=agentNode("C");
  a.deliverables=[{id:"proof",name:"交接说明",des:"说明下一步",check:{type:"url"}}];
  const f=await fixture(t,[a,b,c],["A","C"]);
  f.runtime.editDecision(f.seed,"add",undefined,"SG 是唯一播放入口");
  await f.runtime.tick();
  const rt=f.reopen();
  const aId=f.id("A"), cId=f.id("C");
  const brief=f.sent.find(m=>m.agent===aId)!.text;
  assert.match(brief,/起点 → 【A】 → B/);
  assert.match(brief,/SG 是唯一播放入口/);
  assert.doesNotMatch(brief,/测试聊天频道旧消息/);
  const count=f.sent.length;
  await rt.chat(f.seed,"维护者","user","普通发言",null);
  assert.equal(f.sent.length,count);
  await rt.chat(f.seed,"A","agent","@全员 请核对","A");
  assert.match(f.sent.at(-1)!.text,/Agent 触发/);
  assert.deepEqual(f.sent.slice(count).map(message=>message.agent),[cId]);
  rt.setBroadcastPermission(f.seed,"A",false);
  await assert.rejects(rt.chat(f.seed,"A","agent","@全员 我的技术意见","A"),/权限/);
  await rt.chat(f.seed,"A","agent","@C 请单独核对","A");
  assert.equal(f.run().messages.at(-1)!.target,"C");
  assert.equal(f.sent.at(-1)!.agent,cId);
  await rt.chat(f.seed,"维护者","user","@A 先试 A",null);
  const source=f.run().messages.at(-1)!.seq;
  assert.equal(f.sent.at(-1)!.agent,aId);
  await assert.rejects(rt.report(aId,1,"已经理解",false,[],[],[],[{text:"允许试 A",sourceSeq:source}]),/尚缺/);
  assert.equal(f.run().decisions!.length,1);
  const evidence=[{itemId:"proof",value:"https://example.com/proof"}];
  await assert.rejects(rt.report(aId,1,"交付",false,[],[],evidence,[{text:"允许试 A",sourceSeq:1}]),/维护者的原话/);
  assert.equal(f.run().states.A.phase,"running");
  assert.equal(await rt.report(aId,1,"交付",false,[],[],evidence,[{text:"若可行就改数据库",sourceSeq:source}]),"submitted");
  const claim=f.run().decisions!.at(-1)!;
  assert.equal(claim.agent,aId);
  assert.equal(claim.node,"A");
  assert.equal(claim.visit,1);
  rt.editDecision(f.seed,"update",claim.id,"保留现有数据库",claim.text);
  await rt.chat(f.seed,"维护者","user","你是怎么理解的？",null,"A");
  const ask=f.run().messages.at(-1)!.seq;
  const answerPrompt=f.sent.at(-1)!;
  assert.equal(answerPrompt.agent,aId);
  assert.match(answerPrompt.text,/用户触发/);assert.match(answerPrompt.text,/保留现有数据库/);
  assert.doesNotMatch(answerPrompt.text,/若可行就改数据库/);
  assert.equal(await rt.report(aId,1,"只改播放表现",false,[],[],[],[],ask),"answered");
  assert.equal(await rt.report(aId,1,"重试",false,[],[],[],[],ask),"answered");
  assert.equal(f.run().messages.filter(m=>m.replyTo===ask).length,1);
  assert.equal(f.run().states.B.visit,1);
  await assert.rejects(rt.report(cId,1,"他人的点名",false,[],[],[],[],ask));
  rt.editDecision(f.seed,"delete",claim.id,undefined,"保留现有数据库");
  const reopened=f.reopen();
  await reopened.chat(f.seed,"维护者","user","@A 再复查",null);
  assert.doesNotMatch(f.sent.at(-1)!.text,/保留现有数据库/);
  await reopened.report(aId,1,"重复理解",false,[],[],[],[{text:claim.text,sourceSeq:source}],f.run().messages.at(-1)!.seq);
  assert.equal(f.run().decisions!.length,1);
});

test("主观等待、待验提交和客观阻断各自独立；重开后只能确认同一次提交",async t=>{
  const f=await fixture(t,[agentNode("A",["B"]),agentNode("B")]);
  const rt=f.runtime, id=f.seed, a=f.id("A");
  await rt.tick();
  await rt.wait(a,1,"需要修改已有数据库吗？");
  assert.equal(f.run().states.A.phase,"waiting");
  assert.equal(f.run().states.B.visit,0);
  await assert.rejects(rt.chat(id,"A","agent","仍然自行工作","A"),/已收尾/);
  await assert.rejects(rt.report(a,1,"自行结束",false),/交付权/);
  await rt.chat(id,"维护者","user","普通消息",null);
  assert.equal(f.run().states.A.phase,"waiting");
  await rt.chat(id,"维护者","user","保留数据库",null,"A");
  assert.equal(f.run().states.A.phase,"running");
  assert.equal(await rt.report(a,1,"仅摘要提交",false),"pending");
  const firstId=f.run().states.A.pendingSubmission!.id!;
  await rt.chat(id,"维护者","user","再补充实际结果",null,"A");
  await rt.report(a,1,"修订后的提交",false);
  const secondId=f.run().states.A.pendingSubmission!.id!;
  assert.notEqual(firstId,secondId);
  const reopened=f.reopen();
  await assert.rejects(reopened.confirmSubmission(id,"A",1,firstId),/待验提交/);
  await reopened.confirmSubmission(id,"A",1,secondId);
  assert.equal(f.run().states.B.visit,1);
  await assert.rejects(reopened.confirmSubmission(id,"A",1,secondId));
  const b=f.id("B");
  await reopened.report(b,1,"编译器损坏",true);
  await assert.rejects(reopened.chat(id,"B","agent","自行唤醒 A","B","A"),/已收尾/);
  await reopened.chat(id,"维护者","user","解释失败位置",null,"B");
  assert.equal(f.run().states.B.phase,"blocked");
  const ask=f.run().messages.at(-1)!.seq;
  await reopened.report(b,1,"编译尚未恢复",false,[],[],[],[],ask);
  await assert.rejects(reopened.chat(id,"B","agent","仍然继续发言","B"),/已收尾/);
  assert.equal(f.run().states.B.phase,"blocked");
  await reopened.close(id);
  await reopened.chat(id,"维护者","user","还在吗？",null,"B");
  await reopened.report(b,1,"在",false,[],[],[],[],f.run().messages.at(-1)!.seq);
  assert.equal(f.run().status,"closed");
});

test("旧在途运行取得新的复核起点，静默 30 分钟仅提示节点一次，等待自动暂停计时",async t=>{
  const f=await fixture(t,[agentNode("A")]);
  await f.runtime.tick();
  const a=f.id("A"), before=f.sent.length;
  f.runtime.store.update(f.seed,r=>{delete r.states.A.lastInteractionAt;});
  let rt=f.reopen();
  await rt.tick();
  assert.equal(f.sent.length,before);
  assert.ok(f.run().states.A.lastInteractionAt);
  const stale=new Date(Date.now()-31*60*1000).toISOString();
  rt.store.update(f.seed,r=>{r.states.A.lastInteractionAt=stale;});
  await rt.tick();
  assert.match(f.sent.at(-1)!.text,/流程触发 · 30 分钟复核/);
  const reminded=f.sent.length;
  rt=f.reopen();
  await rt.tick();assert.equal(f.sent.length,reminded);
  await rt.wait(a,1,"哪条路线？");
  rt.store.update(f.seed,r=>{r.states.A.lastInteractionAt=stale;});
  await rt.tick();assert.equal(f.sent.length,reminded);
});

test("自选附件不能放行没有作者校验的交付；人工只确认最后一批候选",async t=>{
  const a=agentNode("A",["B"]);
  a.deliverables=[{id:"manual",name:"架构说明",des:"运行时播放实现"}];
  const f=await fixture(t,[a,agentNode("B")]);
  const rt=f.runtime;
  await rt.tick();
  const firstFile="first.html", secondFile="second.html";
  await writeFile(join(f.directory,firstFile),"<p>v1</p>");
  await writeFile(join(f.directory,secondFile),"<p>v2</p>");
  const submit=(summary:string,file:string)=>rt.report(f.id("A"),1,summary,false,[],[file],[{itemId:"manual",value:summary}]);
  assert.equal(await submit("第一版",firstFile),"pending");
  const old=f.run().states.A.pendingSubmission!;
  assert.equal(old.artifacts?.[0].path,firstFile);
  assert.equal(f.run().states.A.receipts.length,0);
  await rt.chat(f.seed,"维护者","user","替换这份说明",null,"A");
  assert.equal(f.run().states.A.pendingSubmission,undefined);
  assert.equal(await submit("第二版",secondFile),"pending");
  assert.equal(f.run().states.B.visit,0);
  await assert.rejects(rt.confirmSubmission(f.seed,"A",1,old.id));
  const current=f.run().states.A.pendingSubmission!;
  await f.reopen().confirmSubmission(f.seed,"A",1,current.id);
  const final=f.run().states.A;
  assert.deepEqual(final.receipts.map(r=>r.value),["第二版"]);
  assert.deepEqual(final.artifacts.map(a=>a.path),[secondFile]);
  assert.equal(f.run().states.B.visit,1);
  assert.equal(f.run().messages.filter(m=>m.text.startsWith("已交付清单") && m.node==="A").length,1);
});
