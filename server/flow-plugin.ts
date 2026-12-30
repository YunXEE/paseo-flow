import { type PluginServerContext } from "@getpaseo/plugin/server";
import type { PaseoApi } from "./paseo-types";
import { reviseDelivery, archiveDelivery, archiveFlowWorkspace, artifactRpc, mergeFlowPullRequest, markDeliveryViewed, webhookIntegration, profilesRpc, setBroadcastPermission, updateDecision } from "../shared/flow";
import { profileChoices } from "./flow-profiles";
import { appendRunNode, applyRunGraph, badgesRpc, catalogRpc, gitBranchesRpc, projectWorktreesRpc, clearFlowCache, closeRun, deleteFlow, flowChanged, getRun, humanAction, listFlows, publicRun, saveFlow, sendChat, startFlow } from "../shared/flow";
import { registerAgentTools } from "./flow-agent-tools";
import { flowRpc } from "./flow-rpc";
import { registerExchange } from "./flow-exchange-rpc";
export { flowChatPage } from "./flow-queries";
import { FlowRuntime, nativeQuestionText } from "./flow-runtime";
import { FlowStore } from "./flow-store";
import { contributeDeveloper } from "./flow-developer-entry";
import { flowIndex } from "./flow-engine";
import { workspaceSkillsRpc } from "../shared/flow-skills";
import { workspaceSkills } from "./flow-skills";
import { dirname, join } from "node:path";
import { remoteArchiveResultRpc, remoteArchiveRpc, remoteArtifactRpc, remotePendingRpc, remoteResultRpc, remoteWorkerRpc } from "../shared/flow-remote";
import { RemoteFlowWorker } from "./flow-remote-worker";
import { navigatorLogRpc } from "../shared/flow-navigator";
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

