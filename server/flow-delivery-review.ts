import { drawingEntries, deliveryReview, isWaitingForJoin, joinWaitReason, outputTargets, ownsNode, type DeliveryReview, type Execution, type FlowNode, type Handoff, type OutputPort, type Run, type RunGraphEdit } from "../shared/flow";
import { forwardPredecessors } from "../shared/flow-topology";

export function mergeHandoffs(handoffs: Handoff[]): Handoff {
  const agents: Record<string, number> = {};
  const suggestions = new Set<number>();
  for (const delivery of handoffs) {
    for (const [id, visit] of Object.entries(delivery.agents)) agents[id] = Math.max(agents[id] ?? 0, visit);
    for (const seq of delivery.suggestions) suggestions.add(seq);
  }
  return {agents, suggestions:[...suggestions]};
}

function ancestors(parents: Map<string, Set<string>>, id: string): Set<string> {
  const seen = new Set<string>([id]);
  function visit(child: string) {
    for (const parent of parents.get(child) ?? []) {
      if (seen.has(parent)) continue;
      seen.add(parent);
      visit(parent);
    }
  }
  visit(id);
  seen.delete(id);
  return seen;
}

export function outgoingHandoff(run: Run, node: FlowNode): Handoff {
  const s = run.states[node.id];
  const inherited = s.handoff ?? mergeHandoffs([]);
  if (node.kind === "agent") return {agents:{...inherited.agents, [node.id]:s.visit}, suggestions:[]};
  const decision = node.kind === "human" && run.messages.findLast(m => m.node === node.id && m.visit === s.visit && m.suggestion);
  return decision ? {agents:inherited.agents, suggestions:[...new Set([...inherited.suggestions, decision.seq])]} : inherited;
}

/** Align new receipts with any untracked arrivals already stored by an older version. */
export function queueHandoff(queue: (Handoff | null)[], outstanding: number, receipt: Handoff) {
  while (queue.length < outstanding) queue.push(null);
  queue.push(receipt);
}

function scheduleArchive(run: Run, id: string, review: DeliveryReview) {
  if (review.archive !== "none") return;
  run.states[id].review = {...review, archive:review.viewed ? "queued" : "manual"};
}

export function recordCompletion(run: Run, node: FlowNode, choice?: boolean) {
  const state = run.states[node.id];
  if (node.kind === "agent") {
    // A previously unseen session held for manual archive stays manual across later visits.
    state.review = {visit:state.visit, viewed:false, archive:state.review?.archive === "manual" ? "manual" : "none"};
  } else if (choice) approveUpstream(run, node, state.handoff?.agents ?? {});
}

/** A passed gate schedules the archive of the sessions it approved. Each host archives the sessions it runs. */
export function approveUpstream(run: Run, gate: FlowNode, agents: Readonly<Record<string, number>>) {
  const upstream = ancestors(forwardPredecessors(run), gate.id);
  for (const [id, visit] of Object.entries(agents)) {
    const review = deliveryReview(run, id);
    if (upstream.has(id) && ownsNode(run, id) && review?.visit === visit) scheduleArchive(run, id, review);
  }
}

type HistoricalLink = RunGraphEdit["links"][number];
const linkKey = (edge: HistoricalLink) => [edge.source, edge.port, edge.target].join("/");

/** Link receipts and their corresponding journal messages were written in the same transaction. */
function historicalLinkAdditions(run: Run) {
  const at = new Map<number, HistoricalLink[]>();
  const unavailable = new Set<string>();
  const edits = (run.graphEdits ?? []).filter(edit => edit.nodes.length || edit.links.length);
  const messages = run.messages.filter(m => m.actor === "system" && m.by === "Flow");
  const updates = messages.filter(m => !m.node && m.text.startsWith("更新运行图 · ") && m.text.includes("新增 "));
  edits.forEach((edit, i) => {
    for (const edge of edit.links) unavailable.add(linkKey(edge));
    const message = updates[i];
    if (updates.length === edits.length && edit.links.length && message.text.includes("新增 "+edit.links.length+" 条连线")) at.set(message.seq, edit.links);
  });
  const extensions = run.extensions ?? [];
  const appended = messages.filter(m => m.node && m.text.startsWith("从「") && m.text.includes("」出口追加节点「"));
  extensions.forEach((edit, i) => {
    const edge = {source:edit.source, port:edit.port, target:edit.node};
    unavailable.add(linkKey(edge));
    if (extensions.length === appended.length && appended[i].node === edit.source) at.set(appended[i].seq, [edge]);
  });
  return {at, unavailable};
}

