import { Text } from "./flow-theme";
import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { ScrollView, View } from "react-native";
import { drawingEntries, canEditPendingNode, maxFlowNodes, runNodeHosts, type Drawing, type FlowNode, type Run } from "../shared/flow";
import { deliveredOutputs } from "../shared/flow-topology";
import { FlowCanvas } from "./flow-canvas";
import { duplicateNodes, links, nodeSelection, removeNode, sameLink, selectedIds, setLink, type Link, type Point, type Selection } from "./flow-geometry";
import { kindName, outletName } from "./flow-surface";
import { Button, Field, Label, PageHeader, Row, SectionHeader, Segmented, StatusBadge, ToggleRow, key, nodeStatusLabel, nodeStatus, type Colors, type WorkspaceChoice } from "./flow-ui";
import { OverviewFields, RenameFlow } from "./flow-overview-fields";
import { createDraftNode, WorkFields, type ProfileList } from "./flow-node-form";
import { GuidanceFields } from "./flow-guidance-fields";
import { WebhookFields } from "./flow-webhook-fields";
import { InspectorDivider } from "./flow-divider";
import { createHistory } from "./flow-undo";
import { tr } from "./i18n";

// Keep workspace and profile bindings on the host they belong to.
let clipboard: {host:string;nodes:FlowNode[]} | null = null;
const clipboardListeners=new Set<()=>void>();
const clipboardSnapshot=()=>clipboard;
function subscribeClipboard(listener:()=>void) {
  clipboardListeners.add(listener);
  return ()=>{clipboardListeners.delete(listener);};
}

