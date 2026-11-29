import { createHash, randomUUID } from "node:crypto";
import { successorPosition } from "../shared/flow-layout";
import { deliveredOutputs, forwardPredecessors } from "../shared/flow-topology";
import { mergeHandoffs, nextAgentSession, outgoingHandoff, queueHandoff, recordCompletion } from "./flow-delivery-review";
import {
  drawingEntries, addOutputTarget, completedOutput, deliveryReview, freeOutputs, isWaitingForJoin, joinWaitReason, maxFlowNodes, normalizeNodeGuidance, outputs, outputTargets, runGraphEditSchema,
  canEditPendingNode, nodeSchema, replaceRunNodeSettings, runNodeSettings, sameNodeSettings, validateDrawingTopology, validateNodeSettings, webhookModeNames,
  type Attachment, type Database, type Drawing, type Execution, type FlowNode, type Handoff, type Message, type Run, type RunGraphEdit, type RunSummary,
} from "../shared/flow";

export function append(run: Run, actor: Message["actor"], by: string, text: string, node: string | null = null, originSeq?: number) {
  const visit = node ? run.states[node]?.visit : undefined;
  run.messages.push({ seq: run.messages.length + 1, at: new Date().toISOString(), actor, by, text, node, ...(visit && {visit}), ...(originSeq !== undefined && {originSeq}) });
}

export function flowIndex(db: Database, project?: string, version:1|2=2) {
  // Older host bundles validate the shared list before they can render any entry.
  const legacyProject=version===1 ? "flow" : undefined;
  const legacyWorkspace=version===1 ? "" : undefined;
  const drawings = db.drawings.filter(d => project === undefined || d.project === project)
    .map(d=>d.project===undefined && legacyProject ? {...d,project:legacyProject} : d);
  const runs = db.runs.filter(r => project === undefined || r.graph.project === project).slice().reverse().map((r): RunSummary => ({
    id:r.id, flow:r.graph.id, name:r.graph.name, project:r.graph.project??legacyProject, workspaceId:r.workspaceId??legacyWorkspace, status:r.status, started:r.started,
    completed:r.graph.nodes.filter(n => r.states[n.id]?.phase === "done").length, total:r.graph.nodes.length,
    pendingArchive:r.graph.nodes.filter(n => deliveryReview(r,n.id)?.archive === "manual").length,
    decisions:r.graph.nodes.filter(n => n.kind === "human" && r.states[n.id]?.phase === "blocked" && !isWaitingForJoin(r.states[n.id])).length,
  }));
  return {drawings, runs};
}
function fresh(): Execution {
  return { phase:"pending", visit:0, agentId:null, turns:[], nullTurnOpen:false, launch:"none", delivery:0,
    reason:"", result:"", arrivals:{}, queued:0, from:null, archived:false, commits:[], artifacts:[], receipts:[] };
}
export function makeRun(graph: Drawing, key: string): Run {
  const snapshot = structuredClone(graph);
  snapshot.nodes = snapshot.nodes.map(normalizeNodeGuidance);
  const r: Run = { id:randomUUID(), graph:snapshot, started:new Date().toISOString(), status:"active",
    ended:null, states:Object.fromEntries(graph.nodes.map(n=>[n.id,fresh()])), messages:[], descendants:[], archivePending:[], archiveScanned:false, error:"", launchKey:key };
  append(r,"system","Flow","开始运行「"+graph.name+"」");
  for (const entry of drawingEntries(graph)) enter(r,entry,null);
  return r;
}

