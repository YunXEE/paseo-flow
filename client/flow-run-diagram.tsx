import { useMemo, useState } from "react";
import { Pressable, ScrollView, Text, View } from "react-native";
import { Icon } from "@getpaseo/plugin/client/ui";
import {drawingEntries, freeOutputs, maxFlowNodes, type Attachment, type Run} from "../shared/flow";
import {deliveredOutputs} from "../shared/flow-topology";
import { fitCamera, nodeHeight, nodeWidth, portAt, routedLinks, toScreen } from "./flow-geometry";
import { FlowSurface, runOutletColor, outletName } from "./flow-surface";
import { Button, Label, Row, phaseLabels, type Colors } from "./flow-ui";

export function RunDiagram({c,run,nodeId,select,onAppend,onExpand}:{c:Colors;run:Run;nodeId:string;select:(id:string)=>void;onAppend:(at:Attachment)=>void;onExpand:()=>void}) {
  const graph=run.graph, [size,resize]=useState({width:0,height:0});
  const [focused,focus]=useState(false), [picking,pick]=useState(false);
  const routes=useMemo(()=>routedLinks(graph.nodes),[graph.nodes]);
  const delivered=useMemo(()=>deliveredOutputs(run),[run]);
  const fit=useMemo(()=>fitCamera(graph.nodes,size,Math.min(25,size.height/6)),[graph.nodes,size]);
  const node=graph.nodes.find(n=>n.id===nodeId);
  const canAppend=(run.status==="active"||run.status==="ready")&&graph.nodes.length<maxFlowNodes;
  const addedNodes=(run.extensions?.length??0)+(run.graphEdits??[]).reduce((count,edit)=>count+edit.nodes.length,0);
  const camera=focused&&node ? {zoom:1,x:(size.width-nodeWidth)/2-node.x,y:(size.height-nodeHeight(node))/2-node.y} : fit;
  return <View testID="flow-run-diagram" style={{height:"35%",minHeight:130,maxHeight:340,borderBottomWidth:1,borderColor:c.border}}>
    <View style={{paddingHorizontal:10,paddingVertical:4,flexDirection:"row",alignItems:"center",justifyContent:"space-between",gap:4}}>
      <Label c={c}>运行图 · v{graph.revision}{addedNodes ? " +"+addedNodes : ""}</Label>
      <Row><Button c={c} title="选择节点" active={picking} onPress={()=>pick(!picking)}/>
        <Button c={c} title={focused?"适应全图":"聚焦节点"} onPress={()=>focus(!focused)}/>
        <Pressable testID="flow-run-expand" accessibilityRole="button" accessibilityLabel="打开全图" onPress={onExpand}
          hitSlop={3} style={({pressed})=>({width:30,height:30,alignItems:"center",justifyContent:"center",borderWidth:1,
            borderColor:c.border,borderRadius:6,backgroundColor:pressed?c.surface2:c.surface1})}>
          <Icon name="Maximize2" size={15} color={c.foreground}/>
        </Pressable></Row>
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
          return <Pressable key={n.id} accessibilityRole="button" accessibilityLabel={"查看节点 "+n.name} accessibilityHint={phaseLabels[run.states[n.id].phase]}
            accessibilityState={{selected:n.id===nodeId}} onPress={()=>select(n.id)}
            style={{position:"absolute",left:p.x,top:p.y,width:w,height:h}}/>;
        })}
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
      {picking&&<ScrollView style={{position:"absolute",top:0,bottom:0,left:0,right:0,backgroundColor:c.surface1}}
        contentContainerStyle={{padding:6,gap:3}}>{graph.nodes.map(n=><Pressable key={n.id} accessibilityRole="button"
          onPress={()=>{select(n.id);pick(false);}} style={{paddingVertical:5,paddingHorizontal:8}}>
          <Text style={{color:n.id===nodeId?c.accent:c.foreground}}>{n.name} · {phaseLabels[run.states[n.id].phase]}</Text>
        </Pressable>)}</ScrollView>}
    </View>
  </View>;
}
