import type { PaseoAgentListOptions, PaseoAgentListResult } from "@getpaseo/client";

export type WorkspaceAgent = { id: string; title: string; cwd: string; status: string };
export async function listWorkspaceAgents(list: (options: PaseoAgentListOptions) => Promise<PaseoAgentListResult>, workspaceId: string): Promise<WorkspaceAgent[]> {
  const result = new Map<string, WorkspaceAgent>(), cursors = new Set<string>();
  let cursor: string | undefined;
  do {
    const page = await list({ filter: { includeArchived: false, includeInternal: false },
      sort: [{ key: "updated_at", direction: "desc" }], page: { limit: 100, ...(cursor ? { cursor } : {}) } });
    for (const { agent } of page.entries) if (agent.workspaceId === workspaceId && !agent.archivedAt) {
      result.set(agent.id, { id: agent.id, title: agent.title || agent.id, cwd: agent.cwd, status: agent.status });
    }
    cursor = page.pageInfo.hasMore ? page.pageInfo.nextCursor ?? undefined : undefined;
    if (page.pageInfo.hasMore && (!cursor || cursors.has(cursor))) throw new Error("Agent 列表分页异常，请刷新重试。");
    if (cursor) cursors.add(cursor);
  } while (cursor);
  return [...result.values()].sort((a, b) => Number(b.status === "running") - Number(a.status === "running"));
}
