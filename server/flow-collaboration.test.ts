import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import type { PaseoAgentSendOptions, PaseoApi } from "./paseo-types";
import { humanAction, reviseDelivery, sessionActivity, type Drawing, type FlowNode, type WorkNode } from "../shared/flow";
import { append, enter, makeRun } from "./flow-engine";
import { flowChatPage } from "./flow-plugin";
import { FlowRuntime, nativeQuestionText } from "./flow-runtime";
import { FlowStore } from "./flow-store";
import { defaultFlowOptions, flowOptionsSchema, reviewMinutesValue } from "../shared/flow-settings";
import { drawingSchema, runNodeSettings, replaceRunNodeSettings } from "../shared/flow";

const agentNode=(id:string,next:string[]=[]):WorkNode=>({
  id,name:id,x:0,y:0,kind:"agent",join:"any",workspaceId:"ws",prompt:"执行 "+id,skill:"",next,
});

async function fixture(t:TestContext,nodes:FlowNode[],entries=[nodes[0].id]) {
  const directory=await mkdtemp(join(tmpdir(),"flow-collaboration-"));
  const path=join(directory,"state.json");
  const graph:Drawing={id:"template",name:"协作",revision:1,entry:entries[0],entries,nodes};
  const seed=makeRun(graph,"start");
  const store=new FlowStore(path);
  append(seed,"user","用户","测试聊天频道旧消息");
  store.change(db=>db.runs.push(seed));
  type Send=PaseoAgentSendOptions & {agent:string;text:string};
  const sent:Send[]=[], attempts:Send[]=[];
  const failing=new Set<string>();
  const archived=new Set<string>();
  // What Paseo reports for each session. Unlisted sessions are idle.
  const statuses=new Map<string,string>();
  // Messages in each session's own timeline, oldest first.
  const timelines=new Map<string,{timestamp:string;item:{type:string;clientMessageId?:string;text:string}}[]>();
  const api={hosts:{list:async()=>({self:{serverId:"local"},hosts:[]})},
    workspaces:{ref:()=>({directory,refresh:async()=>({directory})})},agents:{ref:(agent:string)=>({
    refresh:async()=>({agent:{id:agent,status:statuses.get(agent)??"idle",archivedAt:archived.has(agent)?"2026-01-01":null}}),
    send:async(text:string,options:PaseoAgentSendOptions)=>{
      const message={...options,agent,text};
      attempts.push(message);
      if(failing.has(agent))throw Error("测试模拟临时发送失败");
      sent.push(message);
    },
    timeline:{refetch:async({cursor,limit}:{cursor?:{seq:number};limit:number})=>{
      const rows=timelines.get(agent)??[],end=cursor?.seq??rows.length,start=Math.max(0,end-limit);
      return {entries:rows.slice(start,end),hasOlder:start>0,startCursor:{seq:start}};
    }}
  })}} as unknown as PaseoApi;
  let runtime=new FlowRuntime(store,0);
  runtime.attach(api);
  t.after(async()=>{runtime.dispose();await rm(directory,{recursive:true,force:true});});
  const run=()=>runtime.store.run(seed.id);
  const id=(node:string)=>run().states[node].agentId!;
  function reopen(){
    runtime.dispose();runtime=new FlowRuntime(new FlowStore(path),0);runtime.attach(api);return runtime;
  }
  return {runtime,run,id,seed:seed.id,sent,attempts,failing,reopen,archived,directory,statuses,timelines};
}

