import type { Board, BoardSystem, WorkspaceDto } from "../../shared/board";

export function buildDefaultBoard(
  workspaces: WorkspaceDto[],
  projectId: string | null = null,
): Board {
  const now = new Date().toISOString();
  const selected = projectId
    ? workspaces.filter((workspace) => workspace.projectId === projectId)
    : workspaces;

  const nameCounts = new Map<string, number>();
  for (const workspace of selected) {
    const name = workspace.title ?? workspace.name;
    nameCounts.set(name, (nameCounts.get(name) ?? 0) + 1);
  }

  const systems: BoardSystem[] = selected.map((workspace, index) => {
    const baseName = workspace.title ?? workspace.name;
    const duplicate = (nameCounts.get(baseName) ?? 0) > 1;
    const name = duplicate ? `${baseName} · ${workspace.name}` : baseName;
    return {
      id: `sys_${workspace.id}`,
      name,
      projectId: workspace.projectId,
      projectName: workspace.projectName,
      workspaceIds: [workspace.id],
      agentIds: [],
      stage: "plan",
      priority: "P2",
      progressDone: 0,
      progressTotal: 0,
      next: "",
      blocker: "",
      notes: "",
      repoPath: workspace.cwd,
      branch: workspace.branch ?? "",
      milestones: [],
      links: [],
      order: index,
      createdAt: now,
      updatedAt: now,
      updatedBy: "system",
    };
  });

  const projectName = selected[0]?.projectName ?? null;
  return {
    version: 1,
    title: projectId && projectName ? projectName : "全部系统",
    projectId,
    systems,
    edges: [],
    updatedAt: now,
  };
}
