import { useFlowTheme } from "./flow-theme";
import { Fragment, memo, useMemo, type ReactNode } from "react";
import { Text, View } from "react-native";
import {freeOutputs, relayingNodes, sessionActivity, type Execution, type FlowNode, type OutputPort, type Run} from "../shared/flow";
import { activityTone, nodeStatus, nodeStatusLabel, phaseKey, phaseTones, webhookSourceNames, type Colors, type PhaseKey } from "./flow-ui";
import { StatusMark } from "./status-mark";
import { nodeHeight, nodeWidth, outputPorts, portAt, selectedIds, toScreen, type Camera, type Link, type Point, type RoutedLink, type Selection, type Size } from "./flow-geometry";
import { placeArrows, routeHops, routeJunctions, type Arrow } from "./flow-route";
import { tr, useLocale } from "./i18n";

export const kindName = {agent:"Agent",human:"人工判断",webhook:"Webhook"} as const;
export const nodeKinds = Object.keys(kindName) as FlowNode["kind"][];
export const outletName = {next:"后继",yes:"是",no:"否"} as const;
// Flow's brand orange-red marks the nodes that continue in another node's workspace.
export const relayTone = "#F44920";
/** The dashed frame that marks what is selected: around a selected node, and as the box dragged out to select. */
export function selectionFrame(c:Colors) {
  return {borderWidth:1.5,borderStyle:"dashed" as const,borderColor:c.foreground,opacity:.6};
}
export const outletColor = (c:Colors,port:Link["port"]) => port==="yes"?c.statusSuccess:port==="no"?c.statusWarning:c.accent;
export function runOutletColor(c:Colors, ready:OutputPort|undefined, port:OutputPort) {
  return ready === port ? c.statusSuccess : c.foregroundMuted;
}
const absolute = "absolute" as const;

