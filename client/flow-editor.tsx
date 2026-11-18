import { useState } from "react";
import { Text, View } from "react-native";
import type { Drawing, FlowNode, Rule, WorkNode } from "../shared/flow";
import { units } from "../shared/flow";
import { FlowCanvas } from "./flow-canvas";
import { Button, Field, Label, Row, key, type Colors, type WorkspaceChoice } from "./flow-ui";

export function blank(project:string,systemId?:string|null):Drawing {
  return {id:key(),project,name:"新 Flow",revision:0,entry:null,systemId:systemId??null,nodes:[]};
}
export function unlink(graph:Drawing,remove:string):Drawing {
  const nodes=graph.nodes.filter(n=>n.id!==remove).map(n=>n.kind==="agent"?{...n,next:n.next.filter(k=>k!==remove)}:
    {...n,yes:n.yes===remove?null:n.yes,no:n.no===remove?null:n.no});
  return {...graph,nodes,entry:graph.entry===remove?null:graph.entry};
}
const modeNames={decrease:"降低百分比",increase:"提高百分比",atMost:"最多",atLeast:"至少"} as const;
type Port="next"|"yes"|"no";
interface Props { c:Colors; drawing:Drawing; update:(g:Drawing)=>void; workspaces:WorkspaceChoice[]; workspaceId:string }
export function FlowEditor({c,drawing:g,update,workspaces,workspaceId}:Props) {
  const [selected,select]=useState<string|null>(null),[wire,connect]=useState<{id:string;port:Port}|null>(null);
  const [pickWs,chooseWs]=useState(false);
  const n=g.nodes.find(n=>n.id===selected);
  function modify(id:string,fn:(n:FlowNode)=>FlowNode) {update({...g,nodes:g.nodes.map(v=>v.id===id?fn(v):v)});}
  function edit(v:Partial<FlowNode>){if(n)modify(n.id,old=>({...old,...v} as FlowNode));}
  function add(kind:FlowNode["kind"]){
    const base={id:key(),name:kind==="agent"?"新 Agent":kind==="human"?"我认为 OK？":"指标达标？",x:24+(g.nodes.length%3)*194,y:30+Math.floor(g.nodes.length/3)*112};
    let added:FlowNode;
    if(kind==="agent")added={...base,kind,workspaceId,provider:"codex",prompt:"",skill:"",join:"any",next:[]};
    else if(kind==="human")added={...base,kind,yes:null,no:null};
    else added={...base,kind,yes:null,no:null,rule:{mode:"atMost",threshold:0,unit:"ms",file:""}};
    update({...g,entry:g.entry??added.id,nodes:[...g.nodes,added]});select(added.id);connect(null);chooseWs(false);
  }
  function pick(id:string){
    if(!wire){select(id);chooseWs(false);return;}
    modify(wire.id,origin=>origin.kind==="agent"?{...origin,next:[...new Set([...origin.next,id])]}:{...origin,[wire.port]:id});
    connect(null);
  }
  function port(id:string,p:Port,label:string) {return <Button key={p} c={c} title={label} active={wire?.id===id&&wire.port===p} onPress={()=>connect(wire?.id===id&&wire.port===p?null:{id,port:p})}/>;}
  function edgeName(id:string){return g.nodes.find(x=>x.id===id)?.name||id;}
  return <View style={{gap:10}}>
    <Field c={c} title="Flow 名称" value={g.name} onChange={name=>update({...g,name})}/>
    <Row><Button c={c} title="＋ Agent" onPress={()=>add("agent")}/><Button c={c} title="◇ 我判断" onPress={()=>add("human")}/><Button c={c} title="◇ 量化判断" onPress={()=>add("metric")}/></Row>
    {wire && <Row><Label c={c}>点击目标节点连接{wire.port==="next"?"后继":wire.port==="yes"?"「是」":"「否」"}出口</Label><Button c={c} title="取消连线" onPress={()=>connect(null)}/></Row>}
    <FlowCanvas drawing={g} c={c} selected={selected} pick={pick} move={(id,x,y)=>modify(id,n=>({...n,x,y}))}/>
    {n && <View style={{backgroundColor:c.surface1,borderRadius:8,padding:12,gap:9}}>
      <Field c={c} title="节点名称" value={n.name} onChange={name=>edit({name})}/>
      <Row><Button c={c} title={g.entry===n.id?"当前起点":"设为起点"} active={g.entry===n.id} onPress={()=>update({...g,entry:n.id})}/>
        <Button c={c} title="移除节点" onPress={()=>{update(unlink(g,n.id));select(null);connect(null);}}/></Row>
      {n.kind==="agent"?<>
        <Button c={c} title={"Workspace · "+(workspaces.find(w=>w.id===n.workspaceId)?.name||"选择")} onPress={()=>chooseWs(!pickWs)}/>
        {pickWs&&<Row>{workspaces.map(w=><Button key={w.id} c={c} title={w.name} active={w.id===n.workspaceId} onPress={()=>{edit({workspaceId:w.id});chooseWs(false);}}/>)}</Row>}
        <Field c={c} title="Provider" value={n.provider} onChange={provider=>edit({provider})}/>
        <Field c={c} title="节点任务与交付物" multi value={n.prompt} onChange={prompt=>edit({prompt})}/>
        <Field c={c} title="节点 Skill（可选）" value={n.skill} hint="仓库中的 Skill 名称或路径" onChange={skill=>edit({skill})}/>
        <Row>{(["any","all"] as WorkNode["join"][]).map(v=><Button key={v} c={c} title={v==="any"?"每次到达即启动":"等所有前驱汇合"} active={n.join===v} onPress={()=>edit({join:v})}/>)}</Row>
        <Row>{port(n.id,"next","连接后继")}{n.next.map(id=><Button key={id} c={c} title={edgeName(id)+" ×"} onPress={()=>edit({next:n.next.filter(k=>k!==id)})}/>)}</Row>
      </>:<>
        {n.kind==="metric" && <MetricFields key={n.id} c={c} rule={n.rule} update={rule=>edit({rule})}/>}
        {(["yes","no"] as const).map(p=><Row key={p}>{port(n.id,p,(p==="yes"?"是":"否")+" → "+(n[p]?edgeName(n[p]!):"路径结束"))}
          {n[p]&&<Button c={c} title="断开" onPress={()=>edit({[p]:null})}/>}</Row>)}
      </>}
    </View>}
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
