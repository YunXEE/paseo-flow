// The part of Paseo's agent list Flow reads. The client and the server each pass their own `agents.list`, typed by the
// SDK of their runtime, so this shared module needs no runtime's types.
type Listed = { workspaceId?: string | null; archivedAt?: string | null };
type AgentPage<A> = { entries: readonly { agent: A }[]; pageInfo: { hasMore: boolean; nextCursor?: string | null } };
export type AgentListRequest<F> = {
  filter: F & { includeArchived: false; includeInternal: false };
  sort: { key: "updated_at"; direction: "desc" }[];
  page: { limit: number; cursor?: string };
};

/** A workspace's conversations, most recently updated first, without archived or internal agents. */
export async function* workspaceConversations<A extends Listed, F extends object = {}>(
  list: (request: AgentListRequest<F>) => Promise<AgentPage<A>>, workspaceId: string, filter?: F) {
  const cursors = new Set<string>();
  let cursor: string | undefined;
  do {
    const page = await list({ filter: { ...filter, includeArchived: false, includeInternal: false } as AgentListRequest<F>["filter"],
      sort: [{ key: "updated_at", direction: "desc" }], page: { limit: 100, ...(cursor ? { cursor } : {}) } });
    for (const { agent } of page.entries) if (agent.workspaceId === workspaceId && !agent.archivedAt) yield agent;
    cursor = page.pageInfo.hasMore ? page.pageInfo.nextCursor ?? undefined : undefined;
    if (page.pageInfo.hasMore && (!cursor || cursors.has(cursor))) throw Error("Agent 列表分页异常，请刷新重试。");
    if (cursor) cursors.add(cursor);
  } while (cursor);
}
