import { Platform, Text, View, Pressable, ScrollView as NativeScrollView } from "react-native";
import { useAgentChanges } from "./agent-changes";
import { useAgent, useWorkspace, type PluginClientContext, type PluginComposerPillItemProps, type PluginComposerPillPopoverProps } from "@getpaseo/plugin/client";
import { ComposerPill, Icon, ScrollView as PopoverScrollView } from "@getpaseo/plugin/client/ui";
import { formatBytes } from "../shared/changes";
import { observeProjectSettings, useProjectMode } from "./project-mode";
import { agentCommitLines, agentPillLabel, agentPillTokens, type PillToken } from "./pill-model";
import { observePillTargets } from "./pill-targets";
import { sidebarAgentInput } from "./sidebar-agent-input";
import { installAgentComposerDiffStyle, readyAgentDiffMarker } from "./web";

function AgentPillDetailsBody(props: Pick<PluginComposerPillPopoverProps,"workspaceId"|"agentId"|"host"|"theme"|"layout"|"close"> & { openDetails(): void }) {
  const { query, agent } = useAgentChanges(props), c = props.theme.colors, data = query.data;
  const text = { color: c.foreground, fontSize: 12 }, muted = { color: c.foregroundMuted, fontSize: 11 };
  const tones = { added: c.statusSuccess, deleted: c.statusDanger, binary: "#C4B5FD", muted: c.foregroundMuted };
  const Scroller = PopoverScrollView ?? NativeScrollView;
  return <View style={{ flexShrink:1, minHeight:0, minWidth: props.layout.compact ? 0 : 290, maxWidth: 480 }}>
    <Scroller style={{flexShrink:1,minHeight:0}} contentContainerStyle={{gap:10,padding:12}}>
    <Text style={{ ...text, fontWeight: "700" }}>{data?.taskName ? "Flow 任务更改（含子代理）" : "当前 Agent 更改"}</Text>
    <Text style={text}>{data?.taskName ?? agentCommitLines(agent?.title || props.agentId)}</Text>
    <Text style={muted}>未 Push 提交＋未提交修改的净变化</Text>
    {query.error ? <Text style={{ ...muted, color: c.statusDanger }}>{query.error.message}{data ? "（保留上次结果）" : ""}</Text> : null}
    {!data && !query.error ? <Text style={muted}>读取中…</Text> : null}
    {data ? <>
      <View style={{ flexDirection: "row", flexWrap: "nowrap", gap: 4 }}>{agentPillTokens(data).map((token: PillToken, i) => <Text key={i} style={{ ...text, color: tones[token.tone], fontWeight: token.bold ? "700" : "400" }}>{token.text}</Text>)}</View>
      {data.summaries.filter((s) => s.category === "code" || s.category === "binary").map((s) => <View key={s.category} style={{ gap: 4 }}>
        <Text style={text}>{s.category === "code" ? "代码" : "二进制"} · {s.changed} 个文件</Text>
        {s.category === "binary" ? <>
          <Text style={muted}><Text style={{ color: c.statusSuccess }}>A {s.addedFiles}</Text>　<Text style={{ color: c.statusDanger }}>D {s.deletedFiles}</Text>　<Text style={{ color: "#F59E0B" }}>E {s.editedFiles}</Text></Text>
          <Text style={muted}>{formatBytes(s.beforeBytes)} → {formatBytes(s.afterBytes)}</Text>
        </> : null}
      </View>)}
      {data.lfsSummary ? <Text style={muted}>其中 LFS · {data.lfsSummary.changed} 个文件 · {formatBytes(data.lfsSummary.beforeBytes)} → {formatBytes(data.lfsSummary.afterBytes)}</Text> : null}
      <Text style={{ ...text, fontWeight: "600" }}>未 Push Commit · {data.unpushedCount}</Text>
      {data.commits.slice(0, 20).map((commit) => <View key={commit.hash} style={{ gap: 2 }}><Text style={text}>{commit.title}</Text><Text style={muted}>{commit.hash.slice(0, 8)} · {commit.date}</Text></View>)}
      {data.unpushedCount === 0 ? <Text style={muted}>当前{data.taskName ? "任务" : " Agent"}没有未 Push 的提交。</Text> : null}
      {data.unpushedCount > 20 ? <Text style={muted}>显示最近 20 条，完整记录请查看右侧面板。</Text> : null}
      {data.missingTitles.map((title) => <Text key={title} style={muted}>待提交 · {title}</Text>)}
    </> : null}
    </Scroller>
    <Pressable accessibilityRole="button" onPress={() => { props.close(); props.openDetails(); }} style={{ padding: 10, borderTopWidth:1,borderColor:c.border }}><Text style={{ ...text, color: c.accent }}>打开 Agent 更改面板 →</Text></Pressable>
  </View>;
}
function VisibleAgentPill(props:PluginComposerPillItemProps & {openDetails:()=>void}) {
  const cwd=useAgent(props.agentId,a=>a.cwd) || "";
  const directory=useWorkspace(props.workspaceId,w=>w.directory);
  const mode=useProjectMode(props.host.id,cwd || directory || "",props.workspaceId);
  const enabled=mode.data?.aggregateCommits===true;
  const {query,agent}=useAgentChanges(props,enabled);
  if (!enabled) return null;
  if (!query.data) return <ComposerPill icon="GitCompareArrows" label={query.error?"更改读取失败":"更改读取中…"} onPress={props.openDetails}/>;
  const c=props.theme.colors, tokens=agentPillTokens(query.data);
  const title=(query.data.taskName ?? agent?.title ?? props.agentId)+" · "+agentPillLabel(tokens)+(query.error?" · 更新失败，保留上次结果":"");
  // ComposerPill's label accepts only a string. Own this multicolour label inside the registered item.
  return <Pressable testID={readyAgentDiffMarker+props.agentId} accessibilityRole="button" accessibilityLabel={title}
    onPress={props.openDetails} style={({pressed})=>({flexDirection:"row",alignItems:"center",gap:4,
      flexShrink:0,borderWidth:1,borderRadius:16,borderColor:c.border,paddingHorizontal:10,minHeight:30,backgroundColor:pressed?c.surface2:c.surface1})}>
    <Icon name="GitCompareArrows" size={13} color={c.foregroundMuted}/>
    {tokens.map((token,i)=><Text key={i} style={{fontSize:12,fontWeight:token.bold?"700":"400",
      color:token.tone==="added"?c.statusSuccess:token.tone==="deleted"?c.statusDanger:token.tone==="binary"?"#C4B5FD":c.foregroundMuted}}>{token.text}</Text>)}
    <Icon name="ChevronUp" size={12} color={c.foregroundMuted}/>
  </Pressable>;
}

