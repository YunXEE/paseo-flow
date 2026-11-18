import assert from "node:assert/strict";
import test from "node:test";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { PaseoApi } from "@getpaseo/client";
import { evaluate, validateDrawing, type Drawing, type FlowNode, type Rule, type WorkNode } from "../shared/flow";
import { finish, makeRun } from "./flow-engine";
import { FlowStore } from "./flow-store";
import { FlowRuntime } from "./flow-runtime";
import { readMetric } from "./flow-metric";
import { git, inGitWorkTree } from "./git";
import { snapshot } from "./changes";
import { requestSchema } from "../shared/changes";
import { captureArtifact, readArtifact } from "./flow-artifacts";
const rule:Rule={mode:"decrease",threshold:30,unit:"ms",file:"metrics.json"};
const work=(id:string,...next:string[]):WorkNode=>({id,name:id,x:0,y:0,kind:"agent",join:"any",workspaceId:"ws",provider:"codex",prompt:id,skill:"",next});
const human=(id:string,yes:string|null,no:string|null):FlowNode=>({id,name:id,x:0,y:0,kind:"human",yes,no});
const metric=(id:string,yes:string|null,no:string|null):FlowNode=>({id,name:id,x:0,y:0,kind:"metric",rule,yes,no});
const graph=(...nodes:FlowNode[]):Drawing=>({id:"flow",project:"project",name:"示例",revision:0,entry:nodes[0]?.id??null,nodes});
test("度量使用同维单位和包含边界的阈值",()=>{
  const baseline={value:16,unit:"ms"} as const;
  assert.equal(evaluate(rule,{baseline,current:{unit:"ms",value:10}}).yes,true);
  assert.equal(evaluate(rule,{baseline,current:{unit:"s",value:10}}).yes,false);
  assert.equal(evaluate(rule,{baseline,current:{unit:"us",value:10000}}).yes,true);
  assert.equal(evaluate(rule,{baseline:{value:100,unit:"ms"},current:{value:70,unit:"ms"}}).yes,true);
  assert.equal(evaluate({...rule,mode:"atMost",threshold:10},{current:{value:.01,unit:"s"}}).yes,true);
  assert.throws(()=>evaluate(rule,{baseline,current:{value:10,unit:"fps"}}));
  assert.throws(()=>evaluate(rule,{current:{value:10,unit:"ms"}}));
});
test("并行分发、汇合、不选中的分支、用户关闭边界",()=>{
  const g=graph(work("entry","art","code"),work("art","accept"),human("accept","merge","art"),work("code","merge"),{...work("merge"),join:"all"});
  validateDrawing(g,true);
  const r=makeRun(g,"ws","repo","once");
  finish(r,"entry",1,"准备");finish(r,"code",1,"代码");
  assert.equal(r.states.merge.phase,"pending");
  const artist=r.states.art.agentId;finish(r,"art",1,"视觉一");finish(r,"accept",1,"再调",false);
  assert.equal(r.states.art.agentId,artist);assert.equal(r.states.art.visit,2);
  assert.throws(()=>finish(r,"accept",1,"过期",true));finish(r,"art",2,"视觉二");finish(r,"accept",2,"通过",true);
  assert.equal(r.states.merge.phase,"running");finish(r,"merge",1,"合并");
  assert.equal(r.status,"ready");assert.equal(r.ended,null);
});
test("画布允许保存草图；运行前检查悬空引用和纯指标回路",()=>{
  validateDrawing(graph());
  assert.throws(()=>validateDrawing(graph(),true));
  assert.throws(()=>validateDrawing(graph(work("a","missing")),true));
  assert.throws(()=>validateDrawing(graph(work("a","m"),metric("m","m",null)),true));
  assert.throws(()=>validateDrawing(graph(work("a"),work("unreachable")),true));
});

