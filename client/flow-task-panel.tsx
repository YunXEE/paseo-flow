import { useEffect, useLayoutEffect, useMemo, useRef, useSyncExternalStore } from "react";
import { View } from "react-native";
import type { PluginClientContext, PluginWorkspacePanelProps } from "@getpaseo/plugin/client";
import { Label } from "./flow-ui";
import { RunRoom } from "./flow-run";
import { currentTaskRequest, resumeTaskSelection, subscribeTaskSelection, taskPanelRequest, taskSelection, taskTargetSchema, type TaskTarget } from "./flow-task-navigation";
import { installTaskSplit } from "./flow-task-layout";
import { agentChangesPanelId, closeOldNativeTasks, showExplorerPanel } from "./flow-native-layout";

export function TaskPanel(p: PluginWorkspacePanelProps<Partial<TaskTarget>> & { client: PluginClientContext }) {
  const { client, host, workspaceId, tab, theme, navigation } = p;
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
  useLayoutEffect(() => {
    if (p.layout.platform === "web" && !p.layout.compact) return installTaskSplit(host.id,workspaceId);
  }, [host.id,workspaceId,p.layout.platform,p.layout.compact]);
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
    if (owner && (marker.current as unknown as HTMLElement | null)?.getClientRects?.().length) {
      resumeTaskSelection(host.id,workspaceId,owner);
    }
  }, [host.id,workspaceId,owner]);
  return <View ref={marker} testID="coco-flow-task" style={{flex:1,minHeight:0,minWidth:0}}>
    {target ? <RunRoom key={JSON.stringify([host.id,workspaceId,target.run,target.agent])} c={theme.colors} host={host.id} runId={target.run}
    taskWorkspace={workspaceId} initialAgent={target.agent} initialView={target.view} request={request} setTabTitle={tab.setTitle}
    openAgent={(agentId,serverId) => navigation?.openAgent({ agentId, serverId:serverId??host.id })}
    openChanges={(nodeWorkspace,agentId) => showExplorerPanel(client, { workspaceId:nodeWorkspace, panelId:agentChangesPanelId, params:{agentId} },
      nodeWorkspace === workspaceId ? undefined : () => navigation?.openWorkspace({ workspaceId:nodeWorkspace, serverId:host.id }))}/> :
    <Label c={theme.colors} muted>在侧栏展开工作区，选择一个 Flow 任务。</Label>}
  </View>;
}