export function contributeAgentPills(client:PluginClientContext) {
  // Paseo has no option to hide its own diff pill. A stylesheet hides it only in a composer track
  // that already shows this item's ready marker, so a changed host markup leaves both pills visible.
  const stopDiffStyle=installAgentComposerDiffStyle(Platform.OS);
  function Details(p:PluginComposerPillPopoverProps) {
    return <AgentPillDetailsBody {...p} openDetails={()=>client.workspaceLayout(p.workspaceId).open(
      {panelId:"agent-changes",params:{agentId:p.agentId}},{placement:{type:"explorer"}})}/>;
  }
  const stopItem=client.addComposerPillItem({id:"agent-changes",title:"Agent 更改",
    Component:p=><VisibleAgentPill {...p} openDetails={()=>p.openPopover(Details)}/>});
  const input=sidebarAgentInput.source();
  let stopSettings:(()=>void)|undefined;
  const stop = observePillTargets(options => client.paseo.agents.list(options), agent => {
    input.set(agent.id, !!agent.pendingPermissions?.length);
  }, id => {
    input.set(id, false);
  });
  return {
    attach(host:string) {
      input.attach(host);
      // Project mode queries follow this host's settings revision.
      stopSettings=observeProjectSettings(client,host,()=>{});
    },
    dispose() { stop();input.dispose();stopSettings?.();stopItem();stopDiffStyle(); },
  };
}
