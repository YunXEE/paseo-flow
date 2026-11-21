import type { PaseoAgent, PaseoAgentListOptions, PaseoAgentListResult } from "@getpaseo/client";

type Target = Pick<PaseoAgent, "id" | "cwd" | "workspaceId" | "archivedAt" | "pendingPermissions">;
// Observe every directory page, but leave Git queries to mounted pill icons.
type ObserveList = (options: PaseoAgentListOptions & { subscribe: {} }) => Promise<PaseoAgentListResult & { subscription: NonNullable<PaseoAgentListResult["subscription"]> }>;
export function observePillTargets(list: ObserveList, upsert: (target: Target) => void, remove: (id: string) => void) {
  const lifetime = new AbortController(), pages = new Map<number, Set<string>>(), cleanups: Array<() => void> = [];
  const register = (agent: Target) => {
    if (lifetime.signal.aborted) return;
    if (agent.workspaceId && !agent.archivedAt) upsert(agent); else remove(agent.id);
  };
  void (async () => {
    let cursor: string | undefined, index = 0; const seen = new Set<string>();
    do {
      const pageIndex = index++;
      const page = await list({ filter: { includeArchived: false, includeInternal: false }, page: { limit: 100, ...(cursor ? { cursor } : {}) }, subscribe: {}, signal: lifetime.signal });
      if (lifetime.signal.aborted) { await page.subscription.release(); return; }
      const unsubscribe = page.subscription.subscribe({
        snapshot({ entries }) {
          const previous = pages.get(pageIndex) ?? new Set<string>(), next = new Set(entries.map(({ agent }) => agent.id));
          pages.set(pageIndex, next);
          for (const { agent } of entries) register(agent);
          for (const id of previous) if (!next.has(id) && ![...pages.values()].some((ids) => ids.has(id))) remove(id);
        },
        update(message) {
          if (message.type !== "agent_update" || lifetime.signal.aborted) return;
          const update = message.payload;
          if (update.kind === "upsert") register(update.agent); else remove(update.agentId);
        },
        error(error) { if (!lifetime.signal.aborted) console.error("Agent pill directory failed", error); },
      });
      cleanups.push(() => { unsubscribe(); void page.subscription.release().catch(() => {}); });
      if (!pages.has(pageIndex)) pages.set(pageIndex, new Set(page.entries.map(({ agent }) => agent.id)));
      for (const { agent } of page.entries) register(agent);
      cursor = page.pageInfo.hasMore ? page.pageInfo.nextCursor ?? undefined : undefined;
      if (page.pageInfo.hasMore && (!cursor || seen.has(cursor))) throw new Error("Agent 药丸列表分页异常。");
      if (cursor) seen.add(cursor);
    } while (cursor && !lifetime.signal.aborted);
  })().catch((error) => { if (!lifetime.signal.aborted) console.error("Agent pill observation failed", error); });
  return () => { lifetime.abort(); for (const cleanup of cleanups) cleanup(); pages.clear(); };
}
