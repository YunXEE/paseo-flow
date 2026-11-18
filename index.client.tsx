import type { PluginClientContext } from "@getpaseo/plugin/client";
import { AgentChangesPanel, WorkspaceChangesPanel } from "./client/panel";
import { contributeAgentPills } from "./client/pill";
import { Workbench } from "./client/flow-workbench";
import { FlowSidebar } from "./client/flow-sidebar";
import { SidebarSettings } from "./client/sidebar-settings";
import { SidebarPreviewPanel } from "./client/sidebar-preview-panel";

export default function contribute(client: PluginClientContext) {
  const name="CoCo工作台";
  client.addScreen({ id:"flow",title:name,Component:p=><Workbench {...p} client={client}/> });
  client.addSidebarView({id:"flow-workspace-status",title:name,Component:p=><FlowSidebar {...p} client={client}/>});
  client.addSettingsScreen({id:"sidebar-style",title:"侧栏样式",icon:"SlidersHorizontal",Component:SidebarSettings});
  client.addFilePanel({ id:"sidebar-preview", title:"侧栏调样", icon:"SlidersHorizontal",
    files:{ extensions:[], filenames:["sidebar-preview.html"] }, Component:SidebarPreviewPanel });
  client.addWorkspacePanel({id:"workbench",title:name,icon:"Workflow",locations:["workspace","explorer"],Component:p=><Workbench {...p} client={client} params={{}}/>});
  client.addCommandCenterItem({id:"flow",title:"打开 "+name,icon:"Workflow",context:"global",onSelect:({openScreen})=>openScreen({screenId:"flow"})});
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
