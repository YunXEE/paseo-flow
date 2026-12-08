import { useState, type ReactNode } from "react";
import { Pressable, ScrollView, Text, View } from "react-native";
import { useQueryClient } from "@tanstack/react-query";
import type { RpcOutput } from "@getpaseo/plugin";
import { useWorkspace, type PluginClientContext, type PluginScreenProps } from "@getpaseo/plugin/client";
import { deleteFlow, type Drawing, type listFlows, type RunSummary } from "../shared/flow";
import { useFlowLibraryHosts } from "./flow-library-hosts";
import { hostForeground, useHostAppearances } from "./host-appearance";
import { statusPalette } from "./status-colors";
import { useFlowVisibility } from "./flow-delivery-visibility";
import { openLibraryEntry } from "./flow-task-navigation";
import { useProjectMode } from "./project-mode";
import { Button, Label, Row, runStatusLabel, type Colors, type Interaction } from "./flow-ui";
import { draftKey, forgetDraft, type FlowDraft } from "./flow-drafts";
import { useFlowDrafts } from "./flow-draft-storage";
import { showExplorerPanel, workspaceChangesPanelId } from "./flow-native-layout";

type LibraryHost = ReturnType<typeof useFlowLibraryHosts>[number];
type TemplateTarget = Pick<Drawing, "id" | "name" | "revision"> & { hostId: string; draft: boolean };

function LibraryRow({ c, title, owner, detail, onOpen, action }: {
  c:Colors; title:string; owner?:{name:string;color:string}; detail:string; onOpen:()=>void; action?:ReactNode;
}) {
  return <View style={{flexDirection:"row",alignItems:"center",gap:8,paddingRight:8,borderWidth:1,borderColor:c.border,
    borderRadius:10,backgroundColor:c.surface1,overflow:"hidden"}}>
    <Pressable accessibilityRole="button" accessibilityLabel={[title,owner?.name,detail].filter(Boolean).join(" · ")} onPress={onOpen}
      style={state=>({flex:1,minWidth:0,gap:4,paddingHorizontal:14,paddingVertical:12,
        backgroundColor:state.pressed||(state as Interaction).hovered?c.surface2:c.surface1})}>
      <Text style={{color:c.foreground,fontSize:14,fontWeight:"600"}}>{title}</Text>
      <Text style={{color:c.foregroundMuted,fontSize:12}}>{owner && <Text style={{color:owner.color}}>{owner.name}</Text>}{owner && " · "}{detail}</Text>
    </Pressable>
    {action}
  </View>;
}

const draftDetail=(draft:FlowDraft)=>"仅存于这台设备 · 保存于 "+new Date(draft.savedAt).toLocaleString();