export function contributeFlow(server: PluginServerContext, store = new FlowStore()) {
  const flow=new FlowRuntime(store);
  const worker=new RemoteFlowWorker(join(dirname(flow.store.evidenceDirectory),"remote","state.json"));
  // Before 0.23 the daemon only exposed its shared client in handlers and hooks.
  const service = (server as {readonly paseo?: PaseoApi}).paseo;
  if (service) {
    flow.attach(service);
    worker.flow.attach(service);
  }
  const rpc = flowRpc(server,flow);
  // Avoid sending a review before the host's saved preferences have arrived.
  const settings=server.registerSettings(experimentalSettings);
  let options:FlowOptions={...defaultFlowOptions,reviewEnabled:false};
  const adopt=(state:Awaited<ReturnType<typeof settings.read>>)=>{ options=state.status==="ready" ? state.values : defaultFlowOptions; };
  void settings.read().then(adopt).catch(()=>{});
  // The run list shows 领航员 by these settings.
  const stopSettings=settings.subscribe(state=>{ adopt(state); flow.store.touch(); });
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
    if (!service) owner.attach(api);
    return owner;
  };
  rpc(remotePendingRpc,({origin})=>{
    return {jobs:flow.remoteJobs(origin),archives:flow.remoteArchives(origin)};
  });
  server.handle(remoteWorkerRpc,(job,{paseo})=>worker.execute(job,paseo));
  rpc(remoteResultRpc,({identity,hostId,result})=>flow.receiveRemoteResult(identity,hostId,result));
  rpc(remoteArtifactRpc,({run,sha,offset})=>worker.artifact(run,sha,offset));
  server.handle(remoteArchiveRpc,(remote,{paseo})=>worker.archive(remote,paseo));
  rpc(remoteArchiveResultRpc,(remote)=>flow.receiveRemoteArchive(remote));
  contributeDeveloper(server,flow);
  rpc(peerInfoRpc,()=>flow.peerInfo());
  rpc(replicaPullRpc,({peers})=>flow.replicaPull(peers));
  rpc(replicaPushRpc,(payload)=>flow.receiveReplica(payload));
  rpc(replicaAckRpc,({run,peer,hash,journal})=>flow.acknowledgeReplica(run,peer,hash,journal));
  rpc(profilesRpc,(_,paseo)=>profileChoices(paseo));
  rpc(workspaceSkillsRpc,(scope,paseo)=>workspaceSkills(paseo,scope));
  rpc(catalogRpc,(_,paseo)=>workspaceCatalog(paseo));
  rpc(projectWorktreesRpc,({projectId})=>flow.projectWorktrees(projectId));
  rpc(gitBranchesRpc,(source)=>flow.gitBranches(source));
  rpc(listFlows,({project,version})=>flowIndex(flow.store.current,project,version??1,run=>flow.navigator.summary(run)));
  rpc(saveFlow,(graph)=>flow.save(graph));
  rpc(deleteFlow,({flow:id,revision})=>flow.deleteTemplate(id,revision));
  rpc(clearFlowCache,()=>flow.clearCache());
  rpc(startFlow,async({flow:id,revision,request,hosts})=>({id:await flow.start(id,revision,request,undefined,hosts)}));
  rpc(getRun,({run})=>publicRun(flow.store.run(run)));
  rpc(navigatorLogRpc,({run,limit})=>flow.navigator.read(run,limit));
  rpc(appendRunNode,async({run,source,port,node})=>({node:await flow.appendNode(run,{source,port},node)}));
  rpc(applyRunGraph,async({run,...edit})=>({run:await flow.applyGraph(run,edit)}));
  rpc(artifactRpc,({run,sha,offset})=>flow.artifact(run,sha,offset));
  rpc(reviseDelivery,async(i)=>{
    await flow.revise(i.run,i.node,i.visit,i.version,i.items,i.candidate);
    return true;
  });
  rpc(humanAction,async(i)=>{
    if(i.action==="accept") await flow.confirmSubmission(i.run,i.node,i.visit,i.submissionId);
    else if(i.action==="answer"||i.action==="return")await flow.respond(i.run,i.node,i.visit,i.action,i.submissionId,i.suggestion);
    else if(i.action==="reset")await flow.resetSession(i.run,i.node,i.visit,i.suggestion);
    else await flow.action(i.run,i.node,i.visit,i.action,i.suggestion,i.waitForDispatch);
    return true;
  });
  rpc(updateDecision,async(i)=>{
    await flow.editDecision(i.run,i.action,i.id,i.text,i.expectedText);
    return true;
  });
  rpc(setBroadcastPermission,async(i)=>{
    await flow.setBroadcastPermission(i.run,i.node,i.allowed);
    return true;
  });
  rpc(markDeliveryViewed,async({run,node,visit})=>{await flow.markViewed(run,node,visit);return true;});
  rpc(archiveDelivery,async({run,node,visit})=>{await flow.archiveNode(run,node,visit);return true;});
  rpc(archiveFlowWorkspace,async({workspace})=>{await flow.archiveWorkspace(workspace);return true;});
  rpc(mergeFlowPullRequest,async({run,node,visit})=>{await flow.mergePullRequest(run,node,visit);return true;});
  rpc(webhookIntegration,({run,node,visit,action})=>flow.externalWebhook(run,node,visit,action));
  rpc(sendChat,async({run,text,target})=>{await flow.chat(run,"用户","user",text,null,target);return true;});
  rpc(closeRun,async({run})=>{await flow.close(run);return true;});
  rpc(badgesRpc,()=>[...flow.badges(),...worker.flow.badges().filter(badge=>badge.originHost)]);
  rpc(nodeChangesRpc,({run,node})=>flow.nodeChanges(run,node));
  rpc(commitFilesRpc,({run,node,hash})=>flow.commitFiles(run,node,hash));
  rpc(fileDetailRpc,({run,node,path,commit})=>flow.fileDetail(run,node,path,commit));
  rpc(changesSummaryRpc,({workspaceId})=>flow.changesSummary(workspaceId));
  rpc(workspaceChangesRpc,({workspaceId})=>flow.workspaceChanges(workspaceId));
  rpc(workspaceFileDetailRpc,({workspaceId,path})=>flow.workspaceFileDetail(workspaceId,path));
  registerAgentTools(server,withAgent);
  const stopExchange=registerExchange(server,flow);
  server.addHook("agent.permission.before",async ({agent,request},{paseo})=>{
    const owner=withAgent(agent.id,paseo);
    if(request.kind==="question")owner.nativeQuestion(agent.id,request.id,nativeQuestionText(request));
    else owner.nativePermission(agent.id,request.id,true);
  });
  server.addHook("agent.permission.after",async ({agent,requestId},{paseo})=>{
    const owner=withAgent(agent.id,paseo);
    owner.nativePermission(agent.id,requestId,false);
    owner.nativeQuestion(agent.id,requestId);
  });
  server.addHook("agent.turn.before",async ({agent,turnId},{paseo})=>withAgent(agent.id,paseo).onTurn(agent.id,turnId,true));
  server.addHook("agent.turn.after",async ({agent,turnId,outcome},{paseo})=>
    withAgent(agent.id,paseo).onTurn(agent.id,turnId,false,outcome?.kind==="failed"));
  return {
    dispose: () => { stopSettings(); stopExchange(); flow.dispose(); worker.flow.dispose(); },
  };
}
