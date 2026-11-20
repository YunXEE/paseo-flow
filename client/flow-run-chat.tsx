import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { ScrollView, Text, View } from "react-native";
import type { Message } from "../shared/flow";
import { ChatScrollPosition, recentChatLimit } from "./flow-chat-scroll";
import { chatAuthorColors, formatChatTime } from "./flow-history";
import { statusPalette } from "./status-colors";
import { Button, Label, type Colors } from "./flow-ui";

const rowGap = 10;

interface Props {
  c: Colors;
  messages: Message[];
  all: boolean;
  showAll: (all: boolean) => void;
  confirming: boolean;
  header: ReactNode;
  children: (afterSend: () => void) => ReactNode;
}

export function RunChat({c, messages, all, showAll, confirming, header, children}: Props) {
  const scroll = useRef<ScrollView>(null);
  const [position] = useState(() => new ChatScrollPosition());
  const [prefixCount, setPrefixCount] = useState(0);
  const first = position.windowStart(messages.length);
  const newest = messages.at(-1)?.seq;
  function scrollTo(y: number | undefined) {
    if (y !== undefined) scroll.current?.scrollTo({y, animated:false});
  }
  function follow(enabled: boolean) {
    if (enabled) scroll.current?.scrollToEnd({animated:false});
  }
  function latest() {
    follow(position.latest());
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
    return <View key={m.seq} style={{padding:7, borderRadius:5, backgroundColor:system ? c.surface0 : c.surface1, gap:3}}>
      <Label c={c} muted><Text testID="flow-chat-author" style={{color:colorFor(m) ?? c.foregroundMuted}}>{system ? "流程 · " : ""}{m.by}</Text>
        {"　"}<Text testID="flow-chat-time">{formatChatTime(m.at, today)}</Text></Label>
      <Text selectable style={{color:system ? c.foregroundMuted : c.foreground, fontSize:13}}>{m.text}</Text>
    </View>;
  }
  return <ScrollView ref={scroll} testID="flow-chat-scroll" style={{flex:1, minHeight:0}} keyboardShouldPersistTaps="handled"
    contentContainerStyle={{padding:12, gap:rowGap}} scrollEventThrottle={16}
    onLayout={event => follow(position.viewportChanged(event.nativeEvent.layout.height))}
    onContentSizeChange={(_, height) => follow(position.contentChanged(height))}
    onScroll={({nativeEvent:{contentOffset, layoutMeasurement, contentSize}}) =>
      position.scrolled(contentOffset.y, layoutMeasurement.height, contentSize.height)}>
    {header}
    {(all ? messages.length > recentChatLimit : first > 0) && <Button c={c} title={all ? "仅看最近消息" : "展开全部消息"} onPress={toggleHistory}/>}
    {all && prefixCount > 0 && <View style={{gap:rowGap}}
      onLayout={event => scrollTo(position.prepended(event.nativeEvent.layout.height + rowGap))}>
      {messages.slice(0, prefixCount).map(row)}
    </View>}
    {messages.slice(all ? prefixCount : first).map(row)}
    {children(latest)}
  </ScrollView>;
}
