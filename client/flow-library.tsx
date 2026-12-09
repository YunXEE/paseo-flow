import { useState, type ReactNode } from "react";
import { ScrollView, Text, View } from "react-native";
import { useQueryClient } from "@tanstack/react-query";
import type { RpcOutput } from "@getpaseo/plugin";
import { useWorkspace, type PluginClientContext, type PluginScreenProps } from "@getpaseo/plugin/client";
import { Icon } from "@getpaseo/plugin/client/ui";
import { deleteFlow, type Drawing, type listFlows, type RunSummary } from "../shared/flow";
import { useFlowLibraryHosts } from "./flow-library-hosts";
import { hostForeground, useHostAppearances } from "./host-appearance";
import { statusPalette } from "./status-colors";
import { useFlowVisibility } from "./flow-delivery-visibility";
import { openLibraryEntry } from "./flow-task-navigation";
import { useProjectMode } from "./project-mode";
import { Button, Confirm, Disclosure, Label, ListCard, ListRow, SectionHeader, runStatus, runStatusLabel, shortTime, type Colors } from "./flow-ui";
import { StatusMark } from "./status-mark";
import { draftKey, forgetDraft, type FlowDraft } from "./flow-drafts";
import { useFlowDrafts } from "./flow-draft-storage";
import { showExplorerPanel, workspaceChangesPanelId } from "./flow-native-layout";

type LibraryHost = ReturnType<typeof useFlowLibraryHosts>[number];
type TemplateTarget = Pick<Drawing, "id" | "name" | "revision"> & { hostId: string; draft: boolean };
type Owner = { name: string; color: string };

// Every row's leading mark sits in the same slot, so titles line up across cards.
const lead = (child: ReactNode) => <View style={{ width: 16, alignItems: "center" }}>{child}</View>;
function rowDetail(owner: Owner | undefined, parts: (string | false | undefined)[]) {
  const text = parts.filter(Boolean).join(" · ");
  return <>{owner && <Text style={{ color: owner.color }}>{owner.name}</Text>}{owner && text && " · "}{text}</>;
}

const draftDetail=(draft:FlowDraft)=>"仅存于这台设备 · 保存于 "+shortTime(draft.savedAt);

function WorkspaceChanges({host,workspaceId,client,c,visible}:{host:string;workspaceId:string;client:PluginClientContext;c:Colors;visible:boolean}) {
  const cwd=useWorkspace(workspaceId,w=>w.directory);
  const mode=useProjectMode(host,cwd??"",workspaceId,visible);
  const [error,setError]=useState("");
  if(mode.data?.configError) return <Text style={{color:c.statusWarning}}>{mode.data.configError}</Text>;
  if(!mode.data?.aggregateCommits) return null;
  // This library is a panel of the workspace on screen, so its Explorer opens in place.
  return <View style={{gap:6}}>
    <ListCard c={c}><ListRow c={c} leading={lead(<Icon name="GitCompareArrows" size={16} color={c.foregroundMuted}/>)} title="Agent 分类更改"
      detail="按 Agent 查看这个工作区的更改" onPress={()=>{
        setError("");
        try{showExplorerPanel(client,{workspaceId,panelId:workspaceChangesPanelId});}catch(e){setError(e instanceof Error?e.message:String(e));}
      }}/></ListCard>
    {!!error&&<Text style={{color:c.statusWarning}}>{error}</Text>}
  </View>;
}