// Node text grows and shrinks with the drawing down to a floor, then holds that size. It is left out only once the tile
// cannot hold three characters or a single line; the pointer then shows it beside the node. The editor and a run's
// graph follow the same rule.
const textFloor = {name:11, caption:10}, lineScale = 1.3;
export function nodeText(kind:FlowNode["kind"], zoom:number, sizes:{base:number; sm:number}, captioned = true) {
  const width = (nodeWidth - (kind === "agent" ? 26 : 42)) * zoom, height = nodeHeight({kind}) * zoom;
  const name = Math.max(sizes.base * zoom, textFloor.name), caption = Math.max(sizes.sm * zoom, textFloor.caption);
  const nameLine = Math.ceil(name * lineScale), captionLine = Math.ceil(caption * lineScale);
  if (width < name * 3 || height < nameLine) return null;
  // The line above the name (its kind, status or 接力) shows whenever it fits with one line of the name.
  const withCaption = captioned && height >= captionLine + nameLine;
  const lines = Math.min(2, Math.floor((height - (withCaption ? captionLine : 0)) / nameLine));
  return {name, caption, nameLine, captionLine, withCaption, lines};
}
/** The line above a node's name: what kind of decision it is, and in a run how far it got. */
export function nodeCaption(n:FlowNode, state?:Execution) {
  const kind = n.kind === "webhook" ? n.pullRequest ? "GitHub PR" : n.source ? tr(webhookSourceNames[n.source.kind]) : "Webhook" : tr(kindName[n.kind]);
  return [n.kind === "agent" ? null : kind, state ? nodeStatusLabel(state, n.kind) : null].filter(Boolean).join(" · ");
}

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
// A focused crop keeps the selected node and its own lines at full strength and fades the rest.
const dimmed=.3;
function Faded({dim,children}:{dim:boolean;children:ReactNode}) {
  return dim?<View pointerEvents="none" style={{position:absolute,left:0,top:0,right:0,bottom:0,opacity:dimmed}}>{children}</View>:<>{children}</>;
}
// Where a horizontal line jumps over the crossings it was given, in screen coordinates: one arc per crossing,
// and one wider arc for crossings too close together. An arc that would reach the end of its segment is left out.
function jumps(a:Point,b:Point,crossings:readonly number[],radius:number) {
  const dir=Math.sign(b.x-a.x)||1, groups:[number,number][]=[];
  for(const x of [...crossings].sort((p,q)=>(p-q)*dir)){
    const last=groups[groups.length-1];
    if(last&&Math.abs(x-last[1])<2*radius+2)last[1]=x;else groups.push([x,x]);
  }
  return groups.map(([x0,x1])=>[x0-dir*radius,x1+dir*radius] as const).filter(([s,e])=>(s-a.x)*dir>=.5&&(b.x-e)*dir>=.5);
}
// Points are in world coordinates, so a stored route keeps its identity while the camera stays put.
// The arrow is a small filled triangle; a horizontal segment jumps over the vertical lines it crosses.
// The jumps are drawn in a second pass (`jumps`) above every line, so each jump and its shadow sit over the line they cross.
const Wire=memo(function Wire({route,camera,tone,weight,arrow,hops,preview=false,dim=false,jumps:jumpLayer=false}:{route:Point[];camera:Camera;tone:string;weight:number;
  arrow?:Arrow|null;hops?:readonly (readonly number[])[];preview?:boolean;dim?:boolean;jumps?:boolean}) {
  const z=camera.zoom, points=route.map(p=>toScreen(p,camera));
  // Arrows shrink with the drawing, so a zoomed-out graph does not turn into rows of arrow heads.
  const side=Math.max(4,Math.min(8,Math.round(10*z))), half=side*.55;
  const head=!preview&&arrow?toScreen(arrow,camera):null;
  // About 4–9 px on screen, never more than 8 world units, and never tighter than twice the line width.
  const radius=Math.max(Math.min(8*z,Math.max(4,Math.min(9,7*z))),weight*2), drop=Math.max(1,weight*.8);
  const pieces:{a:Point;b:Point;arc?:boolean}[]=[];
  points.slice(1).forEach((b,i)=>{
    const a=points[i], crossings=preview?undefined:hops?.[i];
    if(!crossings?.length||Math.abs(a.y-b.y)>.5){pieces.push({a,b});return;}
    let from=a;
    for(const [s,e] of jumps(a,b,crossings.map(x=>x*z+camera.x),radius)){
      pieces.push({a:from,b:{x:s,y:a.y}},{a:{x:s,y:a.y},b:{x:e,y:a.y},arc:true});
      from={x:e,y:a.y};
    }
    pieces.push({a:from,b});
  });
  return <Faded dim={dim}>
    {/* A jump is the top of a whole ring (a stadium when crossings merge): a whole ring keeps the border as thick as the line,
       where a box with three rounded borders renders its curve thinner. The clip shows the top half and joins the line below.
       A darker copy just below it is the shadow the jump casts on the line it passes over. */}
    {pieces.map(({a,b,arc},i)=>{
      if(!arc)return jumpLayer?null:<View key={i} style={{position:absolute,left:Math.min(a.x,b.x)-weight/2,top:Math.min(a.y,b.y)-weight/2,
        width:Math.abs(a.x-b.x)+weight,height:Math.abs(a.y-b.y)+weight,borderRadius:weight,backgroundColor:tone}}/>;
      if(!jumpLayer)return null;
      const left=Math.min(a.x,b.x)-weight/2,top=a.y-radius-weight/2,width=Math.abs(b.x-a.x)+weight;
      const ring=(color:string)=><View style={{width,height:2*radius+weight,borderWidth:weight,borderColor:color,borderRadius:radius+weight/2}}/>;
      return <Fragment key={i}>
        <View testID="flow-wire-jump-shadow" style={{position:absolute,left,top:top+drop,width,height:radius,overflow:"hidden",opacity:.45}}>{ring("#000")}</View>
        <View testID="flow-wire-jump" style={{position:absolute,left,top,width,height:radius+weight,overflow:"hidden"}}>{ring(tone)}</View>
      </Fragment>;
    })}
    {!jumpLayer&&head&&arrow&&<View testID="flow-wire-arrow" style={{position:absolute,left:head.x-side/2,top:head.y-half,width:0,height:0,
      borderTopWidth:half,borderBottomWidth:half,borderLeftWidth:side,borderTopColor:"transparent",borderBottomColor:"transparent",borderLeftColor:tone,
      transform:[{rotate:Math.atan2(arrow.dy,arrow.dx)*180/Math.PI+"deg"}]}}/>}
  </Faded>;
});
// In a run the fill says how far a node got: tinted while it holds the run, faintly green when done, outlined before it starts.
// Text keeps a readable size and is left out only when it no longer fits (see nodeText). Selection is a dashed frame around the node at every zoom, the same
// frame as the box being dragged out to select, so the node's own border keeps showing its state.
// In a run the input port carries the node's Paseo status mark, the idle mark before it starts; zoomed out too far
// to read, a dot in the status color stands in for it.
// A node that continues in another node's workspace says 接力 in orange-red. The node it continues from doesn't relay and carries no mark.
const Tile=memo(function Tile({n,c,v,selected,entry,hover,state,tones,canAppend,delivered,run,dim=false,relay=false}:{n:FlowNode;c:Colors;v:Camera;selected:boolean;entry:boolean;hover:boolean;
  state?:Execution;tones:Record<PhaseKey,string>;canAppend:boolean;delivered?:ReadonlyMap<string,OutputPort>;run:boolean;dim?:boolean;relay?:boolean}){
  useLocale();
  const {fontSize}=useFlowTheme();
  const phase=state?.phase, key=phaseKey(state,n.kind);
  const {x,y}=toScreen(n,v), z=v.zoom,w=nodeWidth*z,h=nodeHeight(n)*z;
  const live=run&&key!=="pending"&&key!=="done", idle=run&&key==="pending";
  // A node at work takes the color of what its session does: idle, waiting on the user, or failed.
  const session=run?activityTone(c,sessionActivity(state,n.kind)):undefined;
  // Only the target of a link being drawn takes the accent. A selected node keeps its own border inside the dashed frame.
  const color=hover?c.accent:live?session??tones[key]:c.border;
  const tone=session??(n.kind==="webhook"&&key==="waiting"?tones.running:tones[key]);
  const fill=idle?c.surface0:c.surface1, borderStyle=idle?"dashed" as const:"solid" as const;
  const wash=run&&!idle&&<View style={{position:absolute,left:0,right:0,top:0,bottom:0,backgroundColor:tone,opacity:live?.18:.07}}/>;
  const caption=nodeCaption(n,state), text=nodeText(n.kind,z,fontSize,!!caption||relay), marked=z>=.5;
  const line=hover?2:1, diamond=h/Math.SQRT2, gap=5;
  const showCaption=!!text?.withCaption;
  return <Faded dim={dim}>
    {selected&&<View testID={"flow-selected-"+n.id} style={{position:absolute,left:x-gap,top:y-gap,width:w+gap*2,height:h+gap*2,
      borderRadius:(n.kind==="agent"?8*z:2)+gap,...selectionFrame(c)}}/>}
    {n.kind==="agent"?<View style={{position:absolute,left:x,top:y,width:w,height:h,backgroundColor:fill,
      borderColor:color,borderWidth:line,borderStyle,borderRadius:8*z,overflow:"hidden"}}>
      {wash}</View>:
      <View style={{position:absolute,left:x+(w-diamond)/2,top:y+(h-diamond)/2,width:diamond,height:diamond,transform:[{scaleX:w/h}]}}>
        <View style={{width:diamond,height:diamond,backgroundColor:fill,borderColor:color,borderWidth:line,borderStyle,transform:[{rotate:"45deg"}],overflow:"hidden"}}>
          {wash}</View></View>}
    {entry&&text&&<Text numberOfLines={1} style={{position:absolute,left:x+9*z,top:y-text.captionLine-1,color:c.accent,fontSize:text.caption,
      lineHeight:text.captionLine,fontWeight:"500"}}>{tr("起点")}</Text>}
    {text&&<View testID={"flow-node-text-"+n.id} style={{position:absolute,left:x+(n.kind==="agent"?14:21)*z,top:y,
      width:w-(n.kind==="agent"?26:42)*z,height:h,justifyContent:"center",alignItems:n.kind==="agent"?"flex-start":"center"}}>
      {showCaption&&<Text numberOfLines={1} style={{color:run?c.foregroundMuted:tone,fontSize:text.caption,lineHeight:text.captionLine,fontWeight:"500",maxWidth:"100%"}}>
        {relay&&<Text testID={"flow-relay-"+n.id} style={{color:relayTone}}>{tr("接力")}{caption?" · ":""}</Text>}{caption}</Text>}
      <Text numberOfLines={text.lines} style={{color:idle?c.foregroundMuted:c.foreground,fontSize:text.name,lineHeight:text.nameLine,fontWeight:"500",
        textAlign:n.kind==="agent"?"left":"center",maxWidth:"100%"}}>{n.name}</Text>
    </View>}
    {(["in",...outputPorts(n)] as const).map(port=>{
      const p=toScreen(portAt(n,port),v),radius=Math.max(run?1.5:3,5*z);
      if(run&&port==="in")return marked?<View key={port} testID={"flow-port-"+n.id+"-in"} style={{position:absolute,left:p.x-7,top:p.y-7,width:14,height:14,
          borderRadius:9999,backgroundColor:c.surface0,alignItems:"center",justifyContent:"center"}}><StatusMark c={c} tone={nodeStatus(state,n.kind)}/></View>:
        <View key={port} testID={"flow-port-"+n.id+"-in"} style={{position:absolute,left:p.x-radius,top:p.y-radius,width:radius*2,height:radius*2,borderRadius:radius,
          backgroundColor:key==="pending"?c.surface0:tone,borderWidth:key==="pending"?1:0,borderColor:c.foregroundMuted}}/>;
      const tint=port==="in"?c.foregroundMuted:delivered?runOutletColor(c,delivered.get(n.id),port):outletColor(c,port);
      const labelOffset=canAppend&&port!=="in"&&freeOutputs(n).includes(port)?Math.max(12,8*z):8*z;
      return <Fragment key={port}><View testID={"flow-port-"+n.id+"-"+port} style={{position:absolute,left:p.x-radius,top:p.y-radius,width:radius*2,height:radius*2,
        borderWidth:Math.max(1,1.5*z),borderRadius:radius,backgroundColor:c.surface0,borderColor:tint}}/>
        {(port==="yes"||port==="no")&&z>.45&&<Text style={{position:absolute,left:p.x+labelOffset,top:p.y+(port==="yes"?-19:2)*z,color:tint,
          backgroundColor:c.surface0,fontSize:fontSize.sm*z,fontWeight:"500"}}>{tr(outletName[port])}</Text>}
      </Fragment>;
    })}
  </Faded>;
});
// Zoomed out past where a node's text fits, the node under the pointer shows its name and status in a small card below it,
// or above it near the bottom edge.
function NodePeek({n,c,v,size,state,relay}:{n:FlowNode;c:Colors;v:Camera;size:Size;state?:Execution;relay:boolean}) {
  useLocale();
  const {fontSize}=useFlowTheme();
  if(nodeText(n.kind,v.zoom,fontSize))return null;
  const {x,y}=toScreen(n,v), h=nodeHeight(n)*v.zoom, caption=nodeCaption(n,state);
  const width=Math.max(120,Math.min(240,size.width-16)), left=Math.max(8,Math.min(x,size.width-width-8));
  const below=y+h+64<=size.height;
  return <View testID="flow-node-peek" pointerEvents="none" style={{position:absolute,left,maxWidth:width,...(below?{top:y+h+6}:{bottom:size.height-y+6}),
    paddingHorizontal:8,paddingVertical:6,gap:2,borderRadius:6,borderWidth:1,borderColor:c.border,backgroundColor:c.surface1}}>
    {(!!caption||relay)&&<Text numberOfLines={1} style={{color:c.foregroundMuted,fontSize:fontSize.sm,lineHeight:16,fontWeight:"500"}}>
      {relay&&<Text style={{color:relayTone}}>{tr("接力")}{caption?" · ":""}</Text>}{caption}</Text>}
    <Text numberOfLines={3} style={{color:c.foreground,fontSize:fontSize.base,lineHeight:19,fontWeight:"500"}}>{n.name}</Text>
  </View>;
}
// Lines thicken with the drawing, so they keep their weight against the nodes when zoomed in and stay fine when zoomed out.
export const wireWeight=(zoom:number)=>Math.max(1.2,Math.min(2.8,1.7*zoom));
const wireKey=(e:Link)=>JSON.stringify([e.source,e.port,e.target]);
export function FlowSurface({c,size,camera,nodes,routes,selection,entry,preview,target,states,delivered,canAppend=false,focus,peek}:{c:Colors;size:Size;camera:Camera;nodes:FlowNode[];
  routes:RoutedLink[];selection:Selection;entry:readonly string[];preview:{points:Point[];tone:string}|null;target:string|null;states?:Run["states"];delivered?:ReadonlyMap<string,OutputPort>;canAppend?:boolean;
  focus?:string;
  /** The node under the pointer, which shows its text beside it when the drawing is too small to hold it. */
  peek?:string|null}) {
  const tones=useMemo(()=>phaseTones(c),[c]);
  const relays=useMemo(()=>relayingNodes(nodes),[nodes]);
  const marks=useMemo(()=>({keys:new Map(routes.map(e=>[e,wireKey(e)])),arrows:placeArrows(routes),hops:routeHops(routes),joins:routeJunctions(routes)}),[routes]);
  const selected=new Set(selectedIds(selection));
  const activeKeys=new Set(selection&&"links" in selection?selection.links.map(wireKey)
    :selection&&"source" in selection?[wireKey(selection)]:[]);
  const isActive=(e:RoutedLink)=>activeKeys.has(marks.keys.get(e)!);
  const isDim=(e:RoutedLink)=>!!focus&&e.source!==focus&&e.target!==focus;
  const toneOf=(e:RoutedLink)=>isActive(e)?c.accent:delivered?runOutletColor(c,delivered.get(e.source),e.port):e.port==="next"?c.foregroundMuted:outletColor(c,e.port);
  // Lines share tracks, so the faded ones go first and the selected one last, where nothing covers it.
  const rank=(e:RoutedLink)=>isActive(e)?2:isDim(e)?0:1;
  const order=routes.map((_,i)=>i).sort((a,b)=>rank(routes[a])-rank(routes[b])||a-b);
  const dot=Math.max(2.2,wireWeight(camera.zoom)*1.4);
  return <View pointerEvents="none" style={{position:absolute,left:0,right:0,top:0,bottom:0,overflow:"hidden"}}>
    <Grid c={c} size={size} camera={camera}/>
    {[false,true].map(jumps=>order.map(i=>{
      const e=routes[i];
      if(jumps&&!marks.hops[i].some(x=>x.length))return null;
      const active=isActive(e);
      return <Wire key={(jumps?"jumps:":"")+marks.keys.get(e)} route={e.points} camera={camera} arrow={marks.arrows[i]} hops={marks.hops[i]}
        tone={toneOf(e)} weight={wireWeight(camera.zoom)+(active?1.3:0)} dim={isDim(e)} jumps={jumps}/>;}))}
    {/* A dot where lines join, so a join never reads as a crossing; crossings jump instead. */}
    {marks.joins.map(j=>{
      const p=toScreen(j,camera), lines=j.routes.map(i=>routes[i]), top=lines.find(isActive)??lines.find(e=>!isDim(e))??lines[0];
      return <Faded key={"join:"+j.x+","+j.y} dim={lines.every(isDim)}><View testID="flow-wire-join" style={{position:absolute,left:p.x-dot,top:p.y-dot,width:dot*2,height:dot*2,
        borderRadius:dot,backgroundColor:toneOf(top)}}/></Faded>;
    })}
    {preview&&<Wire route={preview.points} camera={camera} tone={preview.tone} weight={wireWeight(camera.zoom)+.8} preview/>}
    {nodes.map(n=>{const p=toScreen(n,camera);
      if(p.x+nodeWidth*camera.zoom < -20||p.y+nodeHeight(n)*camera.zoom < -20||p.x>size.width+20||p.y>size.height+20)return null;
      return <Tile key={n.id} n={n} c={c} v={camera} selected={selected.has(n.id)}
        entry={entry.includes(n.id)} hover={target===n.id} state={states?.[n.id]} tones={tones} canAppend={canAppend} delivered={delivered} run={!!states} dim={!!focus&&n.id!==focus} relay={relays.has(n.id)}/>;})}
    {(()=>{const n=peek?nodes.find(node=>node.id===peek):undefined;
      return n&&<NodePeek n={n} c={c} v={camera} size={size} state={states?.[n.id]} relay={relays.has(n.id)}/>;})()}
  </View>;
}
