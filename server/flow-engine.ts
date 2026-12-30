import { createHash, randomUUID } from "node:crypto";
import { successorPosition } from "../shared/flow-layout";
import { deliveredOutputs, forwardPredecessors } from "../shared/flow-topology";
import { mergeHandoffs, nextAgentSession, outgoingHandoff, queueHandoff, recordCompletion, settleArchives } from "./flow-delivery-review";
import {
  drawingEntries, progressKey, addOutputTarget, completedOutput, deliveryReview, freeOutputs, isWaitingForJoin, joinWaitReason, maxFlowNodes, normalizeNodeGuidance, outputs, outputTargets, runGraphEditSchema,
  canEditPendingNode, canMoveNode, nodeSchema, replaceRunNodeSettings, runNodeSettings, runOverview, sameNodeSettings, sameRunOverview, validateDrawingTopology, validateNodeSettings, validateRelays, webhookModeNames, withRelayWorkspaces,
  assignOwners, attentionKind, attentionLabels, crossingsInFlight, isHomeCopy, ownsNode, reachableNodes, unreachableNodes,
  type Attachment, type Crossing, type Database, type Drawing, type Execution, type FlowNode, type Handoff, type Message, type MessageRef, type OutputPort,
  type Replica, type Run, type RunGraphEdit, type RunSummary,
} from "../shared/flow";
// The run page counts its progress with these too, so they live with the shared model.
export { crossingsInFlight, reachableNodes };

export function append(run: Run, actor: Message["actor"], by: string, text: string, node: string | null = null, originSeq?: number) {
  const visit = node ? run.states[node]?.visit : undefined;
  run.messages.push({ seq: run.messages.length + 1, at: new Date().toISOString(), actor, by, text, node, ...(visit && {visit}), ...(originSeq !== undefined && {originSeq}) });
}

export function flowIndex(db: Database, project?: string, version:1|2=2, navigator:(run:Run)=>RunSummary["navigator"]=()=>undefined) {
  // Older host bundles validate the shared list before they can render any entry.
  const legacyProject=version===1 ? "flow" : undefined;
  const legacyWorkspace=version===1 ? "" : undefined;
  const drawings = db.drawings.filter(d => project === undefined || d.project === project)
    .map(d=>d.project===undefined && legacyProject ? {...d,project:legacyProject} : d);
  const runs = db.runs.filter(r => project === undefined || r.graph.project === project).slice().reverse().map((r): RunSummary => ({
    id:r.id, flow:r.graph.id, name:r.graph.name, project:r.graph.project??legacyProject, workspaceId:r.workspaceId??legacyWorkspace, status:r.status, started:r.started,
    completed:runProgress(r).done, total:r.graph.nodes.length,
    pendingArchive:r.graph.nodes.filter(n => deliveryReview(r,n.id)?.archive === "manual").length,
    decisions:r.graph.nodes.filter(n => n.kind === "human" && r.states[n.id]?.phase === "blocked" && !isWaitingForJoin(r.states[n.id])).length,
    round:runRound(r), ...runAttention(r), progress:runProgress(r),
    shareable:!r.replica && !r.remoteSource && !r.graph.nodes.some(n=>n.kind==="agent" && n.remote),
    ...(r.replica && {replica:{home:r.replica.home, hosts:r.replica.hosts}}),
    navigator:navigator(r),
  }));
  return {drawings, runs};
}
/**
 * How many nodes stand at each step of the progress bar. A node the run can no longer reach counts as finished. Nodes
 * that have not started fill the rest.
 */
