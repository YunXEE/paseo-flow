import { createHash } from "node:crypto";
import { isHomeCopy, ownsNode, type Execution, type FlowDecision, type Handoff, type Message, type Replica, type Run } from "../shared/flow";
import { flowVersion, replicaProtocol, type ReplicaPayload, type ReplicaUpdate, type WireDecision, type WireMessage, type WireState } from "../shared/flow-replica";
import { applyCrossing, enterMissedCrossings, fresh, localSeq, messageRef, reachableNodes, rehost, releaseJoin, settleRun } from "./flow-engine";

const journalBatch = 100;

function mapValues<T, U>(record: Record<string, T>, fn: (value: T) => U): Record<string, U> {
  return Object.fromEntries(Object.entries(record).map(([key, value]) => [key, fn(value)]));
}
function wireHandoff(run: Run, handoff: Handoff) {
  return {agents:handoff.agents,...(handoff.direct&&{direct:handoff.direct}), suggestions:handoff.suggestions.map(seq => messageRef(run, seq))};
}
function localHandoff(run: Run, handoff: NonNullable<WireState["handoff"]>): Handoff {
  return {agents:handoff.agents,...(handoff.direct&&{direct:handoff.direct}), suggestions:handoff.suggestions.flatMap(ref => localSeq(run, ref) ?? [])};
}

/** A node's state as its host sends it. Message numbers become references, and this copy's cursors stay here. */
export function exportState(run: Run, state: Execution): WireState {
  const {delivery: _delivery, closedThrough: _closed, replyTo, handoff, arriving, queuedHandoffs, remoteStartSeq: _start, remoteVisits: _visits, ...rest} = state;
  return {...rest,
    ...(replyTo && {replyTo:messageRef(run, replyTo)}),
    ...(handoff && {handoff:wireHandoff(run, handoff)}),
    ...(arriving && {arriving:mapValues(arriving, list => list.map(item => item && wireHandoff(run, item)))}),
    ...(queuedHandoffs && {queuedHandoffs:queuedHandoffs.map(item => item && wireHandoff(run, item))})};
}
/** The mirror of another host's node. A reference to a message this copy doesn't have yet is left out. */
export function importState(run: Run, wire: WireState): Execution {
  const {replyTo, handoff, arriving, queuedHandoffs, ...rest} = wire;
  const reply = replyTo && localSeq(run, replyTo);
  return {...rest, delivery:0,
    ...(reply && {replyTo:reply}),
    ...(handoff && {handoff:localHandoff(run, handoff)}),
    ...(arriving && {arriving:mapValues(arriving, list => list.map(item => item && localHandoff(run, item)))}),
    ...(queuedHandoffs && {queuedHandoffs:queuedHandoffs.map(item => item && localHandoff(run, item))})};
}

function exportMessage(run: Run, message: Message): WireMessage {
  const {seq, at, by, actor, text, node, visit, suggestion, target, sourceAgentId, sourceAgentServerId, nativeRecipients, replyTo, autoReview} = message;
  return {seq, at, by, actor, text, node,
    ...(visit && {visit}), ...(suggestion !== undefined && {suggestion}), ...(target && {target}), ...(autoReview && {autoReview}),
    ...(sourceAgentId && {sourceAgentId}), ...(sourceAgentServerId && {sourceAgentServerId}), ...(nativeRecipients && {nativeRecipients}),
    ...(replyTo && {replyTo:messageRef(run, replyTo)})};
}
function importMessage(run: Run, from: string, wire: WireMessage) {
  const {seq, replyTo, ...fields} = wire;
  const reply = replyTo && localSeq(run, replyTo);
  const message: Message = {...fields, seq:run.messages.length+1, author:{host:from, seq},
    // A native mention names the session that wrote it on its own host.
    ...(fields.actor === "agent" && !fields.sourceAgentServerId && {sourceAgentServerId:from}),
    ...(reply && {replyTo:reply})};
  run.messages.push(message);
}