function native(cwd:string){
  const members=new Map<string,{id:string;status:string;archivedAt:string|null;labels:Record<string,string>}>();
  const created:string[]=[], archived:string[]=[], sent:{id:string;text:string;key:string}[]=[];
  function member(id:string, labels:Record<string,string>={}){members.set(id,{id,status:"running",archivedAt:null,labels});}
  const agentRef=(id:string)=>({id,refresh:async()=>members.has(id)?{agent:members.get(id)}:null,
    send:async(text:string,o:{messageId:string})=>{if(!sent.some(m=>m.key===o.messageId))sent.push({id,text,key:o.messageId});},
    archive:async()=>{archived.push(id);const a=members.get(id)!;a.archivedAt="now";return {archivedAt:a.archivedAt};}});
  const api={agents:{ref:agentRef,list:async()=>({entries:[...members.values()].map(agent=>({agent})),pageInfo:{hasMore:false}})},
    workspaces:{ref:()=>({directory:cwd,projectId:"project",refresh:async()=>{},agents:{create:async(o:{agentId:string;labels:Record<string,string>})=>{member(o.agentId,o.labels);created.push(o.agentId);return agentRef(o.agentId);}}})}} as unknown as PaseoApi;
  return {api,member,created,archived,sent};
}
test("重开旧草图和运行记录，编辑后的坐标和两条判断出口按新图版本保存",async t=>{
  const cwd=await mkdtemp(join(tmpdir(),"flow-canvas-"));
  t.after(()=>rm(cwd,{recursive:true,force:true}));
  const file=join(cwd,"state.json");
  const old={...graph(work("start","look"),human("look","end","start"),work("end")),revision:7,systemId:"old"};
  const previous=makeRun(old,"ws",cwd,"previous");
  await writeFile(file,JSON.stringify({version:1,drawings:[old],runs:[previous]}));
  const runtime=new FlowRuntime(new FlowStore(file));t.after(()=>runtime.dispose());
  const g=runtime.store.current.drawings[0];
  const changed=runtime.save({...g,nodes:g.nodes.map(n=>n.id==="look"?{...n,x:-600,y:720}:n)});
  const reopened=new FlowStore(file).current;
  assert.equal(changed.revision,8);assert.deepEqual(reopened.drawings,[changed]);
  assert.equal(reopened.runs[0].graph.revision,7);assert.deepEqual(reopened.runs[0].graph.nodes,old.nodes);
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
  const g=runtime.save(graph(work("split","A","B"),work("A","user"),work("B"),human("user","metric","A"),metric("metric",null,"A")));
  assert.throws(()=>runtime.save({...g,revision:0}));
  const id=await runtime.start(g.id,g.revision,"ws","launch-once");
  assert.equal(await runtime.start(g.id,g.revision,"ws","launch-once"),id);
  const state=()=>runtime.store.run(id).states;
  const main=state().split.agentId!;await runtime.report(main,1,"分发",false);
  const a=state().A.agentId!, b=state().B.agentId!;
  assert.equal(mock.created.length,3);assert.notEqual(a,b);
  await runtime.chat(id,"A","agent","请核对参数","A");await runtime.tick();
  assert(mock.sent.some(m=>m.id===b&&m.text.includes("请核对参数")));assert(!mock.sent.some(m=>m.id===main&&m.text.includes("请核对参数")));
  runtime.onTurn(a,"turn1",true);runtime.onTurn(a,"turn1",true);assert.equal(runtime.badges().find(x=>x.agent===a)?.round,1);
  await runtime.report(b,1,"B 完成",false);
  await runtime.report(a,1,"A 第一版",false,[hash]);assert.equal(state().A.commits[0].hash,hash);assert.equal(state().user.phase,"blocked");
  const reviewed=await snapshot(requestSchema.parse({cwd:repo,scope:"repository",mode:"commit",commit:hash,pinned:true}));
  assert.equal(reviewed.selectedCommit?.hash,hash);assert.equal(reviewed.files[0].path,"demo.cs");
  assert.equal(mock.archived.length,0);
  runtime.dispose();runtime=new FlowRuntime(new FlowStore(file));runtime.attach(mock.api);
  await runtime.action(id,"user",1,"no");assert.equal(state().A.agentId,a);assert.equal(state().A.visit,2);
  await assert.rejects(runtime.report(a,1,"旧交付",false));
  await runtime.report(a,2,"缺素材",true);await runtime.action(id,"A",2,"retry");assert.equal(state().A.visit,3);
  await runtime.report(a,3,"A 完成",false);await runtime.action(id,"user",2,"yes");
  assert.equal(state().metric.phase,"blocked");await writeFile(join(repo,"metrics.json"),JSON.stringify({baseline:{value:16,unit:"ms"},current:{value:10,unit:"ms"}}));
  await runtime.action(id,"metric",1,"retry");assert.equal(runtime.store.run(id).status,"ready");
  mock.member("child",{"paseo.parent-agent-id":a});mock.member("grandchild",{"paseo.parent-agent-id":"child"});mock.member("unrelated");
  await runtime.close(id);await runtime.close(id);
  assert.equal(runtime.store.run(id).status,"closed");assert(!mock.archived.includes("unrelated"));
  assert(mock.archived.indexOf("grandchild")<mock.archived.indexOf("child")&&mock.archived.indexOf("child")<mock.archived.indexOf(a));
  assert.equal(new Set(mock.archived).size,5);assert.equal(mock.archived.length,5);
  assert.throws(()=>runtime.required("unrelated"));await assert.rejects(runtime.chat(id,"你","user","already closed",null));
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
test("量化判断只读取当前 Workspace 内的有效 JSON",async t=>{
  const cwd=await mkdtemp(join(tmpdir(),"flow-metric-"));t.after(()=>rm(cwd,{force:true,recursive:true}));
  const inner=join(cwd,"in");await mkdir(inner);await writeFile(join(cwd,"outside.json"),"{}");
  await assert.rejects(readMetric(inner,{...rule,file:"../outside.json"}),/范围外/);
  await writeFile(join(inner,"metrics.json"),"not JSON");await assert.rejects(readMetric(inner,rule));
});
