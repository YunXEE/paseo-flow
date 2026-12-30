import { useEffect, useLayoutEffect, useMemo, useRef, useSyncExternalStore } from "react";
import { View } from "react-native";
import type { PluginClientContext, PluginWorkspacePanelProps } from "@getpaseo/plugin/client";
import { Label } from "./flow-ui";
import { RunRoom } from "./flow-run";
import { currentTaskRequest, openSidebarConversation, resumeTaskSelection, subscribeTaskSelection, taskPanelRequest, taskSelection, taskTargetSchema, type TaskTarget } from "./flow-task-navigation";
import { closeOldNativeTasks } from "./flow-native-layout";
import { rendersOnPage } from "./web";
import { tr, useLocale } from "./i18n";

export function TaskPanel(p: PluginWorkspacePanelProps<Partial<TaskTarget>> & { client: PluginClientContext }) {
  useLocale();
  const { client, host, workspaceId, tab, theme } = p;
  const marker = useRef<View>(null);
  const live = useSyncExternalStore(subscribeTaskSelection, () => taskSelection(host.id, workspaceId));
  const intent = useSyncExternalStore(subscribeTaskSelection, () => currentTaskRequest(host.id, workspaceId));
  const params = taskTargetSchema.safeParse(p.params).data;
  const {run:routeRun,agent:routeAgent,view:routeView,node,visit}=params??{};
  const request=useMemo(()=>taskPanelRequest(routeRun && routeAgent && routeView
    ? {run:routeRun,agent:routeAgent,view:routeView,node,visit} : undefined,intent),
    [routeRun,routeAgent,routeView,node,visit,intent,p.revision]);
  const saved = taskTargetSchema.safeParse(tab.state).data;
  const target = params ?? live ?? saved;
  useEffect(() => {
    if (p.layout.platform !== "web" || p.layout.compact) return;
    closeOldNativeTasks(client.workspaceLayout(workspaceId));
  }, [client,workspaceId,p.layout.platform,p.layout.compact,request]);
  const run = target?.run, owner = target?.agent, view = target?.view;
  useEffect(() => {
    if (run && owner && view && (run !== saved?.run || owner !== saved.agent || view !== saved.view)) {
      tab.setState({run,agent:owner,view});
    }
  }, [run,owner,view,tab,saved?.run,saved?.agent,saved?.view]);
  useEffect(() => {
    if (owner && rendersOnPage(p.layout.platform, marker.current)) {
      resumeTaskSelection(host.id,workspaceId,owner);
    }
  }, [host.id,workspaceId,owner,p.layout.platform]);
  // 重置会话 archives the session this panel sits beside. The new one opens in its place, with its task beside it.
  function follow(agent:string) {
    const {navigation}=p;
    if (!navigation || !target) return;
    const ref=<Kind extends string>(kind:Kind,id:string)=>({kind,id,hostId:host.id,key:JSON.stringify([host.id,id])});
    const workspace=ref("workspace",workspaceId);
    void openSidebarConversation({
      openAgent:({id,hostId})=>navigation.openAgent({agentId:id,serverId:hostId}),
      openWorkspace:({id,hostId})=>navigation.openWorkspace({workspaceId:id,serverId:hostId}),
    },client,workspace,ref("agent",agent),target.run,target.view,{workspace,agent:null},undefined,p.layout.compact)
      .catch(cause=>console.warn("Flow",cause));
  }
  return <View ref={marker} testID="coco-flow-task" style={{flex:1,minHeight:0,minWidth:0}}>
    {target ? <RunRoom follow={follow} openAgent={p.navigation?.openAgent} key={JSON.stringify([host.id,workspaceId,target.run,target.agent])} c={theme.colors} host={host.id} runId={target.run}
    taskWorkspace={workspaceId} initialAgent={target.agent} initialView={target.view} request={request}
    compact={p.layout.compact}/> :
    <View style={{padding:16}}><Label c={theme.colors} muted>{tr("在侧栏展开工作区，选择一个 Flow 任务。")}</Label></View>}
  </View>;
}
