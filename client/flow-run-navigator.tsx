import { Text } from "./flow-theme";
import { Icon } from "./flow-icon";
import { useState } from "react";
import { Pressable, View } from "react-native";
import { useQuery } from "@tanstack/react-query";
import { useHosts } from "@getpaseo/plugin/client";
import type { Run } from "../shared/flow";
import { navigatorLogRpc, type NavigatorEntry, type NavigatorRest, type WatchedState } from "../shared/flow-navigator";
import { homeHost, useHostRpc } from "./owner-rpc";
import { Button, Card, Label, PaneBar, PaneScroll, shortTime, type Colors, type Interaction } from "./flow-ui";
import { navigatorFinding } from "./run-labels";
import { statusPalette } from "./status-colors";
import { tr, trText } from "./i18n";

const page = 40, most = 2000;

function stateLabel(state: WatchedState) {
  switch (state) {
    case "starting": return tr("正在启动");
    case "running": return tr("运行中");
    case "idle": return tr("空闲");
    case "error": return tr("出错");
    case "quota": return tr("等待额度恢复");
    case "reply": return tr("待回复");
    case "input": return tr("需要输入");
    case "delivery": return tr("待验收");
    case "decision": return tr("待判断");
    case "blocked": return tr("阻断");
    case "event": return tr("等待外部事件");
  }
}
function stateColor(c: Colors, state: WatchedState) {
  if (state === "running" || state === "starting") return c.accent;
  if (state === "error" || state === "blocked") return c.statusDanger;
  if (state === "idle" || state === "event") return c.foregroundMuted;
  return c.statusWarning;
}
function restText(rest: NavigatorRest) {
  if (rest.kind === "quota") return rest.until ? tr("只剩等待额度恢复的节点，预计 {time} 叫醒", {time:shortTime(rest.until)}) : tr("只剩等待额度恢复的节点");
  if (rest.kind === "quiet") return tr("长时间没有变化");
  return rest.nodes.length ? tr("进行中的节点都在等你处理") : tr("没有进行中的节点");
}
function entryTitle(entry: NavigatorEntry) {
  if (entry.kind === "report") return tr("第 {n} 次检查的汇报", {n:entry.check});
  if (entry.kind === "sleep") return tr("开始休眠");
  return entry.resumed ? tr("有变化，继续记录") : tr("心跳");
}