test("Flow 启动只提示按需查询，不灌入决策和相邻图，旧存档仍可点名及答问",async t=>{
  const a=agentNode("A",["B"]), b=agentNode("B"), c=agentNode("C");
  a.deliverables=[{id:"proof",name:"交接说明",des:"说明下一步",check:{type:"url"}}];
  const f=await fixture(t,[a,b,c],["A","C"]);
  f.runtime.editDecision(f.seed,"add",undefined,"SG 是唯一播放入口");
  await f.runtime.tick();
  const rt=f.reopen();
  const aId=f.id("A"), cId=f.id("C");
  const brief=f.sent.find(m=>m.agent===aId)!.text;
  assert.doesNotMatch(brief,/起点 → 【A】 → B|相邻节点|SG 是唯一播放入口|"check"|说明下一步/);
  assert.match(brief,/flow_read_node/);
  assert.match(brief,/flow_read_decisions/);
  assert.match(brief,/flow_read_graph/);
  assert.doesNotMatch(brief,/子代理|flow_read_overview/);
  assert.doesNotMatch(brief,/测试聊天频道旧消息/);
  const count=f.sent.length;
  await rt.chat(f.seed,"用户","user","普通发言",null);
  assert.equal(f.sent.length,count);
  await rt.chat(f.seed,"A","agent","@全员 请核对","A");
  assert.equal(f.sent.at(-1)!.text,"@全员 请核对");
  assert.equal(f.sent.at(-1)!.sourceAgentId,aId);
  assert.deepEqual(f.sent.slice(count).map(message=>message.agent),[cId]);
  rt.setBroadcastPermission(f.seed,"A",false);
  await assert.rejects(rt.chat(f.seed,"A","agent","@全员 我的技术意见","A"),/权限/);
  await rt.chat(f.seed,"A","agent","@C 请单独核对","A");
  assert.equal(f.run().messages.at(-1)!.target,"C");
  assert.equal(f.sent.at(-1)!.agent,cId);
  await rt.chat(f.seed,"用户","user","@A 先试 A",null);
  const source=f.run().messages.at(-1)!.seq;
  assert.equal(f.sent.at(-1)!.agent,aId);
  await assert.rejects(rt.report(aId,1,"已经理解",false,[],[],[],[{text:"允许试 A",sourceSeq:source}]),/尚缺/);
  assert.equal(f.run().decisions!.length,1);
  const evidence=[{itemId:"proof",value:"https://example.com/proof"}];
  await assert.rejects(rt.report(aId,1,"交付",false,[],[],evidence,[{text:"允许试 A",sourceSeq:1}]),/用户的原话/);
  assert.equal(f.run().states.A.phase,"running");
  assert.equal(await rt.report(aId,1,"交付",false,[],[],evidence,[{text:"若可行就改数据库",sourceSeq:source}]),"submitted");
  const claim=f.run().decisions!.at(-1)!;
  assert.equal(claim.agent,aId);
  assert.equal(claim.node,"A");
  assert.equal(claim.visit,1);
  rt.editDecision(f.seed,"update",claim.id,"保留现有数据库",claim.text);
  await rt.chat(f.seed,"用户","user","你是怎么理解的？",null,"A");
  const ask=f.run().messages.at(-1)!.seq;
  const answerPrompt=f.sent.at(-1)!;
  assert.equal(answerPrompt.agent,aId);
  assert.equal(answerPrompt.text,"你是怎么理解的？");
  assert.equal(answerPrompt.sourceAgentId,undefined);
  assert.equal(answerPrompt.sourceAgentServerId,undefined);
  const page=flowChatPage(f.run(),"A",0);
  assert.equal(page.replyTo,ask);
  assert.equal(page.decisions.find(d=>d.id===claim.id)?.text,"保留现有数据库");
  assert.equal(await rt.report(aId,1,"只改播放表现",false,[],[],[],[],ask),"answered");
  assert.equal(await rt.report(aId,1,"重试",false,[],[],[],[],ask),"answered");
  assert.equal(f.run().messages.filter(m=>m.replyTo===ask).length,1);
  assert.equal(f.run().states.B.visit,1);
  await assert.rejects(rt.report(cId,1,"他人的点名",false,[],[],[],[],ask));
  rt.editDecision(f.seed,"delete",claim.id,undefined,"保留现有数据库");
  const reopened=f.reopen();
  await reopened.chat(f.seed,"用户","user","@A 再复查",null);
  assert.equal(f.sent.at(-1)!.text,"@A 再复查");
  assert(!flowChatPage(f.run(),"A",0).decisions.some(d=>d.id===claim.id));
  await reopened.report(aId,1,"重复理解",false,[],[],[],[{text:claim.text,sourceSeq:source}],f.run().messages.at(-1)!.seq);
  assert.equal(f.run().decisions!.length,1);
});

test("@全员逐个发送原文给当时未归档的会话，重启只补送失败的原收件人",async t=>{
  const entries=["writer","done","waiting","blocked","retry","replaced","archived"];
  const f=await fixture(t,[...entries,"later"].map(name=>agentNode(name)),entries);
  const rt=f.runtime;
  await rt.tick();
  await rt.report(f.id("done"),1,"已交付",false);
  await rt.confirmSubmission(f.seed,"done",1,f.run().states.done.pendingSubmission!.id);
  await rt.wait(f.id("waiting"),1,"请确定方向");
  await rt.report(f.id("blocked"),1,"缺少依赖",{requiredAction:"请提供依赖包。"});
  f.archived.add(f.id("archived"));

  const original=f.id("replaced"), retry=f.id("retry"), writer=f.id("writer");
  f.failing.add(original);
  f.failing.add(retry);
  const body="@全员 请复核  A → B\n保留第二行和  空格";
  await rt.chat(f.seed,"同名成员","agent",body,"writer");
  const named=["done","blocked"].map(f.id), asking=f.id("waiting");
  const first=f.sent.filter(message=>message.text===body);
  assert.deepEqual(first.map(m=>m.agent).sort(),named.sort());
  // A node that asks the user gets no chat until the user answers in its session.
  assert(!f.attempts.some(m=>m.text===body && m.agent===asking));
  assert(first.every(m=>m.sourceAgentId===writer && m.activeTurnBehavior==="steer" && !!m.messageId));
  const failed=f.attempts.find(m=>m.text===body && m.agent===retry)!;
  assert(failed.messageId);
  assert(f.attempts.some(m=>m.text===body && m.agent===original));
  assert.equal(f.run().states.waiting.phase,"waiting");
  assert.equal(f.run().states.blocked.phase,"blocked");
  assert.equal(f.run().states.done.phase,"done");

  rt.store.update(f.seed,run=>{
    run.states.replaced.agentId="replacement-session";
    run.states.replaced.visit++;
    enter(run,"later",null);
  });
  f.failing.clear();
  const reopened=f.reopen();
  reopened.onTurn(asking,"answered",true);
  assert.equal(f.run().states.waiting.phase,"running");
  await reopened.tick();
  await reopened.tick();
  assert(f.id("later"));
  const final=f.sent.filter(m=>m.text===body);
  assert.deepEqual(final.map(m=>m.agent).sort(),[...named,asking,retry].sort());
  assert.equal(final.find(m=>m.agent===retry)?.messageId,failed.messageId);

  const instruction="由用户广播的一句原话";
  await reopened.chat(f.seed,"用户","user",instruction,null,"@all");
  const userSends=f.sent.filter(m=>m.text===instruction);
  assert.deepEqual(userSends.map(m=>m.agent).sort(),[...named,asking,retry,writer,f.id("replaced"),f.id("later")].sort());
  assert(userSends.every(m=>m.sourceAgentId===undefined && m.sourceAgentServerId===undefined));
});

