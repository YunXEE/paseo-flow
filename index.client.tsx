import type { PluginAgentCommandContext, PluginClientContext, PluginGlobalCommandContext, PluginWorkspaceCommandContext, PluginWorkspacePanelProps } from "@getpaseo/plugin/client";
import { AgentChangesPanel, WorkspaceChangesPanel } from "./client/panel";
import { contributeAgentPills } from "./client/pill";
import { WorkbenchScreen } from "./client/flow-workbench";
import { FlowLibrary } from "./client/flow-library";
import { TaskPanel } from "./client/flow-task-panel";
import { taskTargetSchema } from "./client/flow-task-navigation";
import { supportsTaskParams } from "./client/flow-native-layout";
import { taskPanelId, workspaceChangesPanelId } from "./client/flow-task-layout";
import { FlowSidebar } from "./client/flow-sidebar";
import { SidebarSettings } from "./client/sidebar-settings";
import { ProjectSettings } from "./client/project-settings";
import { FlowDataSettings } from "./client/flow-data-settings";
import { contributeHostRpc } from "./client/host-rpc";
import { contributeDeliveryTimeline } from "./client/flow-delivery-timeline";

export default function contribute(client: PluginClientContext) {
  const name="Flow";
  client.addScreen({ id:"flow",title:name,Component:p=><WorkbenchScreen {...p} client={client}/> });
  client.addSidebarView({id:"flow-workspace-status",title:name,Component:p=><FlowSidebar {...p} client={client}/>});
  client.addScreen({id:"sidebar-style",title:"侧栏实时调样",Component:SidebarSettings});
  client.addSettingsScreen({id:"sidebar-style",title:"侧栏样式",icon:"SlidersHorizontal",Component:SidebarSettings});
  client.addSettingsScreen({id:"project-settings",title:"项目设置",icon:"FolderCog",Component:ProjectSettings});
  client.addSettingsScreen({id:"flow-data",title:"Flow 数据",icon:"Database",Component:p=><FlowDataSettings key={p.host.id} {...p}/>});
  client.addWorkspacePanel({id:"workbench",title:name,icon:"Workflow",locations:["workspace","explorer"],Component:p=><FlowLibrary {...p} client={client}/>});
  const taskPanel = {id:taskPanelId,title:"Flow 任务",icon:"Workflow",locations:["explorer"] as const,
    Component:(p:PluginWorkspacePanelProps)=><TaskPanel {...p} client={client}/>};
  if (supportsTaskParams(client)) client.addWorkspacePanel({...taskPanel,params:taskTargetSchema.partial()});
  else client.addWorkspacePanel(taskPanel);
  client.addWorkspacePanel({ id: workspaceChangesPanelId, title: "分类更改", icon: "Files", locations: ["explorer"], Component: WorkspaceChangesPanel });
  client.addAgentPanel({ id: "agent-changes", title: "Agent 更改", icon: "GitCompareArrows", locations: ["explorer"], Component: AgentChangesPanel });
  const flow = {id:"flow", title:"打开 Flow", icon:"Workflow", context:"global"} as const;
  const workspace = {id:"workspace-changes", title:"打开分类更改（Workspace）", icon:"Files", context:"workspace"} as const;
  const agent = {id:"agent-changes", title:"打开分类更改（当前 Agent）", icon:"GitCompareArrows", context:"agent"} as const;
  if (typeof client.addAction==="function" && typeof client.addKeybinding==="function") {
    client.addAction({...flow,run:({openScreen}:PluginGlobalCommandContext)=>openScreen({screenId:"flow"})});
    client.addAction({...workspace,run:({workspaceLayout}:PluginWorkspaceCommandContext)=>{
      workspaceLayout.open({panelId:workspace.id},{placement:{type:"explorer"}});
    }});
    client.addAction({...agent,run:({workspaceLayout,agent:current}:PluginAgentCommandContext)=>{
      workspaceLayout.open({panelId:agent.id,params:{agentId:current.id}},{placement:{type:"explorer"}});
    }});
    for (const [action,combo] of [[flow.id,"Mod+Alt+Shift+F"],[workspace.id,"Mod+Alt+Shift+G"],[agent.id,"Mod+Alt+Shift+A"]]) {
      client.addKeybinding({action,combo});
      client.addCommandCenterItem({id:action,action});
    }
  } else {
    client.addCommandCenterItem({...flow,onSelect:({openScreen}:PluginGlobalCommandContext)=>openScreen({screenId:"flow"})});
    client.addCommandCenterItem({...workspace,onSelect:({openPanel}:PluginWorkspaceCommandContext)=>openPanel(workspace.id,{location:"explorer"})});
    client.addCommandCenterItem({...agent,onSelect:({openPanel}:PluginAgentCommandContext)=>openPanel(agent.id,{location:"explorer"})});
  }
  client.addSlashCommand({ name: "changes", description: "在右侧打开当前 Agent 的分类更改与资产版本", argumentHint: "", context: "agent",
    onSubmit({ openPanel }) { openPanel("agent-changes", { location: "explorer" }); } });
  const pills = contributeAgentPills(client);
  const stopHostRpc = contributeHostRpc(client,pills.attach);
  const stopTimeline = contributeDeliveryTimeline(client);
  return () => { stopTimeline(); stopHostRpc(); pills.dispose(); };
}
