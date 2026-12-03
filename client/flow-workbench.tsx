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

type Props=PluginScreenProps & {client:PluginClientContext};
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
  const launchKey=useRef("");
  const latestGraph=useRef<Drawing|null>(null);
  const guard=(action:()=>void)=>{if(dirty)setNext(()=>action);else action();};
  function edit(d:Drawing){latestGraph.current=d;setGraph(d);mark(true);fail("");launchKey.current="";}
  useEffect(()=>{
    if(!opening)return;
    if(params.drawing){
      if(!q.data)return;
      const drawing=q.data.drawings.find(d=>d.id===params.drawing);
      if(drawing){latestGraph.current=drawing;setGraph(drawing);}else fail("这个 Flow 已不在库中。");
    }else{
      edit(blank());
    }
    setOpening(false);
  },[opening,params.drawing,q.data]);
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
  function changes(w:string|undefined,agent?:string){if(w)client.openPanel(agent?"agent-changes":"workspace-changes",{workspaceId:w,agentId:agent,location:"explorer"});}
  return <View ref={ref} collapsable={false} style={{flex:1,minWidth:0,backgroundColor:c.surface0}}>
    <View style={{padding:10,borderBottomWidth:1,borderColor:c.border,gap:7}}>
      <Row><Button c={c} title="返回工作台" onPress={()=>guard(()=>client.openScreen({screenId:"flow",params:{}}))}/>
        {run&&graph&&<Button c={c} title="返回画布" onPress={()=>room(null)}/>}</Row>
      {next&&<Row><Label c={c} muted>画布有未保存的修改。</Label><Button c={c} title="保留并返回" onPress={()=>setNext(null)}/><Button c={c} title="放弃本次修改" onPress={()=>{setNext(null);next();}}/></Row>}
      {(ws.error||error)&&<Text selectable style={{color:c.statusDanger}}>{error||ws.error?.message}</Text>}
    </View>
    {run?<RunRoom key={run} c={c} runId={run} host={host.id} initialView={params.view==="chat"?"chat":undefined} openAgent={(agentId,serverId)=>navigation?.openAgent({agentId,serverId:serverId??host.id})} openChanges={changes}/>:
    opening?<View style={{padding:14}}><Label c={c} muted>{q.error?.message||"正在打开 Flow…"}</Label>
      {q.error&&<Button c={c} title="重新读取" onPress={()=>void q.refetch()}/>}</View>:
    graph?<View style={{flex:1,minHeight:0,minWidth:0,padding:8,gap:6}}>
      <FlowEditor key={graph.id} c={c} host={host.id} drawing={graph} update={edit} workspaces={ws.data??[]}
        dirty={dirty} saving={working} onSave={()=>void commit(false)} preferredWidth={settings.status==="ready"?settings.values.inspectorWidth:484}
        rememberWidth={width=>{if(settings.status==="ready")void settings.save({inspectorWidth:width},settings.revision);}}
        profiles={{choices:profiles.data??[],loading:profiles.isFetching,error:profiles.error?.message,refresh:()=>void profiles.refetch()}} actions={<>
          <Button c={c} title="运行此 Flow" disabled={working||!graph.nodes.length} onPress={()=>void commit(true)}/>
          <Button c={c} title="图定义 JSON" active={io} onPress={()=>{showIo(!io);source(JSON.stringify(graph,null,2));}}/></>}>
      {io&&<ScrollView keyboardShouldPersistTaps="handled" style={{maxHeight:"30%",flexGrow:0}} contentContainerStyle={{gap:5}}>
        <Field c={c} title="可复制到项目仓库的图定义" multi value={json} onChange={source}/>
        <Button c={c} title="从 JSON 更新当前画布" onPress={()=>{
          try {
            const input=JSON.parse(json);
            migrateRetiredDecisions(input);
            const g=drawingSchema.parse({...input,id:graph.id,revision:graph.revision,project:undefined});
            validateDrawing(g);edit(g);showIo(false);
          } catch(e) {fail(String(e));}
        }}/></ScrollView>}
      </FlowEditor>
    </View>:null}
  </View>;
}
