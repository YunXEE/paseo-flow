import { Fragment, memo, useMemo } from "react";
import { Text, View } from "react-native";
import {freeOutputs, type Execution, type FlowNode, type OutputPort, type Run} from "../shared/flow";
import { nodeStatusLabel, phaseKey, phaseStatus, phaseTones, webhookSourceNames, type Colors, type PhaseKey } from "./flow-ui";
import { StatusMark } from "./status-mark";
import { arrowAtMidpoint, nodeHeight, nodeWidth, outputPorts, portAt, sameLink, selectedIds, toScreen, type Camera, type Link, type Point, type RoutedLink, type Selection, type Size } from "./flow-geometry";

export const kindName = {agent:"Agent",human:"人工判断",webhook:"Webhook"} as const;
export const nodeKinds = Object.keys(kindName) as FlowNode["kind"][];
export const outletName = {next:"后继",yes:"是",no:"否"} as const;
export const outletColor = (c:Colors,port:Link["port"]) => port==="yes"?c.statusSuccess:port==="no"?c.statusWarning:c.accent;
export function runOutletColor(c:Colors, ready:OutputPort|undefined, port:OutputPort) {
  return ready === port ? c.statusSuccess : c.foregroundMuted;
}
const absolute = "absolute" as const;

// The surface redraws on every edit. Memoized parts redraw only when their own props change,
// so typing into one node repaints that node alone.
const Grid=memo(function Grid({camera,size,c}:{camera:Camera;size:Size;c:Colors}) {
  let spacing=24*camera.zoom;
  while(spacing<14)spacing*=2;
  const axis=(vertical:boolean)=>{
    const limit=vertical?size.width:size.height, origin=vertical?camera.x:camera.y;
    const lines=[];
    for(let i=Math.ceil(-origin/spacing);origin+i*spacing<limit;i++){
      const value=Math.round(origin+i*spacing);
      lines.push(<View key={(vertical?"x":"y")+i} style={{position:absolute,backgroundColor:c.border,opacity:i%4===0?.42:.21,
        ...(vertical?{left:value,top:0,bottom:0,width:1}:{top:value,left:0,right:0,height:1})}}/>);
    }
    return lines;
  };
  return <>{axis(true)}{axis(false)}</>;
});
// Points are in world coordinates, so a stored route keeps its identity while the camera stays put.
const Wire=memo(function Wire({route,camera,tone,weight,preview=false}:{route:Point[];camera:Camera;tone:string;weight:number;preview?:boolean}) {
  const points=route.map(p=>toScreen(p,camera));
  const arrow=preview?null:arrowAtMidpoint(points);
  // Arrows shrink with the drawing, so a zoomed-out graph does not turn into rows of chevrons.
  const side=Math.max(4,Math.min(8,Math.round(10*camera.zoom))), tipOffset=side/Math.SQRT2, stroke=side<6?1.5:2;
  return <>
    {points.slice(1).map((b,i)=>{const a=points[i];return <View key={i} style={{position:absolute,
      left:Math.min(a.x,b.x)-weight/2,top:Math.min(a.y,b.y)-weight/2,
      width:Math.abs(a.x-b.x)+weight,height:Math.abs(a.y-b.y)+weight,borderRadius:weight,backgroundColor:tone}}/>;})}
    {arrow&&<View testID="flow-wire-arrow" style={{position:absolute,
      left:arrow.x-side/2-arrow.dx*tipOffset,top:arrow.y-side/2-arrow.dy*tipOffset,width:side,height:side,
      borderRightWidth:stroke,borderTopWidth:stroke,borderColor:tone,transform:[{rotate:(45+Math.atan2(arrow.dy,arrow.dx)*180/Math.PI)+"deg"}]}}/>}
  </>;
});
// In a run the fill says how far a node got: tinted while it holds the run, faintly green when done, outlined before it starts.
// Text that would be too small to read is left out, and the selected node gets a ring that shows at any zoom.
// Once its text is readable, a started node shows its Paseo status mark; smaller, a colored stripe stands in for it.
const Tile=memo(function Tile({n,c,v,selected,entry,hover,state,tones,canAppend,delivered,run}:{n:FlowNode;c:Colors;v:Camera;selected:boolean;entry:boolean;hover:boolean;
  state?:Execution;tones:Record<PhaseKey,string>;canAppend:boolean;delivered?:ReadonlyMap<string,OutputPort>;run:boolean}){
  const phase=state?.phase, key=phaseKey(state,n.kind);
  const {x,y}=toScreen(n,v), z=v.zoom,w=nodeWidth*z,h=nodeHeight(n)*z;
  const live=run&&key!=="pending"&&key!=="done", idle=run&&key==="pending";
  const color=hover||selected?c.accent:live?tones[key]:c.border;
  const tone=tones[key];
  const fill=idle?c.surface0:c.surface1, borderStyle=idle?"dashed" as const:"solid" as const;
  const wash=run&&!idle&&<View style={{position:absolute,left:0,right:0,top:0,bottom:0,backgroundColor:tone,opacity:live?.18:.07}}/>;
  const readable=z>=(run?.5:.28);
  const kind = n.kind === "webhook" ? n.pullRequest ? "GitHub PR" : n.source ? webhookSourceNames[n.source.kind] : "Webhook" : kindName[n.kind];
  const caption=[n.kind==="agent" ? null : kind, state ? nodeStatusLabel(state,n.kind) : null].filter(Boolean).join(" · ");
  const line=selected||hover?2:1, diamond=h/Math.SQRT2;
  const mark=run&&readable&&state&&key!=="pending"?<StatusMark c={c} tone={phaseStatus(key)}/>:null;
  const showCaption=!!caption&&(!run||z>=.7);
  return <>
    {run&&selected&&z<.6&&<View style={{position:absolute,left:x-5,top:y-5,width:w+10,height:h+10,borderRadius:8*z+5,borderWidth:2,borderColor:c.foreground,opacity:.5}}/>}
    {n.kind==="agent"?<View style={{position:absolute,left:x,top:y,width:w,height:h,backgroundColor:fill,
      borderColor:color,borderWidth:line,borderStyle,borderRadius:8*z,overflow:"hidden"}}>
      {wash}
      {phase && phase!=="pending" && !mark && <View testID={"flow-status-stripe-"+n.id}
        style={{position:absolute,left:0,top:7*z,bottom:7*z,width:3*z,backgroundColor:tone,borderRadius:3}}/>}</View>:
      <View style={{position:absolute,left:x+(w-diamond)/2,top:y+(h-diamond)/2,width:diamond,height:diamond,transform:[{scaleX:w/h}]}}>
        <View style={{width:diamond,height:diamond,backgroundColor:fill,borderColor:color,borderWidth:line,borderStyle,transform:[{rotate:"45deg"}],overflow:"hidden"}}>
          {wash}</View></View>}
    {entry&&readable&&<Text numberOfLines={1} style={{position:absolute,left:x+9*z,top:y-17*z,color:c.accent,fontSize:10*z,fontWeight:"600"}}>起点</Text>}
    {readable&&<View style={{position:absolute,left:x+(n.kind==="agent"?14:21)*z,top:y,
      width:w-(n.kind==="agent"?26:42)*z,height:h,justifyContent:"center",alignItems:n.kind==="agent"?"flex-start":"center"}}>
      {(mark||showCaption)&&<View style={{flexDirection:"row",alignItems:"center",gap:4,maxWidth:"100%"}}>{mark}
        {showCaption&&<Text numberOfLines={1} style={{color:run?c.foregroundMuted:tone,fontSize:10*z,fontWeight:"500",flexShrink:1}}>{caption}</Text>}</View>}
      <Text numberOfLines={2} style={{color:idle?c.foregroundMuted:c.foreground,fontSize:14*z,fontWeight:"600",textAlign:n.kind==="agent"?"left":"center"}}>{n.name}</Text>
    </View>}
    {(["in",...outputPorts(n)] as const).map(port=>{
      const p=toScreen(portAt(n,port),v),radius=Math.max(run?1.5:3,5*z);
      const tint=port==="in"?c.foregroundMuted:delivered?runOutletColor(c,delivered.get(n.id),port):outletColor(c,port);
      const labelOffset=canAppend&&port!=="in"&&freeOutputs(n).includes(port)?Math.max(12,8*z):8*z;
      return <Fragment key={port}><View testID={"flow-port-"+n.id+"-"+port} style={{position:absolute,left:p.x-radius,top:p.y-radius,width:radius*2,height:radius*2,
        borderWidth:Math.max(1,1.5*z),borderRadius:radius,backgroundColor:c.surface0,borderColor:tint}}/>
        {(port==="yes"||port==="no")&&z>.45&&<Text style={{position:absolute,left:p.x+labelOffset,top:p.y+(port==="yes"?-19:2)*z,color:tint,
          backgroundColor:c.surface0,fontSize:10*z,fontWeight:"700"}}>{outletName[port]}</Text>}
      </Fragment>;
    })}
  </>;
});
export function FlowSurface({c,size,camera,nodes,routes,selection,entry,preview,target,states,delivered,canAppend=false}:{c:Colors;size:Size;camera:Camera;nodes:FlowNode[];
  routes:RoutedLink[];selection:Selection;entry:readonly string[];preview:{points:Point[];tone:string}|null;target:string|null;states?:Run["states"];delivered?:ReadonlyMap<string,OutputPort>;canAppend?:boolean}) {
  const tones=useMemo(()=>phaseTones(c),[c]);
  const selected=new Set(selectedIds(selection));
  return <View pointerEvents="none" style={{position:absolute,left:0,right:0,top:0,bottom:0,overflow:"hidden"}}>
    <Grid c={c} size={size} camera={camera}/>
    {routes.map(e=>{const active=selection&&"source" in selection&&sameLink(selection,e);
      return <Wire key={JSON.stringify([e.source,e.port,e.target])} route={e.points} camera={camera}
        tone={delivered?runOutletColor(c,delivered.get(e.source),e.port):active?c.accent:e.port==="next"?c.foregroundMuted:outletColor(c,e.port)} weight={active?3:1.7}/>;})}
    {preview&&<Wire route={preview.points} camera={camera} tone={preview.tone} weight={2.5} preview/>}
    {nodes.map(n=>{const p=toScreen(n,camera);
      if(p.x+nodeWidth*camera.zoom < -20||p.y+nodeHeight(n)*camera.zoom < -20||p.x>size.width+20||p.y>size.height+20)return null;
      return <Tile key={n.id} n={n} c={c} v={camera} selected={selected.has(n.id)}
        entry={entry.includes(n.id)} hover={target===n.id} state={states?.[n.id]} tones={tones} canAppend={canAppend} delivered={delivered} run={!!states}/>;})}
  </View>;
}
