import type { PluginClientContext, PluginWorkspacePanelProps } from "@getpaseo/plugin/client";
import type { Run } from "../shared/flow";
import type { Camera, Size } from "./flow-geometry";
import { openNativeTask, showsNativeTask, whenNativeLayoutReady } from "./flow-native-layout";
import { selectRunNode } from "./flow-run-selection";
import { hostRpcSources } from "./host-rpc";
import { tr } from "./i18n";
import { nodeHost } from "./owner-rpc";

export const runGraphPanelId = "run-graph";

/** Where a node of a run works: the host and workspace of its session. */
export interface NodePlace { host: string; workspace: string; agent: string }

/**
 * Where a click on a node in a workspace's run graph goes: the node's workspace and session, which may be the workspace on
 * screen for nodes that relay in it. Nothing when the node has no workspace to show (not started, a judgment or webhook
 * node, an archived visit, a run that ended and archived its own workspaces), or when an older remote node keeps its
 * visits in another host's own run.
 */
export function nodePlace(run: Run, nodeId: string, here: { host: string; workspace: string }): NodePlace | undefined {
  const node = run.graph.nodes.find(n => n.id === nodeId), state = run.states[nodeId];
  if (node?.kind !== "agent" || !state?.workspaceId || !state.agentId || !state.visit || state.archived) return;
  if (node.remote && !run.replica) return;
  if ((run.status === "closed" || run.status === "closing") && state.ownWorkspace) return;
  return { host: nodeHost(run, nodeId) ?? here.host, workspace: state.workspaceId, agent: state.agentId };
}

// The graph's zoom and position travel with a jump to another workspace's graph tab. Each host's Flow runs its own copy of
// this module in one renderer, so the record lives on the renderer.
interface View { camera: Camera; size: Size }
interface CameraState { last: Map<string, View>; handed: Map<string, View & { seq: number; at: number }>; listeners: Set<() => void>; seq: number }
const cameraKey = Symbol.for("paseo-flow.run-camera.v1");
const renderer = globalThis as typeof globalThis & { [cameraKey]?: CameraState };
const cameras: CameraState = renderer[cameraKey] ??= { last:new Map(), handed:new Map(), listeners:new Set(), seq:0 };

/** Records where a run's graph tab looks. Called on every change, so it does not notify. */
export function noteRunCamera(run: string, camera: Camera, size: Size) {
  if (size.width && size.height) cameras.last.set(run, { camera, size });
}
/** Hands the last view of a run's graph to the graph tab a jump opens, or to one already open there. */
export function handOffRunCamera(run: string) {
  const last = cameras.last.get(run);
  if (!last) return;
  cameras.handed.set(run, { ...last, seq: ++cameras.seq, at: Date.now() });
  for (const listener of cameras.listeners) listener();
}
// A cold workspace can take a while to open. A graph tab opened later on its own starts from the whole graph.
const handoffLife = 30_000;
/** The view handed over by a jump that is still on its way, if any. */
export function runCameraHandoff(run: string, now = Date.now()) {
  const handed = cameras.handed.get(run);
  return handed && now - handed.at < handoffLife ? handed : undefined;
}
export function subscribeRunCamera(listener: () => void) {
  cameras.listeners.add(listener);
  return () => { cameras.listeners.delete(listener); };
}
/** A handed view on a canvas of another size keeps the same point in the middle. */
export function fitHandoff(view: View, size: Size): Camera {
  return { zoom: view.camera.zoom, x: view.camera.x + (size.width - view.size.width) / 2, y: view.camera.y + (size.height - view.size.height) / 2 };
}

type Navigation = NonNullable<PluginWorkspacePanelProps["navigation"]>;
interface Jump {
  client: Pick<PluginClientContext, "workspaceLayout">; navigation: Pick<Navigation, "openWorkspace">;
  // The workspaces Paseo lists on this client. Empty when the client lists none, which checks nothing.
  known: readonly {hostId: string; id: string}[];
  notify: (message: string) => void; here: {host: string; workspace: string};
}
let jumping: AbortController | undefined;
/**
 * A click on a node in a workspace's graph goes to the node's workspace, to its graph tab there with the same node and view.
 * Flow 任务 follows when it is open here. A node that works in this workspace, as relay nodes do, opens its conversation.
 * A node with no workspace to show only changes Flow 任务 beside the graph.
 */
export async function jumpToNode({client, navigation, known, notify, here}: Jump, run: Run, node: string) {
  const place = nodePlace(run, node, here);
  if (!place) return false;
  if (place.host === here.host && place.workspace === here.workspace) {
    jumping?.abort();
    const layout = client.workspaceLayout(here.workspace);
    const tab = layout.get().tabs.find(tab => tab.panelId === "paseo/agent" && tab.params.agentId === place.agent);
    if (tab) layout.focus(tab.id);
    else layout.open({panelId:"paseo/agent", params:{agentId:place.agent}}, {placement:{type:"focused"}});
    return true;
  }
  const owner = place.host === here.host ? client : hostRpcSources.getCommands(place.host);
  if (!owner?.workspaceLayout) { notify(tr("连接节点所在主机上的 Flow 插件后，才能跳到它的工作区。")); return false; }
  // Paseo lists the workspaces this client can open. An archived one is gone from the list.
  if (known.length && !known.some(w => w.hostId === place.host && w.id === place.workspace)) {
    notify(tr("这个节点的工作区已归档，或还没有同步到这台设备。"));
    return false;
  }
  jumping?.abort();
  const signal = (jumping = new AbortController()).signal;
  const task = showsNativeTask(client.workspaceLayout(here.workspace).get());
  handOffRunCamera(run.id);
  selectRunNode(place.host, run.id, node);
  navigation.openWorkspace({workspaceId:place.workspace, serverId:place.host});
  const layout = owner.workspaceLayout(place.workspace);
  if (!await whenNativeLayoutReady(layout, signal) || signal.aborted) return false;
  layout.open({panelId:runGraphPanelId, params:{run:run.id, node, agent:place.agent}}, {placement:{type:"focused"}});
  if (task) openNativeTask(layout, {run:run.id, agent:place.agent, view:"records"});
  return true;
}
