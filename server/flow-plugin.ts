import { type PluginServerContext } from "@getpaseo/plugin/server";
import type { PaseoApi } from "./paseo-types";
import { reviseDelivery, archiveDelivery, archiveFlowWorkspace, artifactRpc, mergeFlowPullRequest, markDeliveryViewed, webhookIntegration, profilesRpc, setBroadcastPermission, updateDecision } from "../shared/flow";
import { profileChoices } from "./flow-profiles";
import { appendRunNode, applyRunGraph, badgesRpc, catalogRpc, gitBranchesRpc, projectWorktreesRpc, clearFlowCache, closeRun, deleteFlow, flowChanged, getRun, humanAction, listFlows, publicRun, saveFlow, sendChat, startFlow } from "../shared/flow";
import { registerAgentTools } from "./flow-agent-tools";
import { registerExchange } from "./flow-exchange-rpc";
export { flowChatPage } from "./flow-queries";
import { FlowRuntime } from "./flow-runtime";
import { FlowStore } from "./flow-store";
import { DevUpdates } from "./flow-developer";
import { devLatestRpc, devStatusRpc, devUpdateRpc } from "../shared/flow-developer";
import { flowIndex } from "./flow-engine";
import { workspaceSkillsRpc } from "../shared/flow-skills";
import { workspaceSkills } from "./flow-skills";
import { dirname, join } from "node:path";
import { remoteArchiveResultRpc, remoteArchiveRpc, remoteArtifactRpc, remotePendingRpc, remoteResultRpc, remoteWorkerRpc } from "../shared/flow-remote";
import { RemoteFlowWorker } from "./flow-remote-worker";
import { peerInfoRpc, replicaAckRpc, replicaPullRpc, replicaPushRpc } from "../shared/flow-replica";
import { changesSummaryRpc, commitFilesRpc, fileDetailRpc, nodeChangesRpc, workspaceChangesRpc, workspaceFileDetailRpc } from "../shared/changes";
import { defaultFlowOptions, experimentalSettings, type FlowOptions } from "../shared/flow-settings";

/** The sidebar can open standalone workspaces. The Flow execution catalog needs a project and a directory. */
export async function workspaceCatalog(paseo: Pick<PaseoApi, "workspaces">) {
  const list = [];
  const seen = new Set<string>();
  let cursor: string | undefined;
  for (;;) {
    const page = await paseo.workspaces.list({page:{limit:200,cursor}});
    for (const w of page.entries) {
      const cwd = w.workspaceDirectory || w.projectRootPath;
      if (w.internal || w.archivingAt || !w.projectId || !cwd) continue;
      list.push({id:w.id, project:w.projectId, projectName:w.projectCustomName || w.projectDisplayName || w.projectId,
        name:w.title || w.name, cwd, git:w.projectKind === "git"});
    }
    if (!page.pageInfo.hasMore) return list;
    const next = page.pageInfo.nextCursor;
    if (!next || seen.has(next)) throw Error("主机返回的工作区列表不完整，请重试");
    seen.add(next);
    cursor = next;
  }
}