function takeJoinedHandoff(run: Run, id: string, required: Set<string>, trigger: string) {
  const state = run.states[id];
  const pending = Object.keys(state.arrivals).filter(source => state.arrivals[source] > 0);
  if (!pending.length) return;
  const returning = pending.find(source => !required.has(source));
  const receipts: Handoff[] = [];
  const sources = new Map(run.graph.nodes.map(node => [node.id, node]));
  for (const source of required) {
    if (state.arrivals[source] > 0) continue;
    // A newly drawn incoming edge must deliver once, including during rework.
    if (!state.visit || (!Object.hasOwn(state.arrivals, source) && state.from !== source)) return;
    if (returning !== undefined) continue;
    // Only one branch may have been sent back. The other completed inputs stay valid;
    // branches which are themselves working on a new visit must finish it first.
    const parent = sources.get(source)!;
    const port = completedOutput(run, parent);
    if (!port || !outputTargets(parent, port).includes(id)) return;
    receipts.push(outgoingHandoff(run, parent));
  }
  if (returning !== undefined && state.handoff) receipts.push({agents:state.handoff.agents, suggestions:[]});
  // Older visits also recorded the actual sending node in from, even without a zero counter.
  if (state.from && required.has(state.from)) state.arrivals[state.from] ??= 0;
  for (const source of pending) {
    if (!required.has(source) && source !== returning) continue;
    state.arrivals[source]--;
    const receipt = state.arriving?.[source]?.shift();
    if (receipt) receipts.push(receipt);
    else {
      // An arrival that was already waiting when an older store was upgraded.
      const previous = sources.get(source);
      const port = previous && completedOutput(run, previous);
      if (previous && port && outputTargets(previous, port).includes(id)) receipts.push(outgoingHandoff(run, previous));
    }
  }
  const from = returning ?? (pending.includes(trigger) ? trigger : pending[0]);
  return {from, handoff:mergeHandoffs(receipts)};
}

export function enter(r: Run, id: string, from: string | null, handoff?: Handoff) {
  const n = r.graph.nodes.find(v=>v.id === id)!;
  const s = r.states[id];
  const waiting = isWaitingForJoin(s);
  if (from && !handoff) handoff = outgoingHandoff(r, r.graph.nodes.find(v=>v.id === from)!);
  if (n.join === "all" && from) {
    const arriving = (s.arriving ??= {});
    queueHandoff(arriving[from] ??= [], s.arrivals[from] || 0, handoff!);
    s.arrivals[from] = (s.arrivals[from] || 0) + 1;
    const admitted = takeJoinedHandoff(r, id, forwardPredecessors(r).get(id)!, from);
    if (admitted === undefined) return;
    from = admitted.from;
    handoff = admitted.handoff;
  }
  if (s.phase === "running" || s.phase==="waiting" || (s.phase === "blocked" && !waiting)) {
    queueHandoff(s.queuedHandoffs ??= [], s.queued, handoff ?? mergeHandoffs([]));
    s.queued++;
    return;
  }
  activate(s,n,from,r.messages.length,handoff);
}

