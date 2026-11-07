import type { PluginClientContext } from "@getpaseo/plugin/client";
import { AgentChangesPanel, WorkspaceChangesPanel } from "./client/panel";
import { NativeSidebarStats } from "./client/sidebar";
import { contributeAgentPills } from "./client/pill";

export default function contribute(client: PluginClientContext) {
  client.addSidebarFooterItem({ id: "categorized-native-stats", title: "Workspace 分类统计", Component: NativeSidebarStats });
  client.addWorkspacePanel({ id: "workspace-changes", title: "分类更改", icon: "Files", locations: ["explorer"], Component: WorkspaceChangesPanel });
  client.addAgentPanel({ id: "agent-changes", title: "Agent 更改", icon: "GitCompareArrows", locations: ["explorer"], Component: AgentChangesPanel });
  client.addCommandCenterItem({ id: "workspace-changes", title: "打开分类更改（Workspace）", icon: "Files", context: "workspace",
    onSelect({ openPanel }) { openPanel("workspace-changes", { location: "explorer" }); } });
  client.addCommandCenterItem({ id: "agent-changes", title: "打开分类更改（当前 Agent）", icon: "GitCompareArrows", context: "agent",
    onSelect({ openPanel }) { openPanel("agent-changes", { location: "explorer" }); } });
  client.addSlashCommand({ name: "changes", description: "在右侧打开当前 Agent 的分类更改与资产版本", argumentHint: "", context: "agent",
    onSubmit({ openPanel }) { openPanel("agent-changes", { location: "explorer" }); } });
  return contributeAgentPills(client);
}
