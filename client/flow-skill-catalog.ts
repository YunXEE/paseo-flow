import { skipToken, useQuery } from "@tanstack/react-query";
import { useRpc } from "@getpaseo/plugin/client";
import { workspaceSkillsRpc } from "../shared/flow-skills";

type Scope = {
  hostId: string; workspaceId?: string | null; cwd?: string | null; provider?: string | null; profileId?: string | null; enabled: boolean;
};

export function useWorkspaceSkills({ hostId, workspaceId, cwd, provider, profileId, enabled }: Scope) {
  // Both editors render in the owning host's plugin screen; use its authenticated RPC.
  const read = useRpc(workspaceSkillsRpc);
  const available = Boolean(hostId && workspaceId && cwd);
  const query = useQuery({
    queryKey: ["flow-workspace-skills", hostId, workspaceId, cwd, provider, profileId],
    queryFn: workspaceId ? () => read({workspaceId, provider:provider || undefined, profileId:profileId || undefined}) : skipToken,
    enabled: available && enabled,
    staleTime: 30000, retry: false,
  });
  return {
    skills: query.data ?? [],
    needsProfile: query.data === null,
    isLoading: enabled && available && query.isLoading,
    error: query.error?.message ?? null,
    retry: () => { if (available) void query.refetch(); },
  };
}
