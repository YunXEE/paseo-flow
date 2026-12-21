import { Text } from "./flow-theme";
import { Icon } from "./flow-icon";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Platform, Pressable, ScrollView, View } from "react-native";
import { broadcastTarget, type AutoReviewReport, type FlowNode, type Message, type ProfileChoice, type Run } from "../shared/flow";
import { ChatScrollPosition, findChatReference, recentChatLimit } from "./flow-chat-scroll";
import { recipientLabel } from "./flow-chat-target";
import { chatAuthorColors, formatChatTime, shownAuthor, shownText } from "./flow-history";
import { statusPalette } from "./status-colors";
import { ChatSearch } from "./flow-chat-search";
import { Button, PaneScroll, ProfileAvatar, type Colors } from "./flow-ui";
import { identityColor } from "./profile-identity";
import { hasTextSelection } from "./web";
import { tr } from "./i18n";

const rowGap = 8;
// Flow records that follow one another sit as a tight list.
const recordGap = 2;

interface Props {
  c: Colors;
  messages: Message[];
  nodes: readonly FlowNode[];
  // Live profiles first, then the run's snapshot. They give each agent its icon and color.
  profiles?: readonly Pick<ProfileChoice, "id" | "icon" | "color">[];
  all: boolean;
  showAll: (all: boolean) => void;
  finding: boolean;
  closeSearch: () => void;
  header: ReactNode;
  children: (afterSend: () => void) => ReactNode;
  // The node states tell whether a 节点复核 is still waiting for its report.
  states?: Run["states"];
}

type ReviewStatus = "reported" | "waiting" | "missed";
const reviewKey = (node: string | null, visit: number, review?: number) => JSON.stringify([node, visit, review ?? null]);
/** Where each 节点复核 Flow sent stands: reported, still waiting while its node works, or left without a report. */
function reviewStatuses(messages: readonly Message[], states: Run["states"] | undefined) {
  const reported = new Set<string>(), latest = new Map<string, number>();
  for (const m of messages) {
    const a = m.autoReview;
    if (!a) continue;
    if (a.report) reported.add(reviewKey(m.node, a.visit, a.review));
    else latest.set(reviewKey(m.node, a.visit), Math.max(latest.get(reviewKey(m.node, a.visit)) ?? 0, a.review));
  }
  return (m: Message): ReviewStatus => {
    const a = m.autoReview!;
    if (reported.has(reviewKey(m.node, a.visit, a.review))) return "reported";
    const state = m.node ? states?.[m.node] : undefined;
    const working = !states || (state?.visit === a.visit && state.phase === "running");
    return working && latest.get(reviewKey(m.node, a.visit)) === a.review ? "waiting" : "missed";
  };
}

/** An agent's report on a 节点复核: what it takes the goal to be, what is done, what comes next, and any drift. */
function ReviewReportCard({c, review, report}: {c: Colors; review: number; report: AutoReviewReport}) {
  const fields = [[tr("理解的目标"), report.goal], [tr("已完成"), report.done], [tr("下一步"), report.next]] as const;
  return <View style={{gap:10}}>
    <View style={{flexDirection:"row", alignItems:"center", gap:6}}>
      <Icon name="Clock" size={14} color={c.foregroundMuted}/>
      <Text style={{color:c.foregroundMuted, fontSize:12, lineHeight:16}}>{tr("系统自动复核 · 第 {n} 次",{n:review})}</Text>
    </View>
    {fields.map(([label, value]) => <View key={label} style={{gap:2}}>
      <Text style={{color:c.foregroundMuted, fontSize:12, lineHeight:16}}>{label}</Text>
      <Text selectable style={{color:c.foreground, fontSize:15, lineHeight:21}}>{value}</Text>
    </View>)}
    {!!report.drift && <View testID="flow-review-drift" style={{gap:2, paddingLeft:10, borderLeftWidth:2, borderLeftColor:c.statusWarning}}>
      <Text style={{color:c.statusWarning, fontSize:12, lineHeight:16}}>{tr("偏离与疑问")}</Text>
      <Text selectable style={{color:c.foreground, fontSize:15, lineHeight:21}}>{report.drift}</Text>
    </View>}
  </View>;
}

/** A node's chat avatar: its Agent profile's icon in the profile's color, else in the color its messages use. */
export function chatAvatar(c: Colors, node: FlowNode | undefined, profiles: Props["profiles"], dark: boolean, fallback: string) {
  const profileId = node?.kind === "agent" ? node.profileId : undefined;
  const profile = profileId ? profiles?.find(candidate => candidate.id === profileId) : undefined;
  return <ProfileAvatar c={c} source="profile" icon={profile?.icon} color={identityColor(profile?.color, dark) ?? fallback}/>;
}

