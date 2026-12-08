import { useMemo, useState } from "react";
import { Pressable, ScrollView, Text, View } from "react-native";
import { Icon } from "@getpaseo/plugin/client/ui";
import {drawingEntries, freeOutputs, maxFlowNodes, type Attachment, type Run} from "../shared/flow";
import {deliveredOutputs} from "../shared/flow-topology";
import { fitCamera, nodeHeight, nodeWidth, portAt, routedLinks, toScreen } from "./flow-geometry";
import { FlowSurface, runOutletColor, outletName } from "./flow-surface";
import { Button, nodeStatusLabel, phaseTone, type Colors, type Interaction } from "./flow-ui";

// Node names are too small to read below this zoom, so the selected or hovered node gets a floating label.
const labelZoom=.5;

export function RunDiagram({c,run,nodeId,select,onAppend,onExpand,fill=false}:{c:Colors;run:Run;nodeId:string;select:(id:string)=>void;
  onAppend:(at:Attachment)=>void;onExpand:()=>void;fill?:boolean}) {
  const graph=run.graph, [size,resize]=useState({width:0,height:0});
  const [focused,focus]=useState(false), [picking,pick]=useState(false), [hovered,hover]=useState<string|null>(null);
  const routes=useMemo(()=>routedLinks(graph.nodes),[graph.nodes]);
  const delivered=useMemo(()=>deliveredOutputs(run),[run]);
  const fit=useMemo(()=>fitCamera(graph.nodes,size,Math.min(32,size.height/6)),[graph.nodes,size]);
  const node=graph.nodes.find(n=>n.id===nodeId);
  const canAppend=(run.status==="active"||run.status==="ready")&&graph.nodes.length<maxFlowNodes;
  const addedNodes=(run.extensions?.length??0)+(run.graphEdits??[]).reduce((count,edit)=>count+edit.nodes.length,0);
  const camera=focused&&node ? {zoom:1,x:(size.width-nodeWidth)/2-node.x,y:(size.height-nodeHeight(node))/2-node.y} : fit;
  const labelled=camera.zoom<labelZoom?graph.nodes.find(n=>n.id===(hovered??nodeId)):undefined;
  return <View testID="flow-run-diagram" style={fill?{flex:1,minWidth:0,minHeight:0}:{height:"35%",minHeight:150,maxHeight:360,borderBottomWidth:1,borderColor:c.border}}>
    <View style={{minHeight:42,paddingLeft:14,paddingRight:8,flexDirection:"row",alignItems:"center",gap:6,borderBottomWidth:fill?1:0,borderColor:c.border}}>
      <Icon name="Workflow" size={15} color={c.foregroundMuted}/>
      <Text style={{color:c.foreground,fontSize:13,fontWeight:"600"}}>运行图</Text>
      <Text numberOfLines={1} style={{color:c.foregroundMuted,fontSize:12,flexShrink:1}}>v{graph.revision}{addedNodes ? " · +"+addedNodes+" 节点" : ""}</Text>
      <View style={{flex:1}}/>
      <Button c={c} tone="ghost" icon="List" title="选择节点" active={picking} onPress={()=>pick(!picking)}/>
      <Button c={c} tone="ghost" icon={focused?"Scan":"Crosshair"} title={focused?"适应全图":"聚焦节点"} onPress={()=>focus(!focused)}/>
      <Pressable testID="flow-run-expand" accessibilityRole="button" accessibilityLabel="打开全图" onPress={onExpand}
        hitSlop={3} style={state=>({width:30,height:30,alignItems:"center",justifyContent:"center",borderRadius:7,
          backgroundColor:state.pressed||(state as Interaction).hovered?c.surface2:"transparent"})}>
        <Icon name="Maximize2" size={15} color={c.foreground}/>
      </Pressable>
    </View>
    <View style={{flex:1,minHeight:0,overflow:"hidden"}} onLayout={e=>{
      const {width,height}=e.nativeEvent.layout;
      resize(old=>old.width===width&&old.height===height?old:{width,height});
    }}>
      {size.width>0&&size.height>0&&<><FlowSurface c={c} size={size} nodes={graph.nodes} routes={routes} camera={camera}
        selection={{node:nodeId}} entry={drawingEntries(graph)} preview={null} target={null} states={run.states} delivered={delivered} canAppend={canAppend}/>
        {graph.nodes.map(n=>{
          const p=toScreen(n,camera),w=nodeWidth*camera.zoom,h=nodeHeight(n)*camera.zoom;
          if(p.x+w<0||p.y+h<0||p.x>size.width||p.y>size.height)return null;
          return <Pressable key={n.id} accessibilityRole="button" accessibilityLabel={"查看节点 "+n.name} accessibilityHint={nodeStatusLabel(run.states[n.id],n.kind)}
            accessibilityState={{selected:n.id===nodeId}} onPress={()=>select(n.id)}
            onHoverIn={()=>hover(n.id)} onHoverOut={()=>hover(current=>current===n.id?null:current)}
            style={{position:"absolute",left:p.x,top:p.y,width:w,height:h}}/>;
        })}
        {labelled&&(()=>{
          const p=toScreen(labelled,camera),w=nodeWidth*camera.zoom,h=nodeHeight(labelled)*camera.zoom,state=run.states[labelled.id];
          const width=Math.min(280,size.width-16);
          return <View pointerEvents="none" style={{position:"absolute",width,alignItems:"center",
            left:Math.max(8,Math.min(size.width-width-8,p.x+w/2-width/2)),top:p.y>=36?p.y-34:p.y+h+6}}>
            <View style={{flexDirection:"row",alignItems:"center",gap:6,maxWidth:"100%",paddingHorizontal:9,paddingVertical:4,borderRadius:7,
              borderWidth:1,borderColor:c.border,backgroundColor:c.surface2}}>
              <View style={{width:7,height:7,borderRadius:4,backgroundColor:phaseTone(c,state,labelled.kind)}}/>
              <Text numberOfLines={1} style={{color:c.foreground,fontSize:12,fontWeight:"600",flexShrink:1}}>{labelled.name}</Text>
              {state&&<Text style={{color:c.foregroundMuted,fontSize:12}}>{nodeStatusLabel(state,labelled.kind)}</Text>}
            </View>
          </View>;
        })()}
        {canAppend&&graph.nodes.flatMap(n=>freeOutputs(n).map(port=>{
          const p=toScreen(portAt(n,port),camera), tone=runOutletColor(c,delivered.get(n.id),port);
          if (p.x<0||p.y<0||p.x>size.width||p.y>size.height) return null;
          return <Pressable key={n.id+":"+port} accessibilityRole="button" accessibilityLabel={n.name+" · "+outletName[port]+"出口追加节点"}
            onPress={()=>onAppend({source:n.id,port})} hitSlop={3}
            style={({pressed})=>({position:"absolute",left:p.x-9,top:p.y-9,width:18,height:18,borderRadius:9,borderWidth:1,
              borderColor:tone,backgroundColor:pressed?c.surface2:c.surface0,alignItems:"center",justifyContent:"center"})}>
            <Text style={{color:tone,fontSize:15,lineHeight:16,fontWeight:"600"}}>+</Text>
          </Pressable>;
        }))}</>}
      {picking&&<ScrollView style={{position:"absolute",top:8,right:8,width:Math.min(360,size.width-16),maxHeight:Math.max(120,size.height-16),
        backgroundColor:c.surface1,borderWidth:1,borderColor:c.border,borderRadius:10,
        shadowColor:"#000",shadowOpacity:.35,shadowRadius:18,shadowOffset:{width:0,height:8}}}
        contentContainerStyle={{padding:6,gap:2}}>{graph.nodes.map(n=>{
          const state=run.states[n.id], current=n.id===nodeId;
          return <Pressable key={n.id} accessibilityRole="button" accessibilityState={{selected:current}} onPress={()=>{select(n.id);pick(false);}}
            style={press=>({flexDirection:"row",alignItems:"center",gap:9,paddingVertical:7,paddingHorizontal:10,borderRadius:6,
              backgroundColor:current||press.pressed||(press as Interaction).hovered?c.surface2:"transparent"})}>
            <View style={{width:7,height:7,borderRadius:4,backgroundColor:phaseTone(c,state,n.kind)}}/>
            <Text numberOfLines={1} style={{flex:1,color:c.foreground,fontSize:13,fontWeight:current?"600":"400"}}>{n.name}</Text>
            <Text style={{color:c.foregroundMuted,fontSize:12}}>{nodeStatusLabel(state,n.kind)}</Text>
          </Pressable>;
        })}</ScrollView>}
    </View>
  </View>;
}
