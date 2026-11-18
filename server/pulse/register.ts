import type { PluginServerContext } from "@getpaseo/plugin/server";
import type { AgentSession } from "../../shared/monitor";
import { monitorRpc } from "../../shared/monitor";
import { WindowsCollector } from "./collector";

export default function contribute(server: PluginServerContext) {
  const collector = new WindowsCollector();
  let agents: AgentSession[] = [], agentAt = 0, agentError: string | null = null;
  let pending: Promise<void> | null = null;
  server.handle(monitorRpc, async (_, { paseo }) => {
    if (!pending && Date.now() - agentAt > 5_000) {
      pending = (async () => {
        try {
          const result: AgentSession[] = [];
          let cursor: string | undefined;
          do {
            const page = await paseo.agents.list({ includeBackground: true,
              filter: { includeArchived: false }, page: { limit: 200, cursor } });
            for (const { agent } of page.entries) {
              if (agent.internal === true || (agent.status !== "running" && agent.status !== "initializing" && !agent.requiresAttention)) continue;
              result.push({ id: agent.id, title: agent.title || agent.id.slice(0, 8), provider: agent.provider,
                status: agent.status, needsAttention: agent.requiresAttention ?? false });
            }
            cursor = page.pageInfo.hasMore ? page.pageInfo.nextCursor ?? undefined : undefined;
          } while (cursor);
          agents = result; agentError = null;
        } catch { agents = []; agentError = "Paseo 会话状态暂时不可用。"; }
        finally { agentAt = Date.now(); pending = null; }
      })();
    }
    const host = await collector.read();
    return { host, agents, agentError: agentAt === 0 ? "正在读取 Paseo 会话状态…" : agentError };
  });
  return () => collector.stop();
}
