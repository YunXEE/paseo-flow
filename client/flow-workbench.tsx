import { useEffect, useRef, useState } from "react";
import { ScrollView, Text, View } from "react-native";
import { useQuery } from "@tanstack/react-query";
import { useRpc, useSettings, type PluginClientContext, type PluginScreenProps, type PluginWorkspacePanelProps } from "@getpaseo/plugin/client";
import { defineSettings } from "@getpaseo/plugin";
import { z } from "zod";
import { drawingSchema, listFlows, profilesRpc, saveFlow, startFlow, validateDrawing, type Drawing } from "../shared/flow";
import { useFlowWorkspaces } from "./flow-workspaces";
import { blank, FlowEditor } from "./flow-editor";
import { PulseCard } from "./pulse-card";
import { FlowLibrary } from "./flow-library";
import { useFlowVisibility } from "./flow-delivery-visibility";
import { useProjectMode } from "./project-mode";
import { RunRoom } from "./flow-run";
import { Button, Field, Label, Row, key, runStatusLabel } from "./flow-ui";

type Props=PluginScreenProps & {workspaceId?:string; client:PluginClientContext; tab?:PluginWorkspacePanelProps["tab"]};
export function WorkbenchScreen(p:PluginScreenProps & {client:PluginClientContext}) {
  const {run,drawing,create,section,ownerHost}=p.params;
  // A native host switch may retain the previous URL parameters. IDs belong to their original daemon.
  if (ownerHost && ownerHost !== p.host.id) return <FlowLibrary {...p} params={{}}/>;
  return run||drawing||create||section ? <Workbench key={JSON.stringify([p.host.id,p.params])} {...p}/> : <FlowLibrary {...p}/>;
}
const editorSettings=defineSettings({id:"flow-editor",scope:"device",version:1,
  schema:z.object({inspectorWidth:z.number().int().min(280).default(484)})});
