import type { PaseoAgentListOptions, PaseoAgentListResult } from "./paseo-types";
import type { PluginAgentSnapshot } from "@getpaseo/plugin";
import { attentionLabels, sessionLabels, type Badge } from "../shared/flow";
import { workspaceConversations } from "../shared/workspace-agents";
import type { RowState } from "./sidebar-status";
import { tr } from "./i18n";

type DeliveryState = Pick<Badge, "phase" | "unviewed" | "pendingArchive" | "waitingFor" | "activity">;

export function showAgentInSidebar(agent: Pick<PluginAgentSnapshot, "background" | "parentAgent" | "parentAgentId" | "labels">) {
  return !agent.background && !agent.parentAgent && !agent.parentAgentId && !agent.labels["paseo.parent-agent-id"]?.trim();
}

const flowRowStates = {
  pending: { status: "pending", state: "未开始" },
  running: { status: "running", state: "运行中" },
  waiting: { status: "needs_input", state: attentionLabels.reply },
  blocked: { status: "failed", state: attentionLabels.blocked },
  done: { status: "done", state: "已完成" },
} as const satisfies Record<Badge["phase"], RowState>;

const sessionRowStatus = { idle: "idle", input: "needs_input", error: "failed" } as const satisfies Record<NonNullable<Badge["activity"]>, RowState["status"]>;
const localized = (row: RowState): RowState => ({ ...row, state: tr(row.state) });
/** A node's Flow state as its sidebar row names it. A node waiting to be archived is done. */
export function sidebarFlowState(badge: DeliveryState): RowState {
  // A node no path reaches again waits to be archived; until its delivery is viewed it still asks for a look.
  if (badge.pendingArchive) return badge.unviewed ? { status: "attention", state: tr("待查看") } : { status: "done", state: tr("待归档") };
  if (badge.waitingFor) return { status: "needs_input", state: tr(attentionLabels[badge.waitingFor]) };
  if (badge.phase === "blocked") return localized(flowRowStates.blocked);
  if (badge.unviewed) return { status: "attention", state: tr("待查看") };
  // A node at work shows what its session does, as Paseo shows the same session.
  if (badge.phase === "running" && badge.activity) return { status: sessionRowStatus[badge.activity], state: tr(sessionLabels[badge.activity]) };
  return localized(flowRowStates[badge.phase]);
}

export type WorkspaceAgent = { id: string; title: string; cwd: string; status: string; flowRun?: string };
export async function listWorkspaceAgents(list: (options: PaseoAgentListOptions) => Promise<PaseoAgentListResult>, workspaceId: string): Promise<WorkspaceAgent[]> {
  const result = new Map<string, WorkspaceAgent>();
  for await (const agent of workspaceConversations(list, workspaceId)) {
    result.set(agent.id, { id:agent.id, title:agent.title || agent.id, cwd:agent.cwd, status:agent.status, flowRun:agent.labels?.["flow.run"] });
  }
  return [...result.values()].sort((a, b) => Number(b.status === "running") - Number(a.status === "running"));
}
