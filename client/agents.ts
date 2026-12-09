import type { PaseoAgentListOptions, PaseoAgentListResult } from "@getpaseo/client";
import type { PluginAgentSnapshot } from "@getpaseo/plugin";
import type { Badge } from "../shared/flow";
import { workspaceConversations } from "../shared/workspace-agents";
import type { RowState } from "./sidebar-status";

type AgentState = Pick<PluginAgentSnapshot, "status" | "attentionReason" | "requiresAttention" | "backgroundWork">;
type DeliveryState = Pick<Badge, "phase" | "unviewed" | "pendingArchive">;

export function showAgentInSidebar(agent: Pick<PluginAgentSnapshot, "background" | "parentAgent" | "parentAgentId" | "labels">) {
  return !agent.background && !agent.parentAgent && !agent.parentAgentId && !agent.labels["paseo.parent-agent-id"]?.trim();
}

const flowRowStates = {
  pending: { status: "pending", state: "未开始" },
  running: { status: "running", state: "运行中" },
  waiting: { status: "needs_input", state: "待维护者答复" },
  blocked: { status: "needs_input", state: "阻断" },
  done: { status: "done", state: "已完成" },
} as const satisfies Record<Badge["phase"], RowState>;

const agentRowStates = {
  initializing: { status: "running", state: "正在启动" },
  running: { status: "running", state: "运行中" },
  idle: { status: "idle", state: "空闲" },
  error: { status: "failed", state: "错误" },
  closed: { status: "done", state: "已关闭" },
} as const satisfies Record<AgentState["status"], RowState>;

export function sidebarAgentState(agent: AgentState, waitingForInput = false): RowState {
  if (waitingForInput || agent.attentionReason === "permission") return { status: "needs_input", state: "需要输入" };
  if (agent.status === "error" || agent.attentionReason === "error") return agentRowStates.error;
  if (agent.status === "running" || agent.backgroundWork.count > 0) return agentRowStates.running;
  if (agent.requiresAttention && agent.attentionReason === "finished") return { status: "attention", state: "待查看" };
  return agentRowStates[agent.status];
}

export function sidebarFlowState(badge: DeliveryState): RowState {
  if (badge.pendingArchive) return { status: "done", state: "待归档" };
  if (badge.unviewed) return { status: "attention", state: "待查看" };
  return flowRowStates[badge.phase];
}

export type WorkspaceAgent = { id: string; title: string; cwd: string; status: string; flowRun?: string };
export async function listWorkspaceAgents(list: (options: PaseoAgentListOptions) => Promise<PaseoAgentListResult>, workspaceId: string): Promise<WorkspaceAgent[]> {
  const result = new Map<string, WorkspaceAgent>();
  for await (const agent of workspaceConversations(list, workspaceId)) {
    result.set(agent.id, { id:agent.id, title:agent.title || agent.id, cwd:agent.cwd, status:agent.status, flowRun:agent.labels?.["flow.run"] });
  }
  return [...result.values()].sort((a, b) => Number(b.status === "running") - Number(a.status === "running"));
}