export function Workbench({client,workspaceId,tab,...props}:Props) {
  const {theme,host,params,navigation}=props,c=theme.colors;
  const {ref,visible}=useFlowVisibility();
  const list=useRpc(listFlows),save=useRpc(saveFlow),start=useRpc(startFlow);
  const ws=useFlowWorkspaces(host.id,visible);
  const [chosen,choose]=useState(workspaceId||params.workspace||""),[picker,pick]=useState(false);
  const current=ws.data?.find(w=>w.id===chosen)??ws.data?.find(w=>!params.project||w.project===params.project),project=current?.project||params.project||"";
  const choices=(ws.data||[]).filter(w=>w.project===project);
  const mode=useProjectMode(host.id,current?.cwd??"",current?.id??"",visible);
  const [section,where]=useState<"flows"|"pulse">(params.section==="pulse"?"pulse":"flows"),[run,room]=useState<string|null>(params.run||null);
  const [graph,setGraph]=useState<Drawing|null>(null),[dirty,mark]=useState(false),[working,busy]=useState(false),[error,fail]=useState("");
  const showIndex=visible&&section==="flows"&&!run&&!graph;
  const q=useQuery({queryKey:["flow-index",host.id,project],enabled:showIndex&&!!project,queryFn:()=>list({project}),
    refetchInterval:showIndex?12000:false,notifyOnChangeProps:showIndex?undefined:[]});
  const settings=useSettings(editorSettings),getProfiles=useRpc(profilesRpc);
  const profiles=useQuery({queryKey:["flow-native-profiles",host.id],queryFn:()=>getProfiles({}),enabled:visible&&section==="flows"&&!run&&!!graph,
    staleTime:15000,refetchOnWindowFocus:true,retry:false});
  const [io,showIo]=useState(false),[json,source]=useState("");
  const [next,setNext]=useState<null|(()=>void)>(null);
  const launchKey=useRef("");
  const latestGraph=useRef<Drawing|null>(null);
  const [opening,setOpening]=useState(Boolean(params.drawing||params.create));
  const guard=(action:()=>void)=>{if(dirty)setNext(()=>action);else action();};
  function edit(d:Drawing){latestGraph.current=d;setGraph(d);mark(true);fail("");launchKey.current="";}
  function load(d:Drawing|null){latestGraph.current=d;setGraph(d);mark(false);fail("");showIo(false);room(null);launchKey.current="";}
  useEffect(()=>{tab?.setModified(dirty);return ()=>tab?.setModified(false);},[tab,dirty]);
  useEffect(()=>{
    if(!opening)return;
    if(params.drawing){
      if(!q.data)return;
      const drawing=q.data.drawings.find(d=>d.id===params.drawing);
      if(drawing)load(drawing);else fail("这个 Flow 已不在库中。");
    }else{
      if(!project)return;
      load(blank(project));mark(true);
    }
    setOpening(false);
  },[opening,params.drawing,q.data,project]);
  async function commit(launch:boolean){
    if(!graph||working||launch&&!current)return;
    busy(true);fail("");
    try{
      if(!graph.name.trim())throw Error("请在画布顶部填写 Flow 名称");
      if(graph.nodes.some(n=>!n.name.trim()))throw Error("请填写节点名");
      const checked=drawingSchema.parse(graph);validateDrawing(checked,launch);
      const request=launch?(launchKey.current||=key()):"";
      const saved=dirty||!checked.revision?await save(checked):checked;
      const latest=latestGraph.current;
      if(latest?.id===saved.id){
        const editedDuringSave=latest!==graph;
        const nextGraph=editedDuringSave?{...latest,revision:saved.revision}:saved;
        latestGraph.current=nextGraph;setGraph(nextGraph);mark(editedDuringSave);
      }
      if(launch){
        const r=await start({flow:saved.id,revision:saved.revision,workspaceId:current!.id,request});
        if(latestGraph.current===saved)room(r.id);
        if(launchKey.current===request)launchKey.current="";
      }
      await q.refetch();
    }catch(e){fail(e instanceof Error?e.message:String(e));}finally{busy(false);}
  }
  function changes(w= current?.id,agent?:string){if(w)client.openPanel(agent?"agent-changes":"workspace-changes",{workspaceId:w,agentId:agent,location:"explorer"});}
  const drawings=q.data?.drawings??[],runs=q.data?.runs??[];
  return <View ref={ref} collapsable={false} style={{flex:1,minWidth:0,backgroundColor:c.surface0}}>
    <View style={{padding:10,borderBottomWidth:1,borderColor:c.border,gap:7}}>
      <Row><Button c={c} title="Flow" active={section==="flows"} onPress={()=>where("flows")}/>
      {params.source==="library"&&<Button c={c} title="返回工作台" onPress={()=>guard(()=>client.openScreen({screenId:"flow",params:current?{workspace:current.id,workspaceHost:host.id}:{}}))}/>}
      {mode.isSuccess&&mode.data.aggregateCommits&&<Button c={c} title="分类更改" onPress={()=>changes()}/>}
      <Button c={c} title="主机性能" active={section==="pulse"} onPress={()=>where("pulse")}/></Row>
      {section==="flows"&&<Row><Button c={c} title={current?current.projectName+" / "+current.name:"选择 Workspace"} onPress={()=>pick(!picker)}/>
        {(graph||run)&&<Button c={c} title="Flow 列表" onPress={()=>guard(()=>{load(null);})}/>}
        {run&&graph&&<Button c={c} title="返回画布" onPress={()=>room(null)}/>}</Row>}
      {picker&&section==="flows"&&<ScrollView style={{maxHeight:145}}><Row>{(ws.data||[]).map(w=><Button key={w.id} c={c} title={w.projectName+" / "+w.name} active={current?.id===w.id}
        onPress={()=>guard(()=>{choose(w.id);pick(false);load(null);})}/>)}</Row></ScrollView>}
      {next&&<Row><Label c={c} muted>画布有未保存的修改。</Label><Button c={c} title="保留并返回" onPress={()=>setNext(null)}/><Button c={c} title="放弃本次修改" onPress={()=>{setNext(null);next();}}/></Row>}
      {(ws.error||error)&&<Text selectable style={{color:c.statusDanger}}>{error||ws.error?.message}</Text>}
      {!!mode.data?.configError&&<Text selectable style={{color:c.statusWarning}}>{mode.data.configError}</Text>}
    </View>
    {section==="pulse"?<PulseCard c={c} host={host.id} visible={visible}/>:
    run?<RunRoom key={run} c={c} runId={run} host={host.id} openAgent={agentId=>navigation?.openAgent({agentId,serverId:host.id})} openChanges={changes}/>:
    opening?<View style={{padding:14}}><Label c={c} muted>{q.error?.message||ws.error?.message||"正在打开 Flow…"}</Label>
      {q.error&&<Button c={c} title="重新读取" onPress={()=>void q.refetch()}/>}</View>:
    graph?<View style={{flex:1,minHeight:0,minWidth:0,padding:8,gap:6}}>
      <FlowEditor key={graph.id} c={c} host={host.id} drawing={graph} update={edit} workspaces={choices} workspaceId={current?.id??""}
        dirty={dirty} saving={working} onSave={()=>void commit(false)} preferredWidth={settings.status==="ready"?settings.values.inspectorWidth:484}
        rememberWidth={width=>{if(settings.status==="ready")void settings.save({inspectorWidth:width},settings.revision);}}
        profiles={{choices:profiles.data??[],loading:profiles.isFetching,error:profiles.error?.message,refresh:()=>void profiles.refetch()}} actions={<>
          <Button c={c} title="运行此 Flow" disabled={working||!current||!graph.nodes.length} onPress={()=>void commit(true)}/>
          <Button c={c} title="图定义 JSON" active={io} onPress={()=>{showIo(!io);source(JSON.stringify(graph,null,2));}}/></>}>
      {io&&<ScrollView keyboardShouldPersistTaps="handled" style={{maxHeight:"30%",flexGrow:0}} contentContainerStyle={{gap:5}}>
        <Field c={c} title="可复制到项目仓库的图定义" multi value={json} onChange={source}/>
        <Button c={c} title="从 JSON 更新当前画布" onPress={()=>{try {const g=drawingSchema.parse({...JSON.parse(json),id:graph.id,revision:graph.revision,project});validateDrawing(g);edit(g);showIo(false);}catch(e){fail(String(e));}}}/></ScrollView>}
      </FlowEditor>
    </View>:
    <ScrollView contentContainerStyle={{padding:14,gap:13}}>
      {!current?<Label c={c} muted>{ws.isLoading?"读取 Workspace…":"此主机暂无 Workspace"}</Label>:<>
        <Row><Label c={c}>流程图</Label><Button c={c} title="＋ 新建空白 Flow" onPress={()=>{load(blank(project));mark(true);}}/></Row>
        {q.error&&<Text style={{color:c.statusDanger}}>{q.error.message}</Text>}
        {drawings.map(d=><Button key={d.id} c={c} title={d.name+"　·　v"+d.revision+"　·　"+d.nodes.length+" 个节点"} onPress={()=>load(d)}/>)}
        {!drawings.length&&!q.isLoading&&<Label c={c} muted>此处还没有已保存的流程图。</Label>}
        <Label c={c}>运行记录与群聊</Label>
        {runs.map(r=><Button key={r.id} c={c} title={r.name+"　·　"+runStatusLabel(r.status,r.pendingArchive)+"　·　"+new Date(r.started).toLocaleString()} onPress={()=>room(r.id)}/>)}
        {!runs.length&&!q.isLoading&&<Label c={c} muted>开始运行后，可在这里继续对话和处理判断。</Label>}
      </>}
    </ScrollView>}
  </View>;
}
