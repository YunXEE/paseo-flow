import { arrivalsInFlight, drawingEntries, deliveryReview, isWaitingForJoin, joinWaitReason, outputTargets, ownsNode, reachableNodes, type DeliveryReview, type Execution, type FlowNode, type Handoff, type OutputPort, type Run, type RunGraphEdit, type WorkNode } from "../shared/flow";
import { forwardPredecessors } from "../shared/flow-topology";
import { existingWorkspace } from "./flow-relay";

export function mergeHandoffs(handoffs: Handoff[]): Handoff {
  const agents: Record<string, number> = {};
  const direct:Record<string,number>={};
  const suggestions = new Set<number>();
  for (const delivery of handoffs) {
    for(const [id,visit] of Object.entries(delivery.direct??{}))direct[id]=visit;
    for (const [id, visit] of Object.entries(delivery.agents)) agents[id] = Math.max(agents[id] ?? 0, visit);
    for (const seq of delivery.suggestions) suggestions.add(seq);
  }
  return {agents, suggestions:[...suggestions],...(Object.keys(direct).length?{direct}:{})};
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
  if (node.kind === "agent") return {agents:{...inherited.agents, [node.id]:s.visit},direct:{[node.id]:s.visit}, suggestions:[]};
  const decision = node.kind === "human" && run.messages.findLast(m => m.node === node.id && m.visit === s.visit && m.suggestion);
  return decision ? {...inherited, suggestions:[...new Set([...inherited.suggestions, decision.seq])]} : inherited;
}

/** Align new receipts with any untracked arrivals already stored by an older version. */
export function queueHandoff(queue: (Handoff | null)[], outstanding: number, receipt: Handoff) {
  while (queue.length < outstanding) queue.push(null);
  queue.push(receipt);
}

export function recordCompletion(run: Run, node: FlowNode) {
  const state = run.states[node.id];
  if (node.kind === "agent") state.review = {visit:state.visit, viewed:false, archive:"none"};
}

/** The nodes whose deliveries a gate has yet to decide on: those it waits with, and those queued or collected behind them. */
function undecided(gate: Execution): Set<string> {
  const open = gate.phase !== "pending" && gate.phase !== "done" && !isWaitingForJoin(gate);
  const handoffs = [...(open ? [gate.handoff] : []), ...(gate.queuedHandoffs ?? [])];
  return new Set([...(open && gate.from ? [gate.from] : []), ...Object.keys(gate.arrivals).filter(id => gate.arrivals[id] > 0),
    ...handoffs.flatMap(handoff => Object.keys(handoff?.direct ?? {}))]);
}

/**
 * The workspaces the run may still come back to: a node some path still leads to works there, or a gate right after a
 * task that worked there has yet to decide, such as on a PR that isn't merged.
 */
function workspacesInUse(run: Run, reachable: ReadonlySet<string>): Set<string> {
  const waiting = new Map(run.graph.nodes.filter(node => node.kind !== "agent").map(gate => [gate.id, undecided(run.states[gate.id])]));
  for (const {source, target} of arrivalsInFlight(run)) if (source) waiting.get(target)?.add(source);
  const used = new Set<string>();
  for (const node of run.graph.nodes) {
    if (node.kind !== "agent" || !reachable.has(node.id) && !node.next.some(id => waiting.get(id)?.has(node.id))) continue;
    const workspace = existingWorkspace(run, node);
    if (workspace) used.add(workspace);
  }
  return used;
}

/**
 * How the delivered tasks this host runs should read: 待归档 (`manual`) once the run can't come back to them or to the
 * workspace they worked in, otherwise not. This is the only place that decides it. Sessions stay open until the run ends;
 * the user may archive a 待归档 session earlier.
 */
export function archiveChanges(run: Run) {
  const changes: [string, DeliveryReview][] = [];
  const reachable = reachableNodes(run);
  const used = workspacesInUse(run, reachable);
  for (const node of run.graph.nodes) {
    if (node.kind !== "agent" || !ownsNode(run, node.id)) continue;
    const review = deliveryReview(run, node.id);
    if (!review || review.archive === "archived") continue;
    const archive = reachable.has(node.id) || used.has(existingWorkspace(run, node) ?? "") ? "none" : "manual";
    const stored = run.states[node.id].review;
    if (stored?.visit === review.visit && stored.archive === archive) continue;
    changes.push([node.id, {...review, archive}]);
  }
  return changes;
}

export function settleArchives(run: Run) {
  for (const [id, review] of archiveChanges(run)) run.states[id].review = review;
}

/**
 * Whether a later node went on from this delivery in the same workspace. The later node's own delivery is then the one to
 * look at, so a relay asks for one look at its end instead of one per session.
 */
function takenOver(run: Run, node: WorkNode, visit: number): boolean {
  const workspace = existingWorkspace(run, node);
  return !!workspace && run.graph.nodes.some(next => {
    const state = run.states[next.id];
    return next.kind === "agent" && next.id !== node.id && !!state.agentId && state.handoff?.agents[node.id] === visit &&
      existingWorkspace(run, next) === workspace;
  });
}
/** Whether the user has yet to look at this delivery. Its row reads 待查看 until then, and its workspace can't be archived. */
export function awaitsView(run: Run, node: WorkNode, review: DeliveryReview): boolean {
  return !review.viewed && review.archive !== "archived" && !takenOver(run, node, review.visit);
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
  delete state.session;
  delete state.permissions;
  delete state.reviewClock;
}
