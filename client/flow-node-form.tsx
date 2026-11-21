import { useState } from "react";
import { Pressable, Text, View } from "react-native";
import { units, type FlowNode, type ProfileChoice, type WorkNode } from "../shared/flow";
import { Button, Field, Label, Row, key, type Colors, type WorkspaceChoice } from "./flow-ui";
import { Deliverables } from "./flow-deliverables";
import { GuidanceFields } from "./flow-guidance-fields";
import type { Point } from "./flow-geometry";

export function createDraftNode(kind:FlowNode["kind"],position:Point):FlowNode {
  const base={id:key(),...position};
  if(kind==="agent")return {...base,kind,name:"新节点",workspaceId:"",profileId:"",deliverables:[],prompt:"",skill:"",join:"any",next:[]};
  const decision={...base,yes:null,no:null};
  if(kind==="human")return {...decision,kind,name:"我认为 OK？"};
  if(kind==="webhook")return {...decision,kind,name:"Webhook 通过？",event:"either"};
  return {...decision,kind,name:"指标达标？",rule:{mode:"atMost",threshold:0,unit:"ms",file:""}};
}

const modeNames={decrease:"降低百分比",increase:"提高百分比",atMost:"最多",atLeast:"至少"} as const;
type MetricNode = Extract<FlowNode,{kind:"metric"}>;
export function MetricFields({c,node,workspaces,legacyWorkspaceId,edit}:{
  c:Colors; node:MetricNode; workspaces:WorkspaceChoice[]; legacyWorkspaceId?:string; edit:(patch:Partial<MetricNode>)=>void;
}){
  const {rule}=node;
  const update=(next:MetricNode["rule"])=>edit({rule:next});
  const [draft,setDraft]=useState(String(rule.threshold));
  const percent=rule.mode==="increase"||rule.mode==="decrease";
  return <View style={{gap:8}}><Row>{(Object.keys(modeNames) as MetricNode["rule"]["mode"][]).map(mode=><Button key={mode} c={c} title={modeNames[mode]} active={rule.mode===mode} onPress={()=>update({...rule,mode})}/>)}</Row>
    <Field c={c} title={percent?"阈值（%）":"阈值"} value={draft} onChange={v=>{setDraft(v);update({...rule,threshold:v.trim()&&Number.isFinite(Number(v))?Number(v):NaN});}}/>
    {!Number.isFinite(rule.threshold)&&<Text style={{color:c.statusDanger}}>请输入数值阈值</Text>}
    {!percent&&<Row>{units.map(unit=><Button key={unit} c={c} title={unit} active={unit===rule.unit} onPress={()=>update({...rule,unit})}/>)}</Row>}
    <WorkspaceField c={c} label="指标文件工作区" workspaces={workspaces} workspaceId={node.workspaceId??legacyWorkspaceId}
      select={workspaceId=>edit({workspaceId})}/>
    <Field c={c} title="指标 JSON · 相对节点工作区路径" value={rule.file} hint="results/metrics.json" onChange={file=>update({...rule,file})}/>
    <Label c={c} muted>{'格式示例　{"baseline":{"value":16,"unit":"ms"},"current":{"value":10,"unit":"ms"}}'}</Label>
  </View>;
}