export function FlowLibrary({ host, theme, client, workspaceId }: Pick<PluginScreenProps,"host"|"theme"> & {client:PluginClientContext;workspaceId?:string}) {
  const c = theme.colors;
  const {ref, visible} = useFlowVisibility<ScrollView>();
  const sources = useFlowLibraryHosts(host, client, visible);
  const appearances = useHostAppearances();
  const dark = statusPalette(c).dim;
  const selected = sources.find(s => s.id === host.id)!;
  const cache = useQueryClient();
  const [history, expandHistory] = useState(false);
  const [target,setTarget]=useState<TemplateTarget|null>(null);
  const [deleting,setDeleting]=useState(false),[deleteError,setDeleteError]=useState("");
  const drafts = useFlowDrafts(host.id);
  const [discarding,setDiscarding]=useState<FlowDraft|null>(null);
  const multiple = sources.length > 1;
  const runs = sources.flatMap(source => (source.index?.runs ?? []).map(run => ({ source, run })))
    .sort((a, b) => b.run.started.localeCompare(a.run.started));
  const live = runs.filter(({ run }) => run.status === "active");
  const waiting = runs.filter(({ run }) => run.status === "ready" || run.status === "closing" || (run.status === "closed" && !!run.pendingArchive));
  const previous = runs.filter(({ run }) => run.status === "closed" && !run.pendingArchive);
  const drawings = sources.flatMap(source => (source.index?.drawings ?? []).map(drawing => ({ source, drawing })));
  const complete = sources.every(s => s.index && !s.error);
  // Drafts of templates that were never saved. A host is checked only after its library loaded.
  const unsaved = drafts.drafts.flatMap(draft => {
    const source = sources.find(s => s.id === draft.host);
    return source?.owner && source.index && !source.index.drawings.some(d => d.id === draft.flow) ? [{ source, draft }] : [];
  });

  function open(source: LibraryHost, parameters: Record<string, string>) {
    openLibraryEntry(host.id, client, source.id, parameters);
  }
  function ownerLabel(source: LibraryHost) {
    return multiple ? { name: source.label, color: hostForeground(appearances.get(source.id), dark, c.foregroundMuted) } : undefined;
  }
  async function remove(source:LibraryHost,template:TemplateTarget) {
    if(deleting||!source.owner||source.id!==template.hostId)return;
    setDeleting(true);
    setDeleteError("");
    const queryKey=["flow-index",source.id];
    try{
      await source.owner.rpc(deleteFlow,{flow:template.id,revision:template.revision});
      if(template.draft)forgetDraft(source.id,template.id);
      await cache.cancelQueries({queryKey});
      cache.setQueriesData<RpcOutput<typeof listFlows>>({queryKey},index=>index&&{
        ...index,drawings:index.drawings.filter(drawing=>drawing.id!==template.id),
      });
    }catch(cause){
      setDeleteError(cause instanceof Error?cause.message:String(cause));
    }finally{
      setTarget(null);
      setDeleting(false);
      void cache.invalidateQueries({queryKey});
    }
  }
  // Running rows sit under their own heading, so only the other sections spell out the run's state.
  function runRow({ source, run }: { source: LibraryHost; run: RunSummary }, spell = true) {
    const state = runStatusLabel(run.status, run.pendingArchive);
    const asks = run.status === "active" && run.decisions > 0 && run.decisions + " 处等你判断";
    return <ListRow key={JSON.stringify([source.id, run.id])} c={c} title={run.name}
      label={[run.name, source.label, state, asks].filter(Boolean).join(" · ")}
      leading={lead(<StatusMark c={c} tone={runStatus(run.status, run.decisions, run.pendingArchive)}/>)}
      detail={rowDetail(ownerLabel(source), [spell && state, run.completed + "/" + run.total + " 节点已完成", asks, shortTime(run.started)])}
      onPress={() => open(source, { run: run.id })}/>;
  }
  const removing = target && sources.find(s => s.id === target.hostId);
  return <ScrollView ref={ref} testID="flow-library" style={{flex:1,backgroundColor:c.surface0}}
    contentContainerStyle={{padding:16,gap:24,width:"100%",maxWidth:720,alignSelf:"center"}}>
    {sources.map(s => {
      if (s.error) return <View key={s.id} style={{flexDirection:"row",alignItems:"center",gap:8}}>
        <Text selectable style={{flex:1,minWidth:0,color:c.statusDanger,fontSize:12,lineHeight:17}}>{s.label} · {s.error.message}</Text>
        <Button c={c} size="sm" tone="outline" title={"重新读取 " + s.label} icon="RefreshCw" onPress={s.retry}/></View>;
      if (!s.owner) return <Label key={s.id} c={c} muted>{s.label} · {s.status === "online" ? "工作台未连接" :
        s.status === "connecting" ? "正在连接…" : "主机未连接"}</Label>;
      return null;
    })}
    {workspaceId&&<WorkspaceChanges host={host.id} workspaceId={workspaceId} client={client} c={c} visible={visible}/>}
    <View style={{gap:8}}>
      <SectionHeader c={c} title="正在运行" detail={multiple ? "全部主机" : undefined}/>
      {sources.some(s => s.loading) && <Label c={c} muted>正在读取运行记录…</Label>}
      {live.length > 0 && <ListCard c={c}>{live.map(entry => runRow(entry, false))}</ListCard>}
      {complete && !live.length && <Label c={c} muted>当前没有运行中的 Flow</Label>}
    </View>
    {waiting.length>0&&<View style={{gap:8}}><SectionHeader c={c} title="待结束与待归档"/><ListCard c={c}>{waiting.map(entry => runRow(entry))}</ListCard></View>}
    <View style={{gap:8}}>
      <SectionHeader c={c} title="Flow 库" trailing={<Button c={c} size="sm" title="新建 Flow" tone="primary" icon="Plus" disabled={!selected.owner}
        onPress={() => open(selected, { create: "1" })}/>}/>
      {!!deleteError&&<Text accessibilityRole="alert" selectable style={{color:c.statusDanger}}>{deleteError}</Text>}
      {drawings.length > 0 && <ListCard c={c}>{drawings.map(({source,drawing})=>{
        const draft=!!drafts.find(source.id,drawing.id);
        return <ListRow key={JSON.stringify([source.id,drawing.id])} c={c} title={drawing.name}
          leading={lead(<Icon name="Workflow" size={16} color={c.foregroundMuted}/>)}
          detail={rowDetail(ownerLabel(source), ["v"+drawing.revision, drawing.nodes.length+" 个节点", draft && "这台设备上有未保存的修改"])}
          onPress={()=>open(source,{drawing:drawing.id})}
          trailing={<Button c={c} size="sm" tone="ghost" icon="Trash2" iconOnly title={"删除模板 "+drawing.name} disabled={deleting}
            onPress={()=>{setDeleteError("");setTarget({hostId:source.id,id:drawing.id,name:drawing.name,revision:drawing.revision,draft});}}/>}/>;
      })}</ListCard>}
      {complete && !drawings.length && !unsaved.length && <Label c={c} muted>还没有保存的 Flow</Label>}
    </View>
    {unsaved.length>0&&<View style={{gap:8}}><SectionHeader c={c} title="未保存的草稿"/>
      <ListCard c={c}>{unsaved.map(({source,draft})=><ListRow key={draftKey(draft.host,draft.flow)} c={c} title={draft.name.trim()||"未命名 Flow"}
        leading={lead(<Icon name="FilePen" size={16} color={c.foregroundMuted}/>)} detail={rowDetail(ownerLabel(source), [draftDetail(draft)])}
        onPress={()=>open(source,{drawing:draft.flow})}
        trailing={<Button c={c} size="sm" tone="ghost" icon="Trash2" iconOnly title={"丢弃草稿 "+draft.name} onPress={()=>setDiscarding(draft)}/>}/>)}
      </ListCard>
    </View>}
    {previous.length>0&&<ListCard c={c}>
      <Disclosure c={c} title="运行历史" detail={String(previous.length)} open={history} onToggle={()=>expandHistory(!history)}/>
      {history&&previous.map(entry => runRow(entry))}
    </ListCard>}
    {target&&<Confirm c={c} title="删除模板" action={deleting?"正在删除…":"删除模板"} busy={deleting}
      message={"删除 "+(removing?.label??"")+" 上的模板「"+target.name+"」？运行历史和群聊会保留"+(target.draft?"，这台设备上未保存的修改会一起丢弃":"")+"。"}
      onConfirm={()=>{if(removing)void remove(removing,target);}} onCancel={()=>setTarget(null)}/>}
    {discarding&&<Confirm c={c} title="丢弃草稿" action="丢弃草稿" message="丢弃这份还没有保存到库中的草稿？"
      onConfirm={()=>{forgetDraft(discarding.host,discarding.flow);setDiscarding(null);}} onCancel={()=>setDiscarding(null)}/>}
  </ScrollView>;
}
