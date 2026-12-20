import { FlowTheme } from "./client/flow-theme";
import type { PluginClientContext, PluginGlobalCommandContext, PluginSidebarItemProps, PluginWorkspacePanelProps } from "@getpaseo/plugin/client";
import { SidebarRow } from "@getpaseo/plugin/client/ui";
import { WorkbenchScreen } from "./client/flow-workbench";
import { TaskPanel } from "./client/flow-task-panel";
import { Platform } from "react-native";
import { setNavigationPlatform, taskTargetSchema, type TaskTarget } from "./client/flow-task-navigation";
import { taskPanelId } from "./client/flow-native-layout";
import { FlowSidebar } from "./client/flow-sidebar";
import { SidebarSettings } from "./client/sidebar-settings";
import { DeveloperSettings } from "./client/flow-developer";
import { ProjectSettings } from "./client/project-settings";
import { FlowDataSettings } from "./client/flow-data-settings";
import { contributeHostRpc } from "./client/host-rpc";
import { contributeDeliveryTimeline } from "./client/flow-delivery-timeline";
import { RunGraphHeaderClaim, RunGraphPanel, runGraphPanelId, runGraphParams } from "./client/flow-run-graph";
import { LfsPill, changesPanelId } from "./client/lfs-pill";
import { RelayPill } from "./client/relay-pill";
import { ChangesPanel, changesParams } from "./client/flow-changes-panel";
import { attachI18n, label, tr, useLocale } from "./client/i18n";

// The Flow library's row at the top of the sidebar, under Paseo's own entries. The Flow view has its own icon for it.
function LibraryItem({currentScreen, openScreen}: PluginSidebarItemProps) {
  useLocale();
  return <SidebarRow icon="Route" label={tr("Flow 库")} active={currentScreen?.screenId === "flow"} onPress={() => openScreen({screenId:"flow", params:{}})}/>;
}

export default function contribute(client: PluginClientContext) {
  // Remember the app language before any text is resolved.
  attachI18n(client);
  setNavigationPlatform(Platform.OS);
  const name="Flow";
  client.addScreen({ id:"flow",title:label("library"),Component:p=><FlowTheme theme={p.theme}><WorkbenchScreen {...p} client={client}/></FlowTheme> });
  client.addSidebarHeaderItem({id:"flow-library",title:label("library"),Component:LibraryItem});
  client.addSidebarView({id:"flow-workspace-status",title:name,Component:p=><FlowTheme theme={p.theme}><FlowSidebar {...p} client={client}/></FlowTheme>});
  client.addSettingsScreen({id:"sidebar-style",title:label("sidebarStyle"),icon:"SlidersHorizontal",Component:p=><FlowTheme theme={p.theme}><SidebarSettings {...p}/></FlowTheme>});
  client.addSettingsScreen({id:"project-settings",title:label("projectSettings"),icon:"FolderCog",Component:p=><FlowTheme theme={p.theme}><ProjectSettings key={p.host.id} {...p}/></FlowTheme>});
  client.addSettingsScreen({id:"developer",title:label("developer"),icon:"Code",Component:p=><FlowTheme theme={p.theme}><DeveloperSettings key={p.host.id} {...p} client={client}/></FlowTheme>});
  client.addSettingsScreen({id:"flow-data",title:label("flowData"),icon:"Database",Component:p=><FlowTheme theme={p.theme}><FlowDataSettings key={p.host.id} {...p}/></FlowTheme>});
  // Leave both Explorer panels at Paseo's native, user-resizable width.
  client.addWorkspacePanel({id:taskPanelId,title:label("task"),icon:"Route",locations:["explorer"],
    params:taskTargetSchema.partial(),Component:(p:PluginWorkspacePanelProps<Partial<TaskTarget>>)=><FlowTheme theme={p.theme}><TaskPanel {...p} client={client}/></FlowTheme>});
  // A node workspace opens its run's graph as a tab in the middle, from the 「运行图」 header button.
  client.addWorkspacePanel({id:runGraphPanelId,title:label("runGraph"),icon:"Route",locations:["workspace"],params:runGraphParams,
    identity:p=>p.run,Component:p=><FlowTheme theme={p.theme}><RunGraphPanel {...p} client={client}/></FlowTheme>});
  const stopClaims = client.addComposerPillItem({id:"run-graph-button",title:label("runGraph"),Component:p=><FlowTheme theme={p.theme}><RunGraphHeaderClaim {...p} client={client}/></FlowTheme>});
  const stopRelay = client.addComposerPillItem({id:"relay",title:label("relay"),Component:p=><FlowTheme theme={p.theme}><RelayPill {...p}/></FlowTheme>});
  // With 「Git LFS 支持」 on, the LFS files a workspace changed get a pill of their own beside Paseo's diff pill. It opens
  // Flow 更改 in the Explorer, which lists the Git and LFS changes apart.
  client.addWorkspacePanel({id:changesPanelId,title:label("changes"),icon:"GitCompareArrows",locations:["explorer"],params:changesParams,
    Component:p=><FlowTheme theme={p.theme}><ChangesPanel {...p}/></FlowTheme>});
  const stopLfs = client.addComposerPillItem({id:"lfs",title:"LFS",Component:p=><FlowTheme theme={p.theme}><LfsPill {...p} client={client}/></FlowTheme>});
  const flow = {id:"flow", title:label("openLibrary"), icon:"Route", context:"global"} as const;
  client.addAction({...flow,run:({openScreen}:PluginGlobalCommandContext)=>openScreen({screenId:"flow",params:{}})});
  client.addKeybinding({action:flow.id,combo:"Mod+Alt+Shift+F"});
  client.addCommandCenterItem({id:flow.id,action:flow.id});
  const stopHostRpc = contributeHostRpc(client);
  const stopTimeline = contributeDeliveryTimeline(client);
  return () => { stopTimeline(); stopHostRpc(); stopClaims(); stopRelay(); stopLfs(); };
}
