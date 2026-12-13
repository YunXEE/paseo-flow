import type { PaseoAgentListOptions, PaseoApi } from "./paseo-types";
import { skillsFromCommands } from "../shared/flow-skills";
import { workspaceConversations } from "../shared/workspace-agents";

type SkillScope = { workspaceId: string; provider?: string; profileId?: string };
const live: NonNullable<PaseoAgentListOptions["filter"]> = { statuses: ["running", "idle"], includeBackground: false };

/**
 * The skills an agent in the workspace actually loaded, asked of its newest running or idle conversation. With a
 * provider or an Agent Profile chosen, only a conversation of that provider answers, since each provider loads its own
 * skills. Paseo doesn't list a draft agent's skills to plugins, so a workspace without such a conversation returns null.
 */
export async function workspaceSkills(api: PaseoApi, { workspaceId, provider, profileId }: SkillScope) {
  const [workspace, config] = await Promise.all([
    api.workspaces.ref(workspaceId).refresh(),
    profileId ? api.config.get() : undefined,
  ]);
  const cwd = workspace?.workspaceDirectory || workspace?.projectRootPath;
  if (!cwd || workspace?.archivingAt) throw Error("无法读取这个 Workspace 的目录");
  const profile = config?.config.agentProfiles?.find(entry => entry.id === profileId);
  if (profileId && !profile) throw Error("这个 Agent Profile 已移除，请重新选择");
  const wanted = (profile?.provider ?? provider ?? "").split("/")[0] || undefined;
  for await (const agent of workspaceConversations(request => api.agents.list(request), workspaceId, live)) {
    if (wanted && agent.provider !== wanted) continue;
    return skillsFromCommands(await api.agents.ref(agent.id).commands());
  }
  return null;
}
