import { useRpc, type PluginClientContext } from "@getpaseo/plugin/client";
import { skipToken, useQuery } from "@tanstack/react-query";
import { projectModeRpc } from "../shared/project-mode";

export function useProjectMode(host: string, cwd: string, workspaceId: string, enabled = true, owner?: Pick<PluginClientContext, "rpc"> | null) {
  const rpc = useRpc(projectModeRpc);
  return useQuery({
    queryKey: ["coco-project-mode", host, workspaceId, cwd],
    queryFn: owner === null ? skipToken : () => owner ? owner.rpc(projectModeRpc, { cwd, workspaceId }) : rpc({ cwd, workspaceId }),
    enabled: enabled && !!cwd,
    staleTime: 5000,
    refetchInterval: 15000,
    retry: false,
  });
}
