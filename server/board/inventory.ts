import type { PaseoApi } from "@getpaseo/client";
import type { AgentDto, ProjectDto, WorkspaceDto } from "../../shared/board";

async function listWorkspaces(paseo: PaseoApi) {
  const entries = [];
  let cursor: string | undefined;
  for (;;) {
    const page = await paseo.workspaces.list({
      includeBackground: true,
      page: { limit: 200, cursor },
    });
    entries.push(...page.entries);
    if (!page.pageInfo.hasMore || !page.pageInfo.nextCursor) break;
    cursor = page.pageInfo.nextCursor;
  }
  return entries;
}

async function listAgents(paseo: PaseoApi) {
  const entries = [];
  let cursor: string | undefined;
  for (;;) {
    const page = await paseo.agents.list({
      includeBackground: true,
      filter: { includeArchived: false },
      page: { limit: 200, cursor },
    });
    entries.push(...page.entries);
    if (!page.pageInfo.hasMore || !page.pageInfo.nextCursor) break;
    cursor = page.pageInfo.nextCursor;
  }
  return entries;
}

export interface Inventory {
  workspaces: WorkspaceDto[];
  agents: AgentDto[];
  projects: ProjectDto[];
}

export async function readInventory(paseo: PaseoApi): Promise<Inventory> {
  const [workspacePayloads, agentEntries, projectResult] = await Promise.all([
    listWorkspaces(paseo),
    listAgents(paseo),
    paseo.projects.list(),
  ]);

  const projectNames = new Map<string, string>();
  for (const project of projectResult.projects) {
    projectNames.set(
      project.projectId,
      project.projectCustomName ?? project.projectDisplayName ?? project.projectId,
    );
  }

  const workspaces: WorkspaceDto[] = workspacePayloads
    .filter((workspace) => workspace.internal !== true)
    .map((workspace) => {
      const git = workspace.gitRuntime;
      return {
        id: workspace.id,
        name: workspace.name,
        title: workspace.title ?? null,
        projectId: workspace.projectId,
        projectName:
          projectNames.get(workspace.projectId) ??
          workspace.projectCustomName ??
          workspace.projectDisplayName ??
          workspace.projectId,
        cwd: workspace.workspaceDirectory ?? workspace.projectRootPath,
        kind: workspace.workspaceKind,
        status: workspace.status,
        activityAt: workspace.activityAt ?? null,
        lastUserMessageAt: workspace.lastUserMessageAt ?? null,
        labels: workspace.labels ?? [],
        branch: git?.currentBranch ?? null,
        dirty: git?.isDirty ?? null,
        ahead: git?.aheadBehind?.ahead ?? null,
        behind: git?.aheadBehind?.behind ?? null,
        additions: workspace.diffStat?.additions ?? null,
        deletions: workspace.diffStat?.deletions ?? null,
      };
    })
    .sort((a, b) => a.name.localeCompare(b.name, "zh-CN"));

  const agentDtos: AgentDto[] = agentEntries
    .filter((entry) => entry.agent.internal !== true)
    .map((entry) => {
      const agent = entry.agent;
      return {
        id: agent.id,
        workspaceId: agent.workspaceId ?? null,
        title: agent.title ?? null,
        provider: agent.provider,
        model: agent.model ?? null,
        status: agent.status,
        requiresAttention: agent.requiresAttention ?? false,
        attentionReason: agent.attentionReason ?? null,
        createdAt: agent.createdAt,
        updatedAt: agent.updatedAt,
        lastUserMessageAt: agent.lastUserMessageAt ?? null,
        archivedAt: agent.archivedAt ?? null,
      };
    })
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));

  const projects: ProjectDto[] = projectResult.projects.map((project) => ({
    id: project.projectId,
    name: project.projectCustomName ?? project.projectDisplayName ?? project.projectId,
    rootPath: project.projectRootPath,
    kind: project.projectKind,
  }));

  return {
    workspaces,
    agents: agentDtos,
    projects,
  };
}