export function runProgress(r: Run) {
  const counts = {done:0, running:0, waiting:0, joining:0, blocked:0};
  const unreachable = unreachableNodes(r);
  for (const n of r.graph.nodes) {
    const key = unreachable.has(n.id) ? "done" : progressKey(r.states[n.id], n.kind);
    if (key !== "pending") counts[key]++;
  }
  return counts;
}
/** A run's round is its delivery count: the most deliveries any one node has made, and at least the first. */
export function runRound(r: Run) {
  return Math.max(1, ...deliveryCounts(r).values());
}
/** How many times each node has delivered, counting each visit once. */
export function deliveryCounts(r: Run) {
  const delivered = new Map<string, Set<number>>();
  for (const m of r.messages) {
    if (m.actor !== "system" || !m.node || !m.visit || !m.text.startsWith("已交付 · ")) continue;
    const visits = delivered.get(m.node) ?? new Set<number>();
    visits.add(m.visit);
    delivered.set(m.node, visits);
  }
  return new Map([...delivered].map(([node, visits]) => [node, visits.size]));
}
/**
 * The nodes that hold a running run for the user: `waiting` ask, wait for a choice or for a delivery to be
 * confirmed, and `blocked` stopped. `urgent` names the state when exactly one node holds the run.
 */
export function runAttention(r: Run) {
  let waiting = 0, blocked = 0, label = "";
  if (r.status === "closed" || r.status === "closing") return {waiting, blocked};
  for (const n of r.graph.nodes) {
    const s = r.states[n.id];
    if (!s) continue;
    const action = attentionKind(s,n.kind);
    if (!action) continue;
    if (action === "blocked") blocked++;
    else waiting++;
    label = attentionLabels[action];
  }
  return {waiting, blocked, ...(waiting + blocked === 1 && {urgent:label})};
}
export function fresh(): Execution {
  return { phase:"pending", visit:0, agentId:null, turns:[], nullTurnOpen:false, launch:"none", delivery:0,
    reason:"", result:"", arrivals:{}, queued:0, from:null, archived:false, commits:[], artifacts:[], receipts:[] };
}
export function makeRun(graph: Drawing, key: string, replica?: Replica): Run {
  const snapshot = structuredClone(graph);
  snapshot.nodes = snapshot.nodes.map(normalizeNodeGuidance);
  const r: Run = { id:randomUUID(), graph:snapshot, started:new Date().toISOString(), status:"active",
    ended:null, states:Object.fromEntries(graph.nodes.map(n=>[n.id,fresh()])), messages:[], descendants:[], archivePending:[], archiveScanned:false, error:"", launchKey:key,
    ...(replica && {replica}) };
  append(r,"system","Flow","开始运行「"+graph.name+"」");
  dispatch(r,null,undefined,0,drawingEntries(graph));
  return r;
}

/** How a message is named on every copy of a run: by the host that wrote it and its number there. */
export function messageRef(run: Run, seq: number): MessageRef {
  const message = run.messages[seq-1];
  return message?.author ?? {host:run.replica?.self ?? "", seq};
}
/** The number this copy gave a message, once it has the message. */
export function localSeq(run: Run, ref: MessageRef): number | undefined {
  if (ref.host === run.replica?.self) return run.messages[ref.seq-1] ? ref.seq : undefined;
  return run.messages.find(m => m.author?.host === ref.host && m.author.seq === ref.seq)?.seq;
}

/** Enters the targets this copy runs, and records a crossing for the targets other hosts run. */
function dispatch(run: Run, source: string | null, port: OutputPort | undefined, visit: number, targets: readonly string[], handoff?: Handoff, choice?: boolean) {
  for (const target of targets) if (ownsNode(run, target)) enter(run, target, source, handoff);
  const elsewhere = targets.filter(target => !ownsNode(run, target));
  if (!run.replica || !elsewhere.length) return;
  run.replica.crossings.push({id:randomUUID(), source, ...(port && {port}), visit, targets:elsewhere,
    ...(handoff && {agents:handoff.agents,direct:handoff.direct, suggestions:handoff.suggestions.map(seq => messageRef(run, seq))}),
    ...(choice !== undefined && {choice}), by:run.replica.self});
}

