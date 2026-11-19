import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { useAgent, useWorkspace, useRpc, type AgentRef, type WorkspaceRef, type PluginClientContext } from "@getpaseo/plugin/client";
import { changesRpc, requestSchema } from "../shared/changes";

type ChangesTarget = { agentId: string; workspaceId: string; host: { id: string } } | { agent: AgentRef; workspace: WorkspaceRef };

export function useAgentChanges(target: ChangesTarget, enabled = true, owner?: Pick<PluginClientContext, "rpc">) {
  const agentRef = "agent" in target ? target.agent : target.agentId;
  const workspaceRef = "workspace" in target ? target.workspace : target.workspaceId;
  const workspaceId = typeof workspaceRef === "string" ? workspaceRef : workspaceRef.id;
  const hostId = "workspace" in target ? target.workspace.hostId : target.host.id;
  const agent = useAgent(agentRef, ({ title, cwd }) => ({ title, cwd }));
  const workspace = useWorkspace(workspaceRef, ({ name, directory }) => ({ name, directory }));
  const rpc = useRpc(changesRpc);
  const input = useMemo(() => requestSchema.parse({ workspaceId, cwd: agent?.cwd || workspace?.directory || " ", scope: "agent", agentTitle: agent?.title || "", workspaceName: workspace?.name || "", mode: "pending", limit: 1 }), [workspaceId, agent?.cwd, agent?.title, workspace?.directory, workspace?.name]);
  const query = useQuery({ queryKey: ["categorized-changes", hostId, input], queryFn: () => owner ? owner.rpc(changesRpc, input) : rpc(input), enabled: enabled && !!input.cwd.trim() && !!input.agentTitle,
    staleTime: 8_000, refetchInterval: 10_000, refetchOnWindowFocus: false, retry: false });
  return { query, agent, input };
}
