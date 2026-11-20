import { useState } from "react";
import { Pressable, ScrollView, Text, View } from "react-native";
import type { PluginClientContext, PluginScreenProps } from "@getpaseo/plugin/client";
import type { RunSummary } from "../shared/flow";
import { useFlowLibraryHosts } from "./flow-library-hosts";
import { hostForeground, useHostAppearances } from "./host-appearance";
import { statusPalette } from "./status-colors";
import { useFlowVisibility } from "./flow-delivery-visibility";
import { openLibraryEntry } from "./flow-task-navigation";
import { Button, Label, Row, runStatusLabel, type Colors } from "./flow-ui";

type LibraryHost = ReturnType<typeof useFlowLibraryHosts>[number];

function LibraryRow({ c, title, owner, detail, onOpen }: { c:Colors; title:string; owner?:{name:string;color:string}; detail:string; onOpen:()=>void }) {
  return <Pressable accessibilityRole="button" accessibilityLabel={[title,owner?.name,detail].filter(Boolean).join(" · ")} onPress={onOpen}
    style={({pressed})=>({gap:4,paddingHorizontal:12,paddingVertical:9,borderWidth:1,borderColor:c.border,
      borderRadius:6,backgroundColor:pressed?c.surface2:c.surface1})}>
    <Text style={{color:c.foreground,fontSize:14,fontWeight:"600"}}>{title}</Text>
    <Text style={{color:c.foregroundMuted,fontSize:12}}>{owner && <Text style={{color:owner.color}}>{owner.name}</Text>}{owner && " · "}{detail}</Text>
  </Pressable>;
}

export function FlowLibrary({ host, theme, params, client }: PluginScreenProps & { client: PluginClientContext }) {
  const c = theme.colors;
  const {ref, visible} = useFlowVisibility<ScrollView>();
  const sources = useFlowLibraryHosts(host, client, visible);
  const appearances = useHostAppearances();
  const dark = statusPalette(c).dim;
  const selected = sources.find(s => s.id === host.id)!;
  const [creating, choose] = useState(false), [history, expandHistory] = useState(false);
  const activeHost = params.workspaceHost ?? host.id;
  const active = activeHost === host.id ? selected.workspaces.find(w => w.id === params.workspace) : undefined;
  const multiple = sources.length > 1;
  const runs = sources.flatMap(source => (source.index?.runs ?? []).map(run => ({ source, run })))
    .sort((a, b) => b.run.started.localeCompare(a.run.started));
  const live = runs.filter(({ run }) => run.status === "active");
  const waiting = runs.filter(({ run }) => run.status === "ready" || run.status === "closing" || (run.status === "closed" && !!run.pendingArchive));
  const previous = runs.filter(({ run }) => run.status === "closed" && !run.pendingArchive);
  const drawings = sources.flatMap(source => (source.index?.drawings ?? []).map(drawing => ({ source, drawing })));
  const complete = sources.every(s => s.index && !s.error);

  function open(source: LibraryHost, parameters: Record<string, string>) {
    openLibraryEntry(host.id, client, source.id, parameters);
  }
  function ownerLabel(source: LibraryHost) {
    return multiple ? { name: source.label, color: hostForeground(appearances.get(source.id), dark, c.foregroundMuted) } : undefined;
  }
  function runRow({ source, run }: { source: LibraryHost; run: RunSummary }) {
    const detail = [source.projects.get(run.project) ?? run.project, runStatusLabel(run.status,run.pendingArchive),
      run.completed + "/" + run.total + " 节点已完成", run.status === "active" && run.decisions > 0 && run.decisions + " 处等你判断",
      new Date(run.started).toLocaleString()].filter(Boolean).join(" · ");
    return <LibraryRow key={JSON.stringify([source.id, run.id])} c={c} title={run.name} owner={ownerLabel(source)} detail={detail}
      onOpen={() => open(source, { run: run.id, project: run.project, workspace: run.workspaceId })}/>;
  }
  return <ScrollView ref={ref} testID="flow-library" style={{flex:1,backgroundColor:c.surface0}} contentContainerStyle={{padding:16,gap:16}}>
    <Row><Button c={c} title="新建 Flow" disabled={!sources.some(s => s.workspaces.length)} onPress={() => {
      if (active) open(selected, { create: "1", project: active.project, workspace: active.id });
      else choose(!creating);
    }}/><Button c={c} title={multiple ? "主机性能 · " + selected.label : "主机性能"} disabled={!selected.owner}
      onPress={() => open(selected, { section: "pulse" })}/></Row>
    {creating && <View style={{gap:5}}><Label c={c}>新建到工作区</Label>
      {sources.filter(s => s.workspaces.length).map(source => <View key={source.id} style={{gap:4}}>
        {multiple && <Label c={c} muted>{source.label}</Label>}
        <Row>{source.workspaces.map(w => <Button key={w.id} c={c} title={w.projectName + " / " + w.name}
          onPress={() => { choose(false); open(source, { create: "1", project: w.project, workspace: w.id }); }}/>)}</Row>
      </View>)}
    </View>}
    {sources.map(s => {
      if (s.error) return <Row key={s.id}><Text selectable style={{color:c.statusDanger}}>{s.label} · {s.error.message}</Text>
        <Button c={c} title={"重新读取 " + s.label} onPress={s.retry}/></Row>;
      if (!s.owner) return <Label key={s.id} c={c} muted>{s.label} · {s.status === "online" ? "工作台未连接" :
        s.status === "connecting" ? "正在连接…" : "主机未连接"}</Label>;
      return null;
    })}
    <View style={{gap:7}}><Row><Label c={c}>正在运行的 Flow</Label>{multiple && <Label c={c} muted>全部主机</Label>}</Row>
      {sources.some(s => s.loading) && <Label c={c} muted>正在读取运行记录…</Label>}
      {live.map(runRow)}{complete && !live.length && <Label c={c} muted>当前没有运行中的 Flow。</Label>}
    </View>
    {waiting.length>0&&<View style={{gap:7}}><Label c={c}>待结束与待归档</Label>{waiting.map(runRow)}</View>}
    <View style={{gap:7}}><Label c={c}>Flow 库</Label>
      {drawings.map(({source, drawing: d}) => <LibraryRow c={c} key={JSON.stringify([source.id, d.id])} title={d.name}
        owner={ownerLabel(source)} detail={[source.projects.get(d.project) ?? d.project, "v" + d.revision, d.nodes.length + " 个节点"].filter(Boolean).join(" · ")}
        onOpen={() => {
          const start = d.nodes.find(n => n.id === d.entry);
          const preferred = source.id === host.id && active?.project === d.project ? active.id : start?.kind === "agent" ? start.workspaceId : undefined;
          const workspace = source.workspaces.find(w => w.id === preferred && w.project === d.project) ?? source.workspaces.find(w => w.project === d.project);
          open(source, { drawing: d.id, project: d.project, ...(workspace ? { workspace: workspace.id } : {}) });
        }}/>)}
      {complete && !drawings.length && <Label c={c} muted>还没有保存的 Flow。</Label>}
    </View>
    {previous.length>0&&<View style={{gap:7}}><Row><Button c={c} title={(history?"收起":"查看")+"运行历史 · "+previous.length} onPress={()=>expandHistory(!history)}/></Row>
      {history&&previous.map(runRow)}</View>}
  </ScrollView>;
}
