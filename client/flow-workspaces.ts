import { useRpc } from "@getpaseo/plugin/client";
import { useQuery } from "@tanstack/react-query";
import { catalogRpc } from "../shared/flow";

export function useFlowWorkspaces(host: string, enabled = true) {
  const catalog = useRpc(catalogRpc);
  return useQuery({
    queryKey: ["flow-workspace-list", host],
    queryFn: () => catalog({}),
    staleTime: 15000,
    enabled,
  });
}
