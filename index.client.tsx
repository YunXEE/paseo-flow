import type { PluginClientContext } from "@getpaseo/plugin/client";
import { AgentChangesPanel, WorkspaceChangesPanel } from "./client/panel";
import { contributeAgentPills } from "./client/pill";
import { Workbench, WorkbenchScreen } from "./client/flow-workbench";
import { TaskPanel } from "./client/flow-task-panel";
import { agentTaskPanelId } from "./client/flow-task-layout";
import { FlowSidebar } from "./client/flow-sidebar";
import { SidebarSettings } from "./client/sidebar-settings";
import { contributeHostRpc } from "./client/host-rpc";

export default function contribute(client: PluginClientContext) {
  const name="CoCo工作台";
  client.addScreen({ id:"flow",title:name,Component:p=><WorkbenchScreen {...p} client={client}/> });
  client.addSidebarView({id:"flow-workspace-status",title:name,Component:p=><FlowSidebar {...p} client={client}/>});
  client.addScreen({id:"sidebar-style",title:"侧栏实时调样",Component:SidebarSettings});
  client.addSettingsScreen({id:"sidebar-style",title:"侧栏样式",icon:"SlidersHorizontal",Component:SidebarSettings});
  client.addFilePanel({ id:"sidebar-preview", title:"侧栏实时调样", icon:"SlidersHorizontal",
    files:{ extensions:[], filenames:["sidebar-preview.html"] }, Component:SidebarSettings });
  client.addWorkspacePanel({id:"workbench",title:name,icon:"Workflow",locations:["workspace","explorer"],Component:p=><Workbench {...p} client={client} params={{}}/>});
  client.addAgentPanel({id:agentTaskPanelId,title:"Flow 任务",icon:"Workflow",locations:["explorer"],Component:p=><TaskPanel {...p} client={client}/>});
  // Existing workspaces can have a saved workspace-scoped tab from older versions.
  client.addWorkspacePanel({id:"flow-task",title:"Flow 运行记录",icon:"Workflow",locations:["explorer"],Component:p=><TaskPanel {...p} client={client}/>});
  client.addCommandCenterItem({id:"flow",title:"打开 "+name,icon:"Workflow",context:"global",onSelect:({openScreen})=>openScreen({screenId:"flow"})});
  client.addWorkspacePanel({ id: "workspace-changes", title: "分类更改", icon: "Files", locations: ["explorer"], Component: WorkspaceChangesPanel });
  client.addAgentPanel({ id: "agent-changes", title: "Agent 更改", icon: "GitCompareArrows", locations: ["explorer"], Component: AgentChangesPanel });
  client.addCommandCenterItem({ id: "workspace-changes", title: "打开分类更改（Workspace）", icon: "Files", context: "workspace",
    onSelect({ openPanel }) { openPanel("workspace-changes", { location: "explorer" }); } });
  client.addCommandCenterItem({ id: "agent-changes", title: "打开分类更改（当前 Agent）", icon: "GitCompareArrows", context: "agent",
    onSelect({ openPanel }) { openPanel("agent-changes", { location: "explorer" }); } });
  client.addSlashCommand({ name: "changes", description: "在右侧打开当前 Agent 的分类更改与资产版本", argumentHint: "", context: "agent",
    onSubmit({ openPanel }) { openPanel("agent-changes", { location: "explorer" }); } });
  const stopPills = contributeAgentPills(client);
  const stopHostRpc = contributeHostRpc(client);
  return () => { stopHostRpc(); stopPills(); };
}
