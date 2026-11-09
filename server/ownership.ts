import type { PaseoApi, PaseoAgentListResult } from "@getpaseo/client";
import { agentCommitTitles } from "../shared/changes";
import { AsyncCache } from "./cache";

function directoryKey(value: string): string {
  const path = value.replace(/\\/g, "/").replace(/\/+$/, "");
  return /^[a-z]:\//i.test(path) || path.startsWith("//") ? path.toLowerCase() : path;
}

// Only directory metadata is read. Reading timelines can wake idle Agents.
export class WorkspaceOwnership {
  private cache = new AsyncCache<PaseoAgentListResult["entries"]>(8000, 1);

  async titles(paseo: Pick<PaseoApi, "agents">, workspaceId: string, cwd: string, fresh = false): Promise<string[]> {
    if (!workspaceId) return [];
    const entries = await this.cache.get("agents", async () => {
      const result: PaseoAgentListResult["entries"] = [], cursors = new Set<string>();
      let cursor: string | undefined;
      do {
        const page = await paseo.agents.list({ includeBackground: true,
          filter: { includeArchived: true, includeInternal: false }, page: { limit: 200, ...(cursor ? { cursor } : {}) } });
        result.push(...page.entries);
        cursor = page.pageInfo.hasMore ? page.pageInfo.nextCursor ?? undefined : undefined;
        if (page.pageInfo.hasMore && (!cursor || cursors.has(cursor))) throw new Error("Workspace 提交归属的 Agent 列表分页异常，请刷新重试。");
        if (cursor) cursors.add(cursor);
      } while (cursor);
      return result;
    }, fresh);
    const titles = entries.filter(({ agent }) => agent.workspaceId === workspaceId && !agent.internal && directoryKey(agent.cwd) === directoryKey(cwd))
      .flatMap(({ agent }) => agentCommitTitles(agent.title ?? ""))
      .filter((title) => /^【[^】\r\n]+】\s*[a-z]+:/.test(title));
    return [...new Set(titles)].sort();
  }
}
