import { relaySource, runsHere, type Run, type WorkNode } from "../shared/flow";

/** The workspace a relay node runs in: the one its source node got, or the workspace the source reuses. */
export function relayWorkspace(run: Run, node: WorkNode): string {
  const source = relaySource(run.graph.nodes, node);
  if (!source) throw Error("「"+node.name+"」的接力节点已不存在");
  const workspace = run.states[source.id]?.workspaceId ?? (source.reuse ? source.workspaceId : "");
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
