import { useMemo, useState } from "react";
import { Platform, View } from "react-native";
import type { PluginTab } from "@getpaseo/plugin/client";
import { ChangesPanel } from "./panel";
import { Label, type Colors } from "./flow-ui";
import { useFlowWorkspaces } from "./flow-workspaces";
import { tr, trText } from "./i18n";

/**
 * The categorized changes of one node's agent, inside the task. The panel keeps its scope and filters for as long
 * as the task shows this node.
 */
export function NodeChanges({c, host, workspaceId, agentId, compact}: {c: Colors; host: string; workspaceId: string; agentId: string; compact: boolean}) {
  const workspaces = useFlowWorkspaces(host, true);
  const workspace = workspaces.data?.find(candidate => candidate.id === workspaceId);
  const [state, setState] = useState<unknown>(undefined);
  const tab = useMemo<PluginTab>(() => ({id:"flow-node-changes:" + workspaceId + ":" + agentId, state,
    setState, setTitle:() => {}, setModified:() => {}}), [workspaceId, agentId, state]);
  if (!workspace) return <View style={{padding:16}}><Label c={c} muted>{trText(workspaces.error?.message) ?? tr("正在读取节点工作区…")}</Label></View>;
  return <ChangesPanel theme={{colors:c}} layout={{compact, platform:Platform.OS === "ios" || Platform.OS === "android" ? Platform.OS : "web"}}
    host={{id:host, label:""}} workspaceId={workspaceId} tab={tab}
    context={{name:workspace.projectName + " / " + workspace.name, cwd:workspace.cwd, agentTitle:"", agentId}}/>;
}
