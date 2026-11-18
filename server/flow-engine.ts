import { randomUUID } from "node:crypto";
import { outputs, type Drawing, type Execution, type FlowNode, type Message, type Run } from "../shared/flow";

export function append(run: Run, actor: Message["actor"], by: string, text: string, node: string | null = null) {
  run.messages.push({ seq: run.messages.length + 1, at: new Date().toISOString(), actor, by, text, node });
}
function fresh(): Execution {
  return { phase:"pending", visit:0, agentId:null, turns:[], nullTurnOpen:false, launch:"none", delivery:0,
    reason:"", result:"", arrivals:{}, queued:0, from:null, archived:false, commits:[], artifacts:[], receipts:[] };
}
export function makeRun(graph: Drawing, workspaceId: string, cwd: string, key: string): Run {
  const r: Run = { id:randomUUID(), graph:structuredClone(graph), workspaceId, cwd, started:new Date().toISOString(), status:"active",
    ended:null, states:Object.fromEntries(graph.nodes.map(n=>[n.id,fresh()])), messages:[], descendants:[], archivePending:[], archiveScanned:false, error:"", launchKey:key };
  append(r,"system","Flow","开始运行「"+graph.name+"」"); enter(r,graph.entry!,null);
  return r;
}
export function enter(r: Run, id: string, from: string | null) {
  const n = r.graph.nodes.find(v=>v.id === id)!;
  const s = r.states[id];
  if (n.kind === "agent" && n.join === "all" && from) {
    const predecessors = r.graph.nodes.filter(p=>outputs(p).includes(id)).map(p=>p.id);
    s.arrivals[from] = (s.arrivals[from] || 0) + 1;
    if (!predecessors.every(p=>s.arrivals[p]>0)) return;
    for (const p of predecessors) s.arrivals[p]--;
  }
  if (s.phase === "running" || s.phase === "blocked") { s.queued++; return; }
  activate(s,n,from);
}
function activate(s: Execution, n: FlowNode, from: string | null) {
  s.visit++; s.from=from; s.result=""; s.reason=""; s.launch="needed";
  s.phase=n.kind === "human" ? "blocked" : "running";
  if (n.kind === "human") { s.launch="none"; s.reason="等你判断"; }
  if (n.kind === "agent" && !s.agentId) s.agentId=randomUUID();
}
export function finish(r: Run, id: string, visit: number, summary: string, choice?: boolean) {
  if (r.status !== "active") throw Error("本次运行已停止派发");
  const n=r.graph.nodes.find(x=>x.id===id);
  const s=r.states[id];
  if (!n || !s || visit!==s.visit || !(s.phase==="running" || s.phase==="blocked")) throw Error("该轮已经交接，请刷新当前节点");
  if ((n.kind==="agent") !== (choice===undefined)) throw Error("节点交付类型不匹配");
  s.phase="done"; s.launch="none"; s.result=summary; s.reason="";
  append(r,"system",n.name,(choice===undefined?"已交付":choice?"是":"否")+" · "+summary,id);
  const dest=n.kind==="agent"?n.next:[choice?n.yes:n.no];
  if (s.queued>0) { s.queued--; activate(s,n,null); }
  for (const target of dest) if (target) enter(r,target,id);
  const states=Object.values(r.states);
  if (states.every(x=>x.phase!=="blocked"&&x.phase!=="running")) {
    const incomplete=Object.entries(r.states).filter(([,x])=>Object.values(x.arrivals).some(Boolean));
    if (incomplete.length) {
      for(const [k,x] of incomplete){x.phase="blocked";x.reason="汇合还缺前驱交付，请核对所选路径";append(r,"system","Flow",x.reason,k);}
    } else {r.status="ready";append(r,"system","Flow","本次路径已完成，等待你手动结束");}
  }
}
export function retry(r: Run, n: FlowNode, visit: number) {
  const s=r.states[n.id];
  if (r.status!=="active" || s.visit!==visit || s.phase!=="blocked" || n.kind==="human" || s.visit===0 || Object.values(s.arrivals).some(Boolean)) throw Error("当前节点没有可重试的工作");
  s.visit++; s.phase="running"; s.launch="needed"; s.reason="";
}
export function validateCurrent(r: Run, id: string, visit: number, agentId: string) {
  const s=r.states[id];
  if (r.status!=="active" || !s || s.agentId!==agentId || s.visit!==visit || s.phase!=="running") throw Error("当前会话没有这一轮的交付权");
}
