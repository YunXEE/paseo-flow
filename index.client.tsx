import type { PluginClientContext, PluginGlobalCommandContext, PluginSidebarItemProps, PluginWorkspacePanelProps } from "@getpaseo/plugin/client";
import { SidebarRow } from "@getpaseo/plugin/client/ui";
import { WorkbenchScreen } from "./client/flow-workbench";
import { TaskPanel } from "./client/flow-task-panel";
import { taskTargetSchema, type TaskTarget } from "./client/flow-task-navigation";
import { taskPanelId } from "./client/flow-task-layout";
import { FlowSidebar } from "./client/flow-sidebar";
import { SidebarSettings } from "./client/sidebar-settings";
import { ProjectSettings } from "./client/project-settings";
import { FlowDataSettings } from "./client/flow-data-settings";
import { contributeHostRpc } from "./client/host-rpc";
import { observeProjectSettings } from "./client/project-mode";
import { contributeDeliveryTimeline } from "./client/flow-delivery-timeline";
import { RunGraphHeaderClaim, RunGraphPanel, runGraphPanelId, runGraphParams } from "./client/flow-run-graph";
import { attachI18n, label, tr, useLocale } from "./client/i18n";

// The Flow library's row at the top of the sidebar, under Paseo's own entries. The Flow view has its own icon for it.
function LibraryItem({currentScreen, openScreen}: PluginSidebarItemProps) {
  useLocale();
  return <SidebarRow icon="Route" label={tr("Flow 库")} active={currentScreen?.screenId === "flow"} onPress={() => openScreen({screenId:"flow", params:{}})}/>;
}

export default function contribute(client: PluginClientContext) {
  // Remember the app language before any text is resolved.
  attachI18n(client);
  const name="Flow";
  client.addScreen({ id:"flow",title:label("library"),Component:p=><WorkbenchScreen {...p} client={client}/> });
  client.addSidebarHeaderItem({id:"flow-library",title:label("library"),Component:LibraryItem});
  client.addSidebarView({id:"flow-workspace-status",title:name,Component:p=><FlowSidebar {...p} client={client}/>});
  client.addSettingsScreen({id:"sidebar-style",title:label("sidebarStyle"),icon:"SlidersHorizontal",Component:SidebarSettings});
  client.addSettingsScreen({id:"project-settings",title:label("projectSettings"),icon:"FolderCog",Component:ProjectSettings});
  client.addSettingsScreen({id:"flow-data",title:label("flowData"),icon:"Database",Component:p=><FlowDataSettings key={p.host.id} {...p}/>});
  // The Explorer keeps only the Flow task, beside the node's conversation. It opens at least 640 wide; Paseo narrows it
  // in small windows so the conversation keeps 360.
  client.addWorkspacePanel({id:taskPanelId,title:label("task"),icon:"Route",locations:["explorer"],minWidth:640,
    params:taskTargetSchema.partial(),Component:(p:PluginWorkspacePanelProps<Partial<TaskTarget>>)=><TaskPanel {...p} client={client}/>});
  // A node workspace opens its run's graph as a tab in the middle, from the 「运行图」 header button.
  client.addWorkspacePanel({id:runGraphPanelId,title:label("runGraph"),icon:"Route",locations:["workspace"],params:runGraphParams,
    identity:p=>p.run,Component:p=><RunGraphPanel {...p} client={client}/>});
  const stopClaims = client.addComposerPillItem({id:"run-graph-button",title:label("runGraph"),Component:p=><RunGraphHeaderClaim {...p} client={client}/>});
  const flow = {id:"flow", title:label("openLibrary"), icon:"Route", context:"global"} as const;
  client.addAction({...flow,run:({openScreen}:PluginGlobalCommandContext)=>openScreen({screenId:"flow",params:{}})});
  client.addKeybinding({action:flow.id,combo:"Mod+Alt+Shift+F"});
  client.addCommandCenterItem({id:flow.id,action:flow.id});
  // Project mode queries follow the host's settings revision once the host's identity is known.
  let stopSettings: (() => void) | undefined;
  const stopHostRpc = contributeHostRpc(client, host => { stopSettings?.(); stopSettings = observeProjectSettings(client, host, () => {}); });
  const stopTimeline = contributeDeliveryTimeline(client);
  return () => { stopTimeline(); stopHostRpc(); stopSettings?.(); stopClaims(); };
}
