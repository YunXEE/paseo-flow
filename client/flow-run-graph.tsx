import { useEffect } from "react";
import { View } from "react-native";
import { useQuery } from "@tanstack/react-query";
import { useAgent, useRpc, type PluginClientContext, type PluginButtonRegistration, type PluginComposerPillItemProps,
  type PluginWorkspacePanelProps } from "@getpaseo/plugin/client";
import { z } from "zod";
import { getRun } from "../shared/flow";
import { flowRoomQuery, useFlowUpdates } from "./flow-room-query";
import { useFlowVisibility } from "./flow-delivery-visibility";
import { RunGraphEditor } from "./flow-run-editor";
import { flowPluginId } from "./flow-native-layout";
import { Label, type Colors } from "./flow-ui";
import { tr, useLocale, trText } from "./i18n";

export const runGraphPanelId = "run-graph";
export const runGraphParams = z.object({run:z.string().min(1)});
const graphPanel = `${flowPluginId}/${runGraphPanelId}`;

/** The run's graph, read live and editable until the run ends. The run page and a node workspace's graph tab both show it. */
export function RunGraphPane({c, host, runId}: {c: Colors; host: string; runId: string}) {
  const get = useRpc(getRun);
  const {ref, visible} = useFlowVisibility();
  const live = useFlowUpdates(visible ? [host] : []).has(host);
  const q = useQuery({...flowRoomQuery(host, runId, () => get({run:runId})), enabled:visible,
    refetchInterval:visible && !live ? 2000 : false, retry:false});
  return <View ref={ref} collapsable={false} style={{flex:1, minWidth:0, minHeight:0, backgroundColor:c.surface0}}>
    {q.data ? <RunGraphEditor key={host + ":" + runId} c={c} host={host} run={q.data} onApplied={() => q.refetch()}/> :
      <View style={{padding:16}}><Label c={c} muted>{trText(q.error?.message) || tr("读取运行图…")}</Label></View>}
  </View>;
}

// A node workspace's header button. The node's conversation and its graph tab each hold a claim, so the button stays
// while either is on screen. It reads 「运行图」 over the conversation and 「返回对话」 over the graph.
type Claim = {count: number; run: string; agent?: string; registration: PluginButtonRegistration; stop: () => void; release?: ReturnType<typeof setTimeout>};
const claims = new Map<string, Claim>();

function showing(client: PluginClientContext, workspaceId: string) {
  const state = client.workspaceLayout(workspaceId).get();
  return state.tabs.find(tab => tab.id === state.focusedTabId)?.panelId === graphPanel;
}

function press(client: PluginClientContext, workspaceId: string) {
  const claim = claims.get(workspaceId);
  if (!claim) return;
  const layout = client.workspaceLayout(workspaceId);
  if (!showing(client, workspaceId)) {
    layout.open({panelId:runGraphPanelId, params:{run:claim.run}}, {placement:{type:"focused"}});
    return;
  }
  const tabs = layout.get().tabs.filter(tab => tab.panelId === "paseo/agent");
  const back = tabs.find(tab => tab.params.agentId === claim.agent) ?? tabs[0];
  if (back) layout.focus(back.id);
}

export function claimRunGraphButton(client: PluginClientContext, workspaceId: string, run: string, agent?: string) {
  let claim = claims.get(workspaceId);
  if (claim?.release) { clearTimeout(claim.release); claim.release = undefined; }
  if (claim) {
    claim.count++;
    claim.run = run;
    if (agent) claim.agent = agent;
  } else {
    const label = () => showing(client, workspaceId) ? {title:tr("返回对话"), label:tr("返回对话"), icon:"MessageSquare"} : {title:tr("运行图"), label:tr("运行图"), icon:"Route"};
    const registration = client.addHeaderButton({id:"run-graph", workspaceId, button:{...label(),
      behavior:{kind:"action", onPress:() => press(client, workspaceId)}}});
    const stop = client.workspaceLayout(workspaceId).subscribe(() => registration.update(label()));
    claim = {count:1, run, agent, registration, stop};
    claims.set(workspaceId, claim);
  }
  const held = claim;
  let released = false;
  return () => {
    if (released) return;
    released = true;
    if (--held.count > 0) return;
    // Switching between the conversation and the graph hands the claim over, so wait a moment before removing it.
    held.release = setTimeout(() => {
      if (held.count > 0 || claims.get(workspaceId) !== held) return;
      claims.delete(workspaceId);
      held.stop();
      held.registration.remove();
    }, 400);
  };
}

/** Mounted for each visible agent tab. A Flow node's conversation adds the 「运行图」 button to its workspace header. */
export function RunGraphHeaderClaim({client, workspaceId, agentId}: PluginComposerPillItemProps & {client: PluginClientContext}) {
  useLocale();
  const run = useAgent(agentId, agent => agent.labels["flow.run"]);
  useEffect(() => run ? claimRunGraphButton(client, workspaceId, run, agentId) : undefined, [client, workspaceId, run, agentId]);
  return null;
}

/** The graph tab a node workspace opens from its header. */
export function RunGraphPanel({client, workspaceId, params, host, theme, tab}: PluginWorkspacePanelProps<z.infer<typeof runGraphParams>> & {client: PluginClientContext}) {
  useLocale();
  const {setTitle} = tab;
  useEffect(() => claimRunGraphButton(client, workspaceId, params.run), [client, workspaceId, params.run]);
  useEffect(() => { setTitle(tr("运行图")); return () => setTitle(null); }, [setTitle]);
  return <RunGraphPane c={theme.colors} host={host.id} runId={params.run}/>;
}
