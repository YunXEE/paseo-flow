import { useEffect, useId, useRef } from "react";
import { Platform, Text, View, Pressable } from "react-native";
import { useAgentChanges } from "./agent-changes";
import { type PluginButtonContentProps, type PluginButtonIconProps, type PluginClientContext, type PluginButtonRegistration } from "@getpaseo/plugin/client";
import { Icon } from "@getpaseo/plugin/client/ui";
import { formatBytes } from "../shared/changes";
import { projectModeRpc } from "../shared/project-mode";
import { observeProjectSettings } from "./project-mode";
import { gitPillTargets } from "./pill-eligibility";
import { agentCommitLines, agentPillLabel, agentPillTokens, type PillToken } from "./pill-model";
import { observePillTargets } from "./pill-targets";
import { sidebarAgentInput } from "./sidebar-agent-input";
import { useFlowVisibility } from "./flow-delivery-visibility";
import { adaptAgentComposerPill, installAgentComposerDiffStyle, readyAgentDiffMarker, type AgentPillBridge } from "./web";

type Publish = (label: string, title: string) => void;
function AgentPillIndicator(props: PluginButtonIconProps & { publish: Publish }) {
  return props.context === "agent" ? <AgentPillIndicatorBody {...props} /> : <Icon name="GitCompareArrows" size={props.size} color={props.color} />;
}
function AgentPillIndicatorBody(props: Extract<PluginButtonIconProps, { context: "agent" }> & { publish: Publish }) {
  const { ref: element, visible } = useFlowVisibility();
  const { query, agent } = useAgentChanges(props, visible), bridge = useRef<AgentPillBridge | null>(null);
  const instance = useId(), markerPrefix = query.data ? readyAgentDiffMarker : "categorized-agent-pill-";
  const marker = `${markerPrefix}${props.host.id}:${props.agentId}:${instance}`, c = props.theme.colors;
  useEffect(() => {
    if (!visible) return;
    bridge.current = adaptAgentComposerPill(props.layout.platform, element.current, c);
    return () => { bridge.current?.dispose(); bridge.current = null; };
  }, [visible, element, props.layout.platform, marker, c.foregroundMuted, c.statusSuccess, c.statusDanger]);
  useEffect(() => {
    if (!visible) return;
    if (query.data) {
      const tokens = agentPillTokens(query.data), label = agentPillLabel(tokens);
      const scope = query.data.taskName ? `Flow 任务 · ${query.data.taskName}（含子代理）` : `当前 Agent\n${agentCommitLines(agent?.title || props.agentId)}`;
      props.publish(label, `${scope}\n${label}\n未 Push 提交与未提交修改的净变化，点击查看详情${query.error ? "\n更新失败，保留上次结果" : ""}`);
      bridge.current?.update(label, tokens);
    } else {
      props.publish(query.error ? "更改读取失败" : "更改读取中…", query.error?.message || "当前 Agent 的更改与未 Push Commit");
      bridge.current?.update(null, []);
    }
  }, [visible, query.data, query.error, agent?.title, props.agentId, props.publish, marker, c.foregroundMuted, c.statusSuccess, c.statusDanger]);
  return <View ref={element} collapsable={false} testID={marker}><Icon name="GitCompareArrows" size={props.size} color={props.color} /></View>;
}
function AgentPillDetails(props: PluginButtonContentProps & { openDetails(): void }) {
  return props.context === "agent" ? <AgentPillDetailsBody {...props} /> : null;
}
function AgentPillDetailsBody(props: Extract<PluginButtonContentProps, { context: "agent" }> & { openDetails(): void }) {
  const { query, agent } = useAgentChanges(props), c = props.theme.colors, data = query.data;
  const text = { color: c.foreground, fontSize: 12 }, muted = { color: c.foregroundMuted, fontSize: 11 };
  const tones = { added: c.statusSuccess, deleted: c.statusDanger, binary: "#C4B5FD", muted: c.foregroundMuted };
  return <View style={{ gap: 10, minWidth: props.layout.compact ? 0 : 290, maxWidth: 480 }}>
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
    <Pressable accessibilityRole="button" onPress={() => { props.close(); props.openDetails(); }} style={{ paddingVertical: 7 }}><Text style={{ ...text, color: c.accent }}>打开 Agent 更改面板 →</Text></Pressable>
  </View>;
}
export function contributeAgentPills(client: PluginClientContext) {
  const stopDiffStyle = installAgentComposerDiffStyle(Platform.OS);
  const pills = new Map<string, { workspaceId: string; registration: PluginButtonRegistration }>();
  const remove = (id: string) => { pills.get(id)?.registration.remove(); pills.delete(id); };
  const eligible = gitPillTargets(async (cwd, workspaceId) => (await client.rpc(projectModeRpc, {cwd, workspaceId})).aggregateCommits, (agent) => {
    if (!agent.workspaceId || pills.get(agent.id)?.workspaceId === agent.workspaceId) return;
    remove(agent.id);
    const workspaceId = agent.workspaceId, agentId = agent.id;
    let registration: PluginButtonRegistration;
    let shownLabel = "更改读取中…", shownTitle = "当前 Agent 的更改与未 Push Commit";
    const publish: Publish = (label, title) => {
      if (label === shownLabel && title === shownTitle) return;
      registration.update({ label, title });
      shownLabel = label;
      shownTitle = title;
    };
    const openDetails = () => client.openPanel("agent-changes", { workspaceId, agentId, location: "explorer" });
    registration = client.addComposerPill({ id: "agent-changes", workspaceId, agentId, button: {
      title: shownTitle, label: shownLabel,
      icon: (props) => <AgentPillIndicator {...props} publish={publish} />,
      behavior: { kind: "popover", Content: (props) => <AgentPillDetails {...props} openDetails={openDetails} /> },
    } });
    pills.set(agentId, { workspaceId, registration });
  }, remove);
  const input = sidebarAgentInput.source();
  let disposed = false, stopSettings: (() => void) | undefined;
  void client.paseo.hosts.list().then(({self}) => {
    if (disposed) return;
    input.attach(self.serverId);
    stopSettings = observeProjectSettings(client, self.serverId, eligible.refresh);
  }, () => {});
  const stop = observePillTargets(options => client.paseo.agents.list(options), agent => {
    input.set(agent.id, !!agent.pendingPermissions?.length);
    eligible.check(agent);
  }, id => {
    input.set(id, false);
    eligible.remove(id);
  });
  const timer=setInterval(eligible.refresh,45000);
  return () => { disposed = true; clearInterval(timer); stop(); input.dispose(); eligible.dispose(); stopSettings?.();
    for (const id of [...pills.keys()]) remove(id); stopDiffStyle(); };
}
