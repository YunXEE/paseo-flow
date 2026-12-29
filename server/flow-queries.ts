import { canMentionAll, chatMembers, drawingEntries, outputTargets, progressKey, runsHere, type FlowNode, type Run } from "../shared/flow";
import { inputGuidance, inputPrompt } from "./flow-inputs";
import type { PaseoApi } from "./paseo-types";
import { profileChoices } from "./flow-profiles";

export function flowChatPage(run: Run, nodeId: string, after: number, contextOnly=false) {
  const node = run.graph.nodes.find(node => node.id === nodeId);
  const task = node?.kind === "agent" ? node : undefined;
  const messages = contextOnly ? [] : run.messages.filter(message => message.seq > after).slice(0, 100);
  return {
    phase:run.states[nodeId].phase,canSubmit:run.status==="active" && run.states[nodeId].phase==="running",
    run: run.id, node: nodeId, requirementsVersion:run.states[nodeId].requirementsVersion??1, visit: run.states[nodeId].visit, deliverables: task?.deliverables ?? [],
    decisions: run.decisions ?? [], decisionRevision: run.decisionRevision ?? 0, replyTo:run.states[nodeId].replyTo,
    members:run.remoteSource?.members?.filter(m=>!run.remoteSource?.memberSessionsKnown || m.agent) ?? chatMembers(run),
    canMentionAll: canMentionAll(task),
    ...inputGuidance(task ?? {}), messages, more: (messages.at(-1)?.seq ?? after) < run.messages.length,
  };
}

function nodeFor(run:Run,id:string) {
  const node=run.graph.nodes.find(n=>n.id===id);
  if (!node) throw Error("找不到该节点");
  return node;
}

function where(run:Run,node:FlowNode,self:string) {
  return run.replica?.owners[node.id] ?? (node.kind==="agent" ? node.remote?.hostId : undefined) ?? self;
}

/** `current` is the node of the reading session. The session of 领航员 has none. */
export function statusOf(run:Run,current:string|null,self:string,connected:(host:string)=>boolean,requested?:string) {
  const inspect=(n:FlowNode)=>{
    const s=run.states[n.id],local=runsHere(run,n),host=where(run,n,self);
    const syncedAt=run.replica?.peers[host]?.syncedAt ?? s.remoteVisits?.find(v=>v.visit===s.visit)?.syncedAt;
    return {
      node:n.id,name:n.name,kind:n.kind,phase:s.phase,progress:progressKey(s,n.kind),visit:s.visit,
      round:s.rounds?.find(r=>r.visit===s.visit)?.round,requirementsVersion:s.requirementsVersion??1,
      replyTo:s.replyTo,reason:s.reason||undefined,requiredAction:s.requiredAction,questions:s.questions,
      waitingForReview:!!s.pendingSubmission,archived:s.archived,
      canSubmit:n.id===current && run.status==="active" && s.phase==="running" && !s.archived && !s.questions?.length,
      host,mirror:!local,...(!local && {lastSyncedAt:syncedAt??null,relayAvailable:connected(host),possiblyStale:true}),
    };
  };
  const header={run:run.id,status:run.status,current,error:run.error||undefined,decisionRevision:run.decisionRevision??0};
  if (requested) return {...header,...inspect(nodeFor(run,requested))};
  return {...header,...(current && inspect(nodeFor(run,current))),nodes:run.graph.nodes.map(inspect)};
}

export function readGraph(run:Run,self:string) {
  const {graph}=run;
  return {run:run.id,name:graph.name,revision:run.replica?.graphRevision??graph.revision,entries:drawingEntries(graph),
    nodes:graph.nodes.map(n=>({
      id:n.id,name:n.name,kind:n.kind,host:where(run,n,self),join:n.join??"any",
      ...(n.kind==="agent"?{relay:n.relay,next:n.next}:{yes:outputTargets(n,"yes"),no:outputTargets(n,"no")}),
    })),
    links:graph.nodes.flatMap(n=>(["next","yes","no"] as const).flatMap(port=>
      outputTargets(n,port).map(target=>({source:n.id,port,target})))),
  };
}

