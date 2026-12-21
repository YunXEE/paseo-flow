import { Text, useFlowTheme } from "./flow-theme";
import { Icon } from "./flow-icon";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Platform, Pressable, View, type GestureResponderEvent } from "react-native";
import { drawingEntries, type Drawing, type FlowNode, type OutputPort, type Run } from "../shared/flow";
import { Button, MenuItem, Segmented, controlHeight, tokens, type Colors, type Interaction } from "./flow-ui";
import { Popover } from "./popover";
import { InfoHint } from "./info-hint";
import { contains, distance, fitCamera, linkSelectionAt, middle, movePositions, nodeHeight, nodeSelection, nodesInBox, nodeWidth, outletAt, place, portAt,
  reverseLinkAt, route, routedLinks, routeSignature, sameLink, selectedIds, selectionBox, setLink, toWorld, zoomAt, type Camera, type Link, type Outlet, type Point, type Selection, type Size, type Tool } from "./flow-geometry";
import { FlowSurface, kindName, outletColor, selectionFrame } from "./flow-surface";
import { canvasDesktopInput, canvasPaletteDrag, type CanvasInput } from "./web";
import { tr } from "./i18n";
import { fitHandoff, noteRunCamera, runCameraHandoff, subscribeRunCamera } from "./flow-run-jump";

type Kind = FlowNode["kind"];
const portHitRadius = 10;
type Wire = Outlet | {target:string};
type Gesture =
  | {kind:"pan";id:number;start:Point;camera:Camera}
  | {kind:"pinch";start:Point;span:number;camera:Camera}
  | {kind:"move";id:number;node:FlowNode;nodes:FlowNode[];start:Point;framePending?:boolean}
  | {kind:"box";id:number;start:Point}
  | {kind:"wire";id:number;start:Point;wire:Wire}
  | {kind:"place";id:number;shape:Kind;start:Point};