export function contributeFlow(server: PluginServerContext) {
  const flow=new FlowRuntime(new FlowStore());
  const attach=(api:PaseoApi)=>{flow.attach(api);return flow;};
  const worker=new RemoteFlowWorker(join(dirname(flow.store.evidenceDirectory),"remote","state.json"));
  // Avoid sending a review before the host's saved preferences have arrived.
  const settings=server.registerSettings(experimentalSettings);
  let options:FlowOptions={...defaultFlowOptions,reviewEnabled:false};
  const adopt=(state:Awaited<ReturnType<typeof settings.read>>)=>{ options=state.status==="ready" ? state.values : defaultFlowOptions; };
  void settings.read().then(adopt).catch(()=>{});
  const stopSettings=settings.subscribe(adopt);
  flow.useOptions(()=>options);
  worker.flow.useOptions(()=>options);
  server.handle(flowChanged,(_,{push,signal})=>new Promise<void>((resolve,reject)=>{
    if (signal.aborted) { resolve(); return; }
    let closed=false;
    const send=(run?:string,worker=false)=>{
      if (!closed) void push(run?{run,worker}:{worker}).catch(finish);
    };
    const stopOrigin=flow.store.subscribe(run=>send(run));
    const stopWorker=worker.flow.store.subscribe(run=>send(run,true));
    const abort=()=>finish();
    function finish(error?:unknown) {
      if (closed) return;
      closed=true;stopOrigin();stopWorker();signal.removeEventListener("abort",abort);
      if (error) reject(error); else resolve();
    }
    signal.addEventListener("abort",abort,{once:true});
    send();
  }));
  const withAgent=(id:string,api:PaseoApi)=>{
    const owner=worker.flow.find(id)||worker.flow.reader(id)?worker.flow:flow;
    owner.attach(api);
    return owner;
  };
  server.handle(remotePendingRpc,({origin},{paseo})=>{
    attach(paseo);
    return {jobs:flow.remoteJobs(origin),archives:flow.remoteArchives(origin)};
  });
  server.handle(remoteWorkerRpc,(job,{paseo})=>worker.execute(job,paseo));
  server.handle(remoteResultRpc,({identity,hostId,result},{paseo})=>attach(paseo).receiveRemoteResult(identity,hostId,result));
  server.handle(remoteArtifactRpc,({run,sha,offset})=>worker.artifact(run,sha,offset));
  server.handle(remoteArchiveRpc,(remote,{paseo})=>worker.archive(remote,paseo));
  server.handle(remoteArchiveResultRpc,(remote,{paseo})=>attach(paseo).receiveRemoteArchive(remote));
  const dev=new DevUpdates();
  flow.useDevelopment(async()=>!!(await dev.revision().catch(()=>undefined)));
  server.handle(devStatusRpc,async(_,{paseo})=>({...await attach(paseo).peerInfo(),...await dev.status()}));
  server.handle(devLatestRpc,()=>dev.latest());
  server.handle(devUpdateRpc,input=>dev.queue(input));
  server.handle(peerInfoRpc,(_,{paseo})=>attach(paseo).peerInfo());
  server.handle(replicaPullRpc,({peers},{paseo})=>attach(paseo).replicaPull(peers));
  server.handle(replicaPushRpc,(payload,{paseo})=>attach(paseo).receiveReplica(payload));
  server.handle(replicaAckRpc,({run,peer,hash,journal},{paseo})=>attach(paseo).acknowledgeReplica(run,peer,hash,journal));
  server.handle(profilesRpc,(_,{paseo})=>profileChoices(paseo));
  server.handle(workspaceSkillsRpc,(scope,{paseo})=>workspaceSkills(paseo,scope));
  server.handle(catalogRpc,(_,{paseo})=>{
    attach(paseo);
    return workspaceCatalog(paseo);
  });
  server.handle(projectWorktreesRpc,({projectId},{paseo})=>attach(paseo).projectWorktrees(projectId));
  server.handle(gitBranchesRpc,(source,{paseo})=>attach(paseo).gitBranches(source));
  server.handle(listFlows,({project,version},{paseo})=>flowIndex(attach(paseo).store.current,project,version??1));
  server.handle(saveFlow,(graph,{paseo})=>attach(paseo).save(graph));
  server.handle(deleteFlow,({flow:id,revision},{paseo})=>attach(paseo).deleteTemplate(id,revision));
  server.handle(clearFlowCache,(_,{paseo})=>attach(paseo).clearCache());
  server.handle(startFlow,async({flow:id,revision,request,hosts},{paseo})=>({id:await attach(paseo).start(id,revision,request,undefined,hosts)}));
  server.handle(getRun,({run},{paseo})=>publicRun(attach(paseo).store.run(run)));
  server.handle(appendRunNode,async({run,source,port,node},{paseo})=>({node:await attach(paseo).appendNode(run,{source,port},node)}));
  server.handle(applyRunGraph,async({run,...edit},{paseo})=>({run:await attach(paseo).applyGraph(run,edit)}));
  server.handle(artifactRpc,({run,sha,offset},{paseo})=>attach(paseo).artifact(run,sha,offset));
  server.handle(reviseDelivery,async(i,{paseo})=>{
    await attach(paseo).revise(i.run,i.node,i.visit,i.version,i.items,i.candidate);
    return true;
  });
  server.handle(humanAction,async(i,{paseo})=>{
    const runtime=attach(paseo);
    if(i.action==="accept") await runtime.confirmSubmission(i.run,i.node,i.visit,i.submissionId,i.reviewed);
    else if(i.action==="answer"||i.action==="return")await runtime.respond(i.run,i.node,i.visit,i.action,i.submissionId,i.suggestion);
    else await runtime.action(i.run,i.node,i.visit,i.action,i.suggestion,i.waitForDispatch);
    return true;
  });
  server.handle(updateDecision,async(i,{paseo})=>{
    await attach(paseo).editDecision(i.run,i.action,i.id,i.text,i.expectedText);
    return true;
  });
  server.handle(setBroadcastPermission,async(i,{paseo})=>{
    await attach(paseo).setBroadcastPermission(i.run,i.node,i.allowed);
    return true;
  });
  server.handle(markDeliveryViewed,async({run,node,visit},{paseo})=>{await attach(paseo).markViewed(run,node,visit);return true;});
  server.handle(archiveDelivery,async({run,node,visit},{paseo})=>{await attach(paseo).archiveNode(run,node,visit);return true;});
  server.handle(archiveFlowWorkspace,async({workspace},{paseo})=>{await attach(paseo).archiveWorkspace(workspace);return true;});
  server.handle(mergeFlowPullRequest,async({run,node,visit},{paseo})=>{await attach(paseo).mergePullRequest(run,node,visit);return true;});
  server.handle(webhookIntegration,({run,node,visit,action},{paseo})=>attach(paseo).externalWebhook(run,node,visit,action));
  server.handle(sendChat,async({run,text,target},{paseo})=>{await attach(paseo).chat(run,"用户","user",text,null,target);return true;});
  server.handle(closeRun,async({run},{paseo})=>{await attach(paseo).close(run);return true;});
  server.handle(badgesRpc,(_,{paseo})=>[...attach(paseo).badges(),...worker.flow.badges().filter(badge=>badge.originHost)]);
  server.handle(nodeChangesRpc,({run,node},{paseo})=>attach(paseo).nodeChanges(run,node));
  server.handle(commitFilesRpc,({run,node,hash},{paseo})=>attach(paseo).commitFiles(run,node,hash));
  server.handle(fileDetailRpc,({run,node,path,commit},{paseo})=>attach(paseo).fileDetail(run,node,path,commit));
  server.handle(changesSummaryRpc,({workspaceId},{paseo})=>attach(paseo).changesSummary(workspaceId));
  server.handle(workspaceChangesRpc,({workspaceId},{paseo})=>attach(paseo).workspaceChanges(workspaceId));
  server.handle(workspaceFileDetailRpc,({workspaceId,path},{paseo})=>attach(paseo).workspaceFileDetail(workspaceId,path));
  registerAgentTools(server,withAgent);
  const stopExchange=registerExchange(server,attach,flow);
  server.addHook("agent.permission.before",async ({agent,request},{paseo})=>{
    if(request.kind==="question")withAgent(agent.id,paseo).nativeQuestion(agent.id,request.id,request.title||request.description||request.name);
  });
  server.addHook("agent.permission.after",async ({agent,requestId,resolution},{paseo})=>{
    withAgent(agent.id,paseo).nativeQuestion(agent.id,requestId,undefined,resolution.behavior==="deny");
  });
  server.addHook("agent.turn.before",async ({agent,turnId},{paseo})=>withAgent(agent.id,paseo).onTurn(agent.id,turnId,true));
  server.addHook("agent.turn.after",async ({agent,turnId},{paseo})=>withAgent(agent.id,paseo).onTurn(agent.id,turnId,false));
  return {
    dispose: () => { stopSettings(); stopExchange(); flow.dispose(); worker.flow.dispose(); },
  };
}
