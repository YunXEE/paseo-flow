import type { PluginClientContext } from "@getpaseo/plugin/client";
import { AgentChangesPanel, WorkspaceChangesPanel } from "./client/panel";
import { NativeSidebarStats } from "./client/sidebar";
import { contributeAgentPills } from "./client/pill";
import { Workbench } from "./client/flow-workbench";
import { FlowSidebar } from "./client/flow-sidebar";
import { SidebarRow } from "@getpaseo/plugin/client/ui";
import { SettingsScreen } from "./board/client/settings";

export default function contribute(client: PluginClientContext) {
  client.addScreen({ id:"flow",title:"Flow 工作台",Component:p=><Workbench {...p} client={client}/> });
  client.addSidebarHeaderItem({id:"flow",title:"Flow 工作台",Component:({openScreen,currentScreen})=><SidebarRow icon="Workflow" label="Flow 工作台" active={currentScreen?.screenId==="flow"} onPress={()=>openScreen({screenId:"flow"})}/>});
  client.addSidebarView({id:"flow-workspaces",title:"Flow · Workspace 与 Agent",Component:p=><FlowSidebar {...p} client={client}/>});
  client.addWorkspacePanel({id:"workbench",title:"Flow 工作台",icon:"Workflow",locations:["workspace","explorer"],Component:p=><Workbench {...p} params={{}} client={client}/>});
  client.addSettingsScreen({id:"storage",title:"系统画板存储",icon:"Settings",Component:SettingsScreen});
  client.addCommandCenterItem({id:"flow",title:"打开 Flow 工作台",icon:"Workflow",context:"global",onSelect:({openScreen})=>openScreen({screenId:"flow"})});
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
