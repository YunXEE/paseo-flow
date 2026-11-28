import { defineAgentTool, type PluginServerContext } from "@getpaseo/plugin/server";
import type { PaseoApi } from "@getpaseo/client";
import { z } from "zod";
import { archiveDelivery, archiveFlowWorkspace, artifactRpc, mergeFlowPullRequest, markDeliveryViewed, webhookIntegration, profilesRpc, readNodeGuidance, submittedItemSchema, type Run } from "../shared/flow";
import { profileChoices } from "./flow-profiles";
import { readArtifact } from "./flow-artifacts";
import { appendRunNode, applyRunGraph, badgesRpc, catalogRpc, clearFlowCache, closeRun, deleteFlow, getRun, humanAction, listFlows, publicRun, saveFlow, sendChat, startFlow } from "../shared/flow";
import { FlowRuntime } from "./flow-runtime";
import { FlowStore } from "./flow-store";
import { flowIndex } from "./flow-engine";
import { workspaceSkillsRpc } from "../shared/flow-skills";
import { workspaceSkills } from "./flow-skills";
import { dirname, join } from "node:path";
import { remoteArchiveResultRpc, remoteArchiveRpc, remoteArtifactRpc, remotePendingRpc, remoteResultRpc, remoteWorkerRpc } from "../shared/flow-remote";
import { RemoteFlowWorker } from "./flow-remote-worker";

export function flowChatPage(run: Run, nodeId: string, after: number) {
  const node = run.graph.nodes.find(node => node.id === nodeId);
  const task = node?.kind === "agent" ? node : undefined;
  const messages = run.messages.filter(message => message.seq > after).slice(0, 100);
  return {
    run: run.id, node: nodeId, visit: run.states[nodeId].visit, deliverables: task?.deliverables ?? [],
    ...readNodeGuidance(task ?? {}), messages, more: (messages.at(-1)?.seq ?? after) < run.messages.length,
  };
}

