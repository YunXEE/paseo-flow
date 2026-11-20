import type { PaseoApi } from "@getpaseo/client";
import type { AgentSessionConfig } from "@getpaseo/protocol/agent-types";
import type { DaemonClient } from "@getpaseo/client/internal/daemon-client";
import { withHostReadClient } from "./host-read-client";
import { skillsFromCommands } from "../shared/flow-skills";
import { defaultModel } from "./flow-profiles";
import { workspaceConversations } from "../shared/workspace-agents";

type SkillScope = { workspaceId: string; provider?: string; profileId?: string };
type DraftConfig = Pick<AgentSessionConfig, "provider" | "cwd" | "model" | "modeId" | "thinkingOptionId" | "providerOptions">;

export async function listComposerSkills(client: Pick<DaemonClient, "listCommands">, draftConfig: DraftConfig) {
  // The Workspace draft composer sends an empty agentId. No Agent or turn is created.
  const result = await client.listCommands({ agentId: "", draftConfig });
  return skillsFromCommands(result);
}

export async function workspaceSkills(api: PaseoApi, { workspaceId, provider, profileId }: SkillScope) {
  const [workspace, config] = await Promise.all([
    api.workspaces.ref(workspaceId).refresh(),
    profileId ? api.config.get() : undefined,
  ]);
  const cwd = workspace?.workspaceDirectory || workspace?.projectRootPath;
  if (!cwd || workspace?.archivingAt) throw Error("无法读取这个 Workspace 的目录");
  const profile = config?.config.agentProfiles?.find(entry => entry.id === profileId);
  if (profileId && !profile) throw Error("这个 Agent Profile 已移除，请重新选择");
  if (!profile && !provider) {
    const members = workspaceConversations(options => api.agents.list(options), workspaceId,
      {statuses:["running","idle"], includeBackground:false});
    for await (const agent of members) return skillsFromCommands(await api.agents.ref(agent.id).commands());
    return null; // An empty workspace needs a provider before the native composer can list commands.
  }
  const [providerId, ...model] = (provider ?? "").split("/");
  const draftConfig: DraftConfig = profile ? {
    provider: profile.provider, cwd, model: profile.model, modeId: profile.modeId, thinkingOptionId: profile.thinkingOptionId,
    providerOptions: profile.featureValues || profile.options ? { ...profile.featureValues, ...profile.options } : undefined,
  } : { provider: providerId, cwd, model: model.join("/") || undefined };
  // The native composer supplies the effective default when the profile omits a model.
  if (!draftConfig.model) draftConfig.model = await defaultModel(api, draftConfig.provider, cwd).catch(() => undefined);
  return withHostReadClient(null, client => listComposerSkills(client, draftConfig));
}