/** Reconcile already-saved waits with the same join rules used for new arrivals. */
export function recoverJoinWaits(run: Run) {
  if (run.status !== "active") return;
  const waiting = run.graph.nodes.filter(node => {
    const state = run.states[node.id];
    return node.join === "all" && (isWaitingForJoin(state) ||
      (state.phase === "done" && Object.values(state.arrivals).some(count => count > 0)));
  });
  if (!waiting.length) return;
  const incoming = forwardPredecessors(run);
  const delivered = deliveredOutputs(run);
  for (const node of waiting) {
    const state = run.states[node.id];
    const trigger = Object.keys(state.arrivals).find(id => state.arrivals[id] > 0);
    if (trigger === undefined) continue;
    const required = incoming.get(node.id)!;
    const first = takeJoinedHandoff(run, node.id, required, trigger);
    if (first) {
      activate(state, node, first.from, run.messages.length,first.handoff);
      for (let more = takeJoinedHandoff(run, node.id, required, trigger); more; more = takeJoinedHandoff(run, node.id, required, trigger)) {
        queueHandoff(state.queuedHandoffs ??= [], state.queued, more.handoff);
        state.queued++;
      }
    } else if (state.visit > 0 && delivered.has(node.id)) {
      state.phase = "done";
      state.reason = "";
    }
  }
}
function activate(s: Execution, n: FlowNode, from: string | null, delivery:number, handoff?: Handoff) {
  delete s.lastExit;
  delete s.retryNote;
  delete s.requiredAction;
  s.delivery=delivery;
  delete s.pendingSubmission;delete s.replyTo;delete s.lastInteractionAt;delete s.remindedAt;
  if (handoff) s.handoff = handoff;
  else delete s.handoff;
  if (n.kind === "agent") nextAgentSession(s);
  if (n.join === "all") s.joinWaiting = false;
  s.visit++; s.from=from; s.result=""; s.reason=""; s.launch="needed";
  s.phase=n.kind === "human" ? "blocked" : "running";
  if (n.kind === "human") { s.launch="none"; s.reason="等你判断"; }
  if (n.kind === "webhook") {
    s.phase="blocked"; s.launch="none";
    if (n.pullRequest) s.reason="等待 GitHub PR 合并";
    else if (n.source) { s.reason="等待 Webhook · "+webhookModeNames[n.event]; s.webhook={key:randomUUID(),since:new Date().toISOString()}; }
    else s.reason="请为此旧节点选择 Webhook 来源";
  }
  if (n.kind === "agent" && !s.agentId) s.agentId=randomUUID();
}
export function finish(r: Run, id: string, visit: number, summary: string, choice?: boolean, suggestion?: string) {
  if (r.status !== "active") throw Error("本次运行已停止派发");
  const n=r.graph.nodes.find(x=>x.id===id);
  const s=r.states[id];
  if (!n || !s || visit!==s.visit || !(s.phase==="running" || s.phase==="blocked")) throw Error("该轮已经交接，请刷新当前节点");
  if (isWaitingForJoin(s)) throw Error("这个节点还在等待前驱交付");
  if ((n.kind==="agent") !== (choice===undefined)) throw Error("节点交付类型不匹配");
  s.phase="done"; s.launch="none"; s.result=summary; s.reason="";
  s.lastExit=n.kind==="agent"?"next":choice?"yes":"no";
  append(r,"system",n.name,(choice===undefined?"已交付":choice?"是":"否")+" · "+summary,id);
  const entry = r.messages[r.messages.length-1];
  if (n.kind === "human" && choice === false && suggestion) r.messages[r.messages.length-1].suggestion = suggestion;
  recordCompletion(r,n,choice);
  const handoff=outgoingHandoff(r,n);
  const dest=outputTargets(n,s.lastExit);
  if (s.queued>0) { s.queued--; activate(s,n,null,r.messages.length,s.queuedHandoffs?.shift() ?? undefined); }
  for (const target of dest) enter(r,target,id,handoff);
  settleRun(r);
  return entry;
}

