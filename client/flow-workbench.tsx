import { useEffect, useRef, useState } from "react";
import { ScrollView, Text, View } from "react-native";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useRpc, useSettings, type PluginClientContext, type PluginScreenProps } from "@getpaseo/plugin/client";
import { defineSettings } from "@getpaseo/plugin";
import { z } from "zod";
import { drawingSchema, listFlows, profilesRpc, saveFlow, startFlow, validateDrawing, type Drawing } from "../shared/flow";
import { migrateRetiredDecisions } from "../shared/flow-legacy";
import { useFlowWorkspaces } from "./flow-workspaces";
import { blank, FlowEditor } from "./flow-editor";
import { FlowLibrary } from "./flow-library";
import { useFlowVisibility } from "./flow-delivery-visibility";
import { RunRoom } from "./flow-run";
import { Button, Field, Label, Row, key } from "./flow-ui";
import { createDraft, forgetDraft, rememberDraft, restoreDraft, type DraftRestore } from "./flow-drafts";
import { useFlowDrafts } from "./flow-draft-storage";
import { agentChangesPanelId, showExplorerPanel } from "./flow-native-layout";

type Props=PluginScreenProps & {client:PluginClientContext};
// What the header says about a device draft: one that was restored or opened, or one this version cannot read.
type DraftNotice=
  | {kind:"restored";flow:string;savedAt:number;saved:Drawing|null}
  | {kind:"opened";flow:string;saved:Drawing}
  | {kind:"unreadable";flow:string};
type StaleDraft=Extract<DraftRestore,{kind:"stale"}>;
const savedTime=(time:number)=>new Date(time).toLocaleString();
function draftNoticeText(notice:DraftNotice,editing:boolean) {
  if(notice.kind==="opened")return "已打开这台设备上的草稿，保存后会替换库中的 v"+notice.saved.revision+"。";
  if(notice.kind==="unreadable")return "这台设备上有一份此 Flow 的草稿，当前版本无法读取"+(editing?"；继续编辑会替换它。":"。");
  return notice.saved?"已恢复这台设备上未保存的修改（"+savedTime(notice.savedAt)+"）。":
    "已恢复这台设备上尚未保存到库中的 Flow（"+savedTime(notice.savedAt)+"）。";
}
const sameDrawing=(a:Drawing,b:Drawing)=>JSON.stringify(a)===JSON.stringify(b);
export function WorkbenchScreen(p:Props) {
  const {run,drawing,create,ownerHost}=p.params;
  // A native host switch may retain the previous URL parameters. IDs belong to their original daemon.
  if ((!ownerHost || ownerHost === p.host.id) && (run||drawing||create)) return <Workbench key={JSON.stringify([p.host.id,p.params])} {...p}/>;
  return <FlowLibrary {...p}/>;
}
const editorSettings=defineSettings({id:"flow-editor",scope:"device",version:1,
  schema:z.object({inspectorWidth:z.number().int().min(280).default(484)})});
