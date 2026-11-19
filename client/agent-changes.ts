import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { useAgent, useWorkspace, useRpc } from "@getpaseo/plugin/client";
import { changesRpc, requestSchema } from "../shared/changes";

export function useAgentChanges({ agentId, workspaceId }: { agentId: string; workspaceId: string }, enabled = true) {
  const agent = useAgent(agentId, ({ title, cwd }) => ({ title, cwd }));
  const workspace = useWorkspace(workspaceId, ({ name, directory }) => ({ name, directory }));
  const rpc = useRpc(changesRpc);
  const input = useMemo(() => requestSchema.parse({ workspaceId, cwd: agent?.cwd || workspace?.directory || " ", scope: "agent", agentTitle: agent?.title || "", workspaceName: workspace?.name || "", mode: "pending", limit: 1 }), [workspaceId, agent?.cwd, agent?.title, workspace?.directory, workspace?.name]);
  const query = useQuery({ queryKey: ["categorized-changes", input], queryFn: () => rpc(input), enabled: enabled && !!input.cwd.trim() && !!input.agentTitle,
    staleTime: 8_000, refetchInterval: 10_000, refetchOnWindowFocus: false, retry: false });
  return { query, agent, input };
}
