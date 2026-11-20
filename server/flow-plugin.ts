import { defineAgentTool, type PluginServerContext } from "@getpaseo/plugin/server";
import type { PaseoApi } from "@getpaseo/client";
import { z } from "zod";
import { archiveDelivery, archiveFlowWorkspace, artifactRpc, localWebhook, markDeliveryViewed, webhookIntegration, profilesRpc, submittedItemSchema } from "../shared/flow";
import { profileChoices } from "./flow-profiles";
import { readArtifact } from "./flow-artifacts";
import { appendRunNode, applyRunGraph, badgesRpc, catalogRpc, closeRun, getRun, humanAction, listFlows, saveFlow, sendChat, startFlow } from "../shared/flow";
import { FlowRuntime } from "./flow-runtime";
import { FlowStore } from "./flow-store";
import { flowIndex } from "./flow-engine";
import { workspaceSkillsRpc } from "../shared/flow-skills";
import { workspaceSkills } from "./flow-skills";

export function contributeFlow(server: PluginServerContext) {
  const flow=new FlowRuntime(new FlowStore());
  const attach=(api:PaseoApi)=>{flow.attach(api);return flow;};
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
  server.handle(listFlows,({project},{paseo})=>flowIndex(attach(paseo).store.current,project));
  server.handle(saveFlow,(graph,{paseo})=>attach(paseo).save(graph));
  server.handle(startFlow,async({flow:id,revision,workspaceId,request},{paseo})=>({id:await attach(paseo).start(id,revision,workspaceId,request)}));
  server.handle(getRun,({run},{paseo})=>attach(paseo).store.run(run));
  server.handle(appendRunNode,async({run,source,port,node},{paseo})=>({node:await attach(paseo).appendNode(run,{source,port},node)}));
  server.handle(applyRunGraph,async({run,...edit},{paseo})=>({run:await attach(paseo).applyGraph(run,edit)}));
  server.handle(artifactRpc,({run,sha,offset},{paseo})=>{const store=attach(paseo).store;const artifact=Object.values(store.run(run).states).flatMap(s=>s.artifacts).find(a=>a.sha===sha);if(!artifact)throw Error("预览不属于本次运行");return readArtifact(store.evidenceDirectory,artifact,offset);});
  server.handle(humanAction,async(i,{paseo})=>{await attach(paseo).action(i.run,i.node,i.visit,i.action,i.suggestion);return true;});
  server.handle(markDeliveryViewed,async({run,node,visit},{paseo})=>{await attach(paseo).markViewed(run,node,visit);return true;});
  server.handle(archiveDelivery,async({run,node,visit},{paseo})=>{await attach(paseo).archiveNode(run,node,visit);return true;});
  server.handle(archiveFlowWorkspace,async({workspace},{paseo})=>{await attach(paseo).archiveWorkspace(workspace);return true;});
  server.handle(localWebhook,({run,node,visit,event},{paseo})=>attach(paseo).localWebhook(run,node,visit,event));
  server.handle(webhookIntegration,({run,node,visit,action},{paseo})=>attach(paseo).externalWebhook(run,node,visit,action));
  server.handle(sendChat,async({run,text},{paseo})=>{await attach(paseo).chat(run,"你","user",text,null);return true;});
  server.handle(closeRun,async({run},{paseo})=>{await attach(paseo).close(run);return true;});
  server.handle(badgesRpc,(_,{paseo})=>attach(paseo).badges());
  const messages=defineAgentTool({name:"flow_read_chat",title:"读取 Flow 群聊",description:"Read the shared messages and the current node visit for your Flow. Use after=0 for the start, or the last returned sequence.",
    input:z.object({after:z.number().int().nonnegative().default(0)}),async execute({after},{agent,paseo}){
      attach(paseo);const a=flow.required(agent.id),r=flow.store.run(a.run);
      const page=r.messages.filter(m=>m.seq>after).slice(0,100);
      const node=r.graph.nodes.find(n=>n.id===a.node);
      return {text:JSON.stringify({run:a.run,node:a.node,visit:r.states[a.node].visit,deliverables:node?.kind==="agent"?node.deliverables??[]:[],messages:page,more:(page.at(-1)?.seq??after)<r.messages.length})};
    }});
  const chat=defineAgentTool({name:"flow_post_message",title:"发送到 Flow 群聊",description:"Post to everyone in this run, including the user. Use for coordination, questions or handoff. Posting leaves the node running.",
    input:z.object({text:z.string().trim().min(1).max(8000)}),async execute({text},{agent,paseo}){
      attach(paseo);const a=flow.required(agent.id),r=flow.store.run(a.run);
      await flow.chat(a.run,r.graph.nodes.find(n=>n.id===a.node)!.name,"agent",text,a.node);return {text:"已发到本次 Flow 群聊"};
    }});
  const report=z.object({visit:z.number().int().positive(),summary:z.string().trim().min(1).max(8000),deliveries:z.array(submittedItemSchema).max(64).default([]),commits:z.array(z.string().regex(/^[0-9a-f]{7,64}$/i)).max(32).default([]),artifacts:z.array(z.string().min(1).max(512)).max(8).default([])});
  const deliver=(block:boolean)=>defineAgentTool({name:block?"flow_block":"flow_finish",title:block?"报告节点阻断":"交付节点结果",
    description:block?"Report an actual blocker for your current node visit.":"Submit each itemId and its actual value as requested in the author's name and des. The saved optional check runs on the host. Use flow_read_chat for the item definitions. Successful delivery routes the next node.",
    input:report,async execute({visit,summary,deliveries,commits,artifacts},{agent,paseo}){await attach(paseo).report(agent.id,visit,summary,block,commits,artifacts,deliveries);return {text:block?"阻断已记录":"交付已记录"};}});
  const tools=[messages,chat,deliver(false),deliver(true)];
  server.before("agent.session_open",({request},{paseo})=>{
    attach(paseo);
    if(request.purpose==="history"||!flow.find(request.agentId))return;
    return {...request,tools:[...request.tools,...tools]};
  });
  server.on("agent.turn_started",({agent,turnId},{paseo})=>attach(paseo).onTurn(agent.id,turnId,true));
  server.on("agent.turn_ended",({agent,turnId},{paseo})=>attach(paseo).onTurn(agent.id,turnId,false));
  server.on("agent.created",({agent},{paseo})=>attach(paseo).noteChild(agent.id,agent.parentAgentId));
  server.on("agent.archived",({agent},{paseo})=>attach(paseo).noteNativeArchive(agent.id));
  return ()=>flow.dispose();
}
