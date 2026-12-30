import { ownsNode, pullRequestInput, relaySource, runsHere, type Badge, type Run, type WorkNode } from "../shared/flow";

/** Number real sessions, not visits. Older runs have no workspace rounds, so use their launch order. */
export function markRelayBadges(run: Run, rows: Badge[]) {
  if (rows.length < 2 || !run.graph.nodes.some(n => n.kind === "agent" && n.relay)) return;
  const nodes = new Map(run.graph.nodes.map(n => [n.id, n]));
  const groups = new Map<string, {badge: Badge; round?: number; start: number; source: string; summary: string}[]>();
  for (const badge of rows) {
    const node = badge.nodeId && nodes.get(badge.nodeId);
    if (!node || node.kind !== "agent") continue;
    const state = run.states[node.id];
    const source = node.relay ? relaySource(run.graph.nodes, node)?.id : node.id;
    // A session counts from the moment it takes over, before Paseo has created it.
    if (!source || !badge.workspace || !existingWorkspace(run, node)) continue;
    const key = JSON.stringify([source, badge.workspace]);
    const group = groups.get(key) ?? [];
    const round = state.rounds?.find(r => r.workspace === badge.workspace && r.visit >= (state.sessionStartVisit ?? 1))?.round;
    const detail = badge.waitingFor === "decision" ? badge.action :
      badge.phase === "done" ? state.result :
      badge.phase === "blocked" ? state.requiredAction || state.reason || badge.action :
      state.pendingSubmission?.summary || state.questions?.[0]?.text || state.reason || node.prompt;
    group.push({badge, round, start: state.delivery, source, summary: detail.trim().split(/\r?\n/, 1)[0].slice(0, 180)});
    groups.set(key, group);
  }
  for (const group of groups.values()) {
    if (group.length < 2) continue;
    // Sessions without a round are either older than the first one, in a run upgraded while in progress, or still starting.
    const first = Math.min(...group.filter(item => item.round).map(item => item.start));
    const order = (item: typeof group[number]) => item.round ?? (item.start < first ? 0 : Infinity);
    group.sort((a, b) => order(a) - order(b) || a.start - b.start);
    group.forEach(({badge, source, summary}, index) => {
      badge.relay = {source, position: index + 1, summary};
    });
  }
}

/**
 * The workspace a node runs in when Flow doesn't create one for it: the one it already has, its relay source's, the one it
 * reuses, or for a task that repairs a PR the one the PR was made in. Launching a node and telling whether a run is done
 * with a workspace both read it here.
 */
export function existingWorkspace(run: Run, node: WorkNode): string | undefined {
  const state = run.states[node.id];
  if (state?.workspaceId) return state.workspaceId;
  if (node.relay) {
    const source = relaySource(run.graph.nodes, node);
    return (source && (run.states[source.id]?.workspaceId ?? (source.reuse ? source.workspaceId : ""))) || undefined;
  }
  // On another host of a run, 沿用 is the existing workspace mode, and 选择工作树 creates one in the chosen project.
  const reused = node.reuse || (!!run.replica && node.remote?.mode === "existing" && !node.worktree);
  if (reused && !run.remoteSource) return node.workspaceId || undefined;
  if (node.worktree) return;
  const gate = run.graph.nodes.find(candidate => candidate.id === state?.from);
  const made = gate?.kind === "webhook" && gate.pullRequest ? pullRequestInput(run.graph.nodes, gate) : undefined;
  return made && ownsNode(run, made.node) ? run.states[made.node].workspaceId : undefined;
}

/** The workspace a relay node runs in. Throws while its source has none. */
export function relayWorkspace(run: Run, node: WorkNode): string {
  const source = relaySource(run.graph.nodes, node);
  if (!source) throw Error("「"+node.name+"」的接力节点已不存在");
  const workspace = existingWorkspace(run, node);
  if (!workspace) throw Error("接力节点「"+source.name+"」还没有工作区。等它开始运行后，重试本节点。");
  return workspace;
}

/** A node no longer needs its workspace once its session is archived, or once the run ends before it starts one. */
function released(run: Run, id: string) {
  const state = run.states[id];
  return state.archived || (!state.agentId && run.status !== "active" && run.status !== "ready");
}

/** Whether a node that relays from this one may still run in its workspace. */
export function relayPending(run: Run, source: string) {
  return run.graph.nodes.some(node => node.kind === "agent" && relaySource(run.graph.nodes, node)?.id === source && !released(run, node.id));
}

/**
 * The workspace Flow created for a node of this run, if this node works in it. The last of the nodes that work there
 * closes it on archive (`release`), so a relay keeps the workspace it continues in.
 */
export function sharedWorkspace(run: Run, nodeId: string) {
  const workspace = run.states[nodeId]?.workspaceId;
  const owner = workspace && run.graph.nodes.find((node): node is WorkNode => node.kind === "agent" && runsHere(run, node) &&
    !!run.states[node.id].ownWorkspace && run.states[node.id].workspaceId === workspace);
  if (!workspace || !owner) return;
  const users = run.graph.nodes.filter(node => node.kind === "agent" && runsHere(run, node) && (node.id === owner.id ||
    relaySource(run.graph.nodes, node)?.id === owner.id || run.states[node.id].workspaceId === workspace));
  return {workspace, owner:owner.id, release:users.every(user => user.id === nodeId || released(run, user.id))};
}