type OldReceipt = {source:string; deliveries:Record<string,number>};
function takeOldReceipts(pending: OldReceipt[], node: FlowNode) {
  const deliveries: Record<string, number> = {};
  const sources = new Set<string>();
  const remaining = pending.filter(receipt => {
    if (sources.has(receipt.source) || (node.join !== "all" && sources.size)) return true;
    sources.add(receipt.source);
    for (const [id,seq] of Object.entries(receipt.deliveries)) deliveries[id] = Math.max(deliveries[id] ?? 0, seq);
    return false;
  });
  return {deliveries, remaining};
}

/** Rebuild old visit handoffs from actual deliveries, never from a newer visit of the same sender. */
export function restoreDeliveryReviews(run: Run) {
  const legacy = run.graph.nodes.filter(n => n.kind === "agent" && !run.states[n.id].review && deliveryReview(run, n.id));
  // A legacy all-join could be recovered with the correct visit but an empty handoff.
  // The old wait is in the journal even on stores that already have per-visit reviews.
  const repairedJoin = run.messages.some(m => m.actor === "system" && m.text === joinWaitReason && m.node && !run.states[m.node]?.arriving);
  if (!legacy.length && !repairedJoin && !Object.values(run.states).some(s =>
    (s.from && !s.handoff) || (s.queued && !s.queuedHandoffs) || (Object.values(s.arrivals).some(Boolean) && !s.arriving))) return;
  const graph = new Map(run.graph.nodes.map(n => [n.id, n]));
  const parents = forwardPredecessors(run);
  const arrivals = new Map<string, OldReceipt[]>();
  const consumed = new Map<string, Record<string,number>>();
  const visits = new Map<number, number>();
  const latest = new Map<string, {seq:number; visit?:number}>();
  const approved = new Map<string, number>();
  const added = historicalLinkAdditions(run);
  const entered = new Set(drawingEntries(run.graph));
  for (const edit of run.graphEdits ?? []) {
    const targets = new Set(edit.links.map(edge => edge.target));
    for (const id of edit.nodes) if (!targets.has(id)) entered.add(id);
  }
  const finished = new Map<string, {port:OutputPort; deliveries:Record<string,number>}>();
  function offer(target: string, receipt: OldReceipt) {
    const pending = arrivals.get(target) ?? [];
    pending.push(receipt);
    arrivals.set(target, pending);
    entered.add(target);
    finished.delete(target);
  }
  for (const message of run.messages) {
    const links = added.at.get(message.seq) ?? [];
    const backfill = links.filter(edge => !entered.has(edge.target) && finished.get(edge.source)?.port === edge.port);
    for (const edge of links) added.unavailable.delete(linkKey(edge));
    for (const edge of backfill) {
      const source = finished.get(edge.source);
      if (source) offer(edge.target, {source:edge.source, deliveries:source.deliveries});
    }
    if (message.actor !== "system" || !message.node) continue;
    const node = graph.get(message.node);
    if (!node) continue;
    const port = node.kind === "agent" ? (message.text.startsWith("已交付 · ") ? "next" : undefined)
      : message.text.startsWith("是 · ") ? "yes" : message.text.startsWith("否 · ") ? "no" : undefined;
    if (!port) continue;
    const {deliveries,remaining} = takeOldReceipts(arrivals.get(node.id) ?? [], node);
    arrivals.set(node.id, remaining);
    consumed.set(node.id, {...deliveries});
    entered.add(node.id);
    if (port === "next") {
      deliveries[node.id] = message.seq;
      latest.set(node.id, {seq:message.seq, visit:message.visit});
      if (message.visit) visits.set(message.seq,message.visit);
    } else if (port === "yes") {
      const upstream = ancestors(parents, node.id);
      for (const [id,seq] of Object.entries(deliveries)) if (upstream.has(id)) approved.set(id, Math.max(approved.get(id) ?? 0, seq));
    }
    if (!remaining.length) finished.set(node.id, {port,deliveries});
    for (const target of outputTargets(node, port)) if (!added.unavailable.has(linkKey({source:node.id,port,target})))
      offer(target, {source:node.id, deliveries});
  }
  const handoff = (seqs: Record<string,number>): Handoff => {
    const agents: Record<string,number> = {};
    for (const [id,seq] of Object.entries(seqs)) {
      const explicit = visits.get(seq);
      if (explicit) agents[id] = explicit;
      else if (latest.get(id)?.seq === seq && run.states[id].phase === "done") agents[id] = run.states[id].visit;
    }
    return {agents,suggestions:[]};
  };
  for (const node of run.graph.nodes) {
    const state = run.states[node.id];
    let remaining = arrivals.get(node.id) ?? [];
    const next = () => {
      const receipt = takeOldReceipts(remaining, node);
      remaining = receipt.remaining;
      return handoff(receipt.deliveries);
    };
    if (state.visit) {
      const current = state.phase === "done" || isWaitingForJoin(state) ? handoff(consumed.get(node.id) ?? {}) : next();
      if (!state.handoff) state.handoff = current;
      else if (repairedJoin) {
        const upstream = ancestors(parents, node.id);
        for (const [id, visit] of Object.entries(current.agents)) {
          if (upstream.has(id)) state.handoff.agents[id] ??= visit;
        }
      }
    }
    if (state.queued && !state.queuedHandoffs) state.queuedHandoffs = Array.from({length:state.queued},next);
    if (!state.arriving) {
      for (const [source,count] of Object.entries(state.arrivals)) if (count > 0) {
        const pending = remaining.filter(r => r.source === source);
        (state.arriving ??= {})[source] = Array.from({length:count},(_,i) => handoff(pending[i]?.deliveries ?? {}));
      }
    }
  }
  const oldArchiveCompleted = run.status === "closed" && run.messages.some(m =>
    m.actor === "system" && m.node === null && m.text === "本次运行会话已归档");
  if (repairedJoin) for (const [id, seq] of approved) {
    const event = latest.get(id), review = run.states[id].review;
    if (review?.archive === "none" && review.visit === event?.visit && seq === event.seq) {
      // A present-day read does not prove the delivery had been read when this old gate passed.
      run.states[id].review = {...review, archive:"manual"};
    }
  }
  for (const node of legacy) {
    const state = run.states[node.id];
    const {visit} = deliveryReview(run,node.id)!;
    const event = latest.get(node.id);
    const passed = !!event && (event.visit === undefined || event.visit === visit) && event.seq === approved.get(node.id);
    if (oldArchiveCompleted) state.archived = true;
    state.review = {visit, viewed:false,
      archive:state.archived ? "archived" : passed || run.status === "closed" || visit !== state.visit ? "manual" : "none"};
  }
}

export function scheduleClosedDeliveries(run: Run) {
  for (const node of run.graph.nodes) {
    if (!ownsNode(run, node.id)) continue;
    const review = deliveryReview(run, node.id);
    if (!review) continue;
    if (review.visit !== run.states[node.id].visit) run.states[node.id].review = review;
    else scheduleArchive(run, node.id, review);
  }
}

export function requireReview(run: Run, node: string, visit: number): DeliveryReview {
  const review = deliveryReview(run, node);
  if (!review || review.visit !== visit) throw Error("该轮不是此节点当前已完成的交付，请刷新节点记录");
  return review;
}

export function recordView(run: Run, node: string, visit: number) {
  const review = requireReview(run, node, visit);
  if (!review.viewed) run.states[node].review = {...review, viewed:true};
}

export function nextAgentSession(state: Execution) {
  if (!state.archived) return;
  state.agentId = null;
  state.sessionStartVisit = state.visit + 1;
  state.archived = false;
  state.nullTurnOpen = false;
  delete state.review;
}