test("主观等待、待验提交和客观阻断各自独立；重开后只能确认同一次提交",async t=>{
  const f=await fixture(t,[agentNode("A",["B"]),agentNode("B")]);
  const rt=f.runtime, id=f.seed, a=f.id("A");
  await rt.tick();
  const beforeWait=structuredClone(f.run());
  for(const question of [""," \t ","需要修改数据库吗？\n还要备份吗？"]) {
    await assert.rejects(rt.wait(a,1,question));
    assert.deepEqual(f.run(),beforeWait);
  }
  await rt.wait(a,1,"  需要修改已有数据库吗？  ");
  assert.equal(f.run().states.A.phase,"waiting");
  assert.equal(f.run().states.A.reason,"需要修改已有数据库吗？");
  assert.equal(f.run().states.B.visit,0);
  await assert.rejects(rt.chat(id,"A","agent","仍然自行工作","A"),/已收尾/);
  await assert.rejects(rt.report(a,1,"自行结束",false),/交付权/);
  await rt.chat(id,"用户","user","普通消息",null);
  assert.equal(f.run().states.A.phase,"waiting");
  await rt.chat(id,"用户","user","保留数据库",null,"A");
  assert.equal(f.run().states.A.phase,"waiting");
  // Flow chat waits too: only the node's own session answers the question.
  assert(!f.attempts.some(m=>m.agent===a && m.text==="保留数据库"));
  const question=f.run().states.A.questionId!;
  await assert.rejects(rt.respond(id,"A",1,"answer","other","无关回复"));
  await rt.respond(id,"A",1,"answer",question,"保留数据库");
  await assert.rejects(rt.respond(id,"A",1,"answer",question,"重复回复"));
  assert.equal(f.run().states.A.phase,"running");
  assert.equal(f.run().states.A.reason,"");
  assert.equal(await rt.report(a,1,"仅摘要提交",false),"pending");
  const firstId=f.run().states.A.pendingSubmission!.id!;
  await rt.chat(id,"用户","user","再补充实际结果",null,"A");
  assert.equal(f.run().states.A.pendingSubmission!.id,firstId);
  await rt.respond(id,"A",1,"return",firstId,"补充实际结果");
  await rt.report(a,1,"修订后的提交",false);
  const secondId=f.run().states.A.pendingSubmission!.id!;
  assert.notEqual(firstId,secondId);
  const reopened=f.reopen();
  await assert.rejects(reopened.confirmSubmission(id,"A",1,firstId),/待验提交/);
  await reopened.confirmSubmission(id,"A",1,secondId);
  assert.equal(f.run().states.B.visit,1);
  await assert.rejects(reopened.confirmSubmission(id,"A",1,secondId));
  const b=f.id("B");
  const beforeBlock=structuredClone(f.run());
  // An existing session can still supply the old tool input without a separate action.
  // @ts-expect-error Deliberately omit the required field to exercise runtime validation.
  await assert.rejects(reopened.report(b,1,"编译器损坏",{}));
  for(const requiredAction of ["","  ","请恢复编译器。\r\n然后提供目录。"]) {
    await assert.rejects(reopened.report(b,1,"编译器损坏",{requiredAction}));
    assert.deepEqual(f.run(),beforeBlock);
  }
  const reason="编译器损坏。\n构建进程已退出。";
  const requiredAction="请提供可用的编译器路径。";
  await reopened.report(b,1,reason,{requiredAction:"  "+requiredAction+"  "});
  const stored=new FlowStore(join(f.directory,"state.json")).run(id);
  assert.equal(stored.states.B.reason,reason);
  assert.equal(stored.states.B.requiredAction,requiredAction);
  assert.equal(stored.messages.at(-1)?.text,"阻断 · "+reason+"\n需要你处理："+requiredAction);
  await assert.rejects(reopened.chat(id,"B","agent","自行唤醒 A","B","A"),/已收尾/);
  await reopened.chat(id,"用户","user","解释失败位置",null,"B");
  assert.equal(f.run().states.B.phase,"blocked");
  const ask=f.run().messages.at(-1)!.seq;
  await reopened.report(b,1,"编译尚未恢复",false,[],[],[],[],ask);
  await assert.rejects(reopened.chat(id,"B","agent","仍然继续发言","B"),/已收尾/);
  assert.equal(f.run().states.B.phase,"blocked");
  await reopened.close(id);
  await reopened.chat(id,"用户","user","还在吗？",null,"B");
  await reopened.report(b,1,"在",false,[],[],[],[],f.run().messages.at(-1)!.seq);
  assert.equal(f.run().status,"closed");
});

