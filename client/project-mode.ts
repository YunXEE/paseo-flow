import { useRpc } from "@getpaseo/plugin/client";
import { useQuery } from "@tanstack/react-query";
import { projectModeRpc } from "../shared/project-mode";

export function useProjectMode(host: string, cwd: string, workspaceId: string, enabled = true) {
  const rpc = useRpc(projectModeRpc);
  return useQuery({
    queryKey: ["coco-project-mode", host, workspaceId, cwd],
    queryFn: () => rpc({ cwd, workspaceId }),
    enabled: enabled && !!cwd,
    staleTime: 5000,
    refetchInterval: 15000,
    retry: false,
  });
}
