import type { ChangesRequest } from "../shared/changes";

export function sameDataset(a: ChangesRequest, b: ChangesRequest): boolean {
  return a.workspaceId === b.workspaceId && a.cwd === b.cwd && a.scope === b.scope && a.workspaceName === b.workspaceName && a.agentTitle === b.agentTitle && a.agentId === b.agentId && a.mode === b.mode && a.commit === b.commit && a.includeUnchanged === b.includeUnchanged;
}
export function selectionKey(cwd: string, scope: string, mode: string, workspace: string, agent: string, workspaceId = "", agentId?: string): string {
  return JSON.stringify([cwd, scope, mode, workspace, agent, workspaceId, agentId]);
}