export function contributeFlow(server: PluginServerContext) {
  const flow=new FlowRuntime(new FlowStore());
  const attach=(api:PaseoApi)=>{flow.attach(api);return flow;};
  const worker=new RemoteFlowWorker(join(dirname(flow.store.evidenceDirectory),"remote","state.json"));
  const withAgent=(id:string,api:PaseoApi)=>{
    const owner=worker.flow.find(id)?worker.flow:flow;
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
  server.handle(profilesRpc,(_,{paseo})=>profileChoices(paseo));
  server.handle(workspaceSkillsRpc,(scope,{paseo})=>workspaceSkills(paseo,scope));
  server.handle(catalogRpc,async(_,{paseo})=>{
    attach(paseo);
    const list=[];
    let cursor: string|undefined;
    do {
      const page=await paseo.workspaces.list({page:{limit:200,cursor}});
      for(const w of page.entries) if(!w.internal && !w.archivingAt) list.push({id:w.id,project:w.projectId,
        projectName:w.projectCustomName || w.projectDisplayName || w.projectId,name:w.title || w.name,cwd:w.workspaceDirectory || w.projectRootPath});
      cursor=page.pageInfo.hasMore ? page.pageInfo.nextCursor || undefined : undefined;
    } while(cursor);
    return list;
  });
  server.handle(listFlows,({project,version},{paseo})=>flowIndex(attach(paseo).store.current,project,version??1));
  server.handle(saveFlow,(graph,{paseo})=>attach(paseo).save(graph));
  server.handle(deleteFlow,({flow:id,revision},{paseo})=>attach(paseo).deleteTemplate(id,revision));
  server.handle(clearFlowCache,(_,{paseo})=>attach(paseo).clearCache());
  server.handle(startFlow,async({flow:id,revision,request},{paseo})=>({id:await attach(paseo).start(id,revision,request)}));
  server.handle(getRun,({run},{paseo})=>publicRun(attach(paseo).store.run(run)));
  server.handle(appendRunNode,async({run,source,port,node},{paseo})=>({node:await attach(paseo).appendNode(run,{source,port},node)}));
  server.handle(applyRunGraph,async({run,...edit},{paseo})=>({run:await attach(paseo).applyGraph(run,edit)}));
  server.handle(artifactRpc,({run,sha,offset},{paseo})=>{const store=attach(paseo).store;const artifact=Object.values(store.run(run).states).flatMap(s=>s.artifacts).find(a=>a.sha===sha);if(!artifact)throw Error("预览不属于本次运行");return readArtifact(store.evidenceDirectory,artifact,offset);});
  server.handle(humanAction,async(i,{paseo})=>{await attach(paseo).action(i.run,i.node,i.visit,i.action,i.suggestion);return true;});
  server.handle(markDeliveryViewed,async({run,node,visit},{paseo})=>{await attach(paseo).markViewed(run,node,visit);return true;});
  server.handle(archiveDelivery,async({run,node,visit},{paseo})=>{await attach(paseo).archiveNode(run,node,visit);return true;});
  server.handle(archiveFlowWorkspace,async({workspace},{paseo})=>{await attach(paseo).archiveWorkspace(workspace);return true;});
  server.handle(mergeFlowPullRequest,async({run,node,visit},{paseo})=>{await attach(paseo).mergePullRequest(run,node,visit);return true;});
  server.handle(webhookIntegration,({run,node,visit,action},{paseo})=>attach(paseo).externalWebhook(run,node,visit,action));
  server.handle(sendChat,async({run,text},{paseo})=>{await attach(paseo).chat(run,"你","user",text,null);return true;});
  server.handle(closeRun,async({run},{paseo})=>{await attach(paseo).close(run);return true;});
  server.handle(badgesRpc,(_,{paseo})=>[...attach(paseo).badges(),...worker.flow.badges().filter(badge=>badge.originHost)]);
  const messages=defineAgentTool({name:"flow_read_chat",title:"读取 Flow 群聊",description:"Read this node's visit, its author's deliverables, required constraints and optional encouragements. The messages field contains the shared conversation. Use after=0 for the start, or the last returned sequence.",
    input:z.object({after:z.number().int().nonnegative().default(0)}),async execute({after},{agent,paseo}){
      const owner=withAgent(agent.id,paseo),a=owner.required(agent.id);
      return {text:JSON.stringify(flowChatPage(owner.store.run(a.run),a.node,after))};
    }});
  const chat=defineAgentTool({name:"flow_post_message",title:"发送到 Flow 群聊",description:"Post to everyone in this run, including the user. Use for coordination, questions or handoff. Posting leaves the node running.",
    input:z.object({text:z.string().trim().min(1).max(8000)}),async execute({text},{agent,paseo}){
      const owner=withAgent(agent.id,paseo),a=owner.required(agent.id),r=owner.store.run(a.run);
      await owner.chat(a.run,r.graph.nodes.find(n=>n.id===a.node)!.name,"agent",text,a.node);return {text:"已发到本次 Flow 群聊"};
    }});
  const report=z.object({visit:z.number().int().positive(),summary:z.string().trim().min(1).max(8000),deliveries:z.array(submittedItemSchema).max(64).default([]),commits:z.array(z.string().regex(/^[0-9a-f]{7,64}$/i)).max(32).default([]),artifacts:z.array(z.string().min(1).max(512)).max(8).default([])});
  const deliver=(block:boolean)=>defineAgentTool({name:block?"flow_block":"flow_finish",title:block?"报告节点阻断":"交付节点结果",
    description:block?"Report an actual blocker for your current node visit.":"Submit each itemId and its actual value as requested in the author's name and des. The saved optional check runs on the host. Use flow_read_chat for the item definitions. Successful delivery routes the next node.",
    input:report,async execute({visit,summary,deliveries,commits,artifacts},{agent,paseo}){await withAgent(agent.id,paseo).report(agent.id,visit,summary,block,commits,artifacts,deliveries);return {text:block?"阻断已记录":"交付已记录"};}});
  const tools=[messages,chat,deliver(false),deliver(true)];
  server.addHook("agent.open.before",async ({request},{paseo})=>{
    if(request.purpose==="history"||!withAgent(request.agentId,paseo).find(request.agentId))return;
    return {...request,tools:[...request.tools,...tools]};
  });
  server.addHook("agent.turn.before",async ({agent,turnId},{paseo})=>withAgent(agent.id,paseo).onTurn(agent.id,turnId,true));
  server.addHook("agent.turn.after",async ({agent,turnId},{paseo})=>withAgent(agent.id,paseo).onTurn(agent.id,turnId,false));
  server.addHook("agent.create.after",async ({agent},{paseo})=>withAgent(agent.parentAgentId??agent.id,paseo).noteChild(agent.id,agent.parentAgentId));
  server.addHook("agent.archive.after",async ({agent},{paseo})=>withAgent(agent.id,paseo).noteNativeArchive(agent.id));
  return {
    ownsWorkspace: (workspace: string) => flow.ownsWorkspace(workspace) || worker.flow.ownsWorkspace(workspace),
    taskChanges: (agent: string, workspace: string) => flow.taskChanges(agent, workspace) ?? worker.flow.taskChanges(agent, workspace),
    dispose: () => { flow.dispose(); worker.flow.dispose(); },
  };
}
