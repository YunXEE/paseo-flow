import type { PaseoApi, PaseoAgentListResult } from "@getpaseo/client";
import { agentCommitTitles } from "../shared/changes";
import { AsyncCache } from "./cache";

// Only directory metadata is read. Reading timelines can wake idle Agents.
export class WorkspaceOwnership {
  private cache = new AsyncCache<PaseoAgentListResult["entries"]>(8000, 1);

  private entries(paseo: Pick<PaseoApi, "agents">, fresh: boolean) {
    return this.cache.get("agents", async () => {
      const result: PaseoAgentListResult["entries"] = [], cursors = new Set<string>();
      let cursor: string | undefined;
      do {
        const page = await paseo.agents.list({ includeBackground: true,
          filter: { includeArchived: true, includeInternal: true }, page: { limit: 200, ...(cursor ? { cursor } : {}) } });
        result.push(...page.entries);
        cursor = page.pageInfo.hasMore ? page.pageInfo.nextCursor ?? undefined : undefined;
        if (page.pageInfo.hasMore && (!cursor || cursors.has(cursor))) throw new Error("Workspace 提交归属的 Agent 列表分页异常，请刷新重试。");
        if (cursor) cursors.add(cursor);
      } while (cursor);
      return result;
    }, fresh);
  }

  async titles(paseo: Pick<PaseoApi, "agents">, workspaceId: string, fresh = false): Promise<string[]> {
    if (!workspaceId) return [];
    const entries = await this.entries(paseo, fresh);
    const titles = entries.filter(({ agent }) => agent.workspaceId === workspaceId)
      .flatMap(({ agent }) => agentCommitTitles(agent.title ?? ""));
    return [...new Set(titles)].sort();
  }

  async taskTitles(paseo: Pick<PaseoApi, "agents" | "hosts">, agentId: string, fresh = false): Promise<string[]> {
    const [entries, { self }] = await Promise.all([this.entries(paseo, fresh), paseo.hosts.list()]);
    const byId = new Map(entries.map(({ agent }) => [agent.id, agent]));
    const children = new Map<string, string[]>();
    for (const agent of byId.values()) {
      const parent = agent.labels?.["paseo.parent-agent-id"]?.trim();
      const parentHost = agent.labels?.["paseo.parent-server-id"]?.trim();
      if (!parent || (parentHost && parentHost !== self.serverId)) continue;
      const members = children.get(parent) ?? [];
      members.push(agent.id);
      children.set(parent, members);
    }
    const family = new Set([agentId]);
    const titles = new Set<string>();
    for (const id of family) {
      for (const child of children.get(id) ?? []) family.add(child);
      const agent = byId.get(id);
      if (!agent?.title) continue;
      const original = agent.persistence?.metadata?.title;
      const suffix = typeof original === "string" && original.trim() ? ` + ${original.trim()}` : "";
      const title = agent.title.trim();
      const declared = suffix && title.endsWith(suffix) ? title.slice(0, -suffix.length) : title;
      for (const subject of agentCommitTitles(declared)) titles.add(subject);
    }
    return [...titles].sort();
  }
}
