import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Platform, Pressable, ScrollView, Text, View } from "react-native";
import { Icon } from "@getpaseo/plugin/client/ui";
import { broadcastTarget, type FlowNode, type Message, type ProfileChoice } from "../shared/flow";
import { ChatScrollPosition, findChatReference, recentChatLimit } from "./flow-chat-scroll";
import { recipientLabel } from "./flow-chat-target";
import { chatAuthorColors, formatChatTime, shownAuthor, shownText } from "./flow-history";
import { statusPalette } from "./status-colors";
import { Button, Input, ProfileAvatar, type Colors } from "./flow-ui";
import { identityColor } from "./profile-identity";
import { hasTextSelection } from "./web";
import { tr } from "./i18n";

const rowGap = 10;

interface Props {
  c: Colors;
  messages: Message[];
  nodes: readonly FlowNode[];
  // Live profiles first, then the run's snapshot. They give each agent its icon and color.
  profiles?: readonly Pick<ProfileChoice, "id" | "icon" | "color">[];
  all: boolean;
  showAll: (all: boolean) => void;
  // The message lookup line shows while the room's search button is on. Turning it off returns to the latest messages.
  finding: boolean;
  header: ReactNode;
  children: (afterSend: () => void) => ReactNode;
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
    <View style={{width:12, height:12, borderRadius:6, borderWidth:1, borderColor:color, backgroundColor:done ? color : "transparent",
      alignItems:"center", justifyContent:"center"}}>
      {done && <Icon name="Check" size={8} color={c.surface0}/>}
    </View>
  </View>;
}