function settleRun(run: Run) {
  if (Object.values(run.states).some(s => s.phase === "running" || s.phase==="waiting" || (s.phase === "blocked" && !isWaitingForJoin(s)))) return;
  const incomplete = Object.entries(run.states).filter(([, s]) => Object.values(s.arrivals).some(Boolean));
  if (incomplete.length) {
    for (const [id, state] of incomplete) {
      // An incomplete future visit cannot turn an already delivered visit into a failure.
      if (isWaitingForJoin(state) || state.phase === "done") continue;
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

function normalizeIncrement(edit: RunGraphEdit): RunGraphEdit {
  return {...edit, nodes:edit.nodes.map(normalizeNodeGuidance)};
}

export function alreadyAppliedRunIncrement(run: Run, edit: RunGraphEdit): boolean {
  const prior = run.graphEdits?.find(record => record.request === edit.request);
  if (!prior) return false;
  const parsed = runGraphEditSchema.parse(edit);
  // A pre-migration client may retry its original payload, whose stored signature includes the legacy Skill field.
  if (prior.signature !== incrementSignature(parsed) && prior.signature !== incrementSignature(normalizeIncrement(parsed))) {
    throw Error("同一次申请已用于另一批修改，请刷新重试");
  }
  return true;
}

export function applyRunIncrement(run: Run, input: RunGraphEdit): void {
  if (alreadyAppliedRunIncrement(run, input)) return;
  if (run.status !== "active" && run.status !== "ready") throw Error("本次运行已结束，无法修改运行图");
  const edit = normalizeIncrement(runGraphEditSchema.parse(input));
  const updates = edit.updates ?? [];
  if (!edit.nodes.length && !edit.links.length && !edit.moves.length && !updates.length) throw Error("没有可应用的运行图修改");

  const nodes = new Map(run.graph.nodes.map(n => [n.id, n]));
  const updated = new Set<string>();
  const releaseArrivals: string[] = [];
  for (const update of updates) {
    const node = nodes.get(update.node);
    if (!node || !canEditPendingNode(run.states[node.id])) throw Error("节点已经开始或不存在，请刷新运行图");
    if (updated.has(node.id) || !sameNodeSettings(runNodeSettings(node), update.before))
      throw Error("「" + node.name + "」的设置已在别处更新，请刷新运行图");
    const replacement = normalizeNodeGuidance(nodeSchema.parse(replaceRunNodeSettings(node,update.after)));
      validateNodeSettings(replacement, true, {node,cwd:run.cwd});
    if (node.join === "all" && replacement.join !== "all" && Object.values(run.states[node.id].arrivals).some(Boolean))
      releaseArrivals.push(node.id);
    nodes.set(node.id, replacement);
    updated.add(node.id);
  }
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
  if (updated.size) changes.push("修改 " + updated.size + " 个未开始节点");
  if (links.length) changes.push("新增 " + links.length + " 条连线");
  if (positionChanges) changes.push("调整 " + positionChanges + " 个节点的位置");
  if (changes.length) append(run, "system", "Flow", "更新运行图 · " + changes.join("，"));
  if (!roots.length && !handoffs.length && !releaseArrivals.length) return;
  run.status = "active";
  for (const id of releaseArrivals) {
    const state = run.states[id];
    const {arrivals, arriving} = state;
    state.arrivals = {};
    delete state.arriving;
    delete state.joinWaiting;
    state.phase = "pending";
    for (const [source,count] of Object.entries(arrivals)) {
      for (let i=0; i<count; i++) enter(run,id,source,arriving?.[source]?.[i] ?? undefined);
    }
  }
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
  const positioned={...normalizeNodeGuidance(node),...successorPosition(run.graph.nodes,source,at.port,node)};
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

export function recordBlock(run: Run, node: FlowNode, reason: string, requiredAction?: string) {
  const state=run.states[node.id];
  state.phase="blocked";
  state.launch="none";
  state.reason=reason;
  if(requiredAction) state.requiredAction=requiredAction;
  else delete state.requiredAction;
  append(run,"system",node.name,"阻断 · "+reason+(requiredAction?"\n需要你处理："+requiredAction:""),node.id);
}

export function retry(r: Run, n: FlowNode, visit: number, note?: string) {
  const s=r.states[n.id];
  if (r.status!=="active" || s.visit!==visit || s.phase!=="blocked" || n.kind==="human" || n.kind==="webhook" || s.visit===0 || isWaitingForJoin(s)) throw Error("当前节点没有可重试的工作");
  const retryNote=note?.trim();
  if (!retryNote || retryNote.length>4000) throw Error("请填写 1 至 4000 字的重试说明");
  s.visit++; s.phase="running"; s.launch="needed"; s.reason="";
  delete s.requiredAction;
  s.delivery=r.messages.length;delete s.replyTo;delete s.remindedAt;delete s.lastInteractionAt;
  s.retryNote=retryNote;
  append(r,"system","维护者","重试说明 · "+retryNote,n.id);
}
export function validateCurrent(r: Run, id: string, visit: number, agentId: string) {
  const s=r.states[id];
  if (r.status!=="active" || !s || s.agentId!==agentId || s.visit!==visit || s.phase!=="running") throw Error("当前会话没有这一轮的交付权");
}
