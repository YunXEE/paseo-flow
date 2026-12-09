import { useRef, useState } from "react";
import { Pressable, ScrollView, Text, View } from "react-native";
import { Icon } from "@getpaseo/plugin/client/ui";
import type { FlowNode, Run } from "../shared/flow";
import { StatusBadge, nodeStatus, nodeStatusLabel, tokens, type Colors, type Interaction } from "./flow-ui";
import { StatusMark } from "./status-mark";

/** Every node of the run with its status mark, opened at the current one. Picking one selects it. */
function NodeList({c,run,nodeId,onSelect}:{c:Colors;run:Run;nodeId:string;onSelect:(id:string)=>void}) {
  const scroll=useRef<ScrollView>(null);
  return <ScrollView ref={scroll} testID="flow-node-list" nestedScrollEnabled keyboardShouldPersistTaps="handled"
    style={{maxHeight:300,borderRadius:10,borderWidth:1,borderColor:c.border,backgroundColor:c.surface1}}
    contentContainerStyle={{padding:6,gap:2}}>{run.graph.nodes.map(n=>{
      const state=run.states[n.id], current=n.id===nodeId, status=nodeStatusLabel(state,n.kind);
      return <Pressable key={n.id} accessibilityRole="button" accessibilityLabel={n.name+" · "+status} accessibilityState={{selected:current}}
        onPress={()=>onSelect(n.id)} onLayout={current?event=>scroll.current?.scrollTo({y:Math.max(0,event.nativeEvent.layout.y-100),animated:false}):undefined}
        style={press=>({flexDirection:"row",alignItems:"center",gap:9,paddingVertical:7,paddingHorizontal:10,borderRadius:6,
          backgroundColor:current||press.pressed||(press as Interaction).hovered?c.surface2:"transparent"})}>
        <StatusMark c={c} tone={nodeStatus(state,n.kind)}/>
        <Text numberOfLines={1} style={{flex:1,color:c.foreground,fontSize:13,fontWeight:current?"500":"400"}}>{n.name}</Text>
        <Text style={{color:c.foregroundMuted,fontSize:12}}>{status}</Text>
      </Pressable>;
    })}</ScrollView>;
}

/**
 * The selected node's name and status. The name opens the list of every node, so the room can switch nodes
 * while its graph is folded away.
 */
export function NodeSwitcher({c,run,node,onSelect}:{c:Colors;run:Run;node:FlowNode;onSelect:(id:string)=>void}) {
  const [open,setOpen]=useState(false);
  const state=run.states[node.id];
  return <View style={{gap:8}}>
    <View style={{flexDirection:"row",flexWrap:"wrap",alignItems:"center",columnGap:8,rowGap:6}}>
      <Pressable accessibilityRole="button" accessibilityLabel={"切换节点："+node.name} accessibilityState={{expanded:open}} onPress={()=>setOpen(!open)}
        style={press=>({flexDirection:"row",alignItems:"center",gap:4,flexShrink:1,minWidth:0,marginLeft:-6,paddingHorizontal:6,paddingVertical:2,borderRadius:8,
          backgroundColor:open||press.pressed||(press as Interaction).hovered?tokens(c).highlight:"transparent"})}>
        <Text numberOfLines={2} style={{flexShrink:1,color:c.foreground,fontSize:16,lineHeight:23,fontWeight:"500"}}>{node.name}</Text>
        <View style={{transform:[{rotate:open?"180deg":"0deg"}]}}><Icon name="ChevronDown" size={16} color={c.foregroundMuted}/></View>
      </Pressable>
      {state&&<StatusBadge c={c} tone={nodeStatus(state,node.kind)}>{nodeStatusLabel(state,node.kind)}</StatusBadge>}
    </View>
    {open&&<NodeList c={c} run={run} nodeId={node.id} onSelect={id=>{setOpen(false);if(id!==node.id)onSelect(id);}}/>}
  </View>;
}
