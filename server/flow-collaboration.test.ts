import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import type { PaseoAgentSendOptions, PaseoApi } from "./paseo-types";
import { humanAction, reviseDelivery, type Drawing, type FlowNode, type WorkNode } from "../shared/flow";
import { append, enter, makeRun } from "./flow-engine";
import { flowChatPage } from "./flow-plugin";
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
  append(seed,"user","用户","测试聊天频道旧消息");
  store.change(db=>db.runs.push(seed));
  type Send=PaseoAgentSendOptions & {agent:string;text:string};
  const sent:Send[]=[], attempts:Send[]=[];
  const failing=new Set<string>();
  const archived=new Set<string>();
  const api={hosts:{list:async()=>({self:{serverId:"local"},hosts:[]})},
    workspaces:{ref:()=>({directory,refresh:async()=>({directory})})},agents:{ref:(agent:string)=>({
    refresh:async()=>({agent:{id:agent,status:"idle",archivedAt:archived.has(agent)?"2026-01-01":null}}),
    send:async(text:string,options:PaseoAgentSendOptions)=>{
      const message={...options,agent,text};
      attempts.push(message);
      if(failing.has(agent))throw Error("测试模拟临时发送失败");
      sent.push(message);
    }
  })}} as unknown as PaseoApi;
  let runtime=new FlowRuntime(store,0);
  runtime.attach(api);
  t.after(async()=>{runtime.dispose();await rm(directory,{recursive:true,force:true});});
  const run=()=>runtime.store.run(seed.id);
  const id=(node:string)=>run().states[node].agentId!;
  function reopen(){
    runtime.dispose();runtime=new FlowRuntime(new FlowStore(path),0);runtime.attach(api);return runtime;
  }
  return {runtime,run,id,seed:seed.id,sent,attempts,failing,reopen,archived,directory};
}

test("Flow 回合总带当前决策与相邻图，普通群聊不推送，旧存档可定向点名及答问",async t=>{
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
  const named=["done","waiting","blocked"].map(f.id);
  const first=f.sent.filter(message=>message.text===body);
  assert.deepEqual(first.map(m=>m.agent).sort(),named.sort());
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
  await reopened.tick();
  await reopened.tick();
  assert(f.id("later"));
  const final=f.sent.filter(m=>m.text===body);
  assert.deepEqual(final.map(m=>m.agent).sort(),[...named,retry].sort());
  assert.equal(final.find(m=>m.agent===retry)?.messageId,failed.messageId);

  const instruction="由用户广播的一句原话";
  await reopened.chat(f.seed,"用户","user",instruction,null,"@all");
  const userSends=f.sent.filter(m=>m.text===instruction);
  assert.deepEqual(userSends.map(m=>m.agent).sort(),[...named,retry,writer,f.id("replaced"),f.id("later")].sort());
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
test("人工验收直接确认当前候选，缺项、重复项、重放和并发重复不能放行",async t=>{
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
  const accept=(id:string,checked=["plan","proof"])=>{
    const i=humanAction.input.parse({run:f.seed,node:"A",visit:1,action:"accept",submissionId:id,reviewed:checked});
    return f.runtime.confirmSubmission(i.run,i.node,i.visit,i.submissionId,i.reviewed);
  };
  await assert.rejects(accept(first,[]),/逐项/);
  await assert.rejects(accept(first,["plan"]),/逐项/);
  await assert.rejects(accept(first,["plan","plan"]),/逐项/);
  await assert.rejects(accept(first,["plan","unknown"]),/逐项/);
  assert.equal(f.run().states.B.visit,0);
  await f.runtime.respond(f.seed,"A",1,"return",first,"请修订");
  assert.equal(await report(),"pending");
  const second=f.run().states.A.pendingSubmission!.id!;
  await assert.rejects(accept(first),/变化/);
  assert.equal((await Promise.allSettled([accept(second),accept(second)])).filter(x=>x.status==="fulfilled").length,1);
  assert.equal(f.run().states.A.approvals?.length,1);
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

test("Flow 目标按需读取当次快照，不进入启动消息和群聊上下文",async t=>{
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
  for(const id of [a,f.id("B")])assert(f.sent.some(m=>m.agent===id));
  assert(f.sent.every(m=>!m.text.includes(goal)));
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

test("原生问题并存、重复和乱序不会放行，取消转为就地答复，答复保留工作区轮次",async t=>{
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
  rt.nativeQuestion(agent,"2",undefined,true);
  const s=f.run().states.A;
  assert.equal(s.phase,"waiting");assert.equal(s.reason,"什么颜色？");
  await rt.respond(f.seed,"A",1,"answer",s.questionId,"蓝色");
  assert.equal(f.run().states.A.rounds?.length,1);
  assert.equal(f.run().states.B.visit,0);
  assert.equal(await rt.report(agent,1,"带答复提交",false),"pending");
  await rt.confirmSubmission(f.seed,"A",1,f.run().states.A.pendingSubmission!.id);
  assert.equal(f.run().states.B.rounds?.[0].round,2);
});
