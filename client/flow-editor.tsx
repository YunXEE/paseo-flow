import { useRef, useState, type ReactNode } from "react";
import { ScrollView, Text, View } from "react-native";
import type { Drawing, FlowNode, Rule, WorkNode } from "../shared/flow";
import { units } from "../shared/flow";
import { FlowCanvas } from "./flow-canvas";
import { links, removeNode, sameLink, setLink, type Link, type Point, type Selection } from "./flow-geometry";
import { kindName, outletName } from "./flow-surface";
import { Button, Field, Label, Row, key, type Colors, type WorkspaceChoice } from "./flow-ui";

export function blank(project:string):Drawing {
  return {id:key(),project,name:"新 Flow",revision:0,entry:null,nodes:[]};
}
const modeNames={decrease:"降低百分比",increase:"提高百分比",atMost:"最多",atLeast:"至少"} as const;
interface Props { c:Colors; drawing:Drawing; update:(g:Drawing)=>void; workspaces:WorkspaceChoice[]; workspaceId:string; actions?:ReactNode }
export function FlowEditor({c,drawing:g,update,workspaces,workspaceId,actions}:Props) {
  const [selection,select]=useState<Selection>(null);
  const [width,setWidth]=useState(0),[details,showDetails]=useState(false),[pickWs,chooseWs]=useState(false);
  const wide=width>=800;
  const past=useRef<Drawing[]>([]),future=useRef<Drawing[]>([]);
  const allLinks=links(g.nodes);
  const n=selection&&"node" in selection?g.nodes.find(x=>x.id===selection.node):undefined;
  const edge=selection&&"source" in selection?allLinks.find(e=>sameLink(e,selection)):undefined;
  const selected:Selection=n?{node:n.id}:edge??null;
  const publish=(d:Drawing)=>update({...d,revision:g.revision});
  function change(d:Drawing){
    if(d===g)return;
    past.current=[...past.current.slice(-79),g];future.current=[];publish(d);
  }
  function undo(){const previous=past.current.pop();if(previous){future.current.push(g);publish(previous);}}
  function redo(){const next=future.current.pop();if(next){past.current.push(g);publish(next);}}
  function modify(id:string,fn:(v:FlowNode)=>FlowNode){change({...g,nodes:g.nodes.map(v=>v.id===id?fn(v):v)});}
  function edit(v:Partial<FlowNode>){if(n)modify(n.id,old=>({...old,...v} as FlowNode));}
  function pick(s:Selection){select(s);chooseWs(false);}
  function add(kind:FlowNode["kind"],position:Point) {
    const base={id:key(),name:kind==="agent"?"新 Agent":kind==="human"?"我认为 OK？":"指标达标？",...position};
    let node:FlowNode;
    if(kind==="agent")node={...base,kind,workspaceId,provider:"codex",prompt:"",skill:"",join:"any",next:[]};
    else if(kind==="human")node={...base,kind,yes:null,no:null};
    else node={...base,kind,yes:null,no:null,rule:{mode:"atMost",threshold:0,unit:"ms",file:""}};
    change({...g,entry:g.entry??node.id,nodes:[...g.nodes,node]});pick({node:node.id});
  }
  function connect(e:Link){change(setLink(g,e));pick(e);}
  function remove(){
    if(n)change(removeNode(g,n.id));else if(edge)change(setLink(g,edge,true));else return;
    pick(null);
  }
  const nameOf=(id:string)=>g.nodes.find(v=>v.id===id)?.name??id;
  const inspector=<ScrollView keyboardShouldPersistTaps="handled" style={{flex:1}} contentContainerStyle={{padding:12,gap:11}}>
    {n?<><Label c={c}>{kindName[n.kind]} · 属性</Label>
      <Field c={c} title="节点名称" value={n.name} onChange={name=>edit({name})}/>
      <Row><Button c={c} title={g.entry===n.id?"当前起点":"设为起点"} active={g.entry===n.id} onPress={()=>{if(g.entry!==n.id)change({...g,entry:n.id});}}/></Row>
      {n.kind==="agent"?<>
        <Button c={c} title={"Workspace · "+(workspaces.find(w=>w.id===n.workspaceId)?.name||"选择")} onPress={()=>chooseWs(!pickWs)}/>
        {pickWs&&<Row>{workspaces.map(w=><Button key={w.id} c={c} title={w.name} active={w.id===n.workspaceId} onPress={()=>{edit({workspaceId:w.id});chooseWs(false);}}/>)}</Row>}
        <Field c={c} title="Provider" value={n.provider} onChange={provider=>edit({provider})}/>
        <Field c={c} title="节点任务与交付物" multi value={n.prompt} onChange={prompt=>edit({prompt})}/>
        <Field c={c} title="节点 Skill（可选）" value={n.skill} hint="仓库中的名称或路径" onChange={skill=>edit({skill})}/>
        <Label c={c} muted>多个前驱到达时</Label>
        <Row>{(["any","all"] as WorkNode["join"][]).map(v=><Button key={v} c={c} title={v==="any"?"分别启动":"等待汇合"} active={n.join===v} onPress={()=>edit({join:v})}/>)}</Row>
      </>:n.kind==="metric"?<MetricFields key={n.id} c={c} rule={n.rule} update={rule=>edit({rule})}/>:null}
      <Label c={c} muted>出线</Label>
      {allLinks.filter(e=>e.source===n.id).map(e=><Button key={e.port+":"+e.target} c={c} title={outletName[e.port]+" → "+nameOf(e.target)} onPress={()=>pick(e)}/>)}
      {!allLinks.some(e=>e.source===n.id)&&<Label c={c} muted>从节点的出口拖到目标节点。</Label>}
      <Button c={c} title="删除节点" onPress={remove}/>
    </>:edge?<><Label c={c}>连线属性</Label><Label c={c}>{nameOf(edge.source)} → {nameOf(edge.target)}</Label>
      <Label c={c} muted>{"出口 · "+outletName[edge.port]}</Label><Button c={c} title="删除连线" onPress={remove}/></>:
      <><Label c={c}>Flow 属性</Label><Field c={c} title="Flow 名称" value={g.name} onChange={name=>change({...g,name})}/>
        <Label c={c} muted>{"起点 · "+(g.entry?nameOf(g.entry):"待添加")}</Label>
        <Label c={c} muted>{g.nodes.length+" 个节点 · "+allLinks.length+" 条连线"}</Label>
        <Label c={c} muted>拖动节点改变位置。拖动空白处平移，滚轮或双指缩放。从圆点拉出连线，选中节点或线可编辑属性。</Label></>}
  </ScrollView>;
  return <View onLayout={e=>setWidth(e.nativeEvent.layout.width)} style={{flex:1,minHeight:285,minWidth:0,gap:7}}>
    <Row><Text numberOfLines={1} style={{color:c.foreground,fontSize:16,fontWeight:"600",marginRight:4}}>{g.name||"未命名 Flow"}</Text>
      {actions}{!wide&&<Button c={c} title={details?"收起属性":"属性"} active={details} onPress={()=>showDetails(!details)}/>}</Row>
    <View style={{flex:1,minWidth:0,minHeight:0,flexDirection:wide?"row":"column",gap:8}}>
      <FlowCanvas drawing={g} c={c} selection={selected} select={pick} add={add} connect={connect} remove={remove}
        move={(id,p)=>modify(id,v=>({...v,...p}))} undo={undo} redo={redo} canUndo={!!past.current.length} canRedo={!!future.current.length}/>
      {(wide||details)&&<View style={{width:wide?242:"100%",height:wide?undefined:"36%",minHeight:wide?0:72,
        borderWidth:1,borderColor:c.border,borderRadius:8,backgroundColor:c.surface1}}>{inspector}</View>}
    </View>
  </View>;
}
function MetricFields({c,rule,update}:{c:Colors;rule:Rule;update:(r:Rule)=>void}){
  const [draft,setDraft]=useState(String(rule.threshold));
  const percent=rule.mode==="increase"||rule.mode==="decrease";
  return <View style={{gap:8}}><Row>{(Object.keys(modeNames) as Rule["mode"][]).map(mode=><Button key={mode} c={c} title={modeNames[mode]} active={rule.mode===mode} onPress={()=>update({...rule,mode})}/>)}</Row>
    <Field c={c} title={percent?"阈值（%）":"阈值"} value={draft} onChange={v=>{setDraft(v);update({...rule,threshold:v.trim()&&Number.isFinite(Number(v))?Number(v):NaN});}}/>
    {!Number.isFinite(rule.threshold)&&<Text style={{color:c.statusDanger}}>请输入数值阈值</Text>}
    {!percent&&<Row>{units.map(unit=><Button key={unit} c={c} title={unit} active={unit===rule.unit} onPress={()=>update({...rule,unit})}/>)}</Row>}
    <Field c={c} title="指标 JSON · 相对启动 Workspace 路径" value={rule.file} hint="results/metrics.json" onChange={file=>update({...rule,file})}/>
    <Label c={c} muted>{'格式示例　{"baseline":{"value":16,"unit":"ms"},"current":{"value":10,"unit":"ms"}}'}</Label>
  </View>;
}
