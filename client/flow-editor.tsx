import { useRef, useState, type ReactNode } from "react";
import { Pressable, ScrollView, Text, TextInput, View } from "react-native";
import type { Drawing, FlowNode, Rule, WorkNode } from "../shared/flow";
import { units } from "../shared/flow";
import { FlowCanvas } from "./flow-canvas";
import { links, removeNode, sameLink, setLink, type Link, type Point, type Selection } from "./flow-geometry";
import { kindName, outletName } from "./flow-surface";
import { Button, Field, Label, Row, key, type Colors, type WorkspaceChoice } from "./flow-ui";
import { WorkFields, type ProfileList } from "./flow-node-form";
import { InspectorDivider } from "./flow-divider";

export function blank(project:string):Drawing {
  return {id:key(),project,name:"新 Flow",revision:0,entry:null,nodes:[]};
}
const modeNames={decrease:"降低百分比",increase:"提高百分比",atMost:"最多",atLeast:"至少"} as const;
interface Props {
  c:Colors; drawing:Drawing; update:(g:Drawing)=>void; workspaces:WorkspaceChoice[]; workspaceId:string; profiles:ProfileList;
  dirty:boolean; saving:boolean; onSave:()=>void; preferredWidth?:number; rememberWidth?:(w:number)=>void; actions?:ReactNode; children?:ReactNode;
}
export function FlowEditor({c,drawing:g,update,workspaces,workspaceId,profiles,dirty,saving,onSave,preferredWidth=484,rememberWidth,actions,children}:Props) {
  const [selection,select]=useState<Selection>(null);
  const [width,setWidth]=useState(0),[details,showDetails]=useState(false),[advanced,setAdvanced]=useState(false);
  const [dragged,setDragged]=useState<number|null>(null),[editingTitle,setEditingTitle]=useState(false);
  const lastSize=useRef<number|null>(null),titleInput=useRef<TextInput>(null);
  const wide=width>=800;
  const panelWidth=Math.max(280,Math.min(dragged??preferredWidth,width-340));
  function resize(w:number){const next=Math.round(Math.max(280,Math.min(w,width-340)));lastSize.current=next;setDragged(next);}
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
  function pick(s:Selection){select(s);setAdvanced(false);}
  function add(kind:FlowNode["kind"],position:Point) {
    const base={id:key(),name:kind==="agent"?"新 Agent":kind==="human"?"我认为 OK？":"指标达标？",...position};
    let node:FlowNode;
    if(kind==="agent")node={...base,kind,workspaceId,profileId:"",deliverables:[],prompt:"",skill:"",join:"any",next:[]};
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
  const inspector=<ScrollView key={n?.id??(edge?"edge":"flow")} testID="flow-inspector-scroll" keyboardShouldPersistTaps="handled" style={{flex:1,minHeight:0}} contentContainerStyle={{padding:16,gap:14}}>
    {n?<><View style={{flexDirection:"row",alignItems:"center",justifyContent:"space-between",gap:6}}>
        <Text style={{color:c.foreground,fontSize:17,fontWeight:"600"}}>{kindName[n.kind]} 节点</Text>
        <Button c={c} title={g.entry===n.id?"当前起点":"设为起点"} active={g.entry===n.id} onPress={()=>{if(g.entry!==n.id)change({...g,entry:n.id});}}/>
      </View>
      <Field c={c} title="节点名" heading value={n.name} maxLength={100} onChange={name=>edit({name})}/>
      {n.kind==="agent"?<WorkFields c={c} node={n} edit={edit} profiles={profiles} workspaces={workspaces}/>:
        n.kind==="metric"?<MetricFields key={n.id} c={c} rule={n.rule} update={rule=>edit({rule})}/>:null}
      <Row><Button c={c} title={advanced?"收起节点设置":"更多节点设置"} active={advanced} onPress={()=>setAdvanced(!advanced)}/></Row>
      {advanced&&<>{n.kind==="agent"&&<>
        <Field c={c} title="节点 Skill（可选）" value={n.skill} hint="仓库中的名称或路径" onChange={skill=>edit({skill})}/>
        <Label c={c} muted>多个前驱到达时</Label>
        <Row>{(["any","all"] as WorkNode["join"][]).map(v=><Button key={v} c={c} title={v==="any"?"分别启动":"等待汇合"} active={n.join===v} onPress={()=>edit({join:v})}/>)}</Row>
      </>}
      <Label c={c} muted>出线</Label>
      {allLinks.filter(e=>e.source===n.id).map(e=><Button key={e.port+":"+e.target} c={c} title={outletName[e.port]+" → "+nameOf(e.target)} onPress={()=>pick(e)}/>)}
      {!allLinks.some(e=>e.source===n.id)&&<Label c={c} muted>从节点的出口拖到目标节点。</Label>}
      <Button c={c} title="删除节点" onPress={remove}/>
      </>}
    </>:edge?<><Label c={c}>连线属性</Label><Label c={c}>{nameOf(edge.source)} → {nameOf(edge.target)}</Label>
      <Label c={c} muted>{"出口 · "+outletName[edge.port]}</Label><Button c={c} title="删除连线" onPress={remove}/></>:
      <><Label c={c}>Flow 属性</Label>
        <Label c={c} muted>{"起点 · "+(g.entry?nameOf(g.entry):"待添加")}</Label>
        <Label c={c} muted>{g.nodes.length+" 个节点 · "+allLinks.length+" 条连线"}</Label>
        <Label c={c} muted>选择节点，编辑任务、交付内容和 Agent Profile。</Label></>}
  </ScrollView>;
  return <View onLayout={e=>setWidth(e.nativeEvent.layout.width)} style={{flex:1,minHeight:0,minWidth:0,gap:7}}>
    <View style={{flexDirection:"row",flexWrap:"wrap",alignItems:"center",gap:8}}>
      <View style={{flexDirection:"row",alignItems:"center",flexGrow:1,flexShrink:1,flexBasis:wide?260:170,maxWidth:wide?420:undefined,
        minWidth:140,borderBottomWidth:1,borderColor:editingTitle?c.accent:c.border}}>
        <TextInput ref={titleInput} accessibilityLabel="Flow 名称" value={g.name} onChangeText={name=>change({...g,name})} maxLength={100}
          onFocus={()=>setEditingTitle(true)} onBlur={()=>setEditingTitle(false)} placeholder="输入 Flow 名称" placeholderTextColor={c.foregroundMuted}
          style={{flex:1,minWidth:0,fontWeight:"600",fontSize:19,color:c.foreground,paddingHorizontal:4,paddingVertical:7}}/>
        <Pressable accessibilityRole="button" accessibilityLabel="重命名 Flow" onPress={()=>titleInput.current?.focus()} style={{padding:7}}>
          <Text style={{color:c.foregroundMuted,fontSize:17}}>✎</Text>
        </Pressable>
      </View>
      {actions}{!wide&&<Button c={c} title={details?"收起属性":"属性"} active={details} onPress={()=>showDetails(!details)}/>}
    </View>
    <View style={{flex:1,minWidth:0,minHeight:0,flexDirection:wide?"row":"column",gap:wide?0:5}}>
      <FlowCanvas drawing={g} c={c} selection={selected} select={pick} add={add} connect={connect} remove={remove}
        move={(id,p)=>modify(id,v=>({...v,...p}))} undo={undo} redo={redo} canUndo={!!past.current.length} canRedo={!!future.current.length}/>
      {wide&&<InspectorDivider c={c} width={panelWidth} change={resize} finish={()=>{if(lastSize.current!==null)rememberWidth?.(lastSize.current);}}/>}
      {(wide||details)&&<View testID="flow-inspector" style={{width:wide?panelWidth:"100%",height:wide?undefined:"52%",minHeight:wide?0:72,
        borderWidth:1,borderColor:c.border,borderRadius:8,backgroundColor:c.surface1}}>{inspector}</View>}
    </View>
    {children}
    <View style={{flexDirection:"row",alignItems:"center",justifyContent:"flex-end",gap:12,borderTopWidth:1,borderColor:c.border,paddingTop:7,paddingBottom:2}}>
      <Label c={c} muted>{dirty?"有未保存的修改":g.revision?"已保存 · v"+g.revision:"草图"}</Label>
      <Pressable accessibilityRole="button" accessibilityLabel="保存" disabled={saving||(!dirty&&g.revision>0)} onPress={onSave}
        style={({pressed})=>({borderRadius:7,minWidth:92,alignItems:"center",paddingVertical:9,backgroundColor:c.accent,opacity:pressed||saving?.72:1})}>
        <Text style={{color:c.accentForeground,fontWeight:"700",fontSize:14}}>{saving?"保存中…":"保存"}</Text>
      </Pressable>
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
