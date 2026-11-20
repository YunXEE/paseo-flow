import { createHash, randomUUID } from "node:crypto";
import { successorPosition } from "../shared/flow-layout";
import {
  addOutputTarget, completedOutput, freeOutputs, isWaitingForJoin, joinWaitReason, maxFlowNodes, outputs, outputTargets, runGraphEditSchema,
  validateDrawingTopology, validateNodeSettings, webhookModeNames,
  type Attachment, type Database, type Drawing, type Execution, type FlowNode, type Message, type Run, type RunGraphEdit, type RunSummary,
} from "../shared/flow";

export function append(run: Run, actor: Message["actor"], by: string, text: string, node: string | null = null) {
  const visit = node ? run.states[node]?.visit : undefined;
  run.messages.push({ seq: run.messages.length + 1, at: new Date().toISOString(), actor, by, text, node, ...(visit && {visit}) });
}

export function flowIndex(db: Database, project?: string) {
  const drawings = db.drawings.filter(d => project === undefined || d.project === project);
  const runs = db.runs.filter(r => project === undefined || r.graph.project === project).slice().reverse().map((r): RunSummary => ({
    id:r.id, flow:r.graph.id, name:r.graph.name, project:r.graph.project, workspaceId:r.workspaceId, status:r.status, started:r.started,
    completed:r.graph.nodes.filter(n => r.states[n.id]?.phase === "done").length, total:r.graph.nodes.length,
    decisions:r.graph.nodes.filter(n => n.kind === "human" && r.states[n.id]?.phase === "blocked" && !isWaitingForJoin(r.states[n.id])).length,
  }));
  return {drawings, runs};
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
  const waiting = isWaitingForJoin(s);
  if (n.join === "all" && from) {
    const predecessors = r.graph.nodes.filter(p=>outputs(p).includes(id)).map(p=>p.id);
    s.arrivals[from] = (s.arrivals[from] || 0) + 1;
    if (!predecessors.every(p=>s.arrivals[p]>0)) return;
    for (const p of predecessors) s.arrivals[p]--;
  }
  if (s.phase === "running" || (s.phase === "blocked" && !waiting)) { s.queued++; return; }
  activate(s,n,from);
}
function activate(s: Execution, n: FlowNode, from: string | null) {
  delete s.lastExit;
  if (n.join === "all") s.joinWaiting = false;
  s.visit++; s.from=from; s.result=""; s.reason=""; s.launch="needed";
  s.phase=n.kind === "human" ? "blocked" : "running";
  if (n.kind === "human") { s.launch="none"; s.reason="等你判断"; }
  if (n.kind === "webhook") {
    const source = n.source?.kind === "github" ? "GitHub" : n.source?.kind === "custom" ? n.source.topic : "本地 Webhook";
    s.phase="blocked"; s.launch="none"; s.reason="等待"+source+" · "+webhookModeNames[n.event];
    s.webhook={key:randomUUID(), ...(n.source ? {since:new Date().toISOString()} : {})};
  }
  if (n.kind === "agent" && !s.agentId) s.agentId=randomUUID();
}
export function finish(r: Run, id: string, visit: number, summary: string, choice?: boolean) {
  if (r.status !== "active") throw Error("本次运行已停止派发");
  const n=r.graph.nodes.find(x=>x.id===id);
  const s=r.states[id];
  if (!n || !s || visit!==s.visit || !(s.phase==="running" || s.phase==="blocked")) throw Error("该轮已经交接，请刷新当前节点");
  if (isWaitingForJoin(s)) throw Error("这个节点还在等待前驱交付");
  if ((n.kind==="agent") !== (choice===undefined)) throw Error("节点交付类型不匹配");
  s.phase="done"; s.launch="none"; s.result=summary; s.reason="";
  s.lastExit=n.kind==="agent"?"next":choice?"yes":"no";
  append(r,"system",n.name,(choice===undefined?"已交付":choice?"是":"否")+" · "+summary,id);
  const dest=outputTargets(n,s.lastExit);
  if (s.queued>0) { s.queued--; activate(s,n,null); }
  for (const target of dest) enter(r,target,id);
  settleRun(r);
}

function settleRun(run: Run) {
  if (Object.values(run.states).some(s => s.phase === "running" || (s.phase === "blocked" && !isWaitingForJoin(s)))) return;
  const incomplete = Object.entries(run.states).filter(([, s]) => Object.values(s.arrivals).some(Boolean));
  if (incomplete.length) {
    for (const [id, state] of incomplete) {
      if (isWaitingForJoin(state)) continue;
      state.phase = "blocked";
      state.reason = joinWaitReason;
      state.joinWaiting = true;
      append(run, "system", "Flow", joinWaitReason, id);
    }
  } else if (run.status !== "ready") {
    run.status = "ready";
    append(run, "system", "Flow", "本次路径已完成，等待你手动结束");
  }
}

function incrementSignature(edit: RunGraphEdit) {
  return createHash("sha256").update(JSON.stringify(edit)).digest("hex");
}

export function alreadyAppliedRunIncrement(run: Run, edit: RunGraphEdit): boolean {
  const prior = run.graphEdits?.find(record => record.request === edit.request);
  if (!prior) return false;
  if (prior.signature !== incrementSignature(runGraphEditSchema.parse(edit))) throw Error("同一次申请已用于另一批修改，请刷新重试");
  return true;
}

