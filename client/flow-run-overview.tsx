import { useRef, type RefObject } from "react";
import { Text, View } from "react-native";
import { isWaitingForJoin, type FlowNode, type Run } from "../shared/flow";
import { DropdownTrigger, MenuItem, nodeStatus, nodeStatusLabel, phaseKey, type Colors, type PhaseKey } from "./flow-ui";
import { StatusMark, type StatusTone } from "./status-mark";
import { RunProgressBar } from "./run-progress";
import { Popover } from "./popover";
import { tr, trText } from "./i18n";

export type Waiting = "blocked" | "waiting";

/** The nodes that wait on the user, split into stopped agents and the ones that ask or wait for a choice. */
export function runAttention(run: Run): Record<Waiting, FlowNode[]> {
  const found: Record<Waiting, FlowNode[]> = {blocked:[], waiting:[]};
  if (run.status === "closed" || run.status === "closing") return found;
  for (const node of run.graph.nodes) {
    const state = run.states[node.id];
    const stopped = state.phase === "blocked" && state.visit > 0 && !isWaitingForJoin(state);
    if (node.kind === "agent" && stopped) found.blocked.push(node);
    else if (node.kind === "agent" && (state.phase === "waiting"||!!state.questions?.length) || node.kind === "human" && stopped) found.waiting.push(node);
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


/** The run's name, its progress and one menu for each kind of node that waits on the user. Picking a node jumps to it. */
export function RunOverview({c, run, attention, open, toggle, close, select, error}: {
  c: Colors; run: Run; attention: Record<Waiting, FlowNode[]>; open: Waiting | null; toggle: (kind: Waiting) => void;
  close: () => void; select: (id: string) => void; error?: string;
}) {
  const blocked = useRef<View>(null), waiting = useRef<View>(null);
  const counts: Record<PhaseKey, number> = {pending:0, running:0, waiting:0, joining:0, blocked:0, done:0};
  for (const node of run.graph.nodes) counts[phaseKey(run.states[node.id], node.kind)]++;
  const total = run.graph.nodes.length;
  let items=0,delivered=0,reviews=0;
  for(const node of run.graph.nodes){
    if(node.kind!=="agent")continue;
    const state=run.states[node.id],list=node.deliverables??[];
    items+=list.length;
    if(state.phase==="done")delivered+=state.receipts.filter(r=>r.visit===state.visit).length;
    if(state.pendingSubmission)reviews+=list.filter(i=>i.manualReview).length||list.length;
  }

  return <View style={{paddingHorizontal:16, paddingVertical:10, gap:8}}>
    <Text accessibilityRole="header" numberOfLines={2} style={{color:c.foreground, fontSize:16, lineHeight:21, fontWeight:"500"}}>{run.graph.name}</Text>
    <View style={{flexDirection:"row", alignItems:"center", gap:8}}>
      <RunProgressBar c={c} counts={counts} total={total}/>
      <Text style={{color:c.foregroundMuted, fontSize:12, lineHeight:17}}>{counts.done}/{total}</Text>
    </View>
    {items>0&&<Text style={{color:c.foregroundMuted,fontSize:12}}>{tr("已交付 {done}/{total} 项 · 待本人验收 {pending} 项",{done:delivered,total:items,pending:reviews})}</Text>}
    {attention.blocked.length + attention.waiting.length > 0 && <View style={{flexDirection:"row", gap:6}}>
      {attention.blocked.length > 0 && <CountButton c={c} anchor={blocked} tone="failed" title={tr("阻断")} count={attention.blocked.length} open={open === "blocked"} onPress={() => toggle("blocked")}/>}
      {attention.waiting.length > 0 && <CountButton c={c} anchor={waiting} tone="needs_input" title={tr("待回复")} count={attention.waiting.length} open={open === "waiting"} onPress={() => toggle("waiting")}/>}
    </View>}
    {!!error && <Text selectable style={{color:c.statusDanger, fontSize:13}}>{error}</Text>}
    {/* The right-hand menu ends under its own button, so both stay inside the room. */}
    <Popover c={c} open={!!open && attention[open].length > 0} onClose={close} anchor={open === "waiting" ? waiting : blocked}
      align={open === "waiting" ? "end" : "start"} width={340} maxHeight={360} label={open === "waiting" ? tr("待回复的节点") : tr("阻断的节点")} testID="flow-jump-popover">
      {open && <JumpItems c={c} run={run} nodes={attention[open]} select={id => { close(); select(id); }}/>}
    </Popover>
  </View>;
}

/** The shared dropdown trigger with a status mark and the count, sharing its row with its neighbor. */
function CountButton({c, anchor, tone, title, count, open, onPress}: {
  c: Colors; anchor: RefObject<View | null>; tone: StatusTone; title: string; count: number; open: boolean; onPress: () => void;
}) {
  return <DropdownTrigger c={c} anchor={anchor} title={title + " · " + count} leading={<StatusMark c={c} tone={tone}/>} center
    open={open} onPress={onPress} style={{flex:1, minWidth:0}}/>;
}

/** The nodes behind one of the overview's menus: each node's mark and name, what it waits on, and for how long. */
function JumpItems({c, run, nodes, select}: {c: Colors; run: Run; nodes: FlowNode[]; select: (id: string) => void}) {
  const now = Date.now();
  return nodes.map(node => {
    const state = run.states[node.id];
    // The same words as the node's card in its records, then what the card says.
    const [title, text] = node.kind === "human" ? [tr("人工判断"), trText(state.reason)] : state.pendingSubmission ? [tr("交付待确认"), state.pendingSubmission.summary] :
      state.questions?.length?[tr("请在 Paseo 原会话回答"),state.questions[0].text]:state.phase === "waiting" ? [tr("需要你回答"), trText(state.reason)] : state.requiredAction ? [tr("需要你处理"), state.requiredAction] : [tr("阻断原因"), trText(state.reason)];
    const detail = firstLine(text) ? title + "：" + firstLine(text) : nodeStatusLabel(state, node.kind);
    // A node with no message of its own counts from the last message before it started.
    const since = elapsed(run.messages.findLast(message => message.node === node.id)?.at ?? state.lastInteractionAt
      ?? run.messages[state.delivery - 1]?.at, now);
    return <MenuItem key={node.id} c={c} testID={"flow-jump-" + node.id} leading={<StatusMark c={c} tone={nodeStatus(state, node.kind)}/>}
      title={node.name} detail={detail} note={since || undefined} onPress={() => select(node.id)}/>;
  });
}
