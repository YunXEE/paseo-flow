import { useEffect, useRef, useState } from "react";
import { ScrollView, Text, View } from "react-native";
import { useQuery } from "@tanstack/react-query";
import { useRpc, type PluginClientContext, type PluginScreenProps, type PluginWorkspacePanelProps } from "@getpaseo/plugin/client";
import { catalogRpc, drawingSchema, listFlows, saveFlow, startFlow, validateDrawing, type Drawing } from "../shared/flow";
import { SystemBoardScreen } from "./board/screen";
import type { BoardSystem } from "../shared/board";
import { blank, FlowEditor } from "./flow-editor";
import { PulseCard } from "./pulse-card";
import { gitAvailableRpc } from "../shared/changes";
import { RunRoom } from "./flow-run";
import { Button, Field, Label, Row, key, runLabels } from "./flow-ui";

let pending: {workspace:string;run:string}|null=null;
const listeners=new Set<(workspace:string,run:string)=>void>();
export function openRun(client:PluginClientContext,workspace:string,run:string) {
  pending={workspace,run};
  client.openPanel("workbench",{workspaceId:workspace,location:"workspace"});
  for(const callback of listeners)callback(workspace,run);
}
type Props=PluginScreenProps & {workspaceId?:string; client:PluginClientContext; tab?:PluginWorkspacePanelProps["tab"]};
export function Workbench({client,workspaceId,tab,...props}:Props) {
  const {theme,host,params,navigation}=props,c=theme.colors;
  const catalog=useRpc(catalogRpc),list=useRpc(listFlows),save=useRpc(saveFlow),start=useRpc(startFlow);
  const ws=useQuery({queryKey:["flow-workspace-list",host.id],queryFn:()=>catalog({}),staleTime:15000});
  const [chosen,choose]=useState(workspaceId||params.workspace||""),[picker,pick]=useState(false);
  const current=(ws.data||[]).find(w=>w.id===chosen)??ws.data?.[0],project=current?.project||"";
  const choices=(ws.data||[]).filter(w=>w.project===project);
  const gitAvailable=useRpc(gitAvailableRpc);
  const git=useQuery({queryKey:["flow-git-available",host.id,current?.cwd],enabled:!!current?.cwd,queryFn:()=>gitAvailable({cwd:current!.cwd}),refetchInterval:45000,retry:false});
  const q=useQuery({queryKey:["flow-index",host.id,project],enabled:!!project,queryFn:()=>list({project}),refetchInterval:12000});
  const [section,where]=useState<"flows"|"board"|"pulse">("flows"),[run,room]=useState<string|null>(params.run||null);
  const [graph,setGraph]=useState<Drawing|null>(null),[dirty,mark]=useState(false),[working,busy]=useState(false),[error,fail]=useState("");
  const [system,filterSystem]=useState<{id:string;name:string}|null>(null),[boardOpen,viewBoard]=useState("");
  const [io,showIo]=useState(false),[json,source]=useState("");
  const [next,setNext]=useState<null|(()=>void)>(null);
  const launchKey=useRef("");
  const guard=(action:()=>void)=>{if(dirty)setNext(()=>action);else action();};
  function edit(d:Drawing){setGraph(d);mark(true);fail("");launchKey.current="";}
  function load(d:Drawing|null){setGraph(d);mark(false);fail("");showIo(false);room(null);launchKey.current="";}
  useEffect(()=>{tab?.setModified(dirty);return ()=>tab?.setModified(false);},[tab,dirty]);
  useEffect(()=>{
    const cb=(w:string,id:string)=>{if(workspaceId!==w)return;pending=null;choose(w);where("flows");room(id);};
    listeners.add(cb);
    if(pending?.workspace===workspaceId && pending)cb(pending.workspace,pending.run);
    return ()=>{listeners.delete(cb);};
  },[workspaceId]);
  async function commit(launch:boolean){
    if(!graph||!current||working)return;
    busy(true);fail("");
    try{
      const checked=drawingSchema.parse(graph);validateDrawing(checked,launch);
      const saved=dirty||!checked.revision?await save(checked):checked;
      setGraph(saved);mark(false);
      if(launch){launchKey.current||=key();const r=await start({flow:saved.id,revision:saved.revision,workspaceId:current.id,request:launchKey.current});room(r.id);launchKey.current="";}
      await q.refetch();
    }catch(e){fail(e instanceof Error?e.message:String(e));}finally{busy(false);}
  }
  function forSystem(s:BoardSystem){
    guard(()=>{const w=(ws.data||[]).find(w=>s.workspaceIds.includes(w.id))||(ws.data||[]).find(w=>w.project===s.projectId);
      if(!w){fail("此系统暂无可用 Workspace");return;}
      choose(w.id);filterSystem({id:s.id,name:s.name});load(null);where("flows");
    });
  }
  function changes(w= current?.id,agent?:string){if(w)client.openPanel(agent?"agent-changes":"workspace-changes",{workspaceId:w,agentId:agent,location:"explorer"});}
  const drawings=(q.data?.drawings||[]).filter(d=>!system||d.systemId===system.id),runs=(q.data?.runs||[]).filter(r=>!system||r.systemId===system.id);
  return <View style={{flex:1,minWidth:0,backgroundColor:c.surface0}}>
    <View style={{padding:10,borderBottomWidth:1,borderColor:c.border,gap:7}}>
      <Row><Button c={c} title="Flow" active={section==="flows"} onPress={()=>where("flows")}/>
      <Button c={c} title="系统画板" active={section==="board"} onPress={()=>{viewBoard("");where("board");}}/>
      {git.data===true&&<Button c={c} title="分类更改" onPress={()=>changes()}/>}
      <Button c={c} title="主机性能" active={section==="pulse"} onPress={()=>where("pulse")}/></Row>
      {section==="flows"&&<Row><Button c={c} title={current?current.projectName+" / "+current.name:"选择 Workspace"} onPress={()=>pick(!picker)}/>
        {system&&<Button c={c} title={"系统 · "+system.name+" ×"} onPress={()=>filterSystem(null)}/>}
        {(graph||run)&&<Button c={c} title="Flow 列表" onPress={()=>guard(()=>{load(null);})}/>}
        {run&&graph&&<Button c={c} title="返回画布" onPress={()=>room(null)}/>}</Row>}
      {picker&&section==="flows"&&<ScrollView style={{maxHeight:145}}><Row>{(ws.data||[]).map(w=><Button key={w.id} c={c} title={w.projectName+" / "+w.name} active={current?.id===w.id}
        onPress={()=>guard(()=>{choose(w.id);pick(false);load(null);filterSystem(null);})}/>)}</Row></ScrollView>}
      {next&&<Row><Label c={c} muted>画布有未保存的修改。</Label><Button c={c} title="保留并返回" onPress={()=>setNext(null)}/><Button c={c} title="放弃本次修改" onPress={()=>{setNext(null);next();}}/></Row>}
      {(ws.error||error)&&<Text selectable style={{color:c.statusDanger}}>{error||ws.error?.message}</Text>}
    </View>
    {section==="board"?<SystemBoardScreen {...props} params={{system:boardOpen}} onFlows={forSystem}/>:
    section==="pulse"?<PulseCard c={c} host={host.id}/>:
    run?<RunRoom key={run} c={c} runId={run} host={host.id} openAgent={agentId=>navigation?.openAgent({agentId,serverId:host.id})} openChanges={changes}/>:
    <ScrollView contentContainerStyle={{padding:14,gap:13}}>
      {!current?<Label c={c} muted>{ws.isLoading?"读取 Workspace…":"此主机暂无 Workspace"}</Label>:
      graph?<><FlowEditor key={graph.id} c={c} drawing={graph} update={edit} workspaces={choices} workspaceId={current.id}/>
        <Row><Button c={c} title={dirty?"保存画布 · 有修改":"保存画布"} active={dirty} disabled={working} onPress={()=>void commit(false)}/>
          <Button c={c} title="运行此 Flow" disabled={working||!graph.nodes.length} onPress={()=>void commit(true)}/>
          <Button c={c} title="图定义 JSON" onPress={()=>{showIo(!io);source(JSON.stringify(graph,null,2));}}/>
          {graph.systemId&&<Button c={c} title="打开关联系统" onPress={()=>{viewBoard(graph.systemId!);where("board");}}/>}</Row>
        {io&&<><Field c={c} title="可复制到项目仓库的图定义" multi value={json} onChange={source}/>
        <Button c={c} title="从 JSON 更新当前画布" onPress={()=>{try {const g=drawingSchema.parse({...JSON.parse(json),id:graph.id,revision:graph.revision,project});validateDrawing(g);edit(g);showIo(false);}catch(e){fail(String(e));}}}/></>}
      </>:<>
        <Row><Label c={c}>流程图</Label><Button c={c} title="＋ 新建空白 Flow" onPress={()=>{load(blank(project,system?.id));mark(true);}}/></Row>
        {q.error&&<Text style={{color:c.statusDanger}}>{q.error.message}</Text>}
        {drawings.map(d=><Button key={d.id} c={c} title={d.name+"　·　v"+d.revision+"　·　"+d.nodes.length+" 个节点"} onPress={()=>load(d)}/>)}
        {!drawings.length&&!q.isLoading&&<Label c={c} muted>此处还没有已保存的流程图。</Label>}
        <Label c={c}>运行记录与群聊</Label>
        {runs.map(r=><Button key={r.id} c={c} title={r.name+"　·　"+runLabels[r.status]+"　·　"+new Date(r.started).toLocaleString()} onPress={()=>room(r.id)}/>)}
        {!runs.length&&!q.isLoading&&<Label c={c} muted>开始运行后，可在这里继续对话和处理判断。</Label>}
      </>}
    </ScrollView>}
  </View>;
}