function WorkspaceChanges({host,workspaceId,client,c,visible}:{host:string;workspaceId:string;client:PluginClientContext;c:Colors;visible:boolean}) {
  const cwd=useWorkspace(workspaceId,w=>w.directory);
  const mode=useProjectMode(host,cwd??"",workspaceId,visible);
  const [error,setError]=useState("");
  if(mode.data?.configError) return <Text style={{color:c.statusWarning}}>{mode.data.configError}</Text>;
  if(!mode.data?.aggregateCommits) return null;
  // This library is a panel of the workspace on screen, so its Explorer opens in place.
  return <><Button c={c} title="分类更改" onPress={()=>{
    setError("");
    try{showExplorerPanel(client,{workspaceId,panelId:workspaceChangesPanelId});}catch(e){setError(e instanceof Error?e.message:String(e));}
  }}/>{!!error&&<Text style={{color:c.statusWarning}}>{error}</Text>}</>;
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
  const [discarding,setDiscarding]=useState<string|null>(null);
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
  function runRow({ source, run }: { source: LibraryHost; run: RunSummary }) {
    const detail = [runStatusLabel(run.status,run.pendingArchive),
      run.completed + "/" + run.total + " 节点已完成", run.status === "active" && run.decisions > 0 && run.decisions + " 处等你判断",
      new Date(run.started).toLocaleString()].filter(Boolean).join(" · ");
    return <LibraryRow key={JSON.stringify([source.id, run.id])} c={c} title={run.name} owner={ownerLabel(source)} detail={detail}
      onOpen={() => open(source, { run: run.id })}/>;
  }
  return <ScrollView ref={ref} testID="flow-library" style={{flex:1,backgroundColor:c.surface0}}
    contentContainerStyle={{padding:16,gap:16,width:"100%",maxWidth:1040,alignSelf:"center"}}>
    <Row><Button c={c} title="新建 Flow" tone="primary" icon="Plus" disabled={!selected.owner} onPress={() => open(selected, { create: "1" })}/>
      {workspaceId&&<WorkspaceChanges host={host.id} workspaceId={workspaceId} client={client} c={c} visible={visible}/>}</Row>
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
      {!!deleteError&&<Text accessibilityRole="alert" style={{color:c.statusDanger}}>{deleteError}</Text>}
      {drawings.map(({source,drawing})=>{
        const draft=!!drafts.find(source.id,drawing.id);
        return <View key={JSON.stringify([source.id,drawing.id])} style={{gap:5}}>
        <LibraryRow c={c} title={drawing.name} owner={ownerLabel(source)}
          detail={"v"+drawing.revision+" · "+drawing.nodes.length+" 个节点"+(draft?" · 这台设备上有未保存的修改":"")} onOpen={()=>open(source,{drawing:drawing.id})}
          action={<Pressable accessibilityRole="button" accessibilityLabel={"删除模板 "+drawing.name} disabled={deleting}
            style={{padding:10}} onPress={()=>{setDeleteError("");setTarget({hostId:source.id,id:drawing.id,name:drawing.name,revision:drawing.revision,draft});}}>
            <Text style={{color:c.foregroundMuted,fontSize:12}}>删除模板</Text>
          </Pressable>}/>
        {target?.hostId===source.id&&target.id===drawing.id&&<View style={{gap:6,padding:8}}>
          <Label c={c}>删除 {source.label} 上的模板「{target.name}」？运行历史和群聊会保留{target.draft?"，这台设备上未保存的修改会一起丢弃":""}。</Label>
          <Row><Button c={c} title={deleting?"正在删除…":"确认删除模板"} disabled={deleting} onPress={()=>void remove(source,target)}/>
            <Button c={c} title="取消" disabled={deleting} onPress={()=>setTarget(null)}/></Row>
        </View>}
      </View>;})}
      {complete && !drawings.length && !unsaved.length && <Label c={c} muted>还没有保存的 Flow。</Label>}
    </View>
    {unsaved.length>0&&<View style={{gap:7}}><Label c={c}>未保存的草稿</Label>
      {unsaved.map(({source,draft})=>{
        const id=draftKey(draft.host,draft.flow);
        return <View key={id} style={{gap:5}}>
          <LibraryRow c={c} title={draft.name.trim()||"未命名 Flow"} owner={ownerLabel(source)} detail={draftDetail(draft)}
            onOpen={()=>open(source,{drawing:draft.flow})}
            action={<Pressable accessibilityRole="button" accessibilityLabel={"丢弃草稿 "+draft.name} style={{padding:10}} onPress={()=>setDiscarding(id)}>
              <Text style={{color:c.foregroundMuted,fontSize:12}}>丢弃草稿</Text>
            </Pressable>}/>
          {discarding===id&&<View style={{gap:6,padding:8}}>
            <Label c={c}>丢弃这份还没有保存到库中的草稿？</Label>
            <Row><Button c={c} title="确认丢弃" onPress={()=>{forgetDraft(draft.host,draft.flow);setDiscarding(null);}}/>
              <Button c={c} title="取消" onPress={()=>setDiscarding(null)}/></Row>
          </View>}
        </View>;
      })}
    </View>}
    {previous.length>0&&<View style={{gap:7}}><Row><Button c={c} title={(history?"收起":"查看")+"运行历史 · "+previous.length} onPress={()=>expandHistory(!history)}/></Row>
      {history&&previous.map(runRow)}</View>}
  </ScrollView>;
}
