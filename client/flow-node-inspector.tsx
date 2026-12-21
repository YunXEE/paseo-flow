import { Text } from "./flow-theme";
import { Icon } from "./flow-icon";
import { View } from "react-native";
import { canEditPendingNode, runNodeHosts, type FlowNode, type Run } from "../shared/flow";
import { links } from "./flow-geometry";
import { outletName } from "./flow-surface";
import { Field, Heading, Label, ListCard, ListRow, PaneScroll, Segmented, type Colors } from "./flow-ui";
import { WorkFields } from "./flow-node-form";
import { GuidanceFields } from "./flow-guidance-fields";
import { WebhookFields } from "./flow-webhook-fields";
import { useRunGraphDraft } from "./flow-run-editor";
import { tr } from "./i18n";

const joinNames = {any:"分别启动", all:"等待汇合"} as const;
const firstLine = (text: string) => text.split(/\r?\n/).find(line => line.trim())?.trim() ?? text;

/** Where a node's outlets lead, one row each, in the list style the other task pages use. Pressing a row selects that node. */
export function NodeSuccessors({c, nodes, node, select}: {c: Colors; nodes: readonly FlowNode[]; node: FlowNode; select: (id: string) => void}) {
  const outgoing = links(nodes).filter(edge => edge.source === node.id);
  const nameOf = (id: string) => firstLine(nodes.find(candidate => candidate.id === id)?.name ?? id);
  if (!outgoing.length) return null;
  return <View style={{gap:8}}>
    <Heading c={c}>{tr("后续节点")}</Heading>
    <ListCard c={c}>{outgoing.map(edge => <ListRow key={edge.port + ":" + edge.target} c={c} title={nameOf(edge.target)} detail={tr(outletName[edge.port])}
      label={tr(outletName[edge.port]) + " → " + nameOf(edge.target)} onPress={() => select(edge.target)}
      trailing={<Icon name="ChevronRight" size={16} color={c.foregroundMuted}/>}/>)}</ListCard>
  </View>;
}

/** A started node's settings as they ran. The bar above the page already names the node; a human node's question follows its first line. */
function NodeDetails({c, host, run, node, select}: {c: Colors; host: string; run: Run; node: FlowNode; select: (id: string) => void}) {
  const merges = links(run.graph.nodes).filter(edge => edge.target === node.id).length > 1;
  const question = node.name.split(/\r?\n/).slice(1).join("\n").trim();
  return <>
    {!!question && <Text selectable style={{color:c.foreground, fontSize:14, lineHeight:22}}>{question}</Text>}
    {merges && <Label c={c} muted>{tr("多个前驱到达时 · {v}",{v:tr(joinNames[node.join ?? "any"])})}</Label>}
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
  return <View style={{flex:1, minHeight:0}}>
    <PaneScroll key={node.id} testID="flow-node-inspector">
      {locked ? <NodeDetails c={c} host={host} run={run} node={run.graph.nodes.find(candidate => candidate.id === node.id) ?? node}
        select={select}/> : <>
        <Field c={c} title={tr("节点名")} heading value={node.name} maxLength={100} onChange={name => edit({name})}/>
        {node.kind === "agent" && <WorkFields c={c} nodes={draft.graph.nodes} node={node} hostId={host} hosts={runNodeHosts(run, node.id, host)} edit={edit}
          profiles={draft.profiles} workspaces={draft.workspaces}/>}
        {node.kind === "webhook" && <WebhookFields c={c} node={node} nodes={draft.graph.nodes} edit={edit}/>}
        <View style={{gap:6}}>
          <Label c={c} muted>{tr("多个前驱到达时")}</Label>
          <Segmented<"any" | "all"> c={c} grow value={node.join ?? "any"} onChange={join => edit({join})}
            items={[{key:"all", title:joinNames.all}, {key:"any", title:joinNames.any}]}/>
        </View>
      </>}
    </PaneScroll>
  </View>;
}