function Workbench({client,...props}:Props) {
  const {theme,host,params,navigation}=props,c=theme.colors;
  const {ref,visible}=useFlowVisibility();
  const list=useRpc(listFlows),save=useRpc(saveFlow),start=useRpc(startFlow);
  const [run,room]=useState<string|null>(params.run||null);
  const [graph,setGraph]=useState<Drawing|null>(null),[dirty,mark]=useState(false),[working,busy]=useState(false),[error,fail]=useState("");
  const ws=useFlowWorkspaces(host.id,visible&&!!graph&&!run);
  const cache=useQueryClient();
  const [opening,setOpening]=useState(Boolean(params.drawing||params.create));
  const q=useQuery({queryKey:["flow-index",host.id,null],enabled:visible&&opening&&!!params.drawing&&!run,queryFn:()=>list({version:2})});
  const settings=useSettings(editorSettings),getProfiles=useRpc(profilesRpc);
  const profiles=useQuery({queryKey:["flow-native-profiles",host.id],queryFn:()=>getProfiles({}),enabled:visible&&!run&&!!graph,
    staleTime:15000,refetchOnWindowFocus:true,retry:false});
  const [io,showIo]=useState(false),[json,source]=useState("");
  const [next,setNext]=useState<null|(()=>void)>(null);
  const drafts=useFlowDrafts(host.id);
  const [notice,setNotice]=useState<DraftNotice|null>(null),[stale,setStale]=useState<StaleDraft|null>(null);
  // Restoring or discarding a draft replaces the whole drawing, so the editor starts a new undo history.
  const [generation,setGeneration]=useState(0);
  const launchKey=useRef("");
  const latestGraph=useRef<Drawing|null>(null);
  const guard=(action:()=>void)=>{if(dirty)setNext(()=>action);else action();};
  const library=()=>client.openScreen({screenId:"flow",params:{}});
  function show(d:Drawing,changed:boolean){latestGraph.current=d;setGraph(d);mark(changed);}
  // Every edit becomes a device draft at once. Saving to the library still takes the explicit Save.
  function edit(d:Drawing){show(d,true);fail("");launchKey.current="";rememberDraft(createDraft(host.id,d));}
  // Discarding returns to the saved template, or to the library when the Flow was never saved.
  function discard(flow:string,saved:Drawing|null){
    forgetDraft(host.id,flow);setNotice(null);fail("");launchKey.current="";
    if(saved){show(saved,false);setGeneration(n=>n+1);}else{mark(false);library();}
  }
  function openStale(draft:StaleDraft){
    setStale(null);edit(draft.drawing);setNotice({kind:"opened",flow:draft.draft.flow,saved:draft.saved});
  }
  function dropStale(draft:StaleDraft){setStale(null);forgetDraft(host.id,draft.draft.flow);show(draft.saved,false);}
  useEffect(()=>{
    if(!opening)return;
    if(params.drawing){
      if(!q.data||!drafts.ready)return;
      const saved=q.data.drawings.find(d=>d.id===params.drawing);
      const restore=restoreDraft(drafts.find(host.id,params.drawing),saved);
      // A save whose cleanup did not reach the device yet leaves a draft equal to the template.
      if((restore?.kind==="current"||restore?.kind==="stale")&&sameDrawing(restore.drawing,restore.saved)){
        forgetDraft(host.id,restore.draft.flow);show(restore.saved,false);
      }else if(restore?.kind==="current"||restore?.kind==="unsaved"){
        show(restore.drawing,true);
        setNotice({kind:"restored",flow:restore.draft.flow,savedAt:restore.draft.savedAt,saved:restore.kind==="current"?restore.saved:null});
      }else if(restore?.kind==="stale"){
        // A draft of an older revision waits for a choice, so it neither overwrites the newer
        // template unseen nor gets replaced by the first edit.
        setStale(restore);
      }else{
        if(restore)setNotice({kind:"unreadable",flow:restore.draft.flow});
        if(saved)show(saved,false);else fail("这个 Flow 已不在库中。");
      }
    }else{
      show(blank(),false);
    }
    setOpening(false);
  },[opening,params.drawing,q.data,drafts.ready]);
  async function commit(launch:boolean){
    if(!graph||working)return;
    busy(true);fail("");
    let indexChanged=false;
    try{
      if(!graph.name.trim())throw Error("请在画布顶部填写 Flow 名称");
      if(graph.nodes.some(n=>!n.name.trim()))throw Error("请填写节点名");
      const checked=drawingSchema.parse(graph);validateDrawing(checked,launch);
      const request=launch?(launchKey.current||=key()):"";
      const saved=dirty||!checked.revision?await save(checked):checked;
      indexChanged=saved!==checked;
      const latest=latestGraph.current;
      if(latest?.id===saved.id){
        const editedDuringSave=latest!==graph;
        const nextGraph=editedDuringSave?{...latest,revision:saved.revision}:saved;
        latestGraph.current=nextGraph;setGraph(nextGraph);mark(editedDuringSave);
        if(indexChanged){
          // Edits made during the save stay a draft of the new revision.
          if(editedDuringSave)rememberDraft(createDraft(host.id,nextGraph));else forgetDraft(host.id,saved.id);
          setNotice(null);
        }
      }
      if(launch){
        const r=await start({flow:saved.id,revision:saved.revision,request});
        indexChanged=true;
        if(latestGraph.current===saved)room(r.id);
        if(launchKey.current===request)launchKey.current="";
      }
    }catch(e){fail(e instanceof Error?e.message:String(e));}finally{
      if(indexChanged)void cache.invalidateQueries({queryKey:["flow-index",host.id]});
      busy(false);
    }
  }
  // This screen is outside every workspace. The changes open in the node's workspace, and the user goes there.
  function changes(w:string,agent:string){
    showExplorerPanel(client,{workspaceId:w,panelId:agentChangesPanelId,params:{agentId:agent}},()=>navigation?.openWorkspace({workspaceId:w,serverId:host.id}));
  }
  return <View ref={ref} collapsable={false} style={{flex:1,minWidth:0,backgroundColor:c.surface0}}>
    <View style={{paddingHorizontal:8,paddingVertical:6,borderBottomWidth:1,borderColor:c.border,gap:7}}>
      <Row><Button c={c} title="返回工作台" tone="ghost" icon="ChevronLeft" onPress={()=>guard(library)}/>
        {run&&graph&&<Button c={c} title="返回画布" tone="ghost" icon="Workflow" onPress={()=>room(null)}/>}</Row>
      {next&&<View style={{gap:8}}><Label c={c} muted>画布有未保存的修改，草稿会保留在这台设备上。</Label>
        <Row><Button c={c} size="sm" title="继续编辑" onPress={()=>setNext(null)}/>
          <Button c={c} size="sm" tone="outline" title="放弃修改并返回" onPress={()=>{setNext(null);if(graph)forgetDraft(host.id,graph.id);mark(false);next();}}/>
          <Button c={c} size="sm" tone="primary" title="保留草稿并返回" onPress={()=>{setNext(null);next();}}/></Row></View>}
      {notice&&!run&&<View style={{flexDirection:"row",alignItems:"center",gap:8}}>
        <Text style={{flex:1,minWidth:0,color:c.foregroundMuted,fontSize:12,lineHeight:17}}>{draftNoticeText(notice,!!graph)}</Text>
        {notice.kind==="unreadable"?<Button c={c} size="sm" tone="outline" title="丢弃草稿" onPress={()=>{forgetDraft(host.id,notice.flow);setNotice(null);}}/>:
          <Button c={c} size="sm" tone="outline" title={notice.saved?"放弃未保存的修改":"丢弃草稿"} onPress={()=>discard(notice.flow,notice.saved)}/>}</View>}
      {dirty&&!!drafts.error&&<Text style={{color:c.statusWarning}}>{"这台设备暂时无法写入草稿（"+drafts.error+"）。刷新或关闭应用前请先保存。"}</Text>}
      {(ws.error||error)&&<Text selectable style={{color:c.statusDanger}}>{error||ws.error?.message}</Text>}
    </View>
    {run?<RunRoom key={run} c={c} runId={run} host={host.id} initialView={params.view==="chat"?"chat":undefined} openAgent={(agentId,serverId)=>navigation?.openAgent({agentId,serverId:serverId??host.id})} openChanges={changes}/>:
    opening?<View style={{padding:14,flexDirection:"row",alignItems:"center",gap:8}}>
      <Text selectable={!!q.error} style={{flex:1,minWidth:0,color:q.error?c.statusDanger:c.foregroundMuted,fontSize:12,lineHeight:17}}>{q.error?.message||"正在打开 Flow…"}</Text>
      {q.error&&<Button c={c} size="sm" tone="outline" icon="RefreshCw" title="重新读取" onPress={()=>void q.refetch()}/>}</View>:
    stale?<View style={{padding:14,gap:8}}>
      <Label c={c}>{"「"+stale.saved.name+"」在这台设备上有未保存的修改"}</Label>
      <Label c={c} muted>{"这份草稿"+(stale.draft.base?"基于 v"+stale.draft.base:"在首次保存前创建")+"（"+savedTime(stale.draft.savedAt)+"），库中现在是 v"+
        stale.saved.revision+"。打开草稿后保存，会用草稿替换 v"+stale.saved.revision+"。"}</Label>
      <Row><Button c={c} tone="primary" title="打开草稿" onPress={()=>openStale(stale)}/>
        <Button c={c} tone="outline" title={"丢弃草稿，打开 v"+stale.saved.revision} onPress={()=>dropStale(stale)}/></Row>
    </View>:
    graph?<View style={{flex:1,minHeight:0,minWidth:0,padding:8,gap:6}}>
      <FlowEditor key={graph.id+":"+generation} c={c} host={host.id} drawing={graph} update={edit} workspaces={ws.data??[]}
        dirty={dirty} saving={working} onSave={()=>void commit(false)} preferredWidth={settings.status==="ready"?settings.values.inspectorWidth:484}
        rememberWidth={width=>{if(settings.status==="ready")void settings.save({inspectorWidth:width},settings.revision);}}
        profiles={{choices:profiles.data??[],loading:profiles.isFetching,error:profiles.error?.message,refresh:()=>void profiles.refetch()}} actions={<>
          <Button c={c} size="sm" tone="ghost" icon="Braces" title="图定义 JSON" active={io} onPress={()=>{showIo(!io);source(JSON.stringify(graph,null,2));}}/>
          <Button c={c} size="sm" icon="Play" title="运行此 Flow" disabled={working||!graph.nodes.length} onPress={()=>void commit(true)}/></>}>
      {io&&<ScrollView keyboardShouldPersistTaps="handled" style={{maxHeight:"30%",flexGrow:0}} contentContainerStyle={{gap:5}}>
        <Field c={c} title="可复制到项目仓库的图定义" multi value={json} onChange={source}
          trailing={<Button c={c} size="sm" tone="outline" title="从 JSON 更新当前画布" onPress={()=>{
            try {
              const input=JSON.parse(json);
              migrateRetiredDecisions(input);
              const g=drawingSchema.parse({...input,id:graph.id,revision:graph.revision,project:undefined});
              validateDrawing(g);edit(g);showIo(false);
            } catch(e) {fail(String(e));}
          }}/>}/></ScrollView>}
      </FlowEditor>
    </View>:null}
  </View>;
}
