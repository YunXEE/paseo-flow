// Read the live plugin through the same daemon RPCs used by the client. This check creates no Flow or Agent.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { homedir } from "node:os";
import { randomUUID } from "node:crypto";
import { DaemonClient } from "@getpaseo/client/internal/daemon-client";
import { applyRunGraph,badgesRpc,catalogRpc,flowChanged,getRun,humanAction,listFlows,mergeFlowPullRequest,profilesRpc,setBroadcastPermission,updateDecision } from "../shared/flow";
import { changesRpc,gitAvailableRpc,historyRpc,sidebarRpc } from "../shared/changes";
import { projectModeRpc } from "../shared/project-mode";
import { projectIconRpc } from "../shared/project-icon";

const client=new DaemonClient({url:process.env.PASEO_URL||"ws://127.0.0.1:6767/ws",clientId:"flow-smoke",clientType:"cli",
  localCredential:async()=>(await readFile(join(process.env.PASEO_HOME||join(homedir(),".paseo"),"local-credential"),"utf8")).trim(),reconnect:{enabled:false},connectTimeoutMs:10000});
const pluginId="paseo-flow";
const rpc=(name:string,input:Record<string,unknown>)=>client.invokePluginRpc(pluginId,name,input);
try{
  await client.connect();
  const daemonVersion=client.getLastServerInfoMessage()?.version;
  assert(daemonVersion,"Paseo 未返回运行中的 daemon 版本");
  const installed=await client.listPlugins();
  const installation=installed.find(p=>p.id===pluginId);
  assert.equal(installation?.status,"running");
  assert.equal(installation?.name,"Flow");
  assert.equal(installation?.icon,"assets/icon.png");
  let flowSubscription=false;
  if (client.getLastServerInfoMessage()?.features?.pluginSubscriptions) {
    const stream=client.observePluginRpc(pluginId,flowChanged.name,{});
    let stop:(()=>void)|undefined,timeout:ReturnType<typeof setTimeout>|undefined;
    try {
      await new Promise<void>((resolve,reject)=>{
        timeout=setTimeout(()=>reject(Error("未收到 Flow 状态订阅的首条通知")),8000);
        stop=stream.subscribe({snapshot(){},error:reject,update(message){
          if(message.type==="plugin.rpc.closed") {reject(Error(message.payload.error??"订阅提前关闭"));return;}
          if(message.type!=="plugin.rpc.event") return;
          const event=flowChanged.event.safeParse(message.payload.event);
          if (!event.success) reject(event.error); else resolve();
        }});
        void stream.ready.catch(reject);
      });
      flowSubscription=true;
    } finally { clearTimeout(timeout);stop?.();await stream.release(); }
  }
  const bundle=(await client.getPluginCatalog()).find(p=>p.id===pluginId)?.clientBundle;
  assert(bundle&&bundle.length>100);
  assert(bundle.includes("sidebar-style") && !bundle.includes("sidebar-preview.html"), "侧栏调样应从设置打开");
  assert(bundle.includes("flow-workspace-status") && !bundle.includes("sidebar-workspace-row-") && !bundle.includes('"flow-workspaces"'));
  assert(bundle.includes("flow-library") && bundle.includes("agent-flow-task") && bundle.includes("workspace-deck-entry-"));
  assert(bundle.includes("flow-run-expand") && bundle.includes("flow-run-fullscreen"));
  assert(bundle.includes(updateDecision.name) && bundle.includes(setBroadcastPermission.name));
  await assert.rejects(rpc(humanAction.name,{run:randomUUID(),node:"probe",visit:1,action:"retry",suggestion:"  "}),/请填写重试说明/);
  await assert.rejects(rpc(updateDecision.name,{run:randomUUID(),action:"add",text:"检查入口"}),/找不到这次运行/);
  assert(bundle.includes(mergeFlowPullRequest.name) && !bundle.includes("flow.local-webhook"));
  await assert.rejects(rpc(mergeFlowPullRequest.name,{run:randomUUID(),node:"pr",visit:1}),/找不到这次运行/);
  await assert.rejects(rpc(applyRunGraph.name,{run:randomUUID(),request:randomUUID(),nodes:[],links:[],moves:[]}),/找不到这次运行/);
  const directory=await client.listHosts();
  const projects=(await client.listProjects()).projects;
  const iconSamples=[projects.find(p=>p.projectCustomIconRevision),projects.find(p=>!p.projectCustomIconRevision)].filter(p=>p!=null);
  for(const record of iconSamples){
    const expected=await client.getProjectIcon(record.projectId);
    const actual=projectIconRpc.output.parse(await rpc(projectIconRpc.name,{host:directory.self.serverId,project:record.projectId}));
    assert.equal(actual.identity,record.projectKey||JSON.stringify([directory.self.serverId,record.projectId]));
    assert.equal(actual.image,expected.icon?"data:"+expected.icon.mimeType+";base64,"+expected.icon.data:null);
  }
  const ws=catalogRpc.output.parse(await rpc(catalogRpc.name,{}));
  const profiles=profilesRpc.output.parse(await rpc(profilesRpc.name,{}));
  const native=(await client.getDaemonConfig()).config.agentProfiles??[];
  assert.deepEqual(profiles.map(p=>[p.id,p.name]),native.map(p=>[p.id,p.name]));
  assert(ws.length);const project=process.env.FLOW_PROJECT||ws[0].project;
  const index=listFlows.output.parse(await rpc(listFlows.name,{project,version:2}));
  const library=listFlows.output.parse(await rpc(listFlows.name,{version:2}));
  const liveRuns=[];
  for(const summary of library.runs.filter(r=>r.status==="active")){
    const run=getRun.output.parse(await rpc(getRun.name,{run:summary.id}));
    assert.equal(run.id,summary.id);
    liveRuns.push({id:run.id,name:run.graph.name,nodes:run.graph.nodes.length,messages:run.messages.length,decisions:run.decisions?.length??0});
  }
  const legacyLibrary=listFlows.output.parse(await rpc(listFlows.name,{}));
  assert.deepEqual(legacyLibrary.drawings.map(d=>d.id),library.drawings.map(d=>d.id));
  assert.deepEqual(legacyLibrary.runs.map(r=>r.id),library.runs.map(r=>r.id));
  assert(legacyLibrary.drawings.every(d=>typeof d.project==="string"));
  assert(legacyLibrary.runs.every(r=>typeof r.project==="string" && typeof r.workspaceId==="string"));
  assert(index.drawings.every(d=>library.drawings.some(item=>item.id===d.id)));
  assert(index.runs.every(r=>library.runs.some(item=>item.id===r.id&&item.project===project)));
  const badges=badgesRpc.output.parse(await rpc(badgesRpc.name,{}));
  const task=badges.find(b=>index.runs.some(r=>r.id===b.run));
  const run=task?getRun.output.parse(await rpc(getRun.name,{run:task.run})):null;
  const state=run&&Object.values(run.states).find(s=>s.agentId===task!.agent);
  if(task)assert(state);
  const cwd=process.env.CHANGES_REPO||process.cwd();
  assert.equal(await rpc(gitAvailableRpc.name,{cwd}),true);
  if(process.env.FLOW_NON_GIT)assert.equal(await rpc(gitAvailableRpc.name,{cwd:process.env.FLOW_NON_GIT}),false);
  const workspaceId=process.env.CHANGES_WORKSPACE??"";
  const mode=projectModeRpc.output.parse(await rpc(projectModeRpc.name,{cwd,workspaceId}));
  let gitHead: string|null=null,commitFiles=0;
  const request={cwd,workspaceId,scope:"repository",mode:"working"};
  if(mode.aggregateCommits){
    const changes=changesRpc.output.parse(await rpc(changesRpc.name,request));
    assert.deepEqual(changes.summaries.map(v=>v.category),["code","binary"]);
    const commit=changesRpc.output.parse(await rpc(changesRpc.name,{...request,mode:"commit",commit:changes.head,pinned:true,limit:1}));
    assert.equal(commit.selectedCommit?.hash,changes.head);
    if(commit.files.length){const h=historyRpc.output.parse(await rpc(historyRpc.name,{cwd,workspaceId,path:commit.files[0].historyPath,ref:changes.head}));assert(h.total>=1);}
    gitHead=changes.head;commitFiles=commit.totalFiles;
  }else{
    await assert.rejects(()=>rpc(changesRpc.name,request),/原生 diff|COCO\.json/);
    const sidebar=sidebarRpc.output.parse(await rpc(sidebarRpc.name,{items:[{id:workspaceId,name:"",cwd}]}));
    assert.equal(sidebar.items.length,0);
  }
  const absent=await client.fetchAgent(randomUUID()).catch((e:Error)=>String(e.message));
  console.log(JSON.stringify({plugin:"running",daemonVersion,flowSubscription,clientBytes:bundle.length,workspaceCount:ws.filter(w=>w.project===project).length,workspaces:ws.filter(w=>w.project===project).map(w=>w.name),
    projectIconsChecked:iconSamples.length,nativeProfiles:profiles.length,savedFlows:index.drawings.length,runs:index.runs.length,agentBadges:badges.length,
    libraryFlows:library.drawings.length,activeRuns:liveRuns.length,liveRuns,
    task:state&&{name:task!.node,visit:state.visit,receipts:state.receipts.length,snapshots:state.artifacts.length,commits:state.commits.map(v=>[v.visit,v.hash.slice(0,10)])},
    diffMode:mode.aggregateCommits?"aggregate":"native",gitHead,commitFiles,absentAgentResponse:absent===null?"null":typeof absent==="string"?absent:"record"},null,2));
}finally{await client.close();}