/** What a crossing hands over, in this copy's message numbers. Undefined until this copy has every message it cites. */
function crossingHandoff(run: Run, crossing: Crossing): {handoff?: Handoff} | undefined {
  const suggestions = (crossing.suggestions ?? []).map(ref => localSeq(run, ref));
  if (suggestions.some(seq => seq === undefined)) return;
  return crossing.source ? {handoff:{agents:crossing.agents ?? {},direct:crossing.direct, suggestions:suggestions as number[]}} : {};
}

/**
 * Enters this copy's targets of a crossing another host recorded. It waits until this copy shows the source's
 * finished visit, knows every target, and has every message the crossing cites.
 */
export function applyCrossing(run: Run, crossing: Crossing): boolean {
  const replica = run.replica!;
  if (replica.applied.includes(crossing.id)) return true;
  if (run.status === "active" || run.status === "ready") {
    if (crossing.source && (run.states[crossing.source]?.visit ?? 0) < crossing.visit) return false;
    if (crossing.targets.some(target => !replica.owners[target] || !run.states[target])) return false;
    const received = crossingHandoff(run, crossing);
    if (!received) return false;
    const mine = crossing.targets.filter(target => replica.owners[target] === replica.self);
    if (mine.length) run.status = "active";
    for (const target of mine) enter(run, target, crossing.source, received.handoff);
  }
  replica.applied.push(crossing.id);
  return true;
}

/** Places the nodes on their hosts. A node that changed hosts begins afresh on every copy. Returns the state each one had. */
export function rehost(run: Run, owners: Record<string,string>): Map<string, Execution> {
  const previous = run.replica!.owners;
  const moved = new Map(Object.keys(owners).filter(id => previous[id] && previous[id] !== owners[id]).map(id => [id, run.states[id]]));
  run.replica!.owners = owners;
  for (const id of moved.keys()) run.states[id] = fresh();
  return moved;
}

/**
 * Enters a node this copy just took over with the crossings it had already settled while another host ran the node: its
 * own, and the ones it applied. The node had not started, so none of them reached it. Later ones arrive as usual.
 */
export function enterMissedCrossings(run: Run, node: string) {
  const replica = run.replica!;
  if (run.status !== "active" && run.status !== "ready") return;
  for (const crossing of replica.crossings) {
    const applied = replica.applied.includes(crossing.id);
    if (!crossing.targets.includes(node) || !applied && crossing.by !== replica.self) continue;
    if (!applied) replica.applied.push(crossing.id);
    run.status = "active";
    enter(run, node, crossing.source, crossingHandoff(run, crossing)?.handoff);
  }
}

