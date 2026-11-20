import type { PaseoAgentListOptions, PaseoAgentListResult } from "@getpaseo/client";

export async function* workspaceConversations(list: (options: PaseoAgentListOptions) => Promise<PaseoAgentListResult>,
  workspaceId: string, filter?: PaseoAgentListOptions["filter"]) {
  const cursors = new Set<string>();
  let cursor: string | undefined;
  do {
    const page = await list({ filter: { ...filter, includeArchived:false, includeInternal:false },
      sort: [{key:"updated_at", direction:"desc"}], page:{limit:100, ...(cursor ? {cursor} : {})} });
    for (const {agent} of page.entries) if (agent.workspaceId === workspaceId && !agent.archivedAt) yield agent;
    cursor = page.pageInfo.hasMore ? page.pageInfo.nextCursor ?? undefined : undefined;
    if (page.pageInfo.hasMore && (!cursor || cursors.has(cursor))) throw Error("Agent 列表分页异常，请刷新重试。");
    if (cursor) cursors.add(cursor);
  } while (cursor);
}