/** 领航日志: what 领航员 saw at each heartbeat, what it did and what its checks reported, newest first. */
export function RunNavigator({c, host, run, visible, select}: {c: Colors; host: string; run: Run; visible: boolean; select: (node: string) => void}) {
  const [limit, setLimit] = useState(page);
  // The host that started the run keeps the log. Its copy of the run says when the log changed; another copy asks again.
  const home = homeHost(run), read = useHostRpc(navigatorLogRpc, home), hosts = useHosts();
  const {beatAt, check} = run.navigator ?? {};
  const log = useQuery({queryKey:["flow-navigator-log", home ?? host, run.id, limit, run.status, ...(home ? [] : [beatAt, check?.number, check?.reported])],
    queryFn:() => read({run:run.id, limit}), enabled:visible, retry:false, refetchInterval:home ? 60_000 : false, placeholderData:previous => previous});
  const {data} = log, entries = data?.entries ?? [];
  const names = new Map(run.graph.nodes.map(node => [node.id, node.name.split("\n")[0]]));
  const muted = {color:c.foregroundMuted, fontSize:12, lineHeight:18} as const, plain = {color:c.foreground, fontSize:14, lineHeight:21} as const;
  function nodeName(id: string, name = names.get(id) ?? id) {
    const known = names.has(id);
    return <Pressable accessibilityRole={known ? "button" : undefined} accessibilityLabel={name} disabled={!known} onPress={() => select(id)} style={{flexShrink:1, minWidth:0}}>
      {state => <Text numberOfLines={1} style={{...plain, textDecorationLine:known && (state as Interaction).hovered ? "underline" : "none"}}>{name.split("\n")[0]}</Text>}
    </Pressable>;
  }
  function node(item: NonNullable<NavigatorEntry["nodes"]>[number]) {
    const at = item.until ? tr("预计 {time} 叫醒", {time:shortTime(item.until)}) : item.since ? tr("自 {time}", {time:shortTime(item.since)}) : "";
    const where = item.host && (hosts.find(entry => entry.serverId === item.host)?.label || item.host);
    return <View key={item.id} style={{gap:2}}>
      <View style={{flexDirection:"row", alignItems:"center", gap:8}}>
        {nodeName(item.id, item.name)}
        <Text numberOfLines={1} style={{flexShrink:0, color:stateColor(c, item.state), fontSize:12, lineHeight:18}}>{stateLabel(item.state)}</Text>
        <Text numberOfLines={1} style={{...muted, flexShrink:1}}>{[at, where].filter(Boolean).join(" · ")}</Text>
      </View>
      {!!item.error && <Text selectable style={muted}>{item.error}</Text>}
    </View>;
  }
  function row(entry: NavigatorEntry, index: number) {
    const {report} = entry, finding = entry.status && navigatorFinding(entry.status);
    const quota = entry.quota?.map(({name, window, remaining, resetsAt}) => name + " " + window + " " + remaining + "%" +
      (remaining < 100 && resetsAt ? tr("（{time} 恢复）", {time:shortTime(resetsAt)}) : "")) ?? [];
    return <View key={entry.at + ":" + entry.kind + ":" + index} testID={"flow-navigator-" + entry.kind}><Card c={c} style={{gap:8}}>
      <View style={{flexDirection:"row", alignItems:"center", gap:8}}>
        <Icon name={entry.kind === "report" ? "ClipboardCheck" : entry.kind === "sleep" ? "Moon" : "Activity"} size={14} color={c.foregroundMuted}/>
        <Text accessibilityRole="header" style={{...plain, fontWeight:"500"}}>{entryTitle(entry)}</Text>
        {finding && <Text numberOfLines={1} style={{...muted, flexShrink:0, color:statusPalette(c)[finding.status]}}>{finding.state}</Text>}
        {entry.total !== undefined && <Text numberOfLines={1} style={{...muted, flexShrink:1}}>{tr("已完成 {done}/{total}", {done:entry.done, total:entry.total})}</Text>}
        <Text style={{...muted, marginLeft:"auto"}}>{shortTime(entry.at)}</Text>
      </View>
      {entry.rest && <Text style={muted}>{restText(entry.rest)}</Text>}
      {entry.nodes?.map(node)}
      {!!entry.actions?.length && <View>{entry.actions.map((text, at) => <Text key={at} selectable style={plain}>{trText(text)}</Text>)}</View>}
      {report && <Text selectable style={plain}>{report.summary}</Text>}
      {report?.concerns.map((item, at) => <View key={at} style={{gap:2, paddingLeft:12, borderLeftWidth:2, borderLeftColor:c.statusWarning}}>
        {nodeName(item.node)}
        <Text selectable style={{...plain, color:c.foregroundMuted}}>{item.concern}</Text>
      </View>)}
      {report && !report.concerns.length && entry.status !== "attention" && <Text style={muted}>{tr("没有发现偏离")}</Text>}
      {!!entry.missed && <Text style={{...muted, color:c.statusWarning}}>{tr("第 {n} 次检查没有汇报", {n:entry.missed})}</Text>}
      {!!entry.problem && <Text selectable style={{...muted, color:c.statusWarning}}>{trText(entry.problem)}</Text>}
      {entry.kind !== "report" && !!entry.check && <Text style={muted}>{tr("已开始第 {n} 次检查", {n:entry.check})}</Text>}
      {!!quota.length && <Text style={muted}>{tr("剩余额度")}{" · "}{quota.join(" · ")}</Text>}
    </Card></View>;
  }
  const ended = run.status === "closed" || run.status === "closing";
  const now = !data ? "" : ended ? tr("本次运行已结束") : !data.enabled ? tr("领航员已关闭") : data.asleep ? tr("休眠中") + " · " + restText(data.asleep) :
    data.next ? tr("下次心跳 {time}", {time:shortTime(data.next)}) : "";
  return <View style={{flex:1, minHeight:0}}>
    <PaneBar c={c} testID="flow-run-bar" leading={<Icon name="Route" size={16} color={c.foregroundMuted}/>} title={tr("本次运行")} detail={now}/>
    <PaneScroll gap={8}>
      {log.isError && <Text style={{...muted, color:c.statusDanger}}>{trText(log.error instanceof Error ? log.error.message : String(log.error))}</Text>}
      {data?.enabled && !data.checks && <Label c={c} muted>{tr("没有选择检查方向的预设，只记录和叫醒。可在项目设置里选择。")}</Label>}
      {data && !entries.length && <Label c={c} muted>{tr("还没有日志。第一次心跳后显示在这里。")}</Label>}
      {entries.map(row)}
      {data?.more && limit < most && <View style={{alignItems:"center"}}>
        <Button c={c} size="sm" tone="ghost" icon="ChevronDown" title={tr("显示更早的日志")} disabled={log.isPlaceholderData}
          onPress={() => setLimit(old => Math.min(most, old * 4))}/></View>}
    </PaneScroll>
  </View>;
}
