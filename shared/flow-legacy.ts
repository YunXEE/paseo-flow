// Only use on freshly decoded JSON at the import and storage boundaries.
export function migrateRetiredDecisions(graph: unknown): string[] {
  const converted: string[] = [];
  if (!graph || typeof graph !== "object" || !("nodes" in graph) || !Array.isArray(graph.nodes)) return converted;
  for (const node of graph.nodes) {
    if (node?.kind !== "metric") continue;
    node.kind = "human";
    delete node.workspaceId;
    delete node.rule;
    converted.push(node.id);
  }
  return converted;
}
