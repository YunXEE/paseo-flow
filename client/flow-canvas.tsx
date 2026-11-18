import { useMemo, useRef } from "react";
import { PanResponder, Pressable, ScrollView, Text, View } from "react-native";
import type { Drawing, FlowNode } from "../shared/flow";
import type { Colors } from "./flow-ui";

const width=158, height=68;
type CanvasProps={drawing:Drawing;c:Colors;selected:string|null;pick:(id:string)=>void;move:(id:string,x:number,y:number)=>void};
function Edge({x,y,u,v,c,label}:{x:number;y:number;u:number;v:number;c:Colors;label:string}) {
  const dx=u-x,dy=v-y,len=Math.hypot(dx,dy);
  if(len===0) return <View pointerEvents="none" style={{position:"absolute",left:x-36,top:y-52,width:72,height:35,borderRadius:9,borderColor:c.accent,borderWidth:1}}><Text style={{color:c.foregroundMuted,fontSize:10}}>{label} ↻</Text></View>;
  const deg=Math.atan2(dy,dx)*180/Math.PI,px=dx/len,py=dy/len;
  const endInset=Math.min(Math.abs((width/2+2)/(px||.001)),Math.abs((height/2+2)/(py||.001)),len/2);
  const ax=u-endInset*px,ay=v-endInset*py;
  return <View pointerEvents="none" style={{position:"absolute",top:0,left:0}}>
    <View style={{position:"absolute",left:(x+u-len)/2,top:(y+v)/2,width:len,height:1.5,backgroundColor:c.foregroundMuted,transform:[{rotate:deg+"deg"}]}}/>
    <View style={{position:"absolute",left:ax-5,top:ay-4,width:8,height:8,borderTopWidth:2,borderRightWidth:2,borderColor:c.accent,transform:[{rotate:(deg+45)+"deg"}]}}/>
    {!!label && <Text style={{position:"absolute",left:(x+u)/2-8,top:(y+v)/2-15,color:c.accent,backgroundColor:c.surface0,fontSize:10,width:20,textAlign:"center"}}>{label}</Text>}
  </View>;
}
function Tile({n,c,selected,entry,pick,move}:{n:FlowNode;c:Colors;selected:boolean;entry:boolean;pick:(id:string)=>void;move:CanvasProps["move"]}) {
  const props=useRef({n,move});props.current={n,move};
  const origin=useRef({x:n.x,y:n.y});
  const drag=useMemo(()=>PanResponder.create({onStartShouldSetPanResponder:()=>true,
    onPanResponderGrant:()=>{origin.current={x:props.current.n.x,y:props.current.n.y};},
    onPanResponderMove:(_,d)=>props.current.move(props.current.n.id,Math.max(0,Math.min(5000,Math.round(origin.current.x+d.dx))),Math.max(0,Math.min(5000,Math.round(origin.current.y+d.dy))))}),[]);
  const decision=n.kind!=="agent";
  return <View style={{position:"absolute",left:n.x,top:n.y,width,height,backgroundColor:decision?"transparent":c.surface1,borderColor:selected?c.accent:c.border,borderWidth:decision?0:selected?2:1,borderRadius:8,flexDirection:"row",alignItems:"center"}}>
    {decision&&<View pointerEvents="none" style={{position:"absolute",left:55,top:10,width:48,height:48,transform:[{scaleX:2.25}]}}><View style={{width:48,height:48,backgroundColor:c.surface1,borderColor:selected?c.accent:c.foregroundMuted,borderWidth:selected?2:1,transform:[{rotate:"45deg"}]}}/></View>}
    <Pressable accessibilityRole="button" accessibilityLabel={n.name} onPress={()=>pick(n.id)} style={{flex:1,padding:decision?0:8,gap:3,alignItems:decision?"center":"stretch",marginLeft:decision?18:0}}>
      <Text style={{color:n.kind==="agent"?c.foregroundMuted:c.accent,fontSize:10}}>{entry?"起点 · ":""}{n.kind==="agent"?"▭ Agent":n.kind==="human"?"◆ 我判断":"◆ 指标判断"}</Text>
      <Text numberOfLines={2} style={{color:c.foreground,fontWeight:"600",fontSize:13}}>{n.name}</Text>
    </Pressable><View {...drag.panHandlers} accessibilityLabel="拖动节点" style={{padding:6,alignSelf:"stretch",justifyContent:"center"}}><Text style={{color:c.foregroundMuted}}>⠿</Text></View>
  </View>;
}
export function FlowCanvas({drawing,c,selected,pick,move}:CanvasProps){
  const w=Math.max(500,...drawing.nodes.map(n=>n.x+width+55)),h=Math.max(225,...drawing.nodes.map(n=>n.y+height+60));
  return <ScrollView horizontal style={{borderWidth:1,borderColor:c.border,borderRadius:8,flexGrow:0}}><View style={{width:w,height:h,backgroundColor:c.surface0}}>
    {drawing.nodes.flatMap(n=>(n.kind==="agent"?n.next.map(id=>({id,l:""})):[{id:n.yes,l:"是"},{id:n.no,l:"否"}]).map(({id,l})=>{
      const target=drawing.nodes.find(t=>t.id===id);return target?<Edge key={n.id+"-"+l+"-"+id} x={n.x+width/2} y={n.y+height/2} u={target.x+width/2} v={target.y+height/2} c={c} label={l}/>:null;
    }))}
    {drawing.nodes.map(n=><Tile key={n.id} n={n} c={c} selected={selected===n.id} entry={drawing.entry===n.id} pick={pick} move={move}/>)}
    {!drawing.nodes.length && <Text style={{position:"absolute",left:18,top:24,color:c.foregroundMuted,fontSize:13}}>添加第一个节点开始画图。</Text>}
  </View></ScrollView>;
}