export function blank():Drawing {
  return {id:key(),name:tr("新 Flow"),revision:0,entry:null,nodes:[]};
}
interface Props {
  c:Colors; host:string; drawing:Drawing; update:(g:Drawing)=>void; workspaces:WorkspaceChoice[]; profiles:ProfileList;
  dirty:boolean; saving:boolean; onSave:()=>void; preferredWidth?:number; rememberWidth?:(w:number)=>void; actions?:ReactNode; children?:ReactNode;
  // A template opened from the library: the page header with 「返回库」, and the notices that sit under it.
  onBack?:()=>void; notices?:ReactNode;
  runEdit?:{base:Drawing; run:Run; initialNode?:string; readOnly:boolean; summary:string; historyVersion:string;
    // The run's graph view: only the canvas, with the apply button at the end of its zoom bar. The selected node's
    // settings are edited in the Flow task beside it, which shares the selection through these two.
    graphOnly?:boolean; selectedNode?:string; onSelectNode?:(id:string)=>void;
    // A workspace's graph tab: the view it shares with the run's other graph tabs, and what a click on a node opens.
    viewKey?:string; onOpenNode?:(id:string)=>void};
}
export function FlowEditor({c,host,drawing:g,update,workspaces,profiles,dirty,saving,onSave,preferredWidth=484,rememberWidth,actions,children,onBack,notices,runEdit}:Props) {
  const [selection,select]=useState<Selection>(()=>runEdit?.initialNode?{node:runEdit.initialNode}:null);
  const [width,setWidth]=useState(0),[details,showDetails]=useState(false);
  const [dragged,setDragged]=useState<number|null>(null);
  const [notice,setNotice]=useState("");
  const copied=useSyncExternalStore(subscribeClipboard,clipboardSnapshot,clipboardSnapshot);
  const lastSize=useRef<number|null>(null);
  const [rename,setRename]=useState(false),[lastNode,setLastNode]=useState<string>();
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
  // A shared stroke highlights its connections, but never supplies a single deletion target.
  const selected=nodeSelection(selectedNodes.map(node=>node.id))??edge??(selection&&"links" in selection?selection:null);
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
    if (n && !s) setLastNode(n.id);
    select(s);
    setNotice("");
    if(!wide && !runEdit && (!s || "node" in s))showDetails(true);
    if(s&&"node" in s&&typeof s.node==="string")runEdit?.onSelectNode?.(s.node);
  }
  const shared=runEdit?.selectedNode;
  useEffect(()=>{if(shared&&!(selection&&"node" in selection&&selection.node===shared))select({node:shared});},[shared]);
  function copy() {
    if(!selectedNodes.length)return;
    clipboard={host,nodes:selectedNodes};
    clipboardListeners.forEach(listener=>listener());
    setNotice(tr("已复制 {v} 个节点",{v:selectedNodes.length}));
  }
  function paste(at:Point) {
    if(readOnly||busy||copied?.host!==host)return;
    if(g.nodes.length+copied.nodes.length>maxFlowNodes){
      setNotice(tr("每张图最多支持 {maxFlowNodes} 个节点，无法粘贴这组节点",{maxFlowNodes}));
      return;
    }
    const nodes=duplicateNodes(copied.nodes,at,g.nodes,key);
    const inputs=new Set(links(nodes).map(link=>link.target));
    const first=(nodes.find(node=>!inputs.has(node.id))??nodes[0]).id;
    const start=!runEdit&&!g.nodes.length?{entry:first,entries:[first]}:{};
    change({...g,...start,nodes:[...g.nodes,...nodes]});
    pick(nodeSelection(nodes.map(node=>node.id)));
    if(nodes.some(node=>node.kind==="agent"&&node.worktree))setNotice(tr("请为复制的工作树节点填写新分支名"));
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
    if(g.nodes.length>=maxFlowNodes){setNotice(tr("每张图最多支持 {maxFlowNodes} 个节点",{maxFlowNodes}));return;}
    const node=createDraftNode(kind,position);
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
  const mergeSetting=n&&<View style={{gap:6}}><Label c={c} muted>{tr("多个前驱到达时")}</Label>
    <Segmented<"any"|"all"> c={c} grow value={n.join??"any"} onChange={join=>edit({join})}
      items={[{key:"all",title:tr("等待汇合")},{key:"any",title:tr("分别启动")}]}/></View>;
  const outgoing=n?allLinks.filter(e=>e.source===n.id):[];
  const outlets=n&&<View style={{gap:6}}><Label c={c} muted>{tr("出线")}</Label>
    {!!outgoing.length&&<Row>{outgoing.map(e=><Button key={e.port+":"+e.target} c={c} size="sm" tone="outline" title={tr(outletName[e.port])+" → "+nameOf(e.target)} onPress={()=>pick(e)}/>)}</Row>}
    {!readOnly&&<Label c={c} muted>{tr("从出口拖到目标节点可接线，也可依次点击出口和目标。断线时，从目标入口拖回来源出口。")}</Label>}</View>;
  const nodeState=n?runEdit?.run.states[n.id]:undefined;
  const entries=drawingEntries(g);
  const saveLabel=runEdit?tr("应用到本次运行"):tr("保存");
  const saveDisabled=saving||(!dirty&&(!!runEdit||g.revision>0));
  const inspector=<ScrollView key={n?.id??(edge?"edge":"flow")} testID="flow-inspector-scroll" keyboardShouldPersistTaps="handled" style={{flex:1,minHeight:0}} contentContainerStyle={{padding:16,gap:14}}>
    {n&&settingsLocked?<>
      <View style={{flexDirection:"row",flexWrap:"wrap",alignItems:"center",gap:8}}>
        <Text style={{color:c.foreground,fontSize:16,fontWeight:"500",flexShrink:1}}>{n.name}</Text>
        {nodeState&&<StatusBadge c={c} tone={nodeStatus(nodeState,n.kind)}>{nodeStatusLabel(nodeState,n.kind)}</StatusBadge>}
      </View>
      {n.kind==="agent"&&!!n.prompt&&<Label c={c}>{n.prompt}</Label>}
      {n.kind==="agent"&&<GuidanceFields c={c} node={n} hostId={host}/>}
      {allLinks.filter(e=>e.target===n.id).length>1&&<Label c={c} muted>{tr("多个前驱到达时 · {v}",{v:n.join==="all"?tr("等待汇合"):tr("分别启动")})}</Label>}
      {outlets}
    </>:n?<><Text accessibilityRole="header" style={{color:c.foreground,fontSize:16,fontWeight:"500"}}>{tr("{v} 节点",{v:tr(kindName[n.kind])})}</Text>
      <Field c={c} title={tr("节点名")} heading value={n.name} maxLength={100} onChange={name=>edit({name})}/>
      {!runEdit&&<ToggleRow c={c} title={tr("设为起点")} detail={tr("运行 Flow 会同时启动所有起点")} value={entries.includes(n.id)} onChange={on=>{
        const next=on?[...entries.filter(id=>id!==n.id),n.id]:entries.filter(id=>id!==n.id);
        change({...g,entry:next[0]??null,entries:next});
      }}/>}
      {n.kind==="agent"&&<WorkFields c={c} nodes={g.nodes} node={n} hostId={host} hosts={runEdit&&runNodeHosts(runEdit.run,n.id,host)} edit={edit} profiles={profiles} workspaces={workspaces}/>}
      {n.kind==="webhook"&&<WebhookFields c={c} node={n} nodes={g.nodes} edit={edit}/>}
      {(runEdit||n.kind==="agent")&&mergeSetting}
      {outlets}
    </>:edge?<><SectionHeader c={c} title={tr("连线属性")}
        trailing={!savedEdge&&!readOnly&&<Button c={c} size="sm" tone="outline" icon="Trash2" title={tr("删除连线")} onPress={remove}/>}/>
      <Label c={c}>{nameOf(edge.source)} → {nameOf(edge.target)}</Label>
      <Label c={c} muted>{tr("出口 · {v}",{v:tr(outletName[edge.port])})}</Label></>:
      selectedNodes.length>1?<><SectionHeader c={c} title={tr("已选中 {v} 个节点",{v:selectedNodes.length})}/>
        <Label c={c} muted>{tr("拖动其中任一节点移动整组。")}</Label></>:<>
        {runEdit?<SectionHeader c={c} title={tr("运行图")}/>:<OverviewFields c={c} graph={g} profiles={profiles} change={change}
          back={lastNode&&g.nodes.some(node=>node.id===lastNode)?()=>pick({node:lastNode}):undefined}/>}
        <Label c={c} muted>{tr("起点 · {v}",{v:(entries.map(nameOf).join("、")||tr("待添加"))})}</Label>
        <Label c={c} muted>{tr("{v} 个节点 · {v2} 条连线",{v:g.nodes.length,v2:allLinks.length})}</Label>
        <Label c={c} muted>{runEdit?(readOnly?tr("选择节点查看运行状态和出线。"):tr("从工具栏选择节点，在画布空白处点击放置。")):tr("选择节点，编辑任务、交付内容和 Agent Profile。")}</Label></>}
  </ScrollView>;
  if(runEdit?.graphOnly)return <View style={{flex:1,minHeight:0,minWidth:0,gap:8}}>
    <View pointerEvents={busy?"none":"auto"} style={{flex:1,minWidth:0,minHeight:0}}>
      <FlowCanvas drawing={g} c={c} selection={selected} select={pick} add={add} connect={connect} remove={remove} states={runEdit.run.states} delivered={delivered} readOnly={readOnly}
        removableLinks={removableLinks} disconnect={disconnect} viewKey={runEdit.viewKey} open={runEdit.onOpenNode}
        move={move} copy={copy} paste={paste} canPaste={copied?.host===host}
        undo={undo} redo={redo} canUndo={history.canUndo} canRedo={history.canRedo}
        note={notice||runEdit.summary} trailing={!readOnly&&<>
          {n&&!savedNode&&<Button c={c} testID="flow-delete-node" tone="outline" icon="Trash2" title={tr("删除节点")} disabled={busy} onPress={remove}/>}
          <Button c={c} tone="primary" title={saving?tr("应用中…"):saveLabel} label={saveLabel} disabled={saveDisabled} onPress={onSave}/></>}/>
    </View>
    {children}
  </View>;
  const renameButton=<Button c={c} size="sm" tone="ghost" iconOnly icon="Pencil" title={tr("重命名 Flow")} onPress={()=>setRename(true)}/>;
  const general=!runEdit&&<Button c={c} testID="flow-open-general" size="sm" tone="ghost" icon="SlidersHorizontal" title={tr("通用设置")}
    active={!selected&&(wide||details)} onPress={()=>{pick(null);showDetails(true);}}/>;
  const body=<>
    {!onBack&&(!runEdit||actions)&&<View style={{flexDirection:"row",flexWrap:"wrap",alignItems:"center",gap:8}}>
      {!runEdit&&<View style={{flexDirection:"row",alignItems:"center",flexGrow:1,flexShrink:1,flexBasis:wide?260:170,maxWidth:wide?420:undefined,
        minWidth:140,gap:4}}>
        <Text accessibilityRole="header" numberOfLines={1} style={{flex:1,minWidth:0,color:c.foreground,fontWeight:"500",fontSize:16}}>{g.name||tr("新 Flow")}</Text>
        {renameButton}
      </View>}
      <View style={{flexDirection:"row",flexWrap:"wrap",alignItems:"center",gap:8,marginLeft:"auto",maxWidth:"100%"}}>
        {general}
        {actions}
      </View>
    </View>}
    {rename&&<RenameFlow c={c} name={g.name} close={()=>setRename(false)} save={name=>change({...g,name})}/>}
    <View pointerEvents={busy?"none":"auto"} style={{flex:1,minWidth:0,minHeight:0,flexDirection:wide?"row":"column",gap:wide?0:5}}>
      {(!runEdit||width>0)&&<FlowCanvas drawing={g} c={c} selection={selected} select={pick} add={add} connect={connect} remove={remove} states={runEdit?.run.states} delivered={delivered} readOnly={readOnly}
        removableLinks={removableLinks} disconnect={disconnect}
        move={move} copy={copy} paste={paste} canPaste={copied?.host===host}
        undo={undo} redo={redo} canUndo={history.canUndo} canRedo={history.canRedo}
        trailing={!wide&&<Button c={c} size="sm" tone="ghost" icon="SlidersHorizontal" title={tr("属性")} active={details} onPress={()=>showDetails(!details)}/>}/>}
      {wide&&<InspectorDivider c={c} width={panelWidth} change={resize} finish={()=>{if(lastSize.current!==null)rememberWidth?.(lastSize.current);}}/>}
      {(wide||details)&&<View testID="flow-inspector" style={{width:wide?panelWidth:"100%",height:wide?undefined:"52%",minHeight:wide?0:72,
        borderWidth:1,borderColor:c.border,borderRadius:8,backgroundColor:c.surface1}}>{inspector}</View>}
    </View>
    {children}
    <View testID="flow-editor-footer" style={{flexDirection:"row",flexWrap:"wrap",alignItems:"center",columnGap:8,rowGap:6,
      borderTopWidth:1,borderColor:c.border,paddingTop:8,paddingBottom:2}}>
      <View style={{flexGrow:1,flexShrink:1,flexBasis:160,minWidth:0,gap:2}}>
        {!!notice&&<Label c={c} muted>{notice}</Label>}
        <Label c={c} muted>{runEdit?.summary??(dirty?tr("有未保存的修改"):g.revision?tr("已保存 · v{revision}",{revision:g.revision}):tr("草图"))}</Label>
      </View>
      {!readOnly&&<View style={{flexDirection:"row",alignItems:"center",gap:8,marginLeft:"auto"}}>
        {n&&!savedNode&&<Button c={c} testID="flow-delete-node" tone="outline" icon="Trash2" title={tr("删除节点")} disabled={busy} onPress={remove}/>}
        <Button c={c} tone="primary" title={saving?(runEdit?tr("应用中…"):tr("保存中…")):saveLabel} label={saveLabel} disabled={saveDisabled} onPress={onSave}/>
      </View>}
    </View>
  </>;
  if(onBack&&!runEdit)return <View onLayout={e=>setWidth(e.nativeEvent.layout.width)} style={{flex:1,minHeight:0,minWidth:0}}>
    <PageHeader c={c} title={g.name||tr("新 Flow")} onBack={onBack} titleTrailing={renameButton} actions={<>{general}{actions}</>}/>
    {notices}
    <View style={{flex:1,minHeight:0,minWidth:0,padding:8,gap:8}}>{body}</View>
  </View>;
  return <View onLayout={e=>setWidth(e.nativeEvent.layout.width)} style={{flex:1,minHeight:0,minWidth:0,gap:8}}>{body}</View>;
}
