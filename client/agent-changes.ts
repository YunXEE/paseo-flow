import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { useAgent, useWorkspace, useRpc, type AgentRef, type WorkspaceRef, type PluginClientContext } from "@getpaseo/plugin/client";
import { changesRpc, requestSchema } from "../shared/changes";
import { useWorkspaceGitRefresh } from "./git-refresh";

type ChangesTarget = { agentId: string; workspaceId: string; host: { id: string } } | { agent: AgentRef; workspace: WorkspaceRef };

export function useAgentChanges(target: ChangesTarget, enabled = true) {
  const agentRef = "agent" in target ? target.agent : target.agentId;
  const workspaceRef = "workspace" in target ? target.workspace : target.workspaceId;
  const workspaceId = typeof workspaceRef === "string" ? workspaceRef : workspaceRef.id;
  const hostId = "workspace" in target ? target.workspace.hostId : target.host.id;
  const agent = useAgent(agentRef, ({ title, cwd }) => ({ title, cwd }));
  const workspace = useWorkspace(workspaceRef, ({ name, directory }) => ({ name, directory }));
  const agentId = typeof agentRef === "string" ? agentRef : agentRef.id;
  const interval=useWorkspaceGitRefresh(hostId,workspaceRef,enabled && (!agent?.cwd || agent.cwd===workspace?.directory));
  const query = useAgentChangeSummary(hostId, workspaceId, agentId, agent?.cwd || workspace?.directory || "", agent?.title || "", workspace?.name || "", enabled,undefined,interval);
  return { query, agent };
}

export function useAgentChangeSummary(hostId: string, workspaceId: string, agentId: string, cwd: string, agentTitle: string,
  workspaceName: string, enabled: boolean, owner?: Pick<PluginClientContext, "rpc">, interval=10000) {
  const rpc = useRpc(changesRpc);
  const input = useMemo(() => requestSchema.parse({ workspaceId, agentId, cwd: cwd || " ", scope: "agent", agentTitle, workspaceName, mode: "pending", summaryOnly: true, limit: 1 }), [workspaceId, agentId, cwd, agentTitle, workspaceName]);
  const active = enabled && !!cwd.trim() && !!agentTitle;
  return useQuery({ queryKey: ["categorized-changes", hostId, input], queryFn: () => owner ? owner.rpc(changesRpc, input) : rpc(input), enabled: active, subscribed: active,
    staleTime: 8_000, refetchInterval: active?interval:false, refetchOnWindowFocus: false, retry: false });
}
