import { useState } from "react";
import { Pressable, ScrollView, Text, View } from "react-native";
import { useQuery } from "@tanstack/react-query";
import { useRpc, type PluginClientContext, type PluginScreenProps } from "@getpaseo/plugin/client";
import { listFlows, type RunSummary } from "../shared/flow";
import { useFlowWorkspaces } from "./flow-workspaces";
import { Button, Label, Row, runLabels, type Colors } from "./flow-ui";

function LibraryRow({ c, title, detail, onOpen }: { c:Colors; title:string; detail:string; onOpen:()=>void }) {
  return <Pressable accessibilityRole="button" accessibilityLabel={title+" · "+detail} onPress={onOpen}
    style={({pressed})=>({gap:4,paddingHorizontal:12,paddingVertical:9,borderWidth:1,borderColor:c.border,
      borderRadius:6,backgroundColor:pressed?c.surface2:c.surface1})}>
    <Text style={{color:c.foreground,fontSize:14,fontWeight:"600"}}>{title}</Text>
    <Text style={{color:c.foregroundMuted,fontSize:12}}>{detail}</Text>
  </Pressable>;
}

export function FlowLibrary({host,theme,params,client}:PluginScreenProps & {client:PluginClientContext}) {
  const c=theme.colors, list=useRpc(listFlows);
  const index=useQuery({queryKey:["flow-index",host.id,null],queryFn:()=>list({}),refetchInterval:5000});
  const directory=useFlowWorkspaces(host.id);
  const [creating,choose]=useState(false),[history,expandHistory]=useState(false);
  const workspaces=directory.data??[];
  const active=workspaces.find(w=>w.id===params.workspace);
  const projects=new Map(workspaces.map(w=>[w.project,w.projectName]));
  const open=(parameters:Record<string,string>)=>client.openScreen({screenId:"flow",params:{...parameters,source:"library"}});
  const runs=index.data?.runs??[], live=runs.filter(r=>r.status==="active");
  const waiting=runs.filter(r=>r.status==="ready"||r.status==="closing"), previous=runs.filter(r=>r.status==="closed");
  const drawings=index.data?.drawings??[];
  function runRow(r:RunSummary) {
    const detail=[projects.get(r.project)??r.project, runLabels[r.status], r.completed+"/"+r.total+" 节点已完成",
      r.status==="active"&&r.decisions ? r.decisions+" 处等你判断" : "",new Date(r.started).toLocaleString()].filter(Boolean).join(" · ");
    return <LibraryRow key={r.id} c={c} title={r.name} detail={detail}
      onOpen={()=>open({run:r.id,project:r.project,workspace:r.workspaceId})}/>;
  }
  return <ScrollView testID="flow-library" style={{flex:1,backgroundColor:c.surface0}} contentContainerStyle={{padding:16,gap:16}}>
    <Row><Button c={c} title="新建 Flow" disabled={!workspaces.length} onPress={()=>{
      if(active)open({create:"1",project:active.project,workspace:active.id}); else choose(!creating);
    }}/><Button c={c} title="主机性能" onPress={()=>open({section:"pulse"})}/></Row>
    {creating&&<View style={{gap:5}}><Label c={c}>新建到工作区</Label><Row>{workspaces.map(w=><Button key={w.id} c={c}
      title={w.projectName+" / "+w.name} onPress={()=>{choose(false);open({create:"1",project:w.project,workspace:w.id});}}/>)}</Row></View>}
    {directory.error&&<Text style={{color:c.statusWarning}}>{directory.error.message}</Text>}
    <View style={{gap:7}}><Label c={c}>正在运行的 Flow</Label>
      {index.isLoading&&<Label c={c} muted>正在读取运行记录…</Label>}
      {live.map(runRow)}{index.data&&!live.length&&<Label c={c} muted>当前没有运行中的 Flow。</Label>}
    </View>
    {waiting.length>0&&<View style={{gap:7}}><Label c={c}>待结束与归档中</Label>{waiting.map(runRow)}</View>}
    <View style={{gap:7}}><Label c={c}>Flow 库</Label>
      {drawings.map(d=><LibraryRow c={c} key={d.id} title={d.name}
        detail={[(projects.get(d.project)??d.project),"v"+d.revision,d.nodes.length+" 个节点"].join(" · ")}
        onOpen={()=>{
          const start=d.nodes.find(n=>n.id===d.entry);
          const preferred=active?.project===d.project ? active.id : start?.kind==="agent" ? start.workspaceId : undefined;
          const workspace=workspaces.find(w=>w.id===preferred&&w.project===d.project)??workspaces.find(w=>w.project===d.project);
          open({drawing:d.id,project:d.project,...(workspace?{workspace:workspace.id}:{})});
        }}/>)}
      {index.data&&!drawings.length&&<Label c={c} muted>还没有保存的 Flow。</Label>}
    </View>
    {previous.length>0&&<View style={{gap:7}}><Row><Button c={c} title={(history?"收起":"查看")+"运行历史 · "+previous.length} onPress={()=>expandHistory(!history)}/></Row>
      {history&&previous.map(runRow)}</View>}
    {index.error&&<Row><Text selectable style={{color:c.statusDanger}}>{index.error.message}</Text><Button c={c} title="重新读取" onPress={()=>void index.refetch()}/></Row>}
  </ScrollView>;
}