test("复核看用户多久没介入：群聊和换回合不重新计时，用户打字、答复或留言才重新计时，空闲不计",async t=>{
  const f=await fixture(t,[agentNode("A")]);
  await f.runtime.tick();
  const a=f.id("A"), before=f.sent.length;
  let rt=f.runtime;
  const state=()=>f.run().states.A;
  const age=(minutes:number)=>rt.store.update(f.seed,r=>{
    r.states.A.reviewClock={from:new Date(Date.now()-minutes*60000).toISOString()};
  });
  const reviews=()=>f.run().messages.filter(m=>m.autoReview && !m.autoReview.report);
  // Paseo says the session is idle: the node is 空闲 and nothing is reviewed, however long ago it last called Flow.
  assert.equal(state().session?.status,"idle");
  assert.equal(sessionActivity(state()),"idle");
  assert.equal(rt.badges()[0].activity,"idle");
  rt.store.update(f.seed,r=>{r.states.A.lastInteractionAt=new Date(Date.now()-90*60000).toISOString();});
  await rt.tick();assert.equal(f.sent.length,before);

  f.statuses.set(a,"running");
  rt.onTurn(a,"t1",true);
  assert.equal(state().session?.status,"running");
  assert.equal(sessionActivity(state()),"running");
  assert.equal(rt.badges()[0].activity,undefined);
  age(44);await rt.tick();assert.equal(f.sent.length,before);
  // A turn whose end this host missed: Paseo's idle status wins, and the review is not sent.
  f.statuses.set(a,"idle");
  age(46);await rt.tick();
  assert.equal(f.sent.length,before);
  assert.equal(state().session?.status,"idle");
  assert.ok(state().reviewClock?.paused);

  f.statuses.set(a,"running");
  rt.onTurn(a,"t2",true);
  age(46);await rt.tick();
  assert.equal(f.sent.length,before+1);
  const prompt=f.sent.at(-1)!;
  assert.match(prompt.text,/^Flow 系统自动复核 · Flow「协作」 \/ A \/ 第 1 次进入 · 第 1 次复核\n你已独自工作 45 分钟，期间用户没有介入。/);
  assert.match(prompt.text,/不是新任务，也不是用户的意见。不要重新开始/);
  assert.match(prompt.text,/flow_review\(visit=1, review=1\)/);
  assert.match(prompt.text,/本节点任务原文（仅供对照，不是新任务）：\n执行 A$/);
  assert.equal(prompt.activeTurnBehavior,"steer");
  assert.deepEqual(reviews().map(m=>[m.actor,m.node,m.autoReview]),[["system","A",{visit:1,review:1,minutes:45}]]);
  assert.equal(state().reviews,1);
  await rt.tick();assert.equal(f.sent.length,before+1);
  // Still working alone: one more review after another stretch, under its own message ID.
  age(46);await rt.tick();
  assert.equal(f.sent.length,before+2);
  assert.match(f.sent.at(-1)!.text,/第 2 次复核/);
  assert.notEqual(f.sent.at(-1)!.messageId,prompt.messageId);
  // The agent's own chat message doesn't put a review off.
  age(46);await rt.chat(f.seed,"A","agent","占用 Unity","A");
  await rt.tick();assert.equal(f.sent.length,before+3);
  // The user's does.
  age(46);await rt.chat(f.seed,"用户","user","先做播放入口",null,"A");
  assert.equal(f.sent.at(-1)!.text,"先做播放入口");
  await rt.tick();assert.equal(f.sent.length,before+4);
  // So does typing in the session, counted from that message. What Flow or another agent sent there doesn't.
  const said=(minutes:number,clientMessageId:string)=>({timestamp:new Date(Date.now()-minutes*60000).toISOString(),item:{type:"user_message",clientMessageId,text:"继续"}});
  const work=(count:number)=>Array.from({length:count},()=>({timestamp:new Date().toISOString(),item:{type:"assistant_message",text:"处理中"}}));
  f.timelines.set(a,[said(50,"msg_1766000000000_old"),said(20,"msg_1766000000001_abc"),said(10,"1b4e28ba-2fa1-4d2e-883f-0016d3cca427"),...work(450)]);
  age(46);await rt.tick();assert.equal(f.sent.length,before+4);
  assert.equal(state().reviewClock!.from,f.timelines.get(a)![1].timestamp);
  f.timelines.set(a,[said(50,"msg_1766000000000_old"),said(10,"1b4e28ba-2fa1-4d2e-883f-0016d3cca427"),...work(450)]);
  age(46);await rt.tick();assert.equal(f.sent.length,before+5);

  // Work adds up over turns, and the time between them doesn't count.
  age(40);
  const worked=()=>Date.now()-Date.parse(state().reviewClock!.from);
  rt.onTurn(a,"t2",false);
  assert.equal(state().session?.status,"idle");
  rt.store.update(f.seed,r=>{const clock=r.states.A.reviewClock!;
    for(const key of ["from","paused"] as const)clock[key]=new Date(Date.parse(clock[key]!)-120*60000).toISOString();});
  rt.onTurn(a,"t3",true);
  assert.equal(state().reviewClock!.paused,undefined);
  assert.ok(Math.abs(worked()-40*60000)<5000);
  rt.onTurn(a,"t3",false,true);
  assert.equal(sessionActivity(state()),"error");
  assert.equal(rt.badges()[0].activity,"error");
  const sentBefore=f.sent.length;

  // An older state without a session: after a restart Paseo's status gives it one and a fresh stretch.
  rt.store.update(f.seed,r=>{delete r.states.A.session;delete r.states.A.reviewClock;});
  rt=f.reopen();
  await rt.tick();
  assert.equal(state().session?.status,"running");
  assert.ok(state().reviewClock);
  assert.equal(f.sent.length,sentBefore);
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
  await rt.respond(f.seed,"A",1,"return",old.id,"替换这份说明");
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
test("人工验收一次确认完整候选，缺证、过期候选和并发重放不能放行",async t=>{
  const a=agentNode("A",["B"]);
  a.deliverables=["plan","proof"].map(id=>({id,name:id,des:"",criteria:["完成范围","数据来源"],manualReview:true,check:{type:"url"}}));
  const f=await fixture(t,[a,agentNode("B")]);
  await f.runtime.tick();
  const items=a.deliverables.map(({id})=>({itemId:id,value:"https://example.org/"+id,evidence:["章节 A 至 D","文档统计共 308 字"]}));
  const report=()=>f.runtime.report(f.id("A"),1,"报告",false,[],[],items);
  const original=items[0].evidence;
  for(const evidence of [[],["位置 A"],["已完成","数据来源"]]){
    items[0].evidence=evidence;
    await assert.rejects(report(),/证据|evidence/);
  }
  items[0].evidence=original;
  assert.equal(await report(),"pending");
  const first=f.run().states.A.pendingSubmission!.id!;
  const accept=(id?:string)=>{
    const i=humanAction.input.parse({run:f.seed,node:"A",visit:1,action:"accept",submissionId:id});
    return f.runtime.confirmSubmission(i.run,i.node,i.visit,i.submissionId);
  };
  await assert.rejects(accept(),/变化/);
  const complete=structuredClone(f.run().states.A.pendingSubmission!);
  assert.equal(complete.requirementsVersion,1);
  f.runtime.store.update(f.seed,r=>{r.states.A.pendingSubmission!.requirementsVersion=2;});
  await assert.rejects(accept(first),/变化/);
  f.runtime.store.update(f.seed,r=>{r.states.A.pendingSubmission=structuredClone(complete);r.states.A.pendingSubmission.receipts![0].visit=2;});
  await assert.rejects(accept(first),/不符/);
  f.runtime.store.update(f.seed,r=>{r.states.A.pendingSubmission=structuredClone(complete);});
  f.runtime.store.update(f.seed,r=>{r.states.A.pendingSubmission!.receipts!.pop();});
  await assert.rejects(accept(first),/不符/);
  f.runtime.store.update(f.seed,r=>{r.states.A.pendingSubmission=complete;});
  assert.equal(f.run().states.B.visit,0);
  await f.runtime.respond(f.seed,"A",1,"return",first,"请修订");
  assert.equal(await report(),"pending");
  const second=f.run().states.A.pendingSubmission!.id!;
  await assert.rejects(accept(first),/变化/);
  assert.equal((await Promise.allSettled([accept(second),accept(second)])).filter(x=>x.status==="fulfilled").length,1);
  assert.equal(f.run().states.A.approvals?.length,1);
  assert.equal(f.run().states.A.approvals?.[0].id,second);
  assert.equal(f.run().states.A.approvals?.[0].items,undefined);
  assert.equal(f.run().states.A.returned?.[0].candidate.id,first);
  assert.equal(f.run().states.B.visit,1);
});

test("直接应用本轮交付要求，无需填写原因，旧候选和旧版本失效",async t=>{
  const a=agentNode("A",["B"]);
  a.profileId="choco";
  a.deliverables=[{id:"design",name:"方案",des:"",manualReview:true}];
  const f=await fixture(t,[a,agentNode("B")]);
  await f.runtime.tick();
  const items=[{itemId:"design",value:"新方案文档"}];
  await f.runtime.report(f.id("A"),1,"第一版",false,[],[],items);
  const pending=f.run().states.A.pendingSubmission!;
  const revised=[{...a.deliverables[0],manualReview:false,criteria:["上限 500 字"]}];
  const i=reviseDelivery.input.parse({run:f.seed,node:"A",visit:1,version:1,items:revised,candidate:pending.id});
  const edit=()=>f.runtime.revise(i.run,i.node,i.visit,i.version,i.items,i.candidate);
  await edit();
  await assert.rejects(edit(),/变化/);
  await assert.rejects(f.runtime.confirmSubmission(f.seed,"A",1,pending.id),/变化/);
  await assert.rejects(f.runtime.report(f.id("A"),1,"重交",false,[],[],items),/已更新/);
  assert.equal(f.run().states.A.revisions?.[0].before[0].manualReview,true);
  assert.equal(f.run().states.A.returned?.[0].candidate.id,pending.id);
  assert.equal(f.run().states.A.returned?.[0].note,"交付要求已更新至 v2");
  assert.equal(f.run().states.A.requirementsVersion,2);
  assert.equal(await f.runtime.report(f.id("A"),1,"重交",false,[],[],[{...items[0],evidence:["按正文统计共 342 字"]}],[],undefined,2),"submitted");
  assert.equal(f.run().states.B.visit,1);
});

test("Flow 目标写在每个任务说明最前面，按需读取当次快照，不进入群聊上下文",async t=>{
  const f=await fixture(t,[agentNode("A"),agentNode("B")],["A","B"]);
  const goal="验证所有动画替换后的行为保持一致";
  const a=f.id("A");
  assert.deepEqual(f.runtime.readOverview(a),{goal:""});
  f.runtime.store.update(f.seed,run=>{run.graph.goal=goal;});
  const rt=f.reopen();
  await rt.tick();
  assert.deepEqual(rt.readOverview(a),{goal});
  assert.throws(()=>rt.readOverview("unbound"),/绑定/);
  assert(!JSON.stringify(flowChatPage(f.run(),"A",0)).includes(goal));
  assert.deepEqual(rt.readOverview(f.id("B")),{goal});
  for(const id of [a,f.id("B")])assert.match(f.sent.find(m=>m.agent===id)!.text,new RegExp("^Flow 目标：\\n"+goal+"\\n流程触发 · "));
  // Only the opening brief carries it, once per task.
  assert.equal(f.sent.filter(m=>m.text.includes(goal)).length,2);
});

test("直接上游一次列清单，原件按需取回，重试、旧游标和未读均不影响交付",async t=>{
  const nodes=[agentNode("A",["B","C"]),agentNode("B",["D"]),agentNode("C",["D"]),agentNode("D")];
  for(const n of nodes)n.deliverables=[{id:"plan",name:"报告",des:"",manualReview:false}];
  nodes[0].deliverables![0].check={type:"file",text:true};
  nodes[1].constraints=[{kind:"text",value:"核对版本，flow_read_inputs 逐页读完所有直接交付。保留所有反例。"}];
  nodes[3].join="all";
  const f=await fixture(t,nodes);
  let rt=f.runtime;
  await rt.tick();
  const send=(n:string)=>rt.report(f.id(n),1,"交付",false,[],[],[{itemId:"plan",value:n==="A"?"report.txt":"正文 "+n}]);
  const original="x".repeat(12287)+"中文原件".repeat(15000);
  await writeFile(join(f.directory,"report.txt"),original);
  await send("A");
  await writeFile(join(f.directory,"report.txt"),"replace");
  const brief=f.sent.find(m=>m.agent===f.id("B"))!.text;
  assert.match(brief,/flow_read_file/);
  assert.match(brief,/保留所有反例/);
  assert.doesNotMatch(brief,/逐页|more=false/);
  assert.doesNotMatch(JSON.stringify(flowChatPage(f.run(),"B",0,true).constraints),/逐页/);
  assert.deepEqual(f.run().graph.nodes[1],nodes[1]);
  const first=await rt.readInputs(f.id("B"),1);
  assert.equal(first.more,false);
  assert.equal(first.inputs.length,1);
  const input=first.inputs[0];
  assert.equal(input.kind,"snapshot");
  assert(input.fileRef);
  assert(JSON.stringify(first).length<1024);
  rt.store.update(f.seed,r=>{r.states.B.inputReads={[input.key]:"done"};});
  rt=f.reopen();
  const before=rt.store.current;
  assert.deepEqual(await rt.readInputs(f.id("B"),1),first);
  await assert.rejects(rt.readInputFile(f.id("C"),1,input.fileRef),/不属于/);
  await assert.rejects(rt.readInputFile(f.id("B"),2,input.fileRef),/交付权/);
  await assert.rejects(rt.readInputFile(f.id("B"),1,"../state.json"),/不属于/);
  const file=await rt.readInputFile(f.id("B"),1,input.fileRef);
  assert.equal(await readFile(file.path,"utf8"),original);
  assert.equal(file.sha256,input.sha256);
  assert.deepEqual(await rt.readInputFile(f.id("B"),1,input.fileRef),file);
  assert.equal(rt.store.current,before);
  await send("B");
  assert.equal(f.run().states.D.visit,0);
  await send("C"); // No read tool call at all.
  const all=await rt.readInputs(f.id("D"),1);
  assert.deepEqual(all.inputs.map(i=>i.node),["B","C"]);
  const detail=await rt.readInputs(f.id("D"),1,all.inputs[1].key);
  assert.equal(detail.inputs[0].receipt?.value,"正文 C");
  await assert.rejects(rt.readInputs(f.id("D"),1,input.key),/不属于/);
  await send("D");
  assert.equal(f.run().states.D.phase,"done");
});

test("原生问题并存、重复和乱序不会放行，取消只移出列表，不会转成 Flow 等待",async t=>{
  const f=await fixture(t,[agentNode("A",["B"]),agentNode("B")]);
  const rt=f.runtime,agent=f.id("A");await rt.tick();
  rt.nativeQuestion(agent,"late");
  rt.nativeQuestion(agent,"late","旧请求");
  rt.nativeQuestion(agent,"1","选什么？");
  rt.nativeQuestion(agent,"1","重复");
  rt.nativeQuestion(agent,"2","什么颜色？");
  assert.equal(f.run().states.A.questions?.length,2);
  rt.nativeQuestion(agent,"1");
  await assert.rejects(rt.report(agent,1,"试图通过",false),/原生提问/);
  rt.nativeQuestion(agent,"2");
  const s=f.run().states.A;
  assert.equal(s.phase,"running");assert.equal(s.reason,"");
  assert.equal(s.questionId,undefined);assert.deepEqual(s.questions,[]);
  rt.nativeQuestion(agent,"2","迟到的重放");
  assert.deepEqual(f.run().states.A.questions,[]);
  assert.equal(f.run().states.A.rounds?.length,1);
  assert.equal(f.run().states.B.visit,0);
  assert.equal(await rt.report(agent,1,"会话里答完后提交",false),"pending");
  await rt.confirmSubmission(f.seed,"A",1,f.run().states.A.pendingSubmission!.id);
  assert.equal(f.run().states.B.rounds?.[0].round,2);
});

test("Flow 提问在节点原会话答复：新一轮恢复运行，原轮次、待验收和旧版远端任务不受影响",async t=>{
  const f=await fixture(t,[agentNode("A",["B"]),agentNode("B")]);
  const rt=f.runtime,id=f.seed,a=f.id("A");
  await rt.tick();
  rt.onTurn(a,"asking",true);
  await rt.wait(a,1,"要保留旧接口吗？");
  rt.onTurn(a,"asking",true);
  rt.onTurn(a,"asking",false);
  assert.equal(f.run().states.A.phase,"waiting");
  await assert.rejects(rt.report(a,1,"自行结束",false),/交付权/);

  rt.onTurn(a,"answer",true);
  const s=f.run().states.A;
  assert.equal(s.phase,"running");assert.equal(s.reason,"");assert.equal(s.questionId,undefined);
  assert.equal(f.run().messages.at(-1)!.text,"已在原会话答复 · 要保留旧接口吗？");
  rt.onTurn(a,"answer",false);
  await rt.chat(id,"A","agent","保留旧接口，继续实现","A");
  assert.equal(await rt.report(a,1,"已按答复实现",false),"pending");

  // A delivery waiting for acceptance stays there: a turn in the session neither accepts nor returns it.
  rt.onTurn(a,"later",true);
  assert.equal(f.run().states.A.phase,"waiting");
  assert(f.run().states.A.pendingSubmission);

  rt.store.update(id,run=>{
    run.remoteSource={host:"origin",runId:"r"} as never;
    const x=run.states.A;delete x.pendingSubmission;x.questionId="q";x.reason="旧问题";
  });
  rt.onTurn(a,"remote",true);
  assert.equal(f.run().states.A.phase,"waiting");
});

test("原生问题文本取问题原文，标题只作兜底",()=>{
  assert.equal(nativeQuestionText({name:"AskUserQuestion",title:"Question",input:{questions:[{question:"  选哪个方案？ "},{question:"第二问"}]}}),"选哪个方案？");
  assert.equal(nativeQuestionText({name:"AskUserQuestion",title:"Question",input:{question:"要继续吗？"}}),"要继续吗？");
  assert.equal(nativeQuestionText({name:"AskUserQuestion",title:"Question",description:" 说明 ",input:{questions:[{question:" "}]}}),"说明");
  assert.equal(nativeQuestionText({name:"AskUserQuestion",title:"Question"}),"Question");
  assert.equal(nativeQuestionText({name:"AskUserQuestion"}),"AskUserQuestion");
});

test("项目复核仅接受安全的正整数分钟，已有设置保留原值",()=>{
  assert.deepEqual(flowOptionsSchema.parse({claims:true,holdMinutes:120,lfs:true}),
    {claims:true,holdMinutes:120,lfs:true,reviewEnabled:true,reviewMinutes:45,navigator:false,navigatorMinutes:30,navigatorProfile:"",navigatorIcon:false});
  for (const text of ["", " ", "0", "000", "+2", "-1", "4.5", "1e3", "30 分钟", "9007199254740992"])
    assert.equal(reviewMinutesValue(text),undefined,text);
  assert.equal(reviewMinutesValue("2"),2);
  assert.equal(reviewMinutesValue("003"),3);
  for (const invalid of ["30", 0, -1, 0.01, Number.POSITIVE_INFINITY, 2**53])
    assert.equal(flowOptionsSchema.safeParse({reviewMinutes:invalid}).success,false);
});

test("复核可关闭和调时，等授权和原生提问时暂停计时，汇报留下卡片并重新计时",async t=>{
  const task=agentNode("A");
  task.prompt="  分析源码。\n\n  保留空格和换行。  ";
  task.encourageSubagents=true;
  task.constraints=[{kind:"text",value:"保留反例"}];
  const f=await fixture(t,[task]);
  let options={...defaultFlowOptions,reviewMinutes:2,reviewEnabled:false};
  f.runtime.useOptions(()=>options);
  f.runtime.editDecision(f.seed,"add",undefined,"别写进复核");
  await f.runtime.tick();
  const id=f.id("A"), rt=f.runtime;
  assert.match(f.sent[0].text,/鼓励（可按需采纳）\n- 鼓励将繁杂的只读调查与分析委派给子代理。用 flow_read_overview/);
  f.statuses.set(id,"running");
  rt.onTurn(id,"t1",true);
  const state=()=>f.run().states.A;
  const age=(minutes:number,paused?:number)=>rt.store.update(f.seed,r=>{
    const at=(m:number)=>new Date(Date.now()-m*60000).toISOString();
    r.states.A.reviewClock={from:at(minutes),...(paused!==undefined&&{paused:at(paused)})};
  });
  age(40);await rt.tick();assert.equal(f.sent.length,1);
  options={...options,reviewEnabled:true};
  age(1);await rt.tick();assert.equal(f.sent.length,1);
  age(3);await rt.tick();await rt.tick();
  assert.equal(f.sent.length,2);
  const prompt=f.sent[1].text;
  assert.match(prompt,/你已独自工作 2 分钟/);
  assert.match(prompt,/交付要求 v1/);
  assert.ok(prompt.endsWith("本节点任务原文（仅供对照，不是新任务）：\n分析源码。\n\n  保留空格和换行。"));
  assert.doesNotMatch(prompt,/别写进复核|保留反例|子代理/);

  // The report is a card in the chat and restarts the clock. It is recorded once, and only for a review Flow sent this visit.
  assert.equal(await rt.reviewReport(id,1,1,{goal:"读懂源码结构",done:"列出了模块",next:"补反例",drift:"  "}),true);
  const card=f.run().messages.at(-1)!;
  assert.equal(card.actor,"agent");assert.equal(card.sourceAgentId,id);
  assert.deepEqual(card.autoReview,{visit:1,review:1,report:{goal:"读懂源码结构",done:"列出了模块",next:"补反例"}});
  assert.equal(card.text,"系统自动复核汇报 · 第 1 次\n理解的目标：读懂源码结构\n已完成：列出了模块\n下一步：补反例");
  assert.equal(await rt.reviewReport(id,1,1,{goal:"重复",done:"重复",next:"重复"}),false);
  await assert.rejects(rt.reviewReport(id,1,2,{goal:"g",done:"d",next:"n"}),/没有第 2 次/);
  await assert.rejects(rt.reviewReport(id,2,1,{goal:"g",done:"d",next:"n"}),/交付权/);
  assert.ok(Date.now()-Date.parse(state().reviewClock!.from)<60000);
  await rt.tick();assert.equal(f.sent.length,2);

  // Waiting on a tool permission pauses the clock. Thirty paused minutes do not count once it is answered.
  rt.nativePermission(id,"perm-1",true);
  assert.equal(sessionActivity(state()),"input");
  assert.equal(rt.badges()[0].activity,"input");
  age(31,30);await rt.tick();assert.equal(f.sent.length,2);
  rt.nativePermission(id,"perm-1",false);
  assert.equal(state().permissions,undefined);
  assert.equal(state().reviewClock!.paused,undefined);
  assert.ok(Date.now()-Date.parse(state().reviewClock!.from)<2*60000);
  await rt.tick();assert.equal(f.sent.length,2);
  // So does a native question. Its answer restarts the clock, as the user has stepped in.
  rt.nativeQuestion(id,"question","选哪条路线？");
  assert.equal(sessionActivity(state()),"reply");
  age(10);await rt.tick();assert.equal(f.sent.length,2);
  rt.nativeQuestion(id,"question");await rt.tick();
  assert.equal(f.sent.length,2);
  age(3);await rt.tick();
  assert.equal(f.sent.length,3);
  assert.match(f.sent.at(-1)!.text,/第 2 次复核/);
});

test("Flow 简介只保留有序的预设引用，节点鼓励与主执行预设独立",async t=>{
  const a=agentNode("A"),b=agentNode("B");a.profileId="main";
  const selected=[{profileId:"missing",purpose:"收集证据"},{profileId:"tea"}];
  const raw={id:"flow",name:"flow",entry:"A",revision:0,nodes:[a,b],goal:"目标",suggestedSubagents:selected};
  const graph=drawingSchema.parse(raw);
  assert.deepEqual(graph.suggestedSubagents,selected);
  assert(!drawingSchema.safeParse({...raw,suggestedSubagents:[selected[1],selected[1]]}).success);
  assert(!drawingSchema.safeParse({...raw,suggestedSubagents:[{...selected[0],systemPrompt:"not exported"}]}).success);
  const settings=runNodeSettings(a);
  assert(settings.kind==="agent"&&!settings.encourageSubagents);
  const patched=replaceRunNodeSettings(a,{...settings,encourageSubagents:true});
  assert(patched.kind==="agent"&&patched.encourageSubagents&&patched.profileId==="main");
  const f=await fixture(t,[a,b],["A","B"]);
  f.runtime.store.update(f.seed,r=>{r.graph.goal=raw.goal;r.graph.suggestedSubagents=selected;});
  const rt=f.reopen();await rt.tick();
  assert.deepEqual(rt.readOverview(f.id("A")),{goal:raw.goal,suggestedSubagents:selected});
  assert(f.sent.every(m=>!/收集证据|子代理|missing/.test(m.text)));
  assert.equal(f.sent.length,2);
});

test("改本次要求不得移除监听中的 PR 绑定或注入新命令，失败不落盘",async t=>{
  const a=agentNode("A",["pr"]);a.profileId="choco";
  a.deliverables=[{id:"link",name:"PR",des:"",manualReview:false,check:{type:"github-pr"}}];
  const f=await fixture(t,[a,{kind:"webhook",id:"pr",name:"监听",x:0,y:0,event:"either",pullRequest:{autoMerge:false},yes:null,no:null}]);
  await f.runtime.tick();
  const before=f.run();
  await assert.rejects(f.runtime.revise(f.seed,"A",1,1,[{...a.deliverables[0],check:{type:"url"}}]),/已绑定/);
  await assert.rejects(f.runtime.revise(f.seed,"A",1,1,[...a.deliverables,{id:"extra",name:"额外检查",des:"",
    check:{type:"command",program:"echo",args:[]}}]),/不能新增/);
  assert.equal(f.run(),before);
  await f.runtime.revise(f.seed,"A",1,1,[{...a.deliverables[0],des:"给出链接和变更范围"}]);
  assert.equal(f.run().states.A.requirementsVersion,2);
  assert.equal(f.run().states.pr.visit,0);
});
