import { useState } from "react";
import { Pressable, ScrollView, Text, View } from "react-native";
import { useQuery } from "@tanstack/react-query";
import { useAgent, useAgents, useRpc, useWorkspace, useWorkspaces, type PluginClientContext, type PluginSidebarViewProps } from "@getpaseo/plugin/client";
type AgentRef=NonNullable<PluginSidebarViewProps["active"]["agent"]>;
type WorkspaceRef=NonNullable<PluginSidebarViewProps["active"]["workspace"]>;
import { badgesRpc, type Badge } from "../shared/flow";
import { openRun } from "./flow-workbench";
import { phaseLabels } from "./flow-ui";

type Props=PluginSidebarViewProps & {client:PluginClientContext};
export function FlowSidebar(p:Props){
  const rpc=useRpc(badgesRpc);
  const groups=useWorkspaces({where:w=>!w.background,orderBy:(a,b)=>(a.title||a.name).localeCompare(b.title||b.name),
    groupBy:w=>({key:w.project.key,title:w.projectDisplayName})});
  const data=useQuery({queryKey:["flow-sidebar-badges",groups.map(g=>g.key).join(",")],queryFn:()=>rpc({}),refetchInterval:3500,retry:false});
  return <ScrollView contentContainerStyle={{gap:5,paddingHorizontal:8,paddingBottom:20}}>
    {data.error&&<Text style={{color:p.theme.colors.statusWarning}}>Flow 状态暂不可用</Text>}
    {groups.map(g=><View key={g.key} style={{gap:2}}>
    <Text style={{color:p.theme.colors.foregroundMuted,fontSize:11,padding:7,fontWeight:"600"}}>{g.title}</Text>
    {g.items.map(w=><WorkspaceRow key={w.key} {...p} w={w} badges={(data.data||[]).filter(b=>b.workspace===w.id)}/>)}</View>)}
  </ScrollView>;
}
function WorkspaceRow(p:Props & {w:WorkspaceRef;badges:Badge[]}){
  const {w,badges,theme:{colors:c}}=p, ws=useWorkspace(w);
  const agents=useAgents({hosts:[w.hostId],where:a=>a.workspace.key===w.key&&!a.background,orderBy:["updatedAt","desc"]});
  const [open,toggle]=useState(p.active.workspace?.key===w.key);
  if(!ws)return null;
  const waits=badges.filter(b=>b.action).length;
  return <View style={{gap:2}}>
    <View style={{flexDirection:"row",alignItems:"center",borderRadius:6,backgroundColor:p.active.workspace?.key===w.key?c.surface2:c.surface0}}>
      <Pressable accessibilityRole="button" accessibilityLabel={(open?"收起":"展开")+(ws.title||ws.name)} onPress={()=>toggle(!open)} style={{padding:7}}><Text style={{color:waits?c.statusWarning:c.foregroundMuted}}>{open?"▾":"▸"}</Text></Pressable>
      <Pressable accessibilityRole="button" onPress={()=>{p.navigation.openWorkspace(w);p.dismiss();}} style={{flex:1,paddingVertical:7}}>
        <Text numberOfLines={1} style={{color:c.foreground,fontSize:13}}>{ws.title||ws.name}</Text></Pressable>
      <Text style={{color:waits?c.statusWarning:c.foregroundMuted,fontSize:11,paddingRight:7}}>{waits?"待你 "+waits:agents.length}</Text>
    </View>
    {open&&agents.map(a=><AgentRow key={a.key} {...p} reference={a} badge={badges.find(b=>b.agent===a.id)}/>)}
    {open&&!agents.length&&<Text style={{marginLeft:25,color:c.foregroundMuted,fontSize:11}}>暂无会话</Text>}
  </View>;
}
function AgentRow(p:Props & {reference:AgentRef;badge?:Badge}){
  const a=useAgent(p.reference),{badge:b,theme:{colors:c}}=p;
  if(!a)return null;
  const action=a.attentionReason==="permission"?"需授权":b?.action?("需你 · "+b.action):a.attentionReason==="error"?"需查看错误":"";
  return <View style={{marginLeft:18,padding:5,borderLeftWidth:2,borderColor:action?c.statusWarning:p.active.agent?.key===p.reference.key?c.accent:c.border,gap:4}}>
    <Pressable accessibilityRole="button" accessibilityLabel={b?b.tag+" "+b.node:a.title||a.id} onPress={()=>{p.navigation.openAgent(p.reference);p.dismiss();}}>
      {b?<><Text style={{color:c.accent,fontSize:10}}>{b.tag}　·　第 {b.round} 轮</Text><Text numberOfLines={2} style={{color:c.foreground,fontSize:12}}>{b.node}　<Text style={{color:c.foregroundMuted,fontSize:10}}>{phaseLabels[b.phase]}</Text></Text></>:
        <Text numberOfLines={2} style={{color:c.foreground,fontSize:12}}>{a.title||a.id}</Text>}
    </Pressable>
    {b?<Pressable accessibilityRole="button" onPress={()=>{openRun(p.client,b.workspace,b.run);p.dismiss();}}><Text style={{fontSize:10,color:action?c.statusWarning:c.foregroundMuted}}>{action||"查看 Flow 群聊"}　↗</Text></Pressable>:
      !!action&&<Text style={{color:c.statusWarning,fontSize:10}}>{action}</Text>}
  </View>;
}
