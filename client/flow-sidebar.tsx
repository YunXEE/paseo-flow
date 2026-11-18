import { useState } from "react";
import { Pressable, ScrollView, Text, View } from "react-native";
import { useQuery } from "@tanstack/react-query";
import { useAgent, useAgents, useHosts, useRpc, useWorkspace, useWorkspaces, type AgentRef, type PluginClientContext, type PluginSidebarViewProps, type WorkspaceRef } from "@getpaseo/plugin/client";
import { badgesRpc, type Badge } from "../shared/flow";
import { openRun } from "./flow-workbench";
import { phaseLabels } from "./flow-ui";

type Props=PluginSidebarViewProps & {client:PluginClientContext;byStatus?:boolean};
const groupLabels={needs_input:"需要输入",failed:"失败",attention:"待查看",running:"运行中",done:"已完成"} as const;
const groupOrder=Object.keys(groupLabels);
export const agentStatuses={initializing:"启动中",running:"运行中",idle:"空闲",error:"出错",closed:"已关闭"} as const;
export function sidebarAction(reason:string|null, badge?:Badge) {
  return reason==="permission"?"需授权":badge?.action?"需你 · "+badge.action:reason==="error"?"需查看错误":"";
}
export function FlowSidebar(p:Props){
  const rpc=useRpc(badgesRpc);
  const hosts=useHosts();
  const groups=useWorkspaces({where:w=>!w.background&&!w.archivingAt,
    orderBy:(a,b)=>(p.byStatus?(b.lastPromptAt??b.createdAt??"").localeCompare(a.lastPromptAt??a.createdAt??""):0)||(a.title||a.name).localeCompare(b.title||b.name),
    groupBy:w=>p.byStatus?{key:w.indicator,title:groupLabels[w.indicator]}:{key:w.project.key,title:w.projectDisplayName}});
  const sections=p.byStatus?[...groups].sort((a,b)=>groupOrder.indexOf(a.key)-groupOrder.indexOf(b.key)):groups;
  // A running workspace can move to another section while the user is reading its conversations.
  const [expanded,setExpanded]=useState(()=>new Set(p.active.workspace?[p.active.workspace.key]:[]));
  function toggle(key:string){
    setExpanded(previous=>{
      const next=new Set(previous);
      if(next.has(key))next.delete(key);else next.add(key);
      return next;
    });
  }
  const data=useQuery({queryKey:["flow-sidebar-badges"],queryFn:()=>rpc({}),refetchInterval:3500,retry:false});
  return <ScrollView contentContainerStyle={{gap:5,paddingHorizontal:8,paddingBottom:20}}>
    {data.error&&<Text style={{color:p.theme.colors.statusWarning}}>Flow 状态暂不可用</Text>}
    {sections.map(g=><View key={g.key} style={{gap:2}}>
      <Text accessibilityRole="header" style={{color:p.theme.colors.foregroundMuted,fontSize:12,padding:7,fontWeight:"600"}}>{g.title}</Text>
      {g.items.map(w=><WorkspaceRow key={w.key} {...p} w={w} open={expanded.has(w.key)} toggle={()=>toggle(w.key)}
        hostName={hosts.find(h=>h.serverId===w.hostId)?.label} badges={(data.data||[]).filter(b=>b.workspace===w.id)}/>)}
    </View>)}
  </ScrollView>;
}
function WorkspaceRow(p:Props & {w:WorkspaceRef;badges:Badge[];open:boolean;toggle:()=>void;hostName?:string}){
  const {w,badges,open,theme:{colors:c}}=p, ws=useWorkspace(w);
  const agents=useAgents({hosts:[w.hostId],where:a=>a.workspace.key===w.key&&!a.background,orderBy:["updatedAt","desc"]});
  if(!ws)return null;
  const waits=badges.filter(b=>b.action).length,name=ws.title||ws.name;
  return <View style={{gap:2}}>
    <View style={{flexDirection:"row",alignItems:"center",borderRadius:6,backgroundColor:p.active.workspace?.key===w.key?c.surface2:c.surface0}}>
      <Pressable accessibilityRole="button" accessibilityState={{expanded:open}} accessibilityLabel={(open?"收起":"展开")+name}
        onPress={p.toggle} style={({pressed})=>({alignSelf:"stretch",width:32,alignItems:"center",justifyContent:"center",borderRadius:5,backgroundColor:pressed?c.surface2:undefined})}>
        <Text style={{fontSize:16,color:open?c.accent:c.foregroundMuted}}>{open?"▾":"▸"}</Text>
      </Pressable>
      <Pressable accessibilityRole="button" accessibilityLabel={"打开工作区 "+name} onPress={()=>p.navigation.openWorkspace(w)} style={{flex:1,minWidth:0,paddingVertical:7,gap:2}}>
        <Text numberOfLines={1} style={{color:c.foreground,fontSize:13,fontWeight:"600"}}>{name}</Text>
        {p.byStatus&&<Text numberOfLines={1} style={{color:c.foregroundMuted,fontSize:11}}>{[ws.branch,ws.projectDisplayName,p.hostName].filter(Boolean).join(" · ")}</Text>}
      </Pressable>
      {p.byStatus&&ws.projectKind==="git"&&<View testID={"flow-workspace-changes-"+w.hostId+":"+w.id}/>}
      <Text accessibilityLabel={agents.length+" 个 Agent"+(waits?"，"+waits+" 项待你处理":"")} style={{color:waits?c.statusWarning:c.foregroundMuted,fontSize:11,paddingHorizontal:7}}>{waits?"待你 "+waits:agents.length}</Text>
    </View>
    {open&&agents.map(a=><AgentRow key={a.key} {...p} reference={a} badge={badges.find(b=>b.agent===a.id)}/>)}
    {open&&!agents.length&&<Text style={{marginLeft:25,color:c.foregroundMuted,fontSize:11}}>暂无会话</Text>}
  </View>;
}
function AgentRow(p:Props & {reference:AgentRef;badge?:Badge}){
  const a=useAgent(p.reference),{badge:b,theme:{colors:c}}=p;
  if(!a)return null;
  const action=sidebarAction(a.attentionReason,b);
  return <View style={{marginLeft:18,padding:5,borderLeftWidth:2,borderColor:action?c.statusWarning:p.active.agent?.key===p.reference.key?c.accent:c.border,gap:4}}>
    <Pressable accessibilityRole="button" accessibilityState={{selected:p.active.agent?.key===p.reference.key}} accessibilityLabel={b?b.tag+" "+b.node:a.title||a.id} onPress={()=>p.navigation.openAgent(p.reference)}>
      {b?<><Text style={{color:c.accent,fontSize:10}}>{b.tag}　·　第 {b.round} 轮</Text><Text numberOfLines={2} style={{color:c.foreground,fontSize:12}}>{b.node}　<Text style={{color:c.foregroundMuted,fontSize:10}}>{phaseLabels[b.phase]}</Text></Text></>:
        <Text numberOfLines={2} style={{color:c.foreground,fontSize:12}}>{a.title||a.id}　<Text style={{color:c.foregroundMuted,fontSize:10}}>{agentStatuses[a.status]}</Text></Text>}
    </Pressable>
    {b?<Pressable accessibilityRole="button" onPress={()=>{openRun(p.client,b.workspace,b.run);p.dismiss();}}><Text style={{fontSize:10,color:action?c.statusWarning:c.foregroundMuted}}>{action||"查看 Flow 群聊"}　↗</Text></Pressable>:
      !!action&&<Text style={{color:c.statusWarning,fontSize:10}}>{action}</Text>}
  </View>;
}