export function readTask(run:Run,id:string,includeChecks:boolean) {
  const n=nodeFor(run,id),s=run.states[n.id];
  const header={node:n.id,name:n.name,kind:n.kind,visit:s.visit,requirementsVersion:s.requirementsVersion??1,
    reason:s.reason||undefined,requiredAction:s.requiredAction};
  if (n.kind!=="agent") return {...header,...(n.kind==="webhook" && {event:n.event})};
  const suggestions=new Set(s.handoff?.suggestions);
  return {...header,task:inputPrompt(n.prompt),...inputGuidance(n),encourageSubagents:n.encourageSubagents??false,
    canMentionAll:canMentionAll(n),retryNote:s.retryNote,
    rework:run.messages.filter(m=>suggestions.has(m.seq)).map(m=>({seq:m.seq,node:m.node,note:m.suggestion??m.text})),
    returns:s.returned?.map(({candidate,note})=>({visit:candidate.visit,note})),
    deliverables:(n.deliverables??[]).map(({check,...item})=>({...item,checkType:check?.type,...(includeChecks && {check})}))};
}

export async function overview(run:Run,api:PaseoApi) {
  const {goal="",suggestedSubagents=[]}=run.graph;
  if (!suggestedSubagents.length) return {goal};
  const profiles=await profileChoices(api).catch(()=>null);
  return {goal,suggestedSubagents:suggestedSubagents.map(({profileId,purpose})=>{
    const found=profiles?.find(p=>p.id===profileId);
    return {profileId,purpose,name:found?.name,available:profiles ? !!found : null};
  })};
}

type Filter = {node?:string; keyword?:string};
function matches(text:string,keyword?:string) {
  return !keyword || text.toLowerCase().includes(keyword.toLowerCase());
}
export function chatLog(run:Run,current:string|null,query:Filter & {seq?:number;after:number;contextOnly:boolean}) {
  if (query.contextOnly && current) return flowChatPage(run,current,query.after,true);
  const messages=run.messages.filter(m=>m.seq>query.after && (!query.seq || m.seq===query.seq)
    && (!query.node || query.node===m.node || query.node===m.target) && matches(m.text,query.keyword))
    .map(({seq,at,actor,by,node,visit,text,target,replyTo,author})=>({seq,at,actor,by,node,visit,text,target,replyTo,author}));
  if (!current) return {run:run.id,messages,more:false};
  const state=run.states[current];
  return {run:run.id,node:current,visit:state.visit,replyTo:state.replyTo,requirementsVersion:state.requirementsVersion??1,
    messages,more:false};
}

export function decisionLog(run:Run,{node,keyword,sinceRevision}:Filter & {sinceRevision?:number}) {
  const revision=run.decisionRevision??0;
  const changes=new Map(run.decisionChanges?.map(change=>[change.id,change]));
  const sources=new Map(run.messages.filter(m=>m.actor==="user").map(m=>[m.seq,m]));
  const decisions=(run.decisions??[]).flatMap(({id,text,node:owner,visit,sourceSeq,at,updatedAt})=>{
    const version=changes.get(id)?.revision;
    const quote=sourceSeq && sources.get(sourceSeq);
    if ((node && node!==owner) || (sinceRevision!==undefined && (version??revision)<=sinceRevision)
      || !(matches(text,keyword) || (quote && matches(quote.text,keyword)))) return [];
    return [{id,text,node:owner,visit,revision:version??null,at,updatedAt,sourceSeq,
      source:quote?{seq:quote.seq,at:quote.at,text:quote.text,author:quote.author}:null}];
  });
  const removed=sinceRevision===undefined ? [] : [...changes.values()]
    .filter(c=>c.removed && c.revision>sinceRevision && (!node || c.node===node));
  return {run:run.id,revision,decisions,removed};
}
