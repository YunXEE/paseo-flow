import assert from "node:assert/strict";
import test from "node:test";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { PaseoApi } from "@getpaseo/client";
import { deliveryItemSchema, drawingSchema, evaluate, validateDrawing, type Drawing, type FlowNode, type Rule, type WorkNode } from "../shared/flow";
import { finish, makeRun } from "./flow-engine";
import { FlowStore } from "./flow-store";
import { FlowRuntime } from "./flow-runtime";
import { readMetric } from "./flow-metric";
import { git, inGitWorkTree } from "./git";
import { snapshot } from "./changes";
import { requestSchema } from "../shared/changes";
import { captureArtifact, readArtifact } from "./flow-artifacts";
import { launchConfig, profileChoices, snapshotProfiles } from "./flow-profiles";
import { collectDeliveries } from "./flow-deliveries";
const rule:Rule={mode:"decrease",threshold:30,unit:"ms",file:"metrics.json"};
const work=(id:string,...next:string[]):WorkNode=>({id,name:id,x:0,y:0,kind:"agent",join:"any",workspaceId:"ws",
  profileId:"standard",deliverables:[{id:"result",name:"实现提交",des:"提交本轮修改",check:{type:"commit"}}],prompt:id,skill:"",next});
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
  const configs:unknown[]=[];
  const profiles=[{id:"standard",name:"程序开发",provider:"omp",model:"vendor/test",modeId:"code",thinkingOptionId:"max",
    featureValues:{format:"old",keep:true},options:{format:"native"},notes:"private-notes"}];
  function member(id:string, labels:Record<string,string>={}){members.set(id,{id,status:"running",archivedAt:null,labels});}
  const agentRef=(id:string)=>({id,refresh:async()=>members.has(id)?{agent:members.get(id)}:null,
    send:async(text:string,o:{messageId:string})=>{if(!sent.some(m=>m.key===o.messageId))sent.push({id,text,key:o.messageId});},
    archive:async()=>{archived.push(id);const a=members.get(id)!;a.archivedAt="now";return {archivedAt:a.archivedAt};}});
  const api={config:{get:async()=>({config:{agentProfiles:profiles}})},
    providers:{listModels:async()=>({models:[{id:"other"},{id:"native-default",isDefault:true}]})},
    agents:{ref:agentRef,list:async()=>({entries:[...members.values()].map(agent=>({agent})),pageInfo:{hasMore:false}})},
    workspaces:{ref:()=>({directory:cwd,projectId:"project",refresh:async()=>{},agents:{create:async(o:{agentId:string;labels:Record<string,string>;config:unknown})=>{member(o.agentId,o.labels);created.push(o.agentId);configs.push(o.config);return agentRef(o.agentId);}}})}} as unknown as PaseoApi;
  return {api,member,created,archived,sent,configs,profiles};
}
test("主机 Profile 列表只返回展示字段，运行固定启动参数并解析主机默认模型",async()=>{
  const {api,profiles}=native("repo"),node=work("art");
  assert.deepEqual(await profileChoices(api),[{id:"standard",name:"程序开发",provider:"omp",model:"vendor/test",modeId:"code",thinkingOptionId:"max"}]);
  profiles[0].model="";
  const snapshot=await snapshotProfiles(api,[node],"repo");
  profiles.length=0;
  assert.deepEqual(await launchConfig(api,snapshot,node,"repo"),{provider:"omp/native-default",modeId:"code",thinkingOptionId:"max",options:{format:"native",keep:true}});
  await assert.rejects(snapshotProfiles(api,[node],"repo"),/art.*已移除/);
  assert.deepEqual(await launchConfig(api,undefined,{...node,profileId:undefined,provider:"codex"},"repo"),{provider:"codex/native-default"});
});
test("旧版 Provider 草图能打开和保存；新运行选用 Profile，已添加的交付项需命名",()=>{
  const node=work("art"),draft={...node,provider:"codex",profileId:undefined,deliverables:undefined};
  validateDrawing(graph(draft));
  assert.throws(()=>validateDrawing(graph(draft),true),/Agent Profile/);
  validateDrawing(graph({...node,deliverables:[]}),true);
  assert.throws(()=>validateDrawing(graph({...node,profileId:undefined}),true),/Agent Profile/);
  assert.throws(()=>validateDrawing(graph({...node,deliverables:[{id:"one",name:" ",des:""}]}),true),/命名/);
});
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
  const receipt=[{itemId:"result",value:hash}];
  const main=state().split.agentId!;await runtime.report(main,1,"分发",false,[],[],receipt);
  const a=state().A.agentId!, b=state().B.agentId!;
  assert(mock.sent.some(m=>m.id===a&&m.text.includes("实现提交 · "+hash)));
  assert.equal(mock.created.length,3);assert.notEqual(a,b);
  await runtime.chat(id,"A","agent","请核对参数","A");await runtime.tick();
  assert(mock.sent.some(m=>m.id===b&&m.text.includes("请核对参数")));assert(!mock.sent.some(m=>m.id===main&&m.text.includes("请核对参数")));
  runtime.onTurn(a,"turn1",true);runtime.onTurn(a,"turn1",true);assert.equal(runtime.badges().find(x=>x.agent===a)?.round,1);
  await runtime.report(b,1,"B 完成",false,[],[],receipt);
  await runtime.report(a,1,"A 第一版",false,[hash],[],receipt);assert.equal(state().A.commits.length,1);assert.equal(state().A.commits[0].hash,hash);assert.equal(state().user.phase,"blocked");
  const reviewed=await snapshot(requestSchema.parse({cwd:repo,scope:"repository",mode:"commit",commit:hash,pinned:true}));
  assert.equal(reviewed.selectedCommit?.hash,hash);assert.equal(reviewed.files[0].path,"demo.cs");
  assert.equal(mock.archived.length,0);
  runtime.dispose();runtime=new FlowRuntime(new FlowStore(file));runtime.attach(mock.api);
  await runtime.action(id,"user",1,"no");assert.equal(state().A.agentId,a);assert.equal(state().A.visit,2);
  await assert.rejects(runtime.report(a,1,"旧交付",false));
  await runtime.report(a,2,"缺素材",true);await runtime.action(id,"A",2,"retry");assert.equal(state().A.visit,3);
  await runtime.report(a,3,"A 完成",false,[],[],receipt);await runtime.action(id,"user",2,"yes");
  assert.equal(state().metric.phase,"blocked");await writeFile(join(repo,"metrics.json"),JSON.stringify({baseline:{value:16,unit:"ms"},current:{value:10,unit:"ms"}}));
  await runtime.action(id,"metric",1,"retry");assert.equal(runtime.store.run(id).status,"ready");
  mock.member("child",{"paseo.parent-agent-id":a});mock.member("grandchild",{"paseo.parent-agent-id":"child"});mock.member("unrelated");
  await runtime.close(id);await runtime.close(id);
  assert.equal(runtime.store.run(id).status,"closed");assert(!mock.archived.includes("unrelated"));
  assert(mock.archived.indexOf("grandchild")<mock.archived.indexOf("child")&&mock.archived.indexOf("child")<mock.archived.indexOf(a));
  assert.equal(new Set(mock.archived).size,5);assert.equal(mock.archived.length,5);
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
  const drawing=runtime.save(graph(node)),id=await runtime.start(drawing.id,drawing.revision,"ws","report");
  const state=()=>runtime.store.run(id).states.art,agent=state().agentId!;
  assert.deepEqual(mock.configs[0],{provider:"omp/vendor/test",modeId:"code",thinkingOptionId:"max",options:{format:"native",keep:true}});
  assert(mock.sent[0].text.includes("请给我 Markdown 文档链接"));assert(mock.sent[0].text.includes('"id":"demo"'));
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
  const oldText=await readArtifact(runtime.store.evidenceDirectory,preview,0);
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
test("量化判断只读取当前 Workspace 内的有效 JSON",async t=>{
  const cwd=await mkdtemp(join(tmpdir(),"flow-metric-"));t.after(()=>rm(cwd,{force:true,recursive:true}));
  const inner=join(cwd,"in");await mkdir(inner);await writeFile(join(cwd,"outside.json"),"{}");
  await assert.rejects(readMetric(inner,{...rule,file:"../outside.json"}),/范围外/);
  await writeFile(join(inner,"metrics.json"),"not JSON");await assert.rejects(readMetric(inner,rule));
});
