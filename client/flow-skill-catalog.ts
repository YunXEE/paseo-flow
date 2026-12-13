import { skipToken, useQuery } from "@tanstack/react-query";
import { useRpc } from "@getpaseo/plugin/client";
import { workspaceSkillsRpc } from "../shared/flow-skills";
import { hostRpcSources } from "./host-rpc";
import { trText } from "./i18n";

type Scope = {
  hostId: string; workspaceId?: string | null; cwd?: string | null; provider?: string | null; profileId?: string | null; enabled: boolean; remote?:boolean;
};

export function useWorkspaceSkills({ hostId, workspaceId, cwd, provider, profileId, enabled, remote }: Scope) {
  const read = useRpc(workspaceSkillsRpc);
  const target=remote?hostRpcSources.get(hostId):undefined;
  const available = Boolean(hostId && workspaceId && cwd && (!remote || target));
  const query = useQuery({
    queryKey: ["flow-workspace-skills", hostId, workspaceId, cwd, provider, profileId],
    queryFn: workspaceId && (!remote || target) ? () => {
      const input={workspaceId,provider:provider||undefined,profileId:profileId||undefined};
      return target?target(workspaceSkillsRpc,input):read(input);
    } : skipToken,
    enabled: available && enabled,
    staleTime: 30000, retry: false,
  });
  return {
    skills: query.data ?? [],
    // Skills come from a conversation in the workspace; null means it has none to ask yet.
    noConversation: query.data === null,
    isLoading: enabled && available && query.isLoading,
    error: trText(query.error?.message) ?? null,
    retry: () => { if (available) void query.refetch(); },
  };
}
