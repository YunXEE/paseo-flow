// Read the live plugin through the same daemon RPCs used by the client. This check creates no Flow or Agent.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createHostClient } from "@getpaseo/client/node";
import { smokeHost } from "../scripts/smoke-host";
import { applyRunGraph,badgesRpc,catalogRpc,flowChanged,getRun,humanAction,listFlows,mergeFlowPullRequest,profilesRpc,setBroadcastPermission,updateDecision } from "../shared/flow";
import { nodeChangesRpc } from "../shared/changes";
import { browseDeliveries, deliveryPreview, sharedDeliveries, shareDelivery } from "../shared/flow-exchange";

const {host,auth}=await smokeHost();
const client=createHostClient(host,{clientId:"flow-smoke",clientType:"cli",...auth,reconnect:{enabled:false},connectTimeoutMs:10000});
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
  // The workspace deck is rendered by Paseo. Check the current plugin panels and their RPCs.
  for(const marker of ["flow-library","coco-flow-task","flow-task-column","flow-review-minutes","flow-general-settings",
    shareDelivery.name,sharedDeliveries.name,browseDeliveries.name,deliveryPreview.name]) {
    assert(bundle.includes(marker),"插件客户端缺少 "+marker);
  }
  sharedDeliveries.output.parse(await rpc(sharedDeliveries.name,{}));
  // The run graph opens as a tab from the header button, and the sidebar groups node workspaces by run.
  assert(bundle.includes("run-graph-button") && bundle.includes("coco-run-group") && !bundle.includes("flow-run-fullscreen"));
  assert(bundle.includes(updateDecision.name) && bundle.includes(setBroadcastPermission.name));
  await assert.rejects(rpc(humanAction.name,{run:randomUUID(),node:"probe",visit:1,action:"retry",suggestion:"  "}),/请填写重试说明/);
  await assert.rejects(rpc(updateDecision.name,{run:randomUUID(),action:"add",text:"检查入口"}),/找不到这次运行/);
  assert(bundle.includes(mergeFlowPullRequest.name) && !bundle.includes("flow.local-webhook"));
  await assert.rejects(rpc(mergeFlowPullRequest.name,{run:randomUUID(),node:"pr",visit:1}),/找不到这次运行/);
  await assert.rejects(rpc(applyRunGraph.name,{run:randomUUID(),request:randomUUID(),nodes:[],links:[],moves:[]}),/找不到这次运行/);
  // The sidebar draws project icons with Paseo's ProjectIcon, so Flow no longer answers sidebar.project-icon.
  await assert.rejects(rpc("sidebar.project-icon",{host:"probe",project:"probe"}));
  const ws=catalogRpc.output.parse(await rpc(catalogRpc.name,{}));
  const profiles=profilesRpc.output.parse(await rpc(profilesRpc.name,{}));
  const native=(await client.getDaemonConfig()).config.agentProfiles??[];
  assert.deepEqual(profiles.map(p=>[p.id,p.name]),native.map(p=>[p.id,p.name]));
  // A 0.22 host may have only standalone conversations and no executable workspace.
  const project=process.env.FLOW_PROJECT||ws[0]?.project;
  const library=listFlows.output.parse(await rpc(listFlows.name,{version:2}));
  const index=project?listFlows.output.parse(await rpc(listFlows.name,{project,version:2})):library;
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
  assert(index.runs.every(r=>library.runs.some(item=>item.id===r.id&&(!project||item.project===project))));
  const badges=badgesRpc.output.parse(await rpc(badgesRpc.name,{}));
  const task=badges.find(b=>index.runs.some(r=>r.id===b.run));
  const run=task?getRun.output.parse(await rpc(getRun.name,{run:task.run})):null;
  const state=run&&Object.values(run.states).find(s=>s.agentId===task!.agent);
  if(task)assert(state);
  // 节点更改 of the node the badge names, read on this host.
  const changes=task&&run?nodeChangesRpc.output.parse(await rpc(nodeChangesRpc.name,{run:task.run,node:task.nodeId})):null;
  if(changes)assert(changes.rounds.every(round=>round.commits.every(commit=>/^[0-9a-f]{40,64}$/.test(commit.hash))));
  const absent=await client.fetchAgent(randomUUID()).catch((e:Error)=>String(e.message));
  console.log(JSON.stringify({plugin:"running",daemonVersion,flowSubscription,clientBytes:bundle.length,workspaceCount:ws.filter(w=>w.project===project).length,workspaces:ws.filter(w=>w.project===project).map(w=>w.name),
    nativeProfiles:profiles.length,savedFlows:index.drawings.length,runs:index.runs.length,agentBadges:badges.length,
    libraryFlows:library.drawings.length,activeRuns:liveRuns.length,liveRuns,
    task:state&&{name:task!.node,visit:state.visit,receipts:state.receipts.length,snapshots:state.artifacts.length,commits:state.commits.map(v=>[v.visit,v.hash.slice(0,10)])},
    nodeChanges:changes&&{claims:changes.claims,lfs:changes.lfs,declared:changes.declared.length,uncommitted:changes.uncommitted.length,rounds:changes.rounds.length},absentAgentResponse:absent===null?"null":typeof absent==="string"?absent:"record"},null,2));
}finally{await client.close();}
