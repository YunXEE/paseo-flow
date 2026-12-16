import type { ReactNode } from "react";
import { ScrollView, Text, View } from "react-native";
import { canEditPendingNode, runNodeHosts, type FlowNode, type Run } from "../shared/flow";
import { links } from "./flow-geometry";
import { outletName } from "./flow-surface";
import { Button, Field, Label, Segmented, type Colors } from "./flow-ui";
import { WorkFields } from "./flow-node-form";
import { executionColors } from "./flow-execution-colors";
import { GuidanceFields } from "./flow-guidance-fields";
import { WebhookFields } from "./flow-webhook-fields";
import { useRunGraphDraft } from "./flow-run-editor";
import { tr } from "./i18n";

const joinNames = {any:"分别启动", all:"等待汇合"} as const;
const Title = ({c, children}: {c: Colors; children: ReactNode}) =>
  <Text accessibilityRole="header" style={{color:c.foreground, fontSize:16, lineHeight:21, fontWeight:"500"}}>{children}</Text>;

/** Where a node's outlets lead. Each one is a full-width button that selects the next node. */
export function NodeSuccessors({c, nodes, node, select}: {c: Colors; nodes: readonly FlowNode[]; node: FlowNode; select: (id: string) => void}) {
  const outgoing = links(nodes).filter(edge => edge.source === node.id);
  const nameOf = (id: string) => nodes.find(candidate => candidate.id === id)?.name ?? id;
  if (!outgoing.length) return null;
  return <View style={{gap:6}}>
    <Title c={c}>{tr("后续节点")}</Title>
    <View style={{gap:8}}>{outgoing.map(edge => <Button key={edge.port + ":" + edge.target} c={c} tone="outline"
      title={tr(outletName[edge.port]) + " → " + nameOf(edge.target)} onPress={() => select(edge.target)}/>)}</View>
  </View>;
}

/** A started node's settings as they ran. */
function NodeDetails({c, host, run, node, select}: {c: Colors; host: string; run: Run; node: FlowNode; select: (id: string) => void}) {
  const merges = links(run.graph.nodes).filter(edge => edge.target === node.id).length > 1;
  return <>
    <View style={{gap:6}}>
      <Title c={c}>{node.name}</Title>
      {merges && <Label c={c} muted>{tr("多个前驱到达时 · {v}",{v:tr(joinNames[node.join ?? "any"])})}</Label>}
    </View>
    {node.kind === "agent" && !!node.prompt && <Text selectable style={{color:c.foreground, fontSize:14, lineHeight:22}}>{node.prompt}</Text>}
    {node.kind === "agent" && <GuidanceFields c={c} node={node} hostId={host}/>}
    <NodeSuccessors c={c} nodes={run.graph.nodes} node={node} select={select}/>
  </>;
}

/**
 * The selected node's settings. A node that has not started yet edits them in the run's draft,
 * the same one the full graph edits and applies.
 */
export function NodeInspector({c, host, run, nodeId, select, refresh}: {c: Colors; host: string; run: Run; nodeId: string;
  select: (id: string) => void; refresh: () => Promise<unknown>}) {
  const draft = useRunGraphDraft(host, run, refresh);
  const node = draft.graph.nodes.find(candidate => candidate.id === nodeId) ?? run.graph.nodes.find(candidate => candidate.id === nodeId);
  if (!node) return <View style={{padding:16}}><Label c={c} muted>{tr("此运行没有这个节点。")}</Label></View>;
  const saved = run.graph.nodes.some(candidate => candidate.id === node.id);
  const locked = draft.readOnly || saved && !canEditPendingNode(run.states[node.id]);
  function edit(patch: Partial<FlowNode>) {
    if (locked || draft.saving) return;
    draft.update({...draft.graph, nodes:draft.graph.nodes.map(candidate => candidate.id === node!.id ? {...candidate, ...patch} as FlowNode : candidate)});
  }
  const routing=node.kind==="agent"?executionColors(c):c;
  return <View style={{flex:1, minHeight:0}}>
    <ScrollView key={node.id} testID="flow-node-inspector" keyboardShouldPersistTaps="handled" style={{flex:1, minHeight:0}}
      contentContainerStyle={{padding:16, gap:14}}>
      {locked ? <NodeDetails c={c} host={host} run={run} node={run.graph.nodes.find(candidate => candidate.id === node.id) ?? node}
        select={select}/> : <>
        <Field c={c} title={tr("节点名")} heading value={node.name} maxLength={100} onChange={name => edit({name})}/>
        {node.kind === "agent" && <WorkFields c={c} nodes={draft.graph.nodes} node={node} hostId={host} hosts={runNodeHosts(run, node.id, host)} edit={edit}
          profiles={draft.profiles} workspaces={draft.workspaces}/>}
        {node.kind === "webhook" && <WebhookFields c={c} node={node} nodes={draft.graph.nodes} edit={edit}/>}
        <View style={{gap:6}}>
          <Label c={routing} muted>{tr("多个前驱到达时")}</Label>
          <Segmented<"any" | "all"> c={routing} grow value={node.join ?? "any"} onChange={join => edit({join})}
            items={[{key:"all", title:joinNames.all}, {key:"any", title:joinNames.any}]}/>
        </View>
      </>}
    </ScrollView>
  </View>;
}