function exportDecision(run: Run, decision: FlowDecision): WireDecision {
  const {sourceSeq, ...rest} = decision;
  return {...rest, ...(sourceSeq && {source:messageRef(run, sourceSeq)})};
}
const decisionTime = (decision: Pick<FlowDecision, "at" | "updatedAt">) => decision.updatedAt ?? decision.at;
/** Decisions merge by ID. The later edit wins, and a deletion on any host removes the decision everywhere. */
function mergeDecisions(run: Run, incoming: readonly WireDecision[], deleted: readonly string[]) {
  const replica = run.replica!;
  const gone = new Set([...(replica.deletedDecisions ?? []), ...deleted]);
  const before = JSON.stringify([run.decisions ?? [], replica.deletedDecisions ?? []]);
  const list = (run.decisions ?? []).filter(item => !gone.has(item.id));
  for (const {source, ...rest} of incoming) {
    if (gone.has(rest.id)) continue;
    const sourceSeq = source && localSeq(run, source);
    const decision: FlowDecision = {...rest, ...(sourceSeq && {sourceSeq})};
    const index = list.findIndex(item => item.id === decision.id);
    if (index < 0) list.push(decision);
    else if (decisionTime(decision) > decisionTime(list[index]) || (!list[index].sourceSeq && decision.sourceSeq)) list[index] = decision;
  }
  if (gone.size) replica.deletedDecisions = [...gone];
  if (list.length || run.decisions) run.decisions = list;
  const changed = JSON.stringify([run.decisions ?? [], replica.deletedDecisions ?? []]) !== before;
  if (changed) run.decisionRevision = (run.decisionRevision ?? 0) + 1;
  return changed;
}

function head(run: Run): NonNullable<ReplicaPayload["head"]> {
  const {home, hosts, owners, graphRevision} = run.replica!;
  return {home, hosts, owners, graphRevision, graph:run.graph, graphEdits:run.graphEdits, extensions:run.extensions, started:run.started};
}

const updates = new WeakMap<Run, Map<string, ReplicaUpdate | null>>();
/**
 * What this copy has for a peer: its states, crossings and decisions when they changed since the peer last took
 * them, and its own messages after the ones the peer has. A long journal goes in batches before the rest.
 */
export function replicaUpdate(run: Run, peer: string): ReplicaUpdate | undefined {
  const cached = updates.get(run)?.get(peer);
  if (cached !== undefined) return cached ?? undefined;
  const replica = run.replica!;
  const known = replica.peers[peer];
  const cursor = known?.journal ?? 0;
  const own = run.messages.filter(message => !message.author && message.seq > cursor);
  const journal = own.slice(0, journalBatch).map(message => exportMessage(run, message));
  const more = own.length > journalBatch;
  const body = {
    protocol:replicaProtocol, version:flowVersion, run:run.id, from:replica.self, graphRevision:replica.graphRevision,
    ...(isHomeCopy(run) && {head:head(run)}),
    status:run.status, ended:run.ended,
    states:Object.fromEntries(run.graph.nodes.filter(node => replica.owners[node.id] === replica.self)
      .map(node => [node.id, exportState(run, run.states[node.id])])),
    crossings:replica.crossings.filter(crossing => crossing.by === replica.self), applied:replica.applied,
    decisions:(run.decisions ?? []).map(decision => exportDecision(run, decision)), deletedDecisions:replica.deletedDecisions ?? [],
    ...(isHomeCopy(run) && {...(run.options && {options:run.options}), claims:run.claims ?? []}),
  };
  const hash = createHash("sha256").update(JSON.stringify(body)).digest("hex");
  // The states may cite messages of a later batch. Send them again with the last batch.
  const update = journal.length || hash !== known?.sent ? {run:run.id, peer, payload:{...body, journal},
    hash:more ? known?.sent ?? "" : hash, journal:journal.at(-1)?.seq ?? cursor, more} : null;
  const byPeer = updates.get(run) ?? new Map<string, ReplicaUpdate | null>();
  byPeer.set(peer, update);
  updates.set(run, byPeer);
  return update ?? undefined;
}

/** Records what a peer took. A later pull sends only what changed after it. */
export function acknowledge(run: Run, peer: string, hash: string, journal: number) {
  const known = run.replica!.peers[peer] ??= {journal:0};
  if (known.sent === hash && known.journal >= journal) return false;
  known.sent = hash;
  known.journal = Math.max(known.journal, journal);
  return true;
}

/** The first copy on a host, made from the starting host's graph. Its nodes start empty until their hosts report. */
export function createReplica(payload: ReplicaPayload, self: string): Run {
  const top = payload.head!;
  return {id:payload.run, graph:structuredClone(top.graph), started:top.started, status:"active", ended:null,
    states:Object.fromEntries(top.graph.nodes.map(node => [node.id, fresh()])),
    ...(top.graphEdits && {graphEdits:top.graphEdits}), ...(top.extensions && {extensions:top.extensions}),
    messages:[], descendants:[], archivePending:[], archiveScanned:false, error:"", launchKey:"replica:"+payload.run,
    replica:{home:top.home, hosts:top.hosts, self, owners:top.owners, graphRevision:top.graphRevision, crossings:[], applied:[], peers:{}}};
}