interface Props {
  drawing:Drawing; c:Colors; selection:Selection; select:(s:Selection)=>void;
  add:(kind:Kind,position:Point)=>void; move:(positions:ReadonlyMap<string,Point>)=>void; connect:(e:Link)=>void;
  removableLinks:readonly Link[]; disconnect:(e:Link)=>void;
  remove:()=>void; undo:()=>void; redo:()=>void; canUndo:boolean; canRedo:boolean;
  copy:()=>void; paste:(position:Point)=>void; canPaste:boolean;
  readOnly?:boolean; states?:Run["states"]; delivered?:ReadonlyMap<string,OutputPort>;
  // Shown at the end of the zoom bar. The note is available even on narrow canvases.
  trailing?:ReactNode;
  note?:string;
  // A run's graph tabs share their view under this key, so a jump to another workspace's tab keeps the zoom and position.
  viewKey?:string;
  // A click on one node that neither dragged it nor started a link.
  open?:(id:string)=>void;
}
// The two judge nodes share one toolbar pill. Its menu picks which one the pill places.
const judges={human:"由你选「是」或「否」",webhook:"等外部事件，比如 PR 合并"} as const;
type Judge=keyof typeof judges;
// A node shape to drag onto the canvas, or to press and then place with a tap. It reads as a pill like the other toolbar controls.
function ShapeTool({kind,active,c,onPress,title=tr(kindName[kind]),menu=false}:{kind:Kind;active:boolean;c:Colors;onPress:()=>void;title?:string;menu?:boolean}) {
  const ref=useRef<View>(null);
  useEffect(()=>canvasPaletteDrag(Platform.OS,ref.current,kind),[kind]);
  const {touch}=useFlowTheme();
  const tone=c.foregroundMuted;
  const t=tokens(c), height=controlHeight("sm",touch);
  return <Pressable ref={ref} accessibilityRole="button" accessibilityLabel={menu?tr("选择判断节点 · {title}",{title}):tr("放置{title}",{title})} accessibilityState={{selected:active,expanded:menu?active:undefined}}
    onPress={onPress} style={state=>({flexDirection:"row",alignItems:"center",justifyContent:"center",gap:8,paddingHorizontal:12,minHeight:height,overflow:"hidden",
      borderWidth:1,borderColor:active?c.accent:t.outline,borderRadius:height/2,
      backgroundColor:(state as Interaction).hovered&&!active?t.highlight:"transparent"})}>
    {active&&<View style={{position:"absolute",left:0,right:0,top:0,bottom:0,backgroundColor:c.accent,opacity:.22}}/>}
    <View style={{width:kind==="agent"?14:10,height:10,borderColor:tone,borderWidth:touch?1.75:1.5,borderRadius:kind==="agent"?2:0,
      transform:[{rotate:kind==="agent"?"0deg":"45deg"}]}}/><Text style={{fontSize:12,fontWeight:"500",color:c.foreground}}>{title}</Text>
    {menu&&<View style={{transform:[{translateY:1}]}}><Icon name="ChevronDown" size={14} color={c.foregroundMuted}/></View>}
  </Pressable>;
}
export function FlowCanvas(props:Props) {
  const {touch}=useFlowTheme();
  const {drawing:g,c,selection,select}=props;
  const stage=useRef<View>(null),sizeRef=useRef<Size>({width:0,height:0});
  const [size,setSize]=useState(sizeRef.current);
  const cameraRef=useRef<Camera>({x:0,y:0,zoom:1});
  const [camera,drawCamera]=useState(cameraRef.current);
  const {viewKey}=props, handed=useRef(0);
  function view(v:Camera){cameraRef.current=v;drawCamera(v);if(viewKey)noteRunCamera(viewKey,v,sizeRef.current);}
  // The view a jump hands over. A tab already open in the destination takes it as well as one that opens there.
  function adopt(){
    const h=viewKey?runCameraHandoff(viewKey):undefined;
    if(!h||h.seq===handed.current||!sizeRef.current.width)return false;
    handed.current=h.seq;view(fitHandoff(h,sizeRef.current));return true;
  }
  useEffect(()=>viewKey?subscribeRunCamera(()=>{adopt();}):undefined,[viewKey]);
  const [tool,setTool]=useState<Tool>("select"),[snap,snapping]=useState(true);
  const [judge,setJudge]=useState<Judge>("human"),[judging,openJudges]=useState(false);
  const judgeAnchor=useRef<View>(null);
  const points=useRef(new Map<number,Point>()),gesture=useRef<Gesture|null>(null);
  const [ghost,setGhost]=useState<ReadonlyMap<string,Point>|null>(null);
  const [marquee,setMarquee]=useState<{start:Point;end:Point}|null>(null);
  const [wire,setWire]=useState<Wire|null>(null),wireRef=useRef<Wire|null>(null);
  const [cursor,setCursor]=useState<Point|null>(null);
  // The node under a resting pointer, which shows its text in a card when the drawing is too small for it.
  const [peek,setPeek]=useState<string|null>(null),peekRef=useRef<string|null>(null);
  function hover(id:string|null){if(peekRef.current!==id){peekRef.current=id;setPeek(id);}}
  const graphId=useRef<string|null>(null);
  const nodes=useMemo(()=>ghost?g.nodes.map(n=>ghost.has(n.id)?{...n,...ghost.get(n.id)!}:n):g.nodes,[g.nodes,ghost]);
  const lookup=useMemo(()=>new Map(nodes.map(n=>[n.id,n])),[nodes]);
  const forward=wire&&"source" in wire?wire:null;
  const origin=forward&&lookup.get(forward.source);
  const candidate=forward&&cursor?nodeAt(cursor):undefined;
  // Snapping a new link can move other wires onto the same track. Preview that entire layout.
  const pending=origin&&forward&&candidate?{...forward,target:candidate.id}:null;
  const routeNodes=pending?setLink(g,pending).nodes:nodes;
  // Typing a name or a task description leaves the routes as they are.
  const routeKey=routeSignature(routeNodes);
  const edges=useMemo(()=>routedLinks(routeNodes),[routeKey]);
  function wiring(w:Wire|null){wireRef.current=w;setWire(w);if(!w)setCursor(null);}
  function reset(){gesture.current=null;points.current.clear();setGhost(null);setMarquee(null);wiring(null);hover(null);}
  function choose(t:Tool){reset();setTool(t);}
  function frame(){view(fitCamera(g.nodes,sizeRef.current,50,ghost?undefined:edges));}
  function resize(s:Size){
    const old=sizeRef.current;
    if(!s.width||!s.height||(s.width===old.width&&s.height===old.height))return;
    sizeRef.current=s;setSize(s);
    if(graphId.current!==g.id){graphId.current=g.id;if(!adopt())view(fitCamera(g.nodes,s,50,ghost?undefined:edges));}
    else if(!adopt())view({...cameraRef.current,x:cameraRef.current.x+(s.width-old.width)/2,y:cameraRef.current.y+(s.height-old.height)/2});
  }
  function nodeAt(p:Point){return nodes.slice().reverse().find(n=>contains(n,p)||distance(portAt(n,"in"),p)<=portHitRadius/cameraRef.current.zoom);}
  function drop(kind:Kind,p:Point){
    if(props.readOnly)return;
    const world=toWorld(p,cameraRef.current);
    reset();setTool("select");props.add(kind,place({x:world.x-nodeWidth/2,y:world.y-nodeHeight({kind})/2},snap,kind,g.nodes));
  }
  function begin(id:number,p:Point,pan:boolean,box=false){
    points.current.set(id,p);hover(null);
    if(points.current.size>1){
      const [a,b]=points.current.values();
      gesture.current={kind:"pinch",start:middle(a,b),span:Math.max(1,distance(a,b)),camera:cameraRef.current};
      setGhost(null);setMarquee(null);wiring(null);return;
    }
    const world=toWorld(p,cameraRef.current);
    if(pan||tool==="pan"){gesture.current={kind:"pan",id,start:p,camera:cameraRef.current};return;}
    if(!props.readOnly&&tool!=="select"&&tool!=="box"){gesture.current={kind:"place",id,shape:tool,start:p};return;}
    const sticky=!props.readOnly&&wireRef.current;
    if(sticky&&"source" in sticky){
      const hit=nodeAt(world);
      if(hit)props.connect({...sticky,target:hit.id});
      wiring(null);return;
    }
    const radius=portHitRadius/cameraRef.current.zoom;
    const selectingBox=!props.readOnly&&(box||tool==="box");
    const output=!props.readOnly&&!selectingBox&&outletAt(nodes,world,radius);
    if(output){
      select({node:output.source});gesture.current={kind:"wire",id,start:p,wire:output};
      wiring(output);setCursor(null);return;
    }
    if(!props.readOnly&&!selectingBox){
      const target=nodes.slice().reverse().find(n=>distance(portAt(n,"in"),world)<=radius
        && props.removableLinks.some(edge=>edge.target===n.id));
      if(target){
        const reverse={target:target.id};
        select({node:target.id});gesture.current={kind:"wire",id,start:p,wire:reverse};
        wiring(reverse);setCursor(world);return;
      }
    }
    const n=nodeAt(world);
    if(n){
      const ids=selectedIds(selection);
      const group=ids.includes(n.id)?g.nodes.filter(node=>ids.includes(node.id)):[n];
      if(group.length===1)select({node:n.id});
      // A read-only graph moves nothing, but a click on a node still opens it.
      gesture.current={kind:"move",id,node:n,nodes:group,start:p};
      return;
    }
    if(selectingBox){gesture.current={kind:"box",id,start:p};return;}
    const edge=linkSelectionAt(edges,world,6/cameraRef.current.zoom);
    select(edge);
    if(!edge)gesture.current={kind:"pan",id,start:p,camera:cameraRef.current};
  }
  function nodePositions(action:Extract<Gesture,{kind:"move"}>,p:Point) {
    const moving=new Set(action.nodes.map(n=>n.id));
    const position=place({x:action.node.x+(p.x-action.start.x)/cameraRef.current.zoom,
      y:action.node.y+(p.y-action.start.y)/cameraRef.current.zoom},snap,action.node.kind,g.nodes.filter(n=>!moving.has(n.id)));
    return movePositions(action.nodes,{x:position.x-action.node.x,y:position.y-action.node.y});
  }
  function boxSelection(a:Point,b:Point){
    return nodeSelection(nodesInBox(g.nodes,toWorld(a,cameraRef.current),toWorld(b,cameraRef.current)));
  }
  function motion(id:number,p:Point){
    if(points.current.has(id))points.current.set(id,p);
    const active=gesture.current;
    if(!active){
      if(wireRef.current)setCursor(toWorld(p,cameraRef.current));
      else if(!points.current.size)hover(nodeAt(toWorld(p,cameraRef.current))?.id??null);
      return;
    }
    if(active.kind==="pinch"){
      if(points.current.size>=2){const [a,b]=points.current.values();
        view(zoomAt(active.camera,active.start,active.camera.zoom*distance(a,b)/active.span,middle(a,b)));}
      return;
    }
    if(active.id!==id)return;
    if(active.kind==="pan")view({...active.camera,x:active.camera.x+p.x-active.start.x,y:active.camera.y+p.y-active.start.y});
    if(active.kind==="wire")setCursor(toWorld(p,cameraRef.current));
    if(active.kind==="move"&&!active.framePending&&!props.readOnly){
      // Coalesce pointer events instead of changing routers during a drag. Release always uses the final pointer.
      const paint=()=>{
        active.framePending=false;
        const latest=points.current.get(id);
        if(gesture.current===active&&latest)setGhost(distance(latest,active.start)>=3?nodePositions(active,latest):null);
      };
      if(typeof requestAnimationFrame==="function"){active.framePending=true;requestAnimationFrame(paint);}
      else paint();
    }
    if(active.kind==="box")setMarquee(distance(p,active.start)>=3?{start:active.start,end:p}:null);
  }
  function end(id:number,p:Point){
    points.current.delete(id);
    const active=gesture.current;
    if(!active)return;
    if(active.kind==="pinch"){if(points.current.size<2)gesture.current=null;return;}
    if(active.id!==id)return;
    gesture.current=null;
    if(active.kind==="move"){
      const moved=distance(p,active.start)>=3;
      if(moved&&!props.readOnly)props.move(nodePositions(active,p));
      else if(!moved&&active.nodes.length===1)props.open?.(active.node.id);
      setGhost(null);
    }else if(active.kind==="box"){
      select(distance(p,active.start)>=3?boxSelection(active.start,p):null);
      setMarquee(null);
    }else if(active.kind==="wire"){
      const drag=distance(p,active.start)>4;
      const world=toWorld(p,cameraRef.current);
      if("target" in active.wire){
        const edge=drag&&!props.readOnly&&reverseLinkAt(props.removableLinks,nodes,active.wire.target,world,portHitRadius/cameraRef.current.zoom);
        if(edge)props.disconnect(edge);
        wiring(null);
      }else if(drag){
        const hit=nodeAt(world);
        if(hit)props.connect({...active.wire,target:hit.id});
        wiring(null);
      }
    }else if(active.kind==="place")drop(active.shape,p);
    else if(active.kind==="pan")view({...active.camera,x:active.camera.x+p.x-active.start.x,y:active.camera.y+p.y-active.start.y});
  }
  function zoom(factor:number,p={x:size.width/2,y:size.height/2}) { const v=cameraRef.current;view(zoomAt(v,p,v.zoom*factor)); }
  const canCopy=selectedIds(selection).length>0;
  function paste(){
    if(!props.canPaste||props.readOnly)return;
    reset();
    props.paste(toWorld({x:size.width/2,y:size.height/2},cameraRef.current));
  }
  const input=useRef<CanvasInput>(null!);
  input.current={down:begin,move:motion,up:end,cancel:reset,leave:()=>hover(null),drop,wheel:(p,delta)=>zoom(Math.exp(-Math.max(-800,Math.min(800,delta))*.0017),p),
    key(k,cmd,shift){
      if(!props.readOnly && cmd && (k==="z"||k==="y")){reset();if(k==="y"||shift)props.redo();else props.undo();return true;}
      if(!props.readOnly && cmd && k==="c" && canCopy){props.copy();return true;}
      if(!props.readOnly && cmd && k==="v" && props.canPaste){paste();return true;}
      if(cmd)return false;
      switch(k){
        case "escape":choose("select");select(null);break;
        case "delete":case "backspace":if(props.readOnly)return false;props.remove();break;
        case "v":choose("select");break;case "h":choose("pan");break;case "a":if(props.readOnly)return false;choose("agent");break;
        case "f":frame();break;case "+":case "=":zoom(1.25);break;case "-":zoom(.8);break;
        default:return false;
      }return true;
    }};
  useEffect(()=>canvasDesktopInput(Platform.OS,stage.current,()=>input.current),[]);
  const dispatchTouches=(e:GestureResponderEvent,phase:"down"|"move"|"up")=>{
    for(const t of e.nativeEvent.changedTouches){
      const p={x:t.locationX,y:t.locationY},id=Number(t.identifier);
      if(phase==="down")begin(id,p,false);else if(phase==="move")motion(id,p);else end(id,p);
    }
  };
  const native=Platform.OS==="web"?{}:{onStartShouldSetResponder:()=>true,
    onTouchStart:(e:GestureResponderEvent)=>dispatchTouches(e,"down"),onTouchMove:(e:GestureResponderEvent)=>dispatchTouches(e,"move"),
    onTouchEnd:(e:GestureResponderEvent)=>dispatchTouches(e,"up"),onTouchCancel:reset,onResponderTerminate:reset};
  const reverse=wire&&"target" in wire?lookup.get(wire.target):undefined;
  let preview=origin&&forward&&cursor&&!pending?{tone:outletColor(c,forward.port),points:route(origin,forward.port,cursor)}:null;
  if(reverse&&cursor){
    const edge=reverseLinkAt(props.removableLinks,nodes,reverse.id,cursor,portHitRadius/cameraRef.current.zoom);
    const path=edge&&edges.find(other=>sameLink(edge,other));
    const from=portAt(reverse,"in");
    preview={tone:c.statusDanger,points:path?path.points:[from,{x:cursor.x,y:from.y},cursor]};
  }
  // How the pointer acts, the shapes to add and the edit commands. A narrow canvas gives the shapes their own even row.
  const narrow=size.width<620;
  const pointer=tool==="select"||tool==="box"||tool==="pan"?tool:null;
  const tools=<Segmented<"select"|"box"|"pan"> c={c} size="sm" value={pointer} onChange={choose} items={[{key:"select",title:tr("选择"),icon:"MousePointer2"},
    ...(props.readOnly?[]:[{key:"box" as const,title:tr("框选"),icon:"SquareDashedMousePointer"}]),{key:"pan",title:tr("平移"),icon:"Hand"}]}/>;
  const commands=!props.readOnly&&<View style={{flexDirection:"row",alignItems:"center",gap:2,marginLeft:"auto"}}>
    <Button c={c} size="sm" tone="ghost" iconOnly icon="Undo2" title={tr("撤销")} disabled={!props.canUndo} onPress={()=>{reset();props.undo();}}/>
    <Button c={c} size="sm" tone="ghost" iconOnly icon="Redo2" title={tr("重做")} disabled={!props.canRedo} onPress={()=>{reset();props.redo();}}/>
    <Button c={c} size="sm" tone="ghost" iconOnly icon="Copy" title={tr("复制")} disabled={!canCopy} onPress={props.copy}/>
    <Button c={c} size="sm" tone="ghost" iconOnly icon="ClipboardPaste" title={tr("粘贴")} disabled={!props.canPaste} onPress={paste}/>
  </View>;
  const shapes=!props.readOnly&&<View style={{flexDirection:"row",alignItems:"center",gap:6,zIndex:2}}>
    {/* On a narrow canvas each pill sits in a slot that takes an even share; the pill only stretches across its slot,
        since growing inside that column would take its height. */}
    <View style={narrow?{flexGrow:1,flexBasis:0}:undefined}>
      <ShapeTool kind="agent" title={tr("运行节点")} c={c} active={tool==="agent"} onPress={()=>{openJudges(false);choose(tool==="agent"?"select":"agent");}}/>
    </View>
    <View ref={judgeAnchor} collapsable={false} style={narrow?{flexGrow:1,flexBasis:0}:undefined}>
      <ShapeTool kind={judge} menu c={c} active={judging||tool===judge} onPress={()=>openJudges(!judging)}/>
    </View>
    <Popover c={c} open={judging} onClose={()=>openJudges(false)} anchor={judgeAnchor} width={240} label={tr("判断节点")} testID="flow-judge-menu">
      {(Object.keys(judges) as Judge[]).map(k=><MenuItem key={k} c={c} leading="Diamond" title={tr(kindName[k])} detail={tr(judges[k])} selected={k===judge}
        onPress={()=>{setJudge(k);openJudges(false);choose(k);}}/>)}
    </Popover></View>;
  const hint=reverse?tr("拖回来源出口以断开连线"):forward?tr("松开或点目标节点"):tool==="pan"?tr("拖动画布"):tool==="box"?tr("在空白处拖动框选"):tool!=="select"?tr("点画布放置{v}",{v:tr(kindName[tool])}):"";
  // The zoom bar keeps its end (the note and the editor's buttons) on the same row. When that end is there and the canvas is
  // narrow, the view buttons show as icons to make room; only a phone-wide canvas still lets the end wrap below.
  const tight=size.width<440||!!props.trailing&&narrow;
  const wraps=size.width<440;
  return <View style={{flex:1,minWidth:0,minHeight:215,borderColor:c.border,borderWidth:1,borderRadius:8,overflow:"hidden"}}>
    <View style={{backgroundColor:c.surface1,paddingHorizontal:8,paddingVertical:6,gap:6,borderBottomWidth:1,borderColor:c.border,zIndex:2}}>
      {narrow?<><View style={{flexDirection:"row",alignItems:"center",gap:8}}>{tools}{commands}</View>{shapes}</>:
        <View style={{flexDirection:"row",alignItems:"center",gap:8}}>{tools}{shapes}{commands}</View>}
    </View>
    <View ref={stage} testID="flow-drawing-surface" accessibilityLabel={tr("Flow 绘图画布")} {...native}
      onLayout={e=>resize(e.nativeEvent.layout)} style={{flex:1,minHeight:140,overflow:"hidden",backgroundColor:c.surface0}}>
      <FlowSurface c={c} size={size} camera={camera} nodes={nodes} routes={edges} selection={marquee?boxSelection(marquee.start,marquee.end):pending??selection}
        entry={drawingEntries(g)} preview={preview} target={candidate?.id??null} states={props.states} delivered={props.delivered}
        peek={peek}/>
      {marquee&&<View pointerEvents="none" testID="flow-selection-box"
        style={{position:"absolute",...selectionFrame(c),...selectionBox(marquee.start,marquee.end)}}/>}
      {!!hint&&<View pointerEvents="none" style={{position:"absolute",left:8,right:8,bottom:8,alignItems:"center"}}>
        <View style={{maxWidth:"100%",paddingHorizontal:12,paddingVertical:4,borderRadius:9999,borderWidth:1,borderColor:c.border,backgroundColor:c.surface1}}>
          <Text numberOfLines={2} style={{fontSize:12,lineHeight:17,color:c.foreground,textAlign:"center"}}>{hint}</Text></View>
      </View>}
      {!g.nodes.length&&tool==="select"&&<View pointerEvents="none" style={{position:"absolute",left:8,right:8,top:"46%",alignItems:"center"}}>
        <Text style={{color:c.foregroundMuted,backgroundColor:c.surface0,fontSize:14,padding:6}}>{tr("把节点拖到这里，或选择形状后点画布放置")}</Text></View>}
    </View>
    <View style={{flexDirection:"row",flexWrap:wraps?"wrap":"nowrap",alignItems:"center",gap:4,paddingHorizontal:8,paddingVertical:4,borderTopWidth:1,borderColor:c.border,backgroundColor:c.surface1}}>
      <Button c={c} size="sm" tone="ghost" iconOnly icon="Minus" title={tr("缩小")} onPress={()=>zoom(.8)}/>
      <Text style={{color:c.foreground,minWidth:40,textAlign:"center",fontSize:12}}>{camera.zoom<.01?"<1":Math.round(camera.zoom*100)}%</Text>
      <Button c={c} size="sm" tone="ghost" iconOnly icon="Plus" title={tr("放大")} onPress={()=>zoom(1.25)}/>
      <Button c={c} size="sm" tone="ghost" icon="Scan" title={tr("适合画面")} iconOnly={tight} onPress={frame}/>
      {!props.readOnly&&<Button c={c} size="sm" tone="ghost" icon="Grid3x3" title={tr("网格吸附")} iconOnly={tight} active={snap} onPress={()=>snapping(!snap)}/>}
      {!!props.trailing&&<View style={{flexGrow:1,flexShrink:1,minWidth:0,flexDirection:"row",alignItems:"center",gap:8,
        flexWrap:"wrap",justifyContent:"flex-end"}}>
        {!!props.note&&<InfoHint c={c} text={props.note} end clearance={wraps?controlHeight("sm",touch)+4:0}/>}
        {props.trailing}</View>}
    </View>
  </View>;
}
