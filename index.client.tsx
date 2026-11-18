import type { PluginClientContext } from "@getpaseo/plugin/client";
import { AgentChangesPanel, WorkspaceChangesPanel } from "./client/panel";
import { NativeSidebarStats } from "./client/sidebar";
import { NativeWorkspaceAgents } from "./client/native-workspace-agents";
import { contributeAgentPills } from "./client/pill";
import { Workbench } from "./client/flow-workbench";
import { FlowSidebar } from "./client/flow-sidebar";
import { SidebarRow } from "@getpaseo/plugin/client/ui";

export default function contribute(client: PluginClientContext) {
  const name="CoCo工作台";
  client.addScreen({ id:"flow",title:name,Component:p=><Workbench {...p} client={client}/> });
  client.addSidebarHeaderItem({id:"flow",title:name,Component:({openScreen,currentScreen})=><SidebarRow icon="Workflow" label={name} active={currentScreen?.screenId==="flow"} onPress={()=>openScreen({screenId:"flow"})}/>});
  client.addSidebarView({id:"flow-workspaces",title:"Flow · Workspace 与 Agent",Component:p=><FlowSidebar {...p} client={client}/>});
  client.addSidebarView({id:"flow-workspace-status",title:"CoCo工作台 · 按状态展开工作区",Component:p=><FlowSidebar {...p} client={client} byStatus/>});
  client.addWorkspacePanel({id:"workbench",title:name,icon:"Workflow",locations:["workspace","explorer"],Component:p=><Workbench {...p} client={client} params={{}}/>});
  client.addCommandCenterItem({id:"flow",title:"打开 "+name,icon:"Workflow",context:"global",onSelect:({openScreen})=>openScreen({screenId:"flow"})});
  client.addSidebarFooterItem({ id: "categorized-native-stats", title: "工作区会话与分类统计",
    Component: props => <><NativeSidebarStats {...props}/><NativeWorkspaceAgents {...props} client={client}/></> });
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
