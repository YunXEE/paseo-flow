import { drawingEntries, outputs, type OutputPort, type Run } from "./flow";

type GraphSource = Pick<Run, "graph" | "graphEdits">;

/** Incoming dependencies for a pass through the graph. A return to an earlier step starts another pass. */
export function forwardPredecessors({graph, graphEdits}: GraphSource): Map<string, Set<string>> {
  const outgoing = new Map(graph.nodes.map(node => [node.id, outputs(node)]));
  const targets = new Set([...outgoing.values()].flat());
  const roots = new Set(graph.nodes.filter(node => !targets.has(node.id)).map(node => node.id));
  for (const entry of drawingEntries(graph)) roots.add(entry);
  // A task added as an independent starting point stays an entry after a later edit draws a return to it.
  for (const edit of graphEdits ?? []) {
    const incoming = new Set(edit.links.map(link => link.target));
    for (const id of edit.nodes) if (!incoming.has(id)) roots.add(id);
  }

  function reachable(starts: Iterable<string>, skip?: string) {
    const seen = new Set<string>();
    const work = [...starts];
    while (work.length) {
      const id = work.pop()!;
      if (id === skip || seen.has(id)) continue;
      seen.add(id);
      work.push(...(outgoing.get(id) ?? []));
    }
    return seen;
  }

  const reachableFromRoot = reachable(roots);
  const without = new Map(graph.nodes.map(node => [node.id, reachable(roots, node.id)]));
  const incoming = new Map(graph.nodes.map(node => [node.id, new Set<string>()]));
  for (const node of graph.nodes) {
    for (const target of outgoing.get(node.id)!) {
      // Every path to the source already visited the target (a natural loop).
      if (target === node.id || (reachableFromRoot.has(node.id) && !without.get(target)!.has(node.id))) continue;
      // In a parallel merge the decision can also be reached via a sibling.
      // A negative route to a prior, independently reachable task still requests rework.
      if (node.kind !== "agent" && (node.no === target || node.parallel?.no?.includes(target)) &&
          without.get(node.id)!.has(target) && reachable([target]).has(node.id)) continue;
      incoming.get(target)!.add(node.id);
    }
  }
  return incoming;
}

/** Latest actual handoff per outlet owner, including an earlier delivery when its next visit is in progress. */
export function deliveredOutputs(run: Pick<Run, "graph" | "messages" | "states">): Map<string, OutputPort> {
  const result = new Map<string, OutputPort>();
  for (const message of run.messages) {
    if (message.actor !== "system" || !message.node) continue;
    if (message.text.startsWith("已交付 · ")) result.set(message.node, "next");
    else if (message.text.startsWith("是 · ")) result.set(message.node, "yes");
    else if (message.text.startsWith("否 · ")) result.set(message.node, "no");
  }
  for (const node of run.graph.nodes) {
    const state = run.states[node.id];
    if (state?.lastExit) result.set(node.id, state.lastExit);
    else if (node.kind === "agent" && state?.phase === "done") result.set(node.id, "next");
  }
  return result;
}