export function applyRunIncrement(run: Run, input: RunGraphEdit): void {
  if (alreadyAppliedRunIncrement(run, input)) return;
  if (run.status !== "active" && run.status !== "ready") throw Error("本次运行已结束，无法修改运行图");
  const edit = runGraphEditSchema.parse(input);
  if (!edit.nodes.length && !edit.links.length && !edit.moves.length) throw Error("没有可应用的运行图修改");

  const nodes = new Map(run.graph.nodes.map(n => [n.id, n]));
  for (const node of edit.nodes) {
    if (nodes.has(node.id)) throw Error("运行中已有同 ID 节点，无法覆盖节点");
    if (outputs(node).length) throw Error("新增节点请通过本批连线指定后继");
    validateNodeSettings(node, true);
    nodes.set(node.id, node);
  }
  const moved = new Set<string>();
  let positionChanges = 0;
  for (const move of edit.moves) {
    const node = nodes.get(move.node);
    if (!node) throw Error("要移动的节点不存在");
    if (moved.has(node.id)) throw Error("本批修改中有重复的节点位置");
    moved.add(node.id);
    if (node.x === move.x && node.y === move.y) continue;
    if (node.x !== move.fromX || node.y !== move.fromY) throw Error("「" + node.name + "」的位置已在别处更新，请刷新后移动");
    nodes.set(node.id, {...node, x:move.x, y:move.y});
    positionChanges++;
  }
  const links: RunGraphEdit["links"] = [];
  for (const link of edit.links) {
    const source = nodes.get(link.source);
    if (!source || !nodes.has(link.target)) throw Error("连线的起点或终点不存在");
    const next = addOutputTarget(source, link.port, link.target);
    if (source === next) continue; // Another client may have added the same edge.
    nodes.set(source.id, next);
    links.push(link);
  }
  const graph = {...run.graph, nodes:[...nodes.values()]};
  validateDrawingTopology(graph);
  const incoming = new Set(graph.nodes.flatMap(outputs));
  const roots = edit.nodes.filter(n => !incoming.has(n.id));
  const oldNodes = new Map(run.graph.nodes.map(n => [n.id, n]));
  const handoffs = links.filter(link => {
    const source = oldNodes.get(link.source);
    return source && !run.states[link.target]?.visit && completedOutput(run, source) === link.port;
  });

  // Install all predecessors before delivering even the first arrival of this edit.
  run.graph = graph;
  for (const node of edit.nodes) run.states[node.id] = fresh();
  (run.graphEdits ??= []).push({request:edit.request, signature:incrementSignature(edit), nodes:edit.nodes.map(n => n.id), links});
  const changes = [];
  if (edit.nodes.length) changes.push("新增 " + edit.nodes.length + " 个节点");
  if (links.length) changes.push("新增 " + links.length + " 条连线");
  if (positionChanges) changes.push("调整 " + positionChanges + " 个节点的位置");
  if (changes.length) append(run, "system", "Flow", "更新运行图 · " + changes.join("，"));
  if (!roots.length && !handoffs.length) return;
  run.status = "active";
  for (const root of roots) enter(run, root.id, null);
  for (const link of handoffs) enter(run, link.target, link.source);
  settleRun(run);
}

export function checkSuccessor(run: Run, at: Attachment, node: FlowNode) {
  if (run.status!=="active" && run.status!=="ready") throw Error("本次运行已结束，无法追加节点");
  const source=run.graph.nodes.find(n=>n.id===at.source);
  if (!source || !freeOutputs(source).includes(at.port)) throw Error("这个出口已经连接或不存在，请选择空出口");
  if (run.graph.nodes.length>=maxFlowNodes) throw Error("本次运行已达到 "+maxFlowNodes+" 个节点");
  if (node.id in run.states || outputs(node).length) throw Error("只能追加一个全新的、尚未连线的节点");
  validateNodeSettings(node,true);
  return source;
}

export function attachSuccessor(run: Run, at: Attachment, node: FlowNode) {
  const source=checkSuccessor(run,at,node);
  const handoff=completedOutput(run,source)===at.port;
  const positioned={...node,...successorPosition(run.graph.nodes,source,at.port,node)};
  if (source.kind==="agent") source.next.push(node.id);
  else if (at.port!=="next") source[at.port]=node.id;
  run.graph.nodes.push(positioned);
  run.states[node.id]=fresh();
  (run.extensions??=[]).push({...at,node:node.id});
  const outlet={next:"后继",yes:"是",no:"否"}[at.port];
  append(run,"system","Flow","从「"+source.name+"」的「"+outlet+"」出口追加节点「"+node.name+"」",source.id);
  if (handoff) {
    run.status="active";
    enter(run,node.id,source.id);
  }
}

export function retry(r: Run, n: FlowNode, visit: number) {
  const s=r.states[n.id];
  if (r.status!=="active" || s.visit!==visit || s.phase!=="blocked" || n.kind==="human" || n.kind==="webhook" || s.visit===0 || isWaitingForJoin(s)) throw Error("当前节点没有可重试的工作");
  s.visit++; s.phase="running"; s.launch="needed"; s.reason="";
}
export function validateCurrent(r: Run, id: string, visit: number, agentId: string) {
  const s=r.states[id];
  if (r.status!=="active" || !s || s.agentId!==agentId || s.visit!==visit || s.phase!=="running") throw Error("当前会话没有这一轮的交付权");
}