/** Sends the deliveries a moved join had collected from this host's nodes on to its new host. That host has the others. */
function forwardArrivals(run: Run, node: string, state: Execution) {
  for (const [source, count] of Object.entries(state.arrivals)) {
    const from = run.graph.nodes.find(candidate => candidate.id === source);
    if (!from || !ownsNode(run, source)) continue;
    const {lastExit, visit} = run.states[source];
    for (let i=0; i<count; i++) dispatch(run, source, lastExit, visit, [node], state.arriving?.[source]?.[i] ?? outgoingHandoff(run, from));
  }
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
    return node.join === "all" && ownsNode(run, node.id) && (isWaitingForJoin(state) ||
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
  delete s.inputReads;delete s.questionId;delete s.questions;delete s.resolvedQuestions;
  delete s.lastExit;
  delete s.retryNote;
  delete s.requiredAction;
  s.delivery=delivery;
  delete s.pendingSubmission;delete s.replyTo;delete s.lastInteractionAt;delete s.reviewClock;delete s.reviews;
  if (handoff) s.handoff = handoff;
  else delete s.handoff;
  if (n.kind === "agent") nextAgentSession(s);
  // A new visit declares its own paths.
  delete s.declaration; delete s.claimNotice;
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
  recordCompletion(r,n);
  const handoff=outgoingHandoff(r,n);
  const exit=s.lastExit;
  const dest=outputTargets(n,exit);
  if (s.queued>0) { s.queued--; activate(s,n,null,r.messages.length,s.queuedHandoffs?.shift() ?? undefined); }
  dispatch(r,id,exit,visit,dest,handoff,n.kind==="agent" ? undefined : choice);
  settleRun(r);
  return entry;
}

/**
 * Marks a quiet run ready, and a join that can no longer complete as waiting. A copy of a replicated run counts the
 * nodes every host runs, and the crossings still on their way. Only the starting host notes that the run is ready.
 */
export function settleRun(run: Run) {
  if (run.status === "active" || run.status === "ready") settleArchives(run, reachableNodes(run));
  if (Object.values(run.states).some(s => s.phase === "running" || s.phase==="waiting" || (s.phase === "blocked" && !isWaitingForJoin(s))) ||
      crossingsInFlight(run)) {
    if (run.replica && run.status === "ready") run.status = "active";
    return;
  }
  const incomplete = Object.entries(run.states).filter(([id, s]) => ownsNode(run, id) && Object.values(s.arrivals).some(Boolean));
  if (incomplete.length) {
    for (const [id, state] of incomplete) {
      // An incomplete future visit cannot turn an already delivered visit into a failure.
      if (isWaitingForJoin(state) || state.phase === "done") continue;
      state.phase = "blocked";
      state.reason = joinWaitReason;
      state.joinWaiting = true;
      append(run, "system", "Flow", joinWaitReason, id);
    }
  } else if (run.status === "active" && !Object.values(run.states).some(s => Object.values(s.arrivals).some(Boolean))) {
    run.status = "ready";
    if (isHomeCopy(run)) append(run, "system", "Flow", "本次路径已完成，等待你手动结束");
  }
}

/**
 * Where each node of the edited graph runs, always on a host of this run. A task that has not started may change hosts, and
 * the gates after it that have not started are placed again with it.
 * A run started on one host takes no tasks on other hosts, except an older run that already sends tasks there.
 */
function placeNodes(run: Run, nodes: readonly FlowNode[]) {
  if (!run.replica) {
    const older = run.graph.nodes.some(node => node.kind === "agent" && node.remote);
    const stranger = !older && nodes.find(node => node.kind === "agent" && node.remote);
    if (stranger) throw Error("「"+stranger.name+"」在其他主机上执行，但本次运行开始时只选了这台主机");
    const picked = nodes.find(node => node.kind === "agent" && node.remote && (node.checkout || node.worktree?.projectId));
    if (picked) throw Error("「"+picked.name+"」：这次运行开始于 Flow 1.6 之前，其他主机上的节点请选择沿用工作区");
    return;
  }
  const {home, hosts} = run.replica;
  const placed = {...run.replica.owners};
  const moving = nodes.filter(node => node.kind === "agent" && placed[node.id] && (node.remote?.hostId ?? home) !== placed[node.id]);
  for (const node of moving) {
    if (!canMoveNode(run, node.id)) throw Error("「"+node.name+"」或它的前驱可能已经开始，不能再更换主机");
    delete placed[node.id];
  }
  for (const work = [...moving]; work.length;) {
    const after = outputs(work.pop()!);
    for (const gate of nodes) {
      if (gate.kind === "agent" || !after.includes(gate.id) || !placed[gate.id] || !canMoveNode(run, gate.id)) continue;
      delete placed[gate.id];
      work.push(gate);
    }
  }
  const owners = assignOwners(nodes, home, placed);
  for (const node of nodes) {
    if (!hosts.includes(owners[node.id])) throw Error("「"+node.name+"」所在的主机不在本次运行的主机里");
  }
  return owners;
}
function adoptOwners(run: Run, owners: Record<string,string> | undefined) {
  if (!run.replica || !owners) return;
  const {crossings, peers} = run.replica;
  const moved = rehost(run, owners);
  run.replica.graphRevision++;
  for (const [id, state] of moved) {
    // The new host has yet to enter the node with these. The run isn't quiet until it reports them again.
    const known = new Set(crossings.filter(crossing => crossing.targets.includes(id)).map(crossing => crossing.id));
    const peer = peers[owners[id]];
    if (peer?.applied) peer.applied = peer.applied.filter(crossing => !known.has(crossing));
    forwardArrivals(run, id, state);
  }
}

/** A join changed to "any" before it started: enter it once per arrival it already collected. */
export function releaseJoin(run: Run, id: string) {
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
  if (!edit.nodes.length && !edit.links.length && !edit.moves.length && !updates.length && !edit.overview) throw Error("没有可应用的运行图修改");
  if (edit.overview && !sameRunOverview(run.graph, edit.overview.before)) throw Error("通用设置已在别处更新，请刷新运行图");

  const nodes = new Map(run.graph.nodes.map(n => [n.id, n]));
  const updated = new Set<string>();
  const releaseArrivals: string[] = [];
  for (const update of updates) {
    const node = nodes.get(update.node);
    if (!node || !canEditPendingNode(run.states[node.id])) throw Error("节点已经开始或不存在，请刷新运行图");
    if (updated.has(node.id) || !sameNodeSettings(runNodeSettings(node), update.before))
      throw Error("「" + node.name + "」的设置已在别处更新，请刷新运行图");
    const replacement = normalizeNodeGuidance(nodeSchema.parse(replaceRunNodeSettings(node,update.after)));
      validateNodeSettings(replacement, true, node);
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
  const graph: Drawing = {...run.graph, nodes:withRelayWorkspaces([...nodes.values()])};
  // Tasks that start after this edit open with the new goal; running ones keep the brief they began with.
  const overview = edit.overview && [runOverview(run.graph), runOverview(edit.overview.after)] as const;
  if (overview) {
    delete graph.goal;
    delete graph.suggestedSubagents;
    Object.assign(graph, overview[1]);
  }
  validateDrawingTopology(graph);
  validateRelays(graph.nodes);
  const owners = placeNodes(run, graph.nodes);
  const incoming = new Set(graph.nodes.flatMap(outputs));
  const roots = edit.nodes.filter(n => !incoming.has(n.id));
  const oldNodes = new Map(run.graph.nodes.map(n => [n.id, n]));
  const handoffs = links.filter(link => {
    const source = oldNodes.get(link.source);
    return source && !run.states[link.target]?.visit && completedOutput(run, source) === link.port;
  });

  // Install all predecessors before delivering even the first arrival of this edit.
  run.graph = graph;
  adoptOwners(run, owners);
  for (const node of edit.nodes) run.states[node.id] = fresh();
  (run.graphEdits ??= []).push({request:edit.request, signature:incrementSignature(edit), nodes:edit.nodes.map(n => n.id), links});
  const changes = [];
  if (edit.nodes.length) changes.push("新增 " + edit.nodes.length + " 个节点");
  if (updated.size) changes.push("修改 " + updated.size + " 个未开始节点");
  if (links.length) changes.push("新增 " + links.length + " 条连线");
  if (positionChanges) changes.push("调整 " + positionChanges + " 个节点的位置");
  if (overview && overview[0].goal !== overview[1].goal) changes.push("更新 Flow 目标");
  if (overview && JSON.stringify(overview[0].suggestedSubagents) !== JSON.stringify(overview[1].suggestedSubagents)) changes.push("更新建议子代理");
  if (changes.length) append(run, "system", "Flow", "更新运行图 · " + changes.join("，"));
  // A new link back to a delivered task makes it reachable again.
  settleArchives(run, reachableNodes(run));
  if (!roots.length && !handoffs.length && !releaseArrivals.length) return;
  run.status = "active";
  // Another host releases the joins it runs when it adopts this graph.
  for (const id of releaseArrivals) if (ownsNode(run, id)) releaseJoin(run, id);
  dispatch(run, null, undefined, 0, roots.map(root => root.id));
  for (const link of handoffs) {
    const source = graph.nodes.find(node => node.id === link.source)!;
    dispatch(run, link.source, link.port, run.states[link.source].visit, [link.target], outgoingHandoff(run, source));
  }
  settleRun(run);
}

export function checkSuccessor(run: Run, at: Attachment, node: FlowNode) {
  if (run.status!=="active" && run.status!=="ready") throw Error("本次运行已结束，无法追加节点");
  const source=run.graph.nodes.find(n=>n.id===at.source);
  if (!source || !freeOutputs(source).includes(at.port)) throw Error("这个出口已经连接或不存在，请选择空出口");
  if (run.graph.nodes.length>=maxFlowNodes) throw Error("本次运行已达到 "+maxFlowNodes+" 个节点");
  if (node.id in run.states || outputs(node).length) throw Error("只能追加一个全新的、尚未连线的节点");
  validateNodeSettings(node,true);
  const nodes=[...run.graph.nodes.map(n=>n.id===source.id?addOutputTarget(n,at.port,node.id):n),node];
  validateRelays(nodes);
  return {source, owners:placeNodes(run,nodes)};
}

export function attachSuccessor(run: Run, at: Attachment, node: FlowNode) {
  const {source,owners}=checkSuccessor(run,at,node);
  const handoff=completedOutput(run,source)===at.port;
  const [settled]=withRelayWorkspaces([node],[...run.graph.nodes,node]);
  const positioned={...normalizeNodeGuidance(settled),...successorPosition(run.graph.nodes,source,at.port,node)};
  if (source.kind==="agent") source.next.push(node.id);
  else if (at.port!=="next") source[at.port]=node.id;
  run.graph.nodes.push(positioned);
  adoptOwners(run,owners);
  run.states[node.id]=fresh();
  (run.extensions??=[]).push({...at,node:node.id});
  const outlet={next:"后继",yes:"是",no:"否"}[at.port];
  append(run,"system","Flow","从「"+source.name+"」的「"+outlet+"」出口追加节点「"+node.name+"」",source.id);
  if (handoff) {
    run.status="active";
    dispatch(run,source.id,at.port,run.states[source.id].visit,[node.id],outgoingHandoff(run,source));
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

/** The blocked task 重试 and 重置会话 start again. Throws once its visit has moved on. */
export function requireBlocked(r: Run, n: FlowNode, visit: number) {
  const s=r.states[n.id];
  if (r.status!=="active" || s.visit!==visit || s.phase!=="blocked" || n.kind!=="agent" || s.visit===0 || isWaitingForJoin(s)) throw Error("当前节点没有可重试的工作");
  return s;
}
/**
 * 重试 goes on in the node's session, or in a new one once that is archived. 重置会话 always takes a new one, after its
 * caller archived the old. The workspace stays either way.
 */
export function retry(r: Run, n: FlowNode, visit: number, note?: string, reset=false) {
  const s=requireBlocked(r,n,visit);
  const retryNote=note?.trim();
  if ((!reset && !retryNote) || (retryNote && retryNote.length>4000)) throw Error("请填写 1 至 4000 字的重试说明");
  if (reset) s.archived=true;
  nextAgentSession(s);
  s.agentId??=randomUUID();
  delete s.inputReads;delete s.questionId;delete s.questions;
  s.visit++; s.phase="running"; s.launch="needed"; s.reason="";
  delete s.requiredAction;delete s.declaration;delete s.claimNotice;
  s.delivery=r.messages.length;delete s.replyTo;delete s.lastInteractionAt;delete s.reviewClock;delete s.reviews;
  if (retryNote) s.retryNote=retryNote; else delete s.retryNote;
  append(r,"system","用户",(reset?"重置会话":"重试说明")+(retryNote?" · "+retryNote:""),n.id);
}
export function validateCurrent(r: Run, id: string, visit: number, agentId: string) {
  const s=r.states[id];
  if (r.status!=="active" || !s || s.agentId!==agentId || s.visit!==visit || s.phase!=="running") throw Error("当前会话没有这一轮的交付权");
}
