import { Text } from "./flow-theme";
import { useRef } from "react";
import { View } from "react-native";
import { attentionKind, unreachableNodes, type Execution, type FlowNode, type Run } from "../shared/flow";
import { DropdownTrigger, MenuItem, nodeStatusLabel, phaseKey, phaseTone, type Colors, type PhaseKey } from "./flow-ui";
import { RunProgressBar } from "./run-progress";
import { StatusMark } from "./status-mark";
import { Popover } from "./popover";
import { chinese, tr, trText } from "./i18n";

export type Waiting = "blocked" | "waiting";

/** The nodes that wait on the user, split into stopped agents and the ones that ask or wait for a choice. */
export function runAttention(run: Run): Record<Waiting, FlowNode[]> {
  const found: Record<Waiting, FlowNode[]> = {blocked:[], waiting:[]};
  if (run.status === "closed" || run.status === "closing") return found;
  for (const node of run.graph.nodes) {
    const state = run.states[node.id];
    const action = attentionKind(state, node.kind);
    if (action) found[action === "blocked" ? "blocked" : "waiting"].push(node);
  }
  return found;
}

function elapsed(from: string | undefined, now: number) {
  const at = from ? Date.parse(from) : NaN;
  if (!Number.isFinite(at)) return "";
  const minutes = Math.max(0, Math.floor((now - at) / 60000));
  if (minutes < 1) return tr("刚刚");
  if (minutes < 60) return tr("{minutes} 分钟",{minutes});
  if (minutes < 60 * 24) return tr("{v} 小时",{v:Math.floor(minutes / 60)});
  return tr("{v} 天",{v:Math.floor(minutes / 60 / 24)});
}
const firstLine = (text: string) => text.split(/\r?\n/).find(line => line.trim())?.trim() ?? "";

/** Preview the current request shown in records. A previous question must not override a block. */
export function actionText(node: FlowNode, state: Execution) {
  const action = attentionKind(state, node.kind);
  if (action === "blocked") return state.requiredAction || trText(state.reason) || tr("本轮没有记录说明。");
  if (action === "delivery") return state.pendingSubmission?.summary ?? "";
  if (action === "reply") return (state.phase === "running" ? state.questions?.[0]?.text : trText(state.reason)) || tr("本轮没有记录说明。");
  if (action === "decision") return node.name.split(/\r?\n/).slice(1).join("\n").trim() || trText(state.reason);
  return "";
}

/** The run's name, its progress and one menu for each kind of node that waits on the user. Picking a node jumps to it. */
export function RunOverview({c, run, attention, open, toggle, close, select, error}: {
  c: Colors; run: Run; attention: Record<Waiting, FlowNode[]>; open: Waiting | null; toggle: (kind: Waiting) => void;
  close: () => void; select: (id: string) => void; error?: string;
}) {
  const blocked = useRef<View>(null), waiting = useRef<View>(null);
  const counts: Record<PhaseKey, number> = {pending:0, running:0, waiting:0, joining:0, blocked:0, done:0};
  // A node the run can no longer reach, such as the other side of a decision already made, counts as finished.
  const unreachable = unreachableNodes(run);
  for (const node of run.graph.nodes) counts[unreachable.has(node.id) ? "done" : phaseKey(run.states[node.id], node.kind)]++;
  const total = run.graph.nodes.length;
  let items=0,delivered=0,reviews=0;
  for(const node of run.graph.nodes){
    if(node.kind!=="agent")continue;
    const state=run.states[node.id],list=node.deliverables??[];
    items+=list.length;
    if(state.phase==="done")delivered+=state.receipts.filter(r=>r.visit===state.visit).length;
    if(!["closing","closed"].includes(run.status)&&state.pendingSubmission)reviews++;
  }

  return <View style={{paddingHorizontal:16, paddingVertical:12, gap:8}}>
    <Text accessibilityRole="header" numberOfLines={2} style={{color:c.foreground, fontSize:16, lineHeight:21, fontWeight:"500"}}>{run.graph.name}</Text>
    <View style={{flexDirection:"row", alignItems:"center", gap:8}}>
      <RunProgressBar c={c} counts={counts} total={total}/>
      <Text style={{color:c.foregroundMuted, fontSize:12, lineHeight:17}}>{counts.done}/{total}</Text>
    </View>
    {items>0&&<Text style={{color:c.foregroundMuted,fontSize:12}}>{tr("已交付 {done}/{total} 项 · 待验收 {pending} 个节点",{done:delivered,total:items,pending:reviews})}</Text>}
    {attention.blocked.length + attention.waiting.length > 0 && <View style={{flexDirection:"row", gap:6}}>
      {attention.blocked.length > 0 && <DropdownTrigger c={c} anchor={blocked} title={tr("阻断") + " · " + attention.blocked.length}
        leading={<StatusMark c={c} tone="failed"/>} center open={open === "blocked"} onPress={() => toggle("blocked")} style={{flex:1, minWidth:0}}/>}
      {attention.waiting.length > 0 && <DropdownTrigger c={c} anchor={waiting} title={tr("待处理") + " · " + attention.waiting.length}
        leading={<StatusMark c={c} tone="needs_input"/>} center open={open === "waiting"} onPress={() => toggle("waiting")} style={{flex:1, minWidth:0}}/>}
    </View>}
    {!!error && <Text selectable style={{color:c.statusDanger, fontSize:14}}>{error}</Text>}
    {/* The right-hand menu ends under its own button, so both stay inside the room. */}
    <Popover c={c} open={!!open && attention[open].length > 0} onClose={close} anchor={open === "waiting" ? waiting : blocked}
      align={open === "waiting" ? "end" : "start"} width={340} maxHeight={360} label={open === "waiting" ? tr("待处理的节点") : tr("阻断的节点")} testID="flow-jump-popover">
      {open && <JumpItems c={c} run={run} nodes={attention[open]} select={id => { close(); select(id); }}/>}
    </Popover>
  </View>;
}

function JumpItems({c, run, nodes, select}: {c: Colors; run: Run; nodes: FlowNode[]; select: (id: string) => void}) {
  const now = Date.now();
  return nodes.map(node => {
    const state = run.states[node.id];
    // The same words as the node's card in its records, then what the card says.
    const title = nodeStatusLabel(state, node.kind);
    const text = firstLine(actionText(node, state));
    const detail = <><Text style={{color:phaseTone(c, state, node.kind), fontWeight:"500"}}>{title}{text && (chinese() ? "：" : ": ")}</Text>{text}</>;
    // A node with no message of its own counts from the last message before it started.
    const since = elapsed(run.messages.findLast(message => message.node === node.id)?.at ?? state.lastInteractionAt
      ?? run.messages[state.delivery - 1]?.at, now);
    return <MenuItem key={node.id} c={c} testID={"flow-jump-" + node.id}
      title={firstLine(node.name)} detail={detail} note={since || undefined} onPress={() => select(node.id)}/>;
  });
}