export function RunChat({c, messages, nodes, profiles, all, showAll, finding, header, children}: Props) {
  const agents = useMemo(() => nodes.filter(node => node.kind === "agent").map(({id, name}) => ({id, name})), [nodes]);
  const [collapsed, setCollapsed] = useState<Set<number>>(() => new Set());
  const scroll = useRef<ScrollView>(null);
  const [position] = useState(() => new ChatScrollPosition());
  const [prefixCount, setPrefixCount] = useState(0);
  const [query, setQuery] = useState("");
  const [lookupError, setLookupError] = useState("");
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
      setQuery("");
      setLookupError("");
    }
    follow(position.latest());
  }
  function locate() {
    const result = findChatReference(messages, query);
    if (result.error !== undefined) {
      setLookupError(result.error);
      return;
    }
    position.readFromMessage(result.index);
    setPrefixCount(0);
    showAll(false);
    setLookupError("");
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
  const wasFinding = useRef(finding);
  useLayoutEffect(() => {
    if (wasFinding.current && !finding) {
      if (reference) latest();
      setQuery("");
      setLookupError("");
    }
    wasFinding.current = finding;
  }, [finding]);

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
      <Text numberOfLines={1} style={{flexShrink:1, color, fontSize:11, lineHeight:16}}>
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
  function row(m: Message) {
    const selected = reference?.seq === m.seq;
    const time = formatChatTime(m.at, today);
    if (m.actor === "system") {
      const expanded = expandedRecords.has(m.seq);
      return <Pressable key={m.seq} accessibilityRole="button" accessibilityLabel={tr("流程记录 #{seq} · {by}",{seq:m.seq,by:m.by})} aria-expanded={expanded}
        onPress={() => {if (!hasTextSelection(Platform.OS)) toggleRecord(m.seq);}} {...hoverProps(m)}
        style={{gap:4, paddingTop:4, paddingBottom:expanded ? 8 : 4, paddingHorizontal:12, borderRadius:8, backgroundColor:selected ? c.surface2 : c.surface0,
          ...(selected ? {borderLeftWidth:3, borderLeftColor:c.accent} : {})}}>
        <View style={{flexDirection:"row", alignItems:"center", gap:8, paddingVertical:4}}>
          <Text style={{color:selected ? c.accent : c.foregroundMuted, fontSize:11, lineHeight:17}}>#{m.seq}</Text>
          {lead(m, <ProfileAvatar c={c} source="flow"/>, expanded)}
          <Text testID="flow-chat-author" numberOfLines={1} style={{color:c.foregroundMuted, fontSize:11, lineHeight:17, flexShrink:1}}>{tr("流程 · {by}",{by:shownAuthor(m.by)})}</Text>
          <Text numberOfLines={1} style={{color:c.foreground, fontSize:11, lineHeight:17, flexShrink:2}}>{firstLine(shownText(m))}</Text>
          <Text testID="flow-chat-time" style={{marginLeft:"auto", paddingLeft:8, color:c.foregroundMuted, fontSize:11, lineHeight:17}}>{time}</Text>
        </View>
        {expanded && <Text selectable style={{color:c.foregroundMuted, fontSize:12, lineHeight:20}}>{shownText(m)}</Text>}
      </Pressable>;
    }
    if (m.actor === "user") {
      const ink = c.accentForeground;
      return <View key={m.seq} style={{flexDirection:"row"}}>
        <View style={{width:32, flexShrink:0}}/>
        <View style={{flex:1, minWidth:0, gap:4, paddingTop:4, paddingBottom:8, paddingHorizontal:12, borderRadius:8, backgroundColor:c.accent,
          ...(selected ? {borderWidth:2, borderColor:c.foreground} : {})}}>
          <View style={{flexDirection:"row", alignItems:"center", gap:8, paddingVertical:4}}>
            <Text selectable style={{color:ink, opacity:.85, fontSize:11, lineHeight:17}}>#{m.seq}</Text>
            <Text testID="flow-chat-author" numberOfLines={1} style={{flexShrink:1, color:ink, fontSize:11, lineHeight:17}}>{shownAuthor(m.by)}</Text>
            <Text testID="flow-chat-time" style={{marginLeft:"auto", color:ink, opacity:.85, fontSize:11, lineHeight:17}}>{time}</Text>
          </View>
          {recipients(m, ink)}
          <Text selectable style={{color:ink, opacity:.92, fontSize:12, lineHeight:22}}>{shownText(m)}</Text>
        </View>
      </View>;
    }
    const author = colorFor(m) ?? c.foregroundMuted;
    const folded = collapsed.has(m.seq);
    return <Pressable key={m.seq} accessibilityRole="button" accessibilityLabel={(folded ? tr("展开") : tr("收起")) + ` #${m.seq} · ${m.by}`} aria-expanded={!folded}
      onPress={() => {if (!hasTextSelection(Platform.OS)) toggleCard(m.seq);}} {...hoverProps(m)}
      style={{gap:4, paddingTop:4, paddingBottom:folded ? 4 : 8, paddingHorizontal:12, borderRadius:8, backgroundColor:selected ? c.surface2 : c.surface1,
        ...(selected ? {borderLeftWidth:3, borderLeftColor:c.accent} : {})}}>
      {/* The header line takes the flow record's type and band, so every message in the room starts the same way: its number, then its avatar. */}
      <View style={{flexDirection:"row", alignItems:"center", gap:8, paddingVertical:4}}>
        <Text selectable style={{color:selected ? c.accent : c.foregroundMuted, fontSize:11, lineHeight:17}}>#{m.seq}</Text>
        {lead(m, nodeAvatar(m.node, author), !folded)}
        <Text testID="flow-chat-author" numberOfLines={1} style={{flexShrink:folded ? 0 : 1, maxWidth:folded ? "45%" : undefined, color:author,
          fontSize:11, lineHeight:17}}>{m.by}</Text>
        {folded && <Text numberOfLines={1} style={{flex:1, minWidth:0, color:c.foregroundMuted, fontSize:11, lineHeight:17}}>{firstLine(shownText(m))}</Text>}
        <Text testID="flow-chat-time" style={{marginLeft:"auto", paddingLeft:8, color:c.foregroundMuted, fontSize:11, lineHeight:17}}>{time}</Text>
      </View>
      {!folded && recipients(m, blue)}
      {!folded && <Text selectable style={{color:c.foreground, fontSize:12, lineHeight:22}}>{shownText(m)}</Text>}
    </Pressable>;
  }
  return <View style={{flex:1, minHeight:0}}>
    {finding && <View style={{paddingHorizontal:16, paddingVertical:6, gap:4, borderBottomWidth:1, borderColor:c.border}}>
      <View style={{flexDirection:"row", alignItems:"center", gap:4}}>
        <Input c={c} size="sm" autoFocus accessibilityLabel={tr("群聊消息序号")} value={query} onChangeText={text => {setQuery(text); setLookupError("");}}
          placeholder={tr("消息序号 #123")} returnKeyType="search" onSubmitEditing={locate} style={{flex:1, minWidth:0, maxWidth:200}}/>
        <Button c={c} size="sm" title={tr("定位")} tone="ghost" onPress={locate}/>
        {reference && <Button c={c} size="sm" title={tr("返回最新")} tone="ghost" icon="ArrowDown" onPress={latest}/>}
      </View>
      {!!lookupError && <Text accessibilityRole="alert" style={{color:c.statusDanger,fontSize:12}}>{lookupError}</Text>}
    </View>}
    <ScrollView key={reference?.visit ?? 0} ref={scroll} testID="flow-chat-scroll" style={{flex:1, minHeight:0}} keyboardShouldPersistTaps="handled"
      contentContainerStyle={{padding:16, gap:rowGap}} scrollEventThrottle={16}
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
    </ScrollView>
  </View>;
}
