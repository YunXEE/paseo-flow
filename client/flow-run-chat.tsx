import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Pressable, ScrollView, Text, TextInput, View } from "react-native";
import type { Message } from "../shared/flow";
import { ChatScrollPosition, findChatReference, recentChatLimit } from "./flow-chat-scroll";
import { recipientLabel } from "./flow-chat-target";
import { chatAuthorColors, formatChatTime } from "./flow-history";
import { statusPalette } from "./status-colors";
import { Button, Label, controlHeight, type Colors } from "./flow-ui";

const rowGap = 10;

interface Props {
  c: Colors;
  messages: Message[];
  nodes: {id:string;name:string}[];
  all: boolean;
  showAll: (all: boolean) => void;
  confirming: boolean;
  // The message lookup line shows while the room's search button is on. Turning it off returns to the latest messages.
  finding: boolean;
  header: ReactNode;
  children: (afterSend: () => void) => ReactNode;
}

export function RunChat({c, messages, nodes, all, showAll, confirming, finding, header, children}: Props) {
  const scroll = useRef<ScrollView>(null);
  const [position] = useState(() => new ChatScrollPosition());
  const [prefixCount, setPrefixCount] = useState(0);
  const [query, setQuery] = useState("");
  const [lookupError, setLookupError] = useState("");
  const [expandedRecords, setExpandedRecords] = useState<Set<number>>(() => new Set());
  const [reference, setReference] = useState<{seq:number; visit:number} | null>(null);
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
    if (confirming) {
      // The explicit end-run action opens its existing confirmation above the history.
      position.readFromTop();
      scrollTo(0);
    }
  }, [confirming, position]);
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
  function row(m: Message) {
    const system = m.actor === "system";
    const selected = reference?.seq === m.seq;
    const expanded = expandedRecords.has(m.seq);
    return <View key={m.seq} style={{paddingHorizontal:12, paddingVertical:system ? 4 : 10, borderRadius:8, backgroundColor:selected ? c.surface2 : system ? c.surface0 : c.surface1, gap:4,
      ...(selected ? {borderLeftWidth:3, borderLeftColor:c.accent} : {})}}>
      {system ? <Pressable accessibilityRole="button" accessibilityLabel={`流程记录 #${m.seq} · ${m.by}`}
        aria-expanded={expanded} onPress={() => toggleRecord(m.seq)}
        style={{flexDirection:"row", alignItems:"center", gap:7, paddingVertical:3}}>
        <Text style={{color:selected ? c.accent : c.foregroundMuted, fontSize:12}}>{expanded ? "▾" : "▸"} #{m.seq}</Text>
        <Text testID="flow-chat-author" numberOfLines={1} style={{color:c.foregroundMuted, fontSize:12, flexShrink:1}}>流程 · {m.by}</Text>
        <Text numberOfLines={1} style={{color:c.foreground, fontSize:12, maxWidth:"35%"}}>{m.text.split(/ · |[\r\n]/, 1)[0]}</Text>
        <Text testID="flow-chat-time" style={{color:c.foregroundMuted, fontSize:12}}>{formatChatTime(m.at, today)}</Text>
      </Pressable> : <Label c={c} muted><Text selectable style={{color:selected ? c.accent : c.foregroundMuted}}>#{m.seq}</Text>{"　"}
        <Text testID="flow-chat-author" style={{color:colorFor(m) ?? c.foregroundMuted}}>{m.by}</Text>
        {"　"}<Text testID="flow-chat-time">{formatChatTime(m.at, today)}</Text>
        {m.target&&<Text style={{color:statusPalette(c).running}}>　{recipientLabel(m.target,nodes)}</Text>}
        {m.nativeRecipients&&<Text>　Paseo 已接收 {Object.keys(m.deliveredTo??{}).length}/{Object.keys(m.nativeRecipients).length}
          {!!m.skippedRecipients?.length && ` · 跳过 ${m.skippedRecipients.length}`}</Text>}</Label>}
      {(!system || expanded) && <Text selectable style={{color:system ? c.foregroundMuted : c.foreground, fontSize:system ? 13 : 14, lineHeight:system ? 20 : 22}}>{m.text}</Text>}
    </View>;
  }
  return <View style={{flex:1, minHeight:0}}>
    {finding && <View style={{paddingHorizontal:16, paddingVertical:6, gap:4, borderBottomWidth:1, borderColor:c.border}}>
      <View style={{flexDirection:"row", alignItems:"center", gap:4}}>
        <TextInput autoFocus accessibilityLabel="群聊消息序号" value={query} onChangeText={text => {setQuery(text); setLookupError("");}}
          placeholder="消息序号 #123" placeholderTextColor={c.foregroundMuted} returnKeyType="search" onSubmitEditing={locate}
          style={{flex:1, minWidth:0, maxWidth:200, height:controlHeight("sm"), color:c.foreground, backgroundColor:c.surface0, borderColor:c.border,
            borderWidth:1, borderRadius:8, paddingHorizontal:10, paddingVertical:0, fontSize:13}}/>
        <Button c={c} size="sm" title="定位" tone="ghost" onPress={locate}/>
        {reference && <Button c={c} size="sm" title="返回最新" tone="ghost" icon="ArrowDown" onPress={latest}/>}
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
        <Button c={c} size="sm" tone="ghost" icon={all ? "ChevronDown" : "ChevronUp"} title={all ? "仅看最近消息" : "展开全部消息"} onPress={toggleHistory}/></View>}
      {all && prefixCount > 0 && <View style={{gap:rowGap}}
        onLayout={event => scrollTo(position.prepended(event.nativeEvent.layout.height + rowGap))}>
        {messages.slice(0, prefixCount).map(row)}
      </View>}
      {messages.slice(all ? prefixCount : first).map(row)}
      {children(latest)}
    </ScrollView>
  </View>;
}
