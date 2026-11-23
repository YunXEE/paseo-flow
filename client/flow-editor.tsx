import { useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { Pressable, ScrollView, Text, TextInput, View } from "react-native";
import { drawingEntries, canEditPendingNode, maxFlowNodes, type Drawing, type FlowNode, type Run } from "../shared/flow";
import { deliveredOutputs } from "../shared/flow-topology";
import { FlowCanvas } from "./flow-canvas";
import { duplicateNodes, links, nodeSelection, removeNode, sameLink, selectedIds, setLink, type Link, type Point, type Selection } from "./flow-geometry";
import { kindName, outletName } from "./flow-surface";
import { Button, Field, Label, Row, key, phaseLabels, type Colors, type WorkspaceChoice } from "./flow-ui";
import { createDraftNode, MetricFields, WorkFields, type ProfileList } from "./flow-node-form";
import { GuidanceFields } from "./flow-guidance-fields";
import { WebhookFields } from "./flow-webhook-fields";
import { InspectorDivider } from "./flow-divider";

// Keep workspace and profile bindings on the host they belong to.
let clipboard: {host:string;nodes:FlowNode[]} | null = null;
const clipboardListeners=new Set<()=>void>();
const clipboardSnapshot=()=>clipboard;
function subscribeClipboard(listener:()=>void) {
  clipboardListeners.add(listener);
  return ()=>{clipboardListeners.delete(listener);};
}

export function blank():Drawing {
  return {id:key(),name:"新 Flow",revision:0,entry:null,nodes:[]};
}
interface Props {
  c:Colors; host:string; drawing:Drawing; update:(g:Drawing)=>void; workspaces:WorkspaceChoice[]; profiles:ProfileList;
  dirty:boolean; saving:boolean; onSave:()=>void; preferredWidth?:number; rememberWidth?:(w:number)=>void; actions?:ReactNode; children?:ReactNode;
  runEdit?:{base:Drawing; run:Run; initialNode?:string; readOnly:boolean; summary:string; historyVersion:string};
}
export function FlowEditor({c,host,drawing:g,update,workspaces,profiles,dirty,saving,onSave,preferredWidth=484,rememberWidth,actions,children,runEdit}:Props) {
  const [selection,select]=useState<Selection>(()=>runEdit?.initialNode?{node:runEdit.initialNode}:null);
  const [width,setWidth]=useState(0),[details,showDetails]=useState(false),[advanced,setAdvanced]=useState(true);
  const [dragged,setDragged]=useState<number|null>(null),[editingTitle,setEditingTitle]=useState(false);
  const [notice,setNotice]=useState("");
  const copied=useSyncExternalStore(subscribeClipboard,clipboardSnapshot,clipboardSnapshot);
  const lastSize=useRef<number|null>(null),titleInput=useRef<TextInput>(null);
  const wide=width>=800;
  const compactFooter=width>0 && width<400;
  const panelWidth=Math.max(280,Math.min(dragged??preferredWidth,width-340));
  function resize(w:number){const next=Math.round(Math.max(280,Math.min(w,width-340)));lastSize.current=next;setDragged(next);}
  const history=useMemo(()=>({past:[] as Drawing[],future:[] as Drawing[]}),[runEdit?.historyVersion]);
  const allLinks=useMemo(()=>links(g.nodes),[g.nodes]);
  const delivered=useMemo(()=>runEdit?deliveredOutputs(runEdit.run):undefined,[runEdit?.run]);
  const originalLinks=useMemo(()=>runEdit?links(runEdit.base.nodes):[],[runEdit?.base.nodes]);
  const removableLinks=useMemo(()=>originalLinks.length?allLinks.filter(e=>!originalLinks.some(other=>sameLink(e,other))):allLinks,
    [allLinks,originalLinks]);
  const selectedNodes=selectedIds(selection).map(id=>g.nodes.find(x=>x.id===id)).filter(node=>node!==undefined);
  const n=selectedNodes.length===1?selectedNodes[0]:undefined;
  const edge=selection&&"source" in selection?allLinks.find(e=>sameLink(e,selection)):undefined;
  const selected=nodeSelection(selectedNodes.map(node=>node.id))??edge??null;
  const savedNode=!!n&&!!runEdit?.base.nodes.some(node=>node.id===n.id);
  const savedEdge=!!edge&&!removableLinks.includes(edge);
  const readOnly=runEdit?.readOnly??false;
  const settingsLocked=readOnly || (!!n && savedNode && !canEditPendingNode(runEdit?.run.states[n.id]));
  const busy=!!runEdit&&saving;
  const publish=(d:Drawing)=>update({...d,revision:g.revision});
  function change(d:Drawing){
    if(d===g||readOnly||busy)return;
    setNotice("");
    history.past=[...history.past.slice(-79),g];history.future=[];publish(d);
  }
  function undo(){if(readOnly||busy)return;const previous=history.past.pop();if(previous){history.future.push(g);publish(previous);}}
  function redo(){if(readOnly||busy)return;const next=history.future.pop();if(next){history.past.push(g);publish(next);}}
  function modify(id:string,fn:(v:FlowNode)=>FlowNode){change({...g,nodes:g.nodes.map(v=>v.id===id?fn(v):v)});}
  function edit(v:Partial<FlowNode>){if(n&&!settingsLocked)modify(n.id,old=>({...old,...v} as FlowNode));}
  function pick(s:Selection){
    if(!s||!("node" in s)||s.node!==n?.id)setAdvanced(true);
    select(s);
    setNotice("");
  }
  function copy() {
    if(!selectedNodes.length)return;
    clipboard={host,nodes:selectedNodes};
    clipboardListeners.forEach(listener=>listener());
    setNotice("已复制 "+selectedNodes.length+" 个节点");
  }
  function paste(at:Point) {
    if(readOnly||busy||copied?.host!==host)return;
    if(g.nodes.length+copied.nodes.length>maxFlowNodes){
      setNotice("每张图最多支持 "+maxFlowNodes+" 个节点，无法粘贴这组节点");
      return;
    }
    const nodes=duplicateNodes(copied.nodes,at,g.nodes,key);
    const inputs=new Set(links(nodes).map(link=>link.target));
    const first=(nodes.find(node=>!inputs.has(node.id))??nodes[0]).id;
    const start=!runEdit&&!g.nodes.length?{entry:first,entries:[first]}:{};
    change({...g,...start,nodes:[...g.nodes,...nodes]});
    pick(nodeSelection(nodes.map(node=>node.id)));
    if(nodes.some(node=>node.kind==="agent"&&node.worktree))setNotice("请为复制的工作树节点填写新分支名");
  }
  function move(positions:ReadonlyMap<string,Point>) {
    let moved=false;
    const nodes=g.nodes.map(node=>{
      const p=positions.get(node.id);
      if(!p||(p.x===node.x&&p.y===node.y))return node;
      moved=true;
      return {...node,...p};
    });
    if(moved)change({...g,nodes});
  }
  function add(kind:FlowNode["kind"],position:Point) {
    if(readOnly||busy)return;
    if(g.nodes.length>=maxFlowNodes){setNotice("每张图最多支持 "+maxFlowNodes+" 个节点");return;}
    const fresh=createDraftNode(kind,position);
    const node=runEdit?{...fresh,join:"all" as const}:fresh;
    change({...g,entry:runEdit?g.entry:g.entry??node.id,nodes:[...g.nodes,node]});pick({node:node.id});
    if(runEdit&&!wide)showDetails(true);
  }
  function connect(e:Link){if(readOnly||busy)return;change(setLink(g,e));pick(e);}
  function disconnect(e:Link){
    if(readOnly||busy||!removableLinks.some(other=>sameLink(e,other)))return;
    change(setLink(g,e,true));pick(null);
  }
  function remove(){
    if(edge){disconnect(edge);return;}
    if(readOnly||busy||savedNode||!n)return;
    change(removeNode(g,n.id));pick(null);
  }
  const nameOf=(id:string)=>g.nodes.find(v=>v.id===id)?.name??id;
  const mergeSetting=n&&<><Label c={c} muted>多个前驱到达时</Label>
    <Row>{(["any","all"] as const).map(v=><Button key={v} c={c} title={v==="any"?"分别启动":"等待汇合"} active={(n.join??"any")===v}
      onPress={()=>edit({join:v})}/>)}</Row></>;
  const outlets=n&&<><Label c={c} muted>出线</Label>
    {allLinks.filter(e=>e.source===n.id).map(e=><Button key={e.port+":"+e.target} c={c} title={outletName[e.port]+" → "+nameOf(e.target)} onPress={()=>pick(e)}/>)}
    {!readOnly&&<Label c={c} muted>从出口拖到目标节点可接线，也可依次点击出口和目标。断线时，从目标入口拖回来源出口。</Label>}</>;
  const saveLabel=runEdit?"应用到本次运行":"保存";
  const saveDisabled=saving||(!dirty&&(!!runEdit||g.revision>0));
  const inspector=<ScrollView key={n?.id??(edge?"edge":"flow")} testID="flow-inspector-scroll" keyboardShouldPersistTaps="handled" style={{flex:1,minHeight:0}} contentContainerStyle={{padding:16,gap:14}}>
    {n&&settingsLocked?<>
      <Text style={{color:c.foreground,fontSize:17,fontWeight:"600"}}>{n.name}</Text>
      {runEdit?.run.states[n.id]&&<Label c={c} muted>{phaseLabels[runEdit.run.states[n.id].phase]}</Label>}
      {n.kind==="agent"&&!!n.prompt&&<Label c={c}>{n.prompt}</Label>}
      {n.kind==="agent"&&<GuidanceFields c={c} node={n} hostId={host}/>}
      {allLinks.filter(e=>e.target===n.id).length>1&&<Label c={c} muted>多个前驱到达时 · {n.join==="all"?"等待汇合":"分别启动"}</Label>}
      {outlets}
    </>:n?<><View style={{flexDirection:"row",alignItems:"center",justifyContent:"space-between",gap:6}}>
        <Text style={{color:c.foreground,fontSize:17,fontWeight:"600"}}>{kindName[n.kind]} 节点</Text>
        {!runEdit&&<Button c={c} title={drawingEntries(g).includes(n.id)?"取消起点":"设为起点"} active={drawingEntries(g).includes(n.id)} onPress={()=>{
          const current=drawingEntries(g);
          const entries=current.includes(n.id)?current.filter(id=>id!==n.id):[...current,n.id];
          change({...g,entry:entries[0]??null,entries});
        }}/> }
      </View>
      <Field c={c} title="节点名" heading value={n.name} maxLength={100} onChange={name=>edit({name})}/>
      {n.kind==="agent"&&<WorkFields c={c} node={n} hostId={host} edit={edit} profiles={profiles} workspaces={workspaces}/>}
      {n.kind==="metric"&&<MetricFields key={n.id} c={c} node={n} workspaces={workspaces} edit={edit}
        legacyWorkspaceId={savedNode?runEdit?.run.workspaceId:undefined}/>}
      {n.kind==="webhook"&&<WebhookFields c={c} node={n} nodes={g.nodes} edit={edit}/>}
      {runEdit&&mergeSetting}
      <Row><Button c={c} title={advanced?"收起节点设置":"更多节点设置"} active={advanced} onPress={()=>setAdvanced(!advanced)}/></Row>
      {advanced&&<>{n.kind==="agent"&&!runEdit&&mergeSetting}{outlets}</>}
    </>:edge?<><Label c={c}>连线属性</Label><Label c={c}>{nameOf(edge.source)} → {nameOf(edge.target)}</Label>
      <Label c={c} muted>{"出口 · "+outletName[edge.port]}</Label>{!savedEdge&&!readOnly&&<Button c={c} title="删除连线" onPress={remove}/>}</>:
      selectedNodes.length>1?<><Label c={c}>已选中 {selectedNodes.length} 个节点</Label>
        <Label c={c} muted>拖动其中任一节点移动整组。</Label></>:<><Label c={c}>Flow 属性</Label>
        <Label c={c} muted>{"起点 · "+(drawingEntries(g).map(nameOf).join("、")||"待添加")}</Label>
        <Label c={c} muted>{g.nodes.length+" 个节点 · "+allLinks.length+" 条连线"}</Label>
        <Label c={c} muted>{runEdit?(readOnly?"选择节点查看运行状态和出线。":"从工具栏选择节点，在画布空白处点击放置。"):"选择节点，编辑任务、交付内容和 Agent Profile。"}</Label></>}
  </ScrollView>;
  return <View onLayout={e=>setWidth(e.nativeEvent.layout.width)} style={{flex:1,minHeight:0,minWidth:0,gap:7}}>
    {(!runEdit||!wide||actions)&&<View style={{flexDirection:"row",flexWrap:"wrap",alignItems:"center",justifyContent:runEdit?"flex-end":undefined,gap:8}}>
      {!runEdit&&<View style={{flexDirection:"row",alignItems:"center",flexGrow:1,flexShrink:1,flexBasis:wide?260:170,maxWidth:wide?420:undefined,
        minWidth:140,borderBottomWidth:1,borderColor:editingTitle?c.accent:c.border}}>
        <TextInput ref={titleInput} accessibilityLabel="Flow 名称" value={g.name} onChangeText={name=>change({...g,name})} maxLength={100}
          onFocus={()=>setEditingTitle(true)} onBlur={()=>setEditingTitle(false)} placeholder="输入 Flow 名称" placeholderTextColor={c.foregroundMuted}
          style={{flex:1,minWidth:0,fontWeight:"600",fontSize:19,color:c.foreground,paddingHorizontal:4,paddingVertical:7}}/>
        <Pressable accessibilityRole="button" accessibilityLabel="重命名 Flow" onPress={()=>titleInput.current?.focus()} style={{padding:7}}>
          <Text style={{color:c.foregroundMuted,fontSize:17}}>✎</Text>
        </Pressable>
      </View>}
      {actions}{!wide&&<Button c={c} title={details?"收起属性":"属性"} active={details} onPress={()=>showDetails(!details)}/>}
    </View>}
    <View pointerEvents={busy?"none":"auto"} style={{flex:1,minWidth:0,minHeight:0,flexDirection:wide?"row":"column",gap:wide?0:5}}>
      {(!runEdit||width>0)&&<FlowCanvas drawing={g} c={c} selection={selected} select={pick} add={add} connect={connect} remove={remove} states={runEdit?.run.states} delivered={delivered} readOnly={readOnly}
        removableLinks={removableLinks} disconnect={disconnect}
        move={move} copy={copy} paste={paste} canPaste={copied?.host===host}
        undo={undo} redo={redo} canUndo={!!history.past.length} canRedo={!!history.future.length}/>}
      {wide&&<InspectorDivider c={c} width={panelWidth} change={resize} finish={()=>{if(lastSize.current!==null)rememberWidth?.(lastSize.current);}}/>}
      {(wide||details)&&<View testID="flow-inspector" style={{width:wide?panelWidth:"100%",height:wide?undefined:"52%",minHeight:wide?0:72,
        borderWidth:1,borderColor:c.border,borderRadius:8,backgroundColor:c.surface1}}>{inspector}</View>}
    </View>
    {children}
    <View testID="flow-editor-footer" style={{flexDirection:compactFooter?"column":"row",alignItems:compactFooter?"flex-end":"center",gap:8,
      borderTopWidth:1,borderColor:c.border,paddingTop:7,paddingBottom:2}}>
      <View style={{flex:compactFooter?undefined:1,minWidth:0,alignItems:"flex-end"}}>
        {notice&&<Label c={c} muted>{notice}</Label>}
        <Label c={c} muted>{runEdit?.summary??(dirty?"有未保存的修改":g.revision?"已保存 · v"+g.revision:"草图")}</Label>
      </View>
      {!readOnly&&<View style={{flexDirection:"row",alignItems:"center",gap:8}}>
        {n&&!savedNode&&<Pressable testID="flow-delete-node" accessibilityRole="button" accessibilityLabel="删除节点" disabled={busy} onPress={remove}
          style={({pressed})=>({paddingVertical:9,paddingHorizontal:10,borderRadius:7,borderWidth:1,borderColor:c.border,opacity:busy?.45:pressed?.7:1})}>
          <Text style={{color:c.statusDanger,fontSize:13}}>删除节点</Text>
        </Pressable>}
        <Pressable accessibilityRole="button" accessibilityLabel={saveLabel} disabled={saveDisabled} onPress={onSave}
          style={({pressed})=>({borderRadius:7,minWidth:92,alignItems:"center",paddingVertical:9,paddingHorizontal:10,backgroundColor:c.accent,opacity:saveDisabled?.55:pressed?.72:1})}>
          <Text style={{color:c.accentForeground,fontWeight:"700",fontSize:14}}>{saving?(runEdit?"应用中…":"保存中…"):saveLabel}</Text>
        </Pressable>
      </View>}
    </View>
  </View>;
}