/** Whether Paseo handed the message to everyone it addressed. Hollow while any recipient still waits. */
function ReceiptMark({c, color, message}: {c: Colors; color: string; message: Message}) {
  const expected = Object.keys(message.nativeRecipients ?? {});
  if (!expected.length) return null;
  const received = expected.filter(id => message.deliveredTo?.[id]).length;
  const done = received === expected.length;
  const skipped = message.skippedRecipients?.length ?? 0;
  return <View accessible accessibilityLabel={tr("Paseo 已接收 {received}/{v}{v2}",{received,v:expected.length,v2:(skipped ? tr("，跳过 {skipped}",{skipped}) : "")})}
    style={{flexDirection:"row", alignItems:"center", gap:4}}>
    <View style={{width:16, height:16, borderRadius:9999, borderWidth:1, borderColor:color, backgroundColor:done ? color : "transparent",
      alignItems:"center", justifyContent:"center"}}>
      {done && <Icon name="Check" size={12} color={c.surface0}/>}
    </View>
  </View>;
}

export function RunChat({c, messages, nodes, profiles, all, showAll, finding, closeSearch, header, children, states}: Props) {
  const reviewStatus = useMemo(() => reviewStatuses(messages, states), [messages, states]);
  const agents = useMemo(() => nodes.filter(node => node.kind === "agent").map(({id, name}) => ({id, name})), [nodes]);
  const [collapsed, setCollapsed] = useState<Set<number>>(() => new Set());
  const scroll = useRef<ScrollView>(null);
  const [position] = useState(() => new ChatScrollPosition());
  const [prefixCount, setPrefixCount] = useState(0);
  const [recent,setRecent]=useState<string[]>([]);
  const [expandedRecords, setExpandedRecords] = useState<Set<number>>(() => new Set());
  const [reference, setReference] = useState<{seq:number; visit:number} | null>(null);
  const [hover, setHover] = useState<number | null>(null);
  const first = position.windowStart(messages.length);
  const newest = messages.at(-1)?.seq;
  function scrollTo(y: number | undefined) {
    if (y !== undefined) scroll.current?.scrollTo({y, animated:false});
  }
  function follow(enabled: boolean) {
    if (enabled) scroll.current?.scrollToEnd({animated:false});
  }
  function latest() {
    if (reference) {
      position.resetWindow(messages.length);
      showAll(false);
      setPrefixCount(0);
      setReference(null);
    }
    follow(position.latest());
  }
  function locate(seq:number, query:string) {
    const result = findChatReference(messages, String(seq));
    if (result.index===undefined) return;
    position.readFromMessage(result.index);
    setPrefixCount(0);
    showAll(false);
    setCollapsed(old=>{const next=new Set(old);next.delete(seq);return next;});
    if (messages[result.index].actor==="system") setExpandedRecords(old=>new Set(old).add(seq));
    if (query.length<=24) setRecent(old=>[query,...old.filter(q=>q!==query)].slice(0,3));
    closeSearch();
    // A fresh scroll view starts at the referenced row, even on a repeat search after scrolling away.
    setReference(previous => ({seq:result.seq, visit:(previous?.visit ?? 0) + 1}));
  }
  function toggleHistory() {
    if (all) {
      setPrefixCount(0);
      position.resetWindow(messages.length);
      latest();
    } else if (first > 0) {
      position.beginPrepend();
      setPrefixCount(first);
    }
    showAll(!all);
  }
  function toggleCard(seq: number) {
    position.pauseFollowing();
    setCollapsed(previous => {
      const next = new Set(previous);
      if (next.has(seq)) next.delete(seq);
      else next.add(seq);
      return next;
    });
  }
  function toggleRecord(seq: number) {
    position.pauseFollowing();
    setExpandedRecords(previous => {
      const next = new Set(previous);
      if (next.has(seq)) next.delete(seq);
      else next.add(seq);
      return next;
    });
  }
  useLayoutEffect(() => {
    follow(position.canFollow());
  }, [newest, position]);
  const dark = statusPalette(c).dim;
  const colorFor = useMemo(() => chatAuthorColors(messages, dark), [messages, dark]);
  const [today, setToday] = useState(() => new Date());
  useEffect(() => {
    const midnight = new Date(today);
    midnight.setHours(24, 0, 0, 0);
    const timer = setTimeout(() => setToday(new Date()), Math.max(0, midnight.getTime() - Date.now()));
    return () => clearTimeout(timer);
  }, [today]);
  const firstLine = (text: string) => text.split(/ · |[\r\n]/, 1)[0];
  const blue = statusPalette(c).running;
  const nodeAvatar = (id: string | null | undefined, fallback: string) => chatAvatar(c, nodes.find(node => node.id === id), profiles, dark, fallback);
  function recipients(m: Message, color: string) {
    if (!m.target) return null;
    return <View style={{flexDirection:"row", alignItems:"center", gap:6}}>
      <Text numberOfLines={1} style={{flexShrink:1, color, fontSize:12, lineHeight:16}}>
        {m.target === broadcastTarget ? tr("@全员") : recipientLabel(m.target, agents)}</Text>
      <ReceiptMark c={c} color={color} message={m}/>
    </View>;
  }
  // Hovering a card swaps its avatar for the arrow that says what a press does.
  function lead(m: Message, avatar: ReactNode, open: boolean) {
    return hover === m.seq ? <Icon name={open ? "ChevronUp" : "ChevronDown"} size={16} color={c.foregroundMuted}/> : avatar;
  }
  function hoverProps(m: Message) {
    return {onHoverIn:() => setHover(m.seq), onHoverOut:() => setHover(seq => seq === m.seq ? null : seq)};
  }
  function row(m: Message, index: number, list: readonly Message[]) {
    const selected = reference?.seq === m.seq;
    const time = formatChatTime(m.at, today);
    if (m.actor === "system") {
      const expanded = expandedRecords.has(m.seq);
      const request = m.autoReview && !m.autoReview.report ? m.autoReview : undefined;
      const status = request && reviewStatus(m);
      const text = request ? request.minutes ? tr("系统自动复核 · 第 {n} 次 · Agent 已连续运行 {minutes} 分钟未汇报",{n:request.review,minutes:request.minutes}) :
        tr("系统自动复核 · 第 {n} 次",{n:request.review}) : shownText(m);
      return <Pressable key={m.seq} accessibilityRole="button" accessibilityLabel={tr("流程记录 #{seq} · {by}",{seq:m.seq,by:m.by})} aria-expanded={expanded}
        onPress={() => {if (!hasTextSelection(Platform.OS)) toggleRecord(m.seq);}} {...hoverProps(m)}
        style={{gap:2, paddingTop:2, paddingBottom:expanded ? 6 : 2, paddingHorizontal:12, borderRadius:8, backgroundColor:selected ? c.surface2 : c.surface0,
          ...(list[index - 1]?.actor === "system" ? {marginTop:recordGap - rowGap} : {}),
          ...(selected ? {borderLeftWidth:2, borderLeftColor:c.accent} : {})}}>
        <View style={{flexDirection:"row", alignItems:"center", gap:8, paddingVertical:2}}>
          <Text style={{color:selected ? c.accent : c.foregroundMuted, fontSize:12, lineHeight:17}}>#{m.seq}</Text>
          {lead(m, <ProfileAvatar c={c} source="flow"/>, expanded)}
          <Text testID="flow-chat-author" numberOfLines={1} style={{color:c.foregroundMuted, fontSize:12, lineHeight:17, flexShrink:1}}>{tr("流程 · {by}",{by:shownAuthor(m.by)})}</Text>
          <Text numberOfLines={1} style={{color:c.foreground, fontSize:12, lineHeight:17, flexShrink:2}}>{request ? text : firstLine(text)}</Text>
          {status && <Text testID={"flow-review-" + status} numberOfLines={1} style={{flexShrink:0, fontSize:12, lineHeight:17,
            color:status === "missed" ? c.statusWarning : status === "waiting" ? blue : c.foregroundMuted}}>
            {status === "reported" ? tr("已汇报") : status === "waiting" ? tr("等待汇报") : tr("未汇报")}</Text>}
          <Text testID="flow-chat-time" style={{marginLeft:"auto", paddingLeft:8, color:c.foregroundMuted, fontSize:12, lineHeight:17}}>{time}</Text>
        </View>
        {expanded && <Text selectable style={{color:c.foregroundMuted, fontSize:12, lineHeight:20}}>{text}</Text>}
      </Pressable>;
    }
    if (m.actor === "user") {
      const ink = c.foreground;
      return <View key={m.seq} style={{flexDirection:"row"}}>
        <View style={{width:32, flexShrink:0}}/>
        <View style={{flex:1, minWidth:0, gap:6, paddingVertical:10, paddingHorizontal:14, borderRadius:16, borderTopRightRadius:2, backgroundColor:c.surface2,
          ...(selected ? {borderWidth:1, borderColor:c.accent} : {})}}>
          <View style={{flexDirection:"row", alignItems:"center", gap:8}}>
            <Text selectable style={{color:c.foregroundMuted, fontSize:12, lineHeight:17}}>#{m.seq}</Text>
            <Text testID="flow-chat-author" numberOfLines={1} style={{flexShrink:1, color:colorFor(m), fontSize:12, lineHeight:17}}>{shownAuthor(m.by)}</Text>
            <Text testID="flow-chat-time" style={{marginLeft:"auto", color:c.foregroundMuted, fontSize:12, lineHeight:17}}>{time}</Text>
          </View>
          {recipients(m, ink)}
          <Text selectable style={{color:ink, fontSize:15, lineHeight:21}}>{shownText(m)}</Text>
        </View>
      </View>;
    }
    const author = colorFor(m) ?? c.foregroundMuted;
    const folded = collapsed.has(m.seq);
    const report = m.autoReview?.report ? m.autoReview : undefined;
    const summary = report ? tr("系统自动复核汇报 · 第 {n} 次",{n:report.review}) : firstLine(shownText(m));
    return <Pressable key={m.seq} accessibilityRole="button" accessibilityLabel={(folded ? tr("展开") : tr("收起")) + ` #${m.seq} · ${m.by}`} aria-expanded={!folded}
      onPress={() => {if (!hasTextSelection(Platform.OS)) toggleCard(m.seq);}} {...hoverProps(m)}
      style={{gap:4, paddingTop:4, paddingBottom:folded ? 4 : 8, paddingHorizontal:12, borderRadius:8, backgroundColor:selected ? c.surface2 : c.surface1,
        ...(selected ? {borderLeftWidth:2, borderLeftColor:c.accent} : {})}}>
      {/* The header line takes the flow record's type and band, so every message in the room starts the same way: its number, then its avatar. */}
      <View style={{flexDirection:"row", alignItems:"center", gap:8, paddingVertical:4}}>
        <Text selectable style={{color:selected ? c.accent : c.foregroundMuted, fontSize:12, lineHeight:17}}>#{m.seq}</Text>
        {lead(m, nodeAvatar(m.node, author), !folded)}
        <Text testID="flow-chat-author" numberOfLines={1} style={{flexShrink:folded ? 0 : 1, maxWidth:folded ? "45%" : undefined, color:author,
          fontSize:12, lineHeight:17}}>{m.by}</Text>
        {folded && <Text numberOfLines={1} style={{flex:1, minWidth:0, color:c.foregroundMuted, fontSize:12, lineHeight:17}}>{summary}</Text>}
        <Text testID="flow-chat-time" style={{marginLeft:"auto", paddingLeft:8, color:c.foregroundMuted, fontSize:12, lineHeight:17}}>{time}</Text>
      </View>
      {!folded && recipients(m, blue)}
      {!folded && (report?.report ? <ReviewReportCard c={c} review={report.review} report={report.report}/> :
        <Text selectable style={{color:c.foreground, fontSize:15, lineHeight:21}}>{shownText(m)}</Text>)}
    </Pressable>;
  }
  return <View style={{flex:1, minHeight:0}}>
    {finding && <ChatSearch c={c} messages={messages} recent={recent} select={locate} close={closeSearch}/>}
    {reference && <View style={{flexDirection:"row",paddingHorizontal:16,alignItems:"center",paddingVertical:6,borderBottomWidth:1,borderColor:c.border}}>
      <Text style={{flex:1,color:c.foregroundMuted,fontSize:12}}>#{reference.seq}</Text>
      <Button c={c} size="sm" title={tr("返回最新")} tone="ghost" icon="ArrowDown" onPress={latest}/>
    </View>}
    <PaneScroll key={reference?.visit ?? 0} ref={scroll} testID="flow-chat-scroll" gap={rowGap} scrollEventThrottle={16}
      onLayout={event => follow(position.viewportChanged(event.nativeEvent.layout.height))}
      onContentSizeChange={(_, height) => follow(position.contentChanged(height))}
      onScroll={({nativeEvent:{contentOffset, layoutMeasurement, contentSize}}) =>
        position.scrolled(contentOffset.y, layoutMeasurement.height, contentSize.height)}>
      {header}
      {(all ? messages.length > recentChatLimit || prefixCount > 0 : first > 0) && <View style={{alignItems:"center"}}>
        <Button c={c} size="sm" tone="ghost" icon={all ? "ChevronDown" : "ChevronUp"} title={all ? tr("仅看最近消息") : tr("展开全部消息")} onPress={toggleHistory}/></View>}
      {all && prefixCount > 0 && <View style={{gap:rowGap}}
        onLayout={event => scrollTo(position.prepended(event.nativeEvent.layout.height + rowGap))}>
        {messages.slice(0, prefixCount).map(row)}
      </View>}
      {messages.slice(all ? prefixCount : first).map(row)}
      {children(latest)}
    </PaneScroll>
  </View>;
}