export interface ProfileList {
  choices:ProfileChoice[]; loading:boolean; error?:string; refresh:()=>void;
}
function Selector({c,label,value,expanded,toggle}:{c:Colors;label:string;value:string;expanded:boolean;toggle:()=>void}){
  return <Pressable accessibilityRole="button" accessibilityLabel={label} accessibilityState={{expanded}} onPress={toggle}
    style={{backgroundColor:c.surface0,borderColor:expanded?c.accent:c.border,borderWidth:1,borderRadius:7,paddingHorizontal:10,paddingVertical:8,flexDirection:"row",alignItems:"center",gap:8}}>
    <Text numberOfLines={1} style={{flex:1,color:c.foreground,fontSize:13}}>{value}</Text>
    <Text style={{color:c.foregroundMuted}}>{expanded?"▴":"▾"}</Text>
  </Pressable>;
}
function WorkspaceField({c,label,workspaces,workspaceId,select}:{
  c:Colors; label:string; workspaces:WorkspaceChoice[]; workspaceId?:string; select:(id:string)=>void;
}) {
  const [expanded,setExpanded]=useState(false);
  const current=workspaces.find(w=>w.id===workspaceId);
  const title=(w:WorkspaceChoice)=>w.projectName+" / "+w.name;
  return <View style={{gap:6}}>
    <Label c={c}>{label}</Label>
    <Selector c={c} label={"选择"+label} value={current?title(current):workspaceId?"工作区 "+workspaceId:"选择工作区"}
      expanded={expanded} toggle={()=>setExpanded(!expanded)}/>
    {expanded&&<Row>{workspaces.map(w=><Button key={w.id} c={c} title={title(w)} active={w.id===workspaceId}
      onPress={()=>{select(w.id);setExpanded(false);}}/>)}
      {!workspaces.length&&<Label c={c} muted>暂无可选工作区。</Label>}
    </Row>}
  </View>;
}
export function WorkFields({c,node,hostId,edit,profiles,workspaces}:{c:Colors;node:WorkNode;hostId:string;edit:(n:Partial<WorkNode>)=>void;profiles:ProfileList;workspaces:WorkspaceChoice[]}) {
  const [showProfiles,setShowProfiles]=useState(false);
  const chosen=profiles.choices.find(p=>p.id===node.profileId);
  const describe=(p:ProfileChoice)=>[p.provider,p.model,p.modeId,p.thinkingOptionId].filter(Boolean).join(" · ");
  return <>
    <Field c={c} title="任务说明" value={node.prompt} maxLength={14000} minHeight={140} autoGrow heading hint="说明这个节点要完成什么" onChange={prompt=>edit({prompt})}/>
    <Deliverables c={c} items={node.deliverables??[]} change={deliverables=>edit({deliverables})}/>
    <GuidanceFields c={c} node={node} edit={edit} hostId={hostId} cwd={workspaces.find(w=>w.id===node.workspaceId)?.cwd}
      provider={chosen?.provider??(node.profileId?undefined:node.provider)}/>
    <View style={{borderTopWidth:1,borderColor:c.border,paddingTop:13,gap:6}}>
      <View style={{flexDirection:"row",justifyContent:"space-between",alignItems:"center"}}>
        <Label c={c}>Agent Profile</Label>
        <Pressable accessibilityRole="button" accessibilityLabel="刷新 Agent Profiles" disabled={profiles.loading} onPress={profiles.refresh} hitSlop={5}>
          <Text style={{fontSize:12,color:c.accent}}>{profiles.loading?"读取中…":"刷新"}</Text>
        </Pressable>
      </View>
      {!!profiles.choices.length&&<Selector c={c} label="选择 Agent Profile" value={chosen?.name??"选择 Paseo Agent Profile"} expanded={showProfiles} toggle={()=>setShowProfiles(!showProfiles)}/>}
      {showProfiles&&profiles.choices.map(p=><Pressable key={p.id} accessibilityRole="button" accessibilityLabel={p.name} onPress={()=>{
        edit({profileId:p.id,provider:undefined});setShowProfiles(false);
      }} style={{gap:3,padding:9,borderRadius:5,backgroundColor:p.id===node.profileId?c.surface2:c.surface0}}>
        <Text style={{color:c.foreground,fontSize:13,fontWeight:"600"}}>{p.name}</Text><Label c={c} muted>{describe(p)}</Label>
      </Pressable>)}
      {chosen && !showProfiles && <Label c={c} muted>{describe(chosen)}</Label>}
      {!profiles.loading&&!profiles.error&&node.profileId&&!chosen&&<Text style={{color:c.statusWarning,fontSize:12}}>原 Profile 在此主机已不可用，请重新选择。</Text>}
      {profiles.error?<Text style={{color:c.statusDanger,fontSize:12}}>{profiles.error}</Text>:
        !profiles.choices.length&&<Label c={c} muted>{profiles.loading?"正在读取主机配置…":"此主机暂无 Agent Profile。在 Paseo 设置的 Agent Profiles 中新建后，点刷新。"}</Label>}
    </View>
    <WorkspaceField c={c} label="执行工作区" workspaces={workspaces} workspaceId={node.workspaceId}
      select={workspaceId=>edit({workspaceId})}/>
  </>;
}