function adoptHead(run: Run, top: NonNullable<ReplicaPayload["head"]>) {
  const replica = run.replica!;
  if (top.graphRevision <= replica.graphRevision) return false;
  const before = new Map(run.graph.nodes.map(node => [node.id, node]));
  run.graph = structuredClone(top.graph);
  if (top.graphEdits) run.graphEdits = top.graphEdits;
  if (top.extensions) run.extensions = top.extensions;
  const moved = rehost(run, top.owners);
  replica.graphRevision = top.graphRevision;
  for (const node of top.graph.nodes) run.states[node.id] ??= fresh();
  for (const node of top.graph.nodes) {
    const state = run.states[node.id];
    if (before.get(node.id)?.join !== "all" || node.join === "all" || !ownsNode(run, node.id) || !Object.values(state.arrivals).some(Boolean)) continue;
    if (run.status !== "active" && run.status !== "ready") continue;
    run.status = "active";
    releaseJoin(run, node.id);
  }
  for (const id of moved.keys()) if (ownsNode(run, id)) enterMissedCrossings(run, id);
  return true;
}

/**
 * Merges what a peer sent into this copy, then enters the crossings this copy can now apply. Returns whether
 * anything changed. A copy that the starting host or any other host ended starts ending too.
 */
export function receiveReplica(run: Run, payload: ReplicaPayload): boolean {
  const replica = run.replica!;
  const from = payload.from;
  let changed = false;
  if (payload.head && from === replica.home) changed = adoptHead(run, payload.head) || changed;
  const imported = new Set(run.messages.flatMap(message => message.author?.host === from ? [message.author.seq] : []));
  for (const wire of payload.journal) {
    if (imported.has(wire.seq)) continue;
    importMessage(run, from, wire);
    changed = true;
  }
  for (const [id, wire] of Object.entries(payload.states)) {
    if (replica.owners[id] !== from || !run.states[id]) continue;
    const current=run.states[id];
    // Accept an equal revision as later journal batches can resolve additional message refs.
    if ((wire.ownerRevision??0)<(current.ownerRevision??0) || wire.visit<current.visit ||
        (wire.requirementsVersion??1)<(current.requirementsVersion??1)) continue;
    const mirror = importState(run, wire);
    if (JSON.stringify(mirror) === JSON.stringify(run.states[id])) continue;
    run.states[id] = mirror;
    changed = true;
  }
  // The home host owns topology. The execution host owns this visit's requirements.
  // Reapply them after every new head as well as after an owner's revision arrives.
  for (const node of run.graph.nodes) {
    if (node.kind!=="agent") continue;
    const state=run.states[node.id], revision=state.revisions?.at(-1);
    if (!revision || revision.version+1!==state.requirementsVersion) continue;
    if (JSON.stringify(node.deliverables)!==JSON.stringify(revision.after)) {
      node.deliverables=structuredClone(revision.after);
      changed=true;
    }
  }
  for (const crossing of payload.crossings) {
    if (crossing.by !== from || replica.crossings.some(known => known.id === crossing.id)) continue;
    replica.crossings.push(crossing);
    changed = true;
  }
  const peer = replica.peers[from] ??= {journal:0};
  if (JSON.stringify(peer.applied ?? []) !== JSON.stringify(payload.applied)) {
    peer.applied = payload.applied;
    changed = true;
  }
  changed = mergeDecisions(run, payload.decisions, payload.deletedDecisions) || changed;
  if (from === replica.home) {
    if (payload.options && JSON.stringify(payload.options) !== JSON.stringify(run.options)) { run.options = payload.options; changed = true; }
    const claims = payload.claims ?? [];
    if (JSON.stringify(claims) !== JSON.stringify(run.claims ?? [])) {
      if (claims.length) run.claims = claims; else delete run.claims;
      changed = true;
    }
  }
  if ((payload.status === "closing" || payload.status === "closed") && (run.status === "active" || run.status === "ready")) {
    run.status = "closing";
    changed = true;
  }
  for (const crossing of replica.crossings) {
    if (crossing.by === replica.self || replica.applied.includes(crossing.id)) continue;
    if (applyCrossing(run, crossing)) changed = true;
  }
  if (run.status === "active" || run.status === "ready") {
    const status = run.status, messages = run.messages.length;
    settleRun(run);
    changed = changed || status !== run.status || messages !== run.messages.length;
  }
  if (changed) peer.syncedAt = new Date().toISOString();
  return changed;
}

/**
 * The hosts this run still needs: the starting host, and the hosts of the nodes that work, wait, collect a join, or
 * can still be reached from them. Any other host may leave the run.
 */
export function requiredHosts(run: Run): string[] {
  const replica = run.replica;
  if (!replica || run.status === "closed") return [];
  if (run.status === "closing") return replica.hosts;
  const live = reachableNodes(run);
  return [...new Set([replica.home, ...[...live].map(id => replica.owners[id])])].filter(host => replica.hosts.includes(host));
}

export function peerHosts(replica: Replica) {
  return replica.hosts.filter(host => host !== replica.self);
}
