import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { ScrollView, Text, View, type TextInput } from "react-native";
import { drawingEntries, canEditPendingNode, maxFlowNodes, runNodeHosts, type Drawing, type FlowNode, type Run } from "../shared/flow";
import { deliveredOutputs } from "../shared/flow-topology";
import { FlowCanvas } from "./flow-canvas";
import { duplicateNodes, links, nodeSelection, removeNode, sameLink, selectedIds, setLink, type Link, type Point, type Selection } from "./flow-geometry";
import { kindName, outletName } from "./flow-surface";
import { Button, Disclosure, Field, Input, Label, Row, SectionHeader, Segmented, StatusBadge, ToggleRow, key, nodePhaseLabel, nodeStatus, type Colors, type WorkspaceChoice } from "./flow-ui";
import { createDraftNode, WorkFields, type ProfileList } from "./flow-node-form";
import { GuidanceFields } from "./flow-guidance-fields";
import { WebhookFields } from "./flow-webhook-fields";
import { InspectorDivider } from "./flow-divider";
import { createHistory } from "./flow-undo";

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
  runEdit?:{base:Drawing; run:Run; initialNode?:string; readOnly:boolean; summary:string; historyVersion:string;
    // The run's graph view: only the canvas, with the apply button at the end of its zoom bar. The selected node's
    // settings are edited in the Flow task beside it, which shares the selection through these two.
    graphOnly?:boolean; selectedNode?:string; onSelectNode?:(id:string)=>void};
}
export function FlowEditor({c,host,drawing:g,update,workspaces,profiles,dirty,saving,onSave,preferredWidth=484,rememberWidth,actions,children,runEdit}:Props) {
  const [selection,select]=useState<Selection>(()=>runEdit?.initialNode?{node:runEdit.initialNode}:null);
  const [width,setWidth]=useState(0),[details,showDetails]=useState(false),[advanced,setAdvanced]=useState(true);
  const [dragged,setDragged]=useState<number|null>(null);
  const [notice,setNotice]=useState("");
  const copied=useSyncExternalStore(subscribeClipboard,clipboardSnapshot,clipboardSnapshot);
  const lastSize=useRef<number|null>(null),titleInput=useRef<TextInput>(null);
  const wide=width>=800;
  const panelWidth=Math.max(280,Math.min(dragged??preferredWidth,width-340));
  function resize(w:number){const next=Math.round(Math.max(280,Math.min(w,width-340)));lastSize.current=next;setDragged(next);}
  const history=useMemo(()=>createHistory<Drawing>(),[runEdit?.historyVersion]);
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
  // `group` names the field being typed into, so a burst of typing undoes as one step.
  function change(d:Drawing,group?:string){
    if(d===g||readOnly||busy)return;
    setNotice("");
    history.record(g,group);publish(d);
  }
  function undo(){if(readOnly||busy)return;const previous=history.undo(g);if(previous)publish(previous);}
  function redo(){if(readOnly||busy)return;const next=history.redo(g);if(next)publish(next);}
  function modify(id:string,fn:(v:FlowNode)=>FlowNode,group?:string){change({...g,nodes:g.nodes.map(v=>v.id===id?fn(v):v)},group);}
  function edit(v:Partial<FlowNode>){if(n&&!settingsLocked)modify(n.id,old=>({...old,...v} as FlowNode),n.id+":"+Object.keys(v).sort().join(","));}
  function pick(s:Selection){
    if(!s||!("node" in s)||s.node!==n?.id)setAdvanced(true);
    select(s);
    setNotice("");
    if(s&&"node" in s&&typeof s.node==="string")runEdit?.onSelectNode?.(s.node);
  }
  const shared=runEdit?.selectedNode;
  useEffect(()=>{if(shared&&!(selection&&"node" in selection&&selection.node===shared))select({node:shared});},[shared]);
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
  const mergeSetting=n&&<View style={{gap:6}}><Label c={c} muted>多个前驱到达时</Label>
    <Segmented<"any"|"all"> c={c} grow value={n.join??"any"} onChange={join=>edit({join})}
      items={[{key:"any",title:"分别启动"},{key:"all",title:"等待汇合"}]}/></View>;
  const outgoing=n?allLinks.filter(e=>e.source===n.id):[];
  const outlets=n&&<View style={{gap:6}}><Label c={c} muted>出线</Label>
    {!!outgoing.length&&<Row>{outgoing.map(e=><Button key={e.port+":"+e.target} c={c} size="sm" tone="outline" title={outletName[e.port]+" → "+nameOf(e.target)} onPress={()=>pick(e)}/>)}</Row>}
    {!readOnly&&<Label c={c} muted>从出口拖到目标节点可接线，也可依次点击出口和目标。断线时，从目标入口拖回来源出口。</Label>}</View>;
  const nodeState=n?runEdit?.run.states[n.id]:undefined;
  const entries=drawingEntries(g);
  const saveLabel=runEdit?"应用到本次运行":"保存";
  const saveDisabled=saving||(!dirty&&(!!runEdit||g.revision>0));
  const inspector=<ScrollView key={n?.id??(edge?"edge":"flow")} testID="flow-inspector-scroll" keyboardShouldPersistTaps="handled" style={{flex:1,minHeight:0}} contentContainerStyle={{padding:16,gap:14}}>
    {n&&settingsLocked?<>
      <View style={{flexDirection:"row",flexWrap:"wrap",alignItems:"center",gap:8}}>
        <Text style={{color:c.foreground,fontSize:16,fontWeight:"500",flexShrink:1}}>{n.name}</Text>
        {nodeState&&<StatusBadge c={c} tone={nodeStatus(nodeState,n.kind)}>{nodePhaseLabel(nodeState)}</StatusBadge>}
      </View>
      {n.kind==="agent"&&!!n.prompt&&<Label c={c}>{n.prompt}</Label>}
      {n.kind==="agent"&&<GuidanceFields c={c} node={n} hostId={host}/>}
      {allLinks.filter(e=>e.target===n.id).length>1&&<Label c={c} muted>多个前驱到达时 · {n.join==="all"?"等待汇合":"分别启动"}</Label>}
      {outlets}
    </>:n?<><Text accessibilityRole="header" style={{color:c.foreground,fontSize:16,fontWeight:"500"}}>{kindName[n.kind]} 节点</Text>
      <Field c={c} title="节点名" heading value={n.name} maxLength={100} onChange={name=>edit({name})}/>
      {!runEdit&&<ToggleRow c={c} title="设为起点" detail="运行 Flow 会同时启动所有起点" value={entries.includes(n.id)} onChange={on=>{
        const next=on?[...entries.filter(id=>id!==n.id),n.id]:entries.filter(id=>id!==n.id);
        change({...g,entry:next[0]??null,entries:next});
      }}/>}
      {n.kind==="agent"&&<WorkFields c={c} nodes={g.nodes} node={n} hostId={host} hosts={runEdit&&runNodeHosts(runEdit.run,n.id,host)} edit={edit} profiles={profiles} workspaces={workspaces}/>}
      {n.kind==="webhook"&&<WebhookFields c={c} node={n} nodes={g.nodes} edit={edit}/>}
      {runEdit&&mergeSetting}
      <View style={{borderTopWidth:1,borderColor:c.border}}>
        <Disclosure c={c} inset={0} title="更多节点设置" open={advanced} onToggle={()=>setAdvanced(!advanced)}/>
      </View>
      {advanced&&<>{n.kind==="agent"&&!runEdit&&mergeSetting}{outlets}</>}
    </>:edge?<><SectionHeader c={c} title="连线属性"
        trailing={!savedEdge&&!readOnly&&<Button c={c} size="sm" tone="outline" icon="Trash2" title="删除连线" onPress={remove}/>}/>
      <Label c={c}>{nameOf(edge.source)} → {nameOf(edge.target)}</Label>
      <Label c={c} muted>{"出口 · "+outletName[edge.port]}</Label></>:
      selectedNodes.length>1?<><SectionHeader c={c} title={"已选中 "+selectedNodes.length+" 个节点"}/>
        <Label c={c} muted>拖动其中任一节点移动整组。</Label></>:<><SectionHeader c={c} title="Flow 属性"/>
        <Label c={c} muted>{"起点 · "+(entries.map(nameOf).join("、")||"待添加")}</Label>
        <Label c={c} muted>{g.nodes.length+" 个节点 · "+allLinks.length+" 条连线"}</Label>
        <Label c={c} muted>{runEdit?(readOnly?"选择节点查看运行状态和出线。":"从工具栏选择节点，在画布空白处点击放置。"):"选择节点，编辑任务、交付内容和 Agent Profile。"}</Label></>}
  </ScrollView>;
  if(runEdit?.graphOnly)return <View style={{flex:1,minHeight:0,minWidth:0,gap:7}}>
    <View pointerEvents={busy?"none":"auto"} style={{flex:1,minWidth:0,minHeight:0}}>
      <FlowCanvas drawing={g} c={c} selection={selected} select={pick} add={add} connect={connect} remove={remove} states={runEdit.run.states} delivered={delivered} readOnly={readOnly}
        removableLinks={removableLinks} disconnect={disconnect}
        move={move} copy={copy} paste={paste} canPaste={copied?.host===host}
        undo={undo} redo={redo} canUndo={history.canUndo} canRedo={history.canRedo}
        note={notice||runEdit.summary} trailing={!readOnly&&<>
          {n&&!savedNode&&<Button c={c} testID="flow-delete-node" tone="outline" icon="Trash2" title="删除节点" disabled={busy} onPress={remove}/>}
          <Button c={c} tone="primary" title={saving?"应用中…":saveLabel} label={saveLabel} disabled={saveDisabled} onPress={onSave}/></>}/>
    </View>
    {children}
  </View>;
  return <View onLayout={e=>setWidth(e.nativeEvent.layout.width)} style={{flex:1,minHeight:0,minWidth:0,gap:7}}>
    {(!runEdit||actions)&&<View style={{flexDirection:"row",flexWrap:"wrap",alignItems:"center",gap:8}}>
      {!runEdit&&<View style={{flexDirection:"row",alignItems:"center",flexGrow:1,flexShrink:1,flexBasis:wide?260:170,maxWidth:wide?420:undefined,
        minWidth:140,gap:4}}>
        <Input ref={titleInput} c={c} flush accessibilityLabel="Flow 名称" value={g.name} onChangeText={name=>change({...g,name},"name")} maxLength={100}
          placeholder="输入 Flow 名称" style={{flex:1,minWidth:0}} inputStyle={{fontWeight:"500",fontSize:16,lineHeight:22,paddingHorizontal:8,paddingVertical:5}}/>
        <Button c={c} size="sm" tone="ghost" iconOnly icon="Pencil" title="重命名 Flow" onPress={()=>titleInput.current?.focus()}/>
      </View>}
      {!!actions&&<View style={{flexDirection:"row",alignItems:"center",gap:8,marginLeft:"auto"}}>{actions}</View>}
    </View>}
    <View pointerEvents={busy?"none":"auto"} style={{flex:1,minWidth:0,minHeight:0,flexDirection:wide?"row":"column",gap:wide?0:5}}>
      {(!runEdit||width>0)&&<FlowCanvas drawing={g} c={c} selection={selected} select={pick} add={add} connect={connect} remove={remove} states={runEdit?.run.states} delivered={delivered} readOnly={readOnly}
        removableLinks={removableLinks} disconnect={disconnect}
        move={move} copy={copy} paste={paste} canPaste={copied?.host===host}
        undo={undo} redo={redo} canUndo={history.canUndo} canRedo={history.canRedo}
        trailing={!wide&&<Button c={c} size="sm" tone="ghost" icon="SlidersHorizontal" title="属性" active={details} onPress={()=>showDetails(!details)}/>}/>}
      {wide&&<InspectorDivider c={c} width={panelWidth} change={resize} finish={()=>{if(lastSize.current!==null)rememberWidth?.(lastSize.current);}}/>}
      {(wide||details)&&<View testID="flow-inspector" style={{width:wide?panelWidth:"100%",height:wide?undefined:"52%",minHeight:wide?0:72,
        borderWidth:1,borderColor:c.border,borderRadius:8,backgroundColor:c.surface1}}>{inspector}</View>}
    </View>
    {children}
    <View testID="flow-editor-footer" style={{flexDirection:"row",flexWrap:"wrap",alignItems:"center",columnGap:8,rowGap:6,
      borderTopWidth:1,borderColor:c.border,paddingTop:8,paddingBottom:2}}>
      <View style={{flexGrow:1,flexShrink:1,flexBasis:160,minWidth:0,gap:2}}>
        {!!notice&&<Label c={c} muted>{notice}</Label>}
        <Label c={c} muted>{runEdit?.summary??(dirty?"有未保存的修改":g.revision?"已保存 · v"+g.revision:"草图")}</Label>
      </View>
      {!readOnly&&<View style={{flexDirection:"row",alignItems:"center",gap:8,marginLeft:"auto"}}>
        {n&&!savedNode&&<Button c={c} testID="flow-delete-node" tone="outline" icon="Trash2" title="删除节点" disabled={busy} onPress={remove}/>}
        <Button c={c} tone="primary" title={saving?(runEdit?"应用中…":"保存中…"):saveLabel} label={saveLabel} disabled={saveDisabled} onPress={onSave}/>
      </View>}
    </View>
  </View>;
}
