import { createHash, randomUUID } from "node:crypto";
import { broadcastTarget, type DecisionClaim, type Message, type Run, type WorkNode } from "../shared/flow";

export function decisionLine(text:string) {
  const line=text.trim();
  if (!line || line.length>2000 || /[\r\n]/.test(line)) throw Error("每条决策须为单行，最多 2000 字");
  return line;
}

/** Run inside the submission transaction, after all delivery checks succeed. */
export function appendDecisions(run:Run, node:string, agent:string, visit:number, items:DecisionClaim[]) {
  if (!items.length) return;
  if (items.length>64) throw Error("一次最多声明 64 条决策");
  const at=new Date().toISOString();
  const claims=new Set(run.decisionClaimKeys);
  const before=claims.size;
  for (const item of items) {
    const source=run.messages.find(m=>m.seq===item.sourceSeq);
    if (source?.actor!=="user") throw Error("决策须引用本次 Flow 用户的原话消息编号");
    const text=decisionLine(item.text);
    const signature=createHash("sha256").update(JSON.stringify([node,source.originSeq??source.seq,text])).digest("hex");
    if(claims.has(signature))continue;
    claims.add(signature);
    const entry={id:randomUUID(),text,node,agent,visit,sourceSeq:source.seq,at};
    (run.decisions??=[]).push(entry);
    if (run.remoteSource) (run.remoteSource.pendingDecisionIds??=[]).push(entry.id);
  }
  if(claims.size!==before){
    run.decisionClaimKeys=[...claims];
    run.decisionRevision=(run.decisionRevision??0)+1;
  }
}

export function chatAddress(run:Run,text:string,explicit?:string) {
  const members=run.remoteSource?.members ?? run.graph.nodes.filter(node=>node.kind==="agent");
  if(explicit && explicit!==broadcastTarget && !members.some(m=>m.id===explicit))throw Error("点名的 Agent 节点不存在");
  if(explicit)return explicit;
  const head=text.trimStart();
  if(/^@(全员|all)(?=$|[\s，,:：])/i.test(head))return broadcastTarget;
  const named=members.filter(m=>[m.id,m.name].some(s=>s && head.startsWith("@"+s) &&
    (!head[s.length+1]||/[\s，,:：]/.test(head[s.length+1]))));
  if(named.length>1)throw Error("重名 Agent，请从点名列表选择节点");
  return named[0]?.id;
}

export function addressedTo(message:Message, nodeId:string) {
  return !!message.target && (message.target===nodeId || message.target===broadcastTarget) && message.node!==nodeId;
}

export function pendingMention(run:Run,nodeId:string) {
  const state=run.states[nodeId];
  const answered=new Set(run.messages.filter(m=>m.node===nodeId && m.visit===state.visit && m.replyTo!==undefined).map(m=>m.replyTo));
  return run.messages.findLast(m=>m.seq>(state.closedThrough??0) && m.deliveredTo?.[nodeId]===state.visit && !answered.has(m.seq))?.seq;
}

export function hasHumanGate(run:Run,node:WorkNode) {
  if(run.remoteSource) return run.remoteSource.humanSuccessors===true;
  return node.next.length>0 && node.next.every(id=>run.graph.nodes.some(n=>n.id===id && n.kind==="human"));
}
