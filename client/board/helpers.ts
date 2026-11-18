import type { PluginTheme } from "@getpaseo/plugin";
import type { AgentDto, BoardSystem, Priority, Stage, WorkspaceDto } from "../../shared/board";

export function stageColor(theme: PluginTheme, stage: Stage): string {
  switch (stage) {
    case "plan":
      return theme.colors.foregroundMuted;
    case "explore":
      return theme.colors.accent;
    case "build":
      return theme.colors.statusWarning;
    case "review":
      return theme.colors.accent;
    case "blocked":
      return theme.colors.statusDanger;
    case "done":
      return theme.colors.statusSuccess;
  }
}

export function priorityColor(theme: PluginTheme, priority: Priority): string {
  switch (priority) {
    case "P0":
      return theme.colors.statusDanger;
    case "P1":
      return theme.colors.statusWarning;
    case "P2":
      return theme.colors.accent;
    case "P3":
      return theme.colors.foregroundMuted;
  }
}

export function formatRelative(iso: string | null): string {
  if (!iso) return "无记录";
  const time = new Date(iso).getTime();
  if (!Number.isFinite(time)) return "无记录";
  const elapsed = Date.now() - time;
  if (elapsed < 60_000) return "刚刚";
  if (elapsed < 3_600_000) return `${Math.floor(elapsed / 60_000)} 分钟前`;
  if (elapsed < 86_400_000) return `${Math.floor(elapsed / 3_600_000)} 小时前`;
  return `${Math.floor(elapsed / 86_400_000)} 天前`;
}

export function progressPercent(system: BoardSystem): number {
  if (system.progressTotal <= 0) return 0;
  return Math.round((Math.min(system.progressDone, system.progressTotal) / system.progressTotal) * 100);
}

export function systemAgents(system: BoardSystem, agents: AgentDto[]): AgentDto[] {
  const workspaceIds = new Set(system.workspaceIds);
  return agents.filter(
    (agent) =>
      (agent.workspaceId !== null && workspaceIds.has(agent.workspaceId)) ||
      system.agentIds.includes(agent.id),
  );
}

export function systemWorkspaces(system: BoardSystem, workspaces: WorkspaceDto[]): WorkspaceDto[] {
  const ids = new Set(system.workspaceIds);
  return workspaces.filter((workspace) => ids.has(workspace.id));
}

export function workspaceLabel(workspace: WorkspaceDto): string {
  return workspace.title ?? workspace.name;
}

export function repoName(repoPath: string): string {
  const parts = repoPath.split(/[\\/]/).filter(Boolean);
  return parts[parts.length - 1] ?? repoPath;
}
