import { useEffect, useLayoutEffect, useRef, useSyncExternalStore } from "react";
import { View } from "react-native";
import { useQuery } from "@tanstack/react-query";
import { useRpc, type PluginClientContext, type PluginWorkspacePanelProps, type PluginAgentPanelProps } from "@getpaseo/plugin/client";
import { badgesRpc } from "../shared/flow";
import { Label } from "./flow-ui";
import { RunRoom } from "./flow-run";
import { currentTaskRequest, resumeTaskSelection, subscribeTaskSelection, taskSelection, taskTargetSchema } from "./flow-task-navigation";
import { installTaskSplit } from "./flow-task-layout";

export function TaskPanel(p: (PluginWorkspacePanelProps | PluginAgentPanelProps) & { client: PluginClientContext }) {
  const { client, host, workspaceId, tab, theme, navigation } = p;
  const agent = p.context === "agent" ? p.params.agentId : undefined;
  const marker = useRef<View>(null);
  const live = useSyncExternalStore(subscribeTaskSelection, () => agent ? taskSelection(host.id, workspaceId, agent) : undefined);
  const request = useSyncExternalStore(subscribeTaskSelection, () => agent ? currentTaskRequest(host.id, workspaceId, agent) : undefined);
  const saved = taskTargetSchema.safeParse(tab.state).data;
  const persisted = !agent || agent === saved?.agent ? saved : undefined;
  const badges = useRpc(badgesRpc);
  const lookup = useQuery({queryKey:["flow-sidebar-badges",host.id], queryFn:() => badges({}), enabled:!!agent && !live && !persisted});
  const binding = agent && lookup.data?.find(b => !b.originHost && b.workspace === workspaceId && b.agent === agent);
  const target = live ?? persisted ?? (binding ? { agent:binding.agent, run:binding.run, view:"records" as const } : undefined);
  useLayoutEffect(() => {
    if (p.layout.platform === "web" && !p.layout.compact) return installTaskSplit(host.id,workspaceId,agent);
  }, [host.id,workspaceId,agent,p.layout.platform,p.layout.compact]);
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
    taskWorkspace={workspaceId} initialAgent={target.agent} initialView={target.view} request={request}
    openAgent={(agentId,serverId) => navigation?.openAgent({ agentId, serverId:serverId??host.id })}
    openChanges={(workspaceId,agentId) => client.openPanel("agent-changes", { workspaceId,agentId,location:"explorer" })}/> :
    <Label c={theme.colors} muted>{agent ? lookup.error?.message || (lookup.isPending ? "读取任务…" : "这个 Agent 没有关联的 Flow 任务。") : "在侧栏展开工作区，选择一个 Flow 任务。"}</Label>}
  </View>;
}
