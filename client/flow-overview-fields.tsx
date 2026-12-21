import { Text } from "./flow-theme";
import { useState } from "react";
import { View } from "react-native";
import type { Drawing, SuggestedSubagent } from "../shared/flow";
import { ProfileField, type ProfileList } from "./flow-node-form";
import { Button, Dialog, Field, Input, Label, Row, SectionHeader, type Colors } from "./flow-ui";
import { tr } from "./i18n";

type OverviewProps = {
  c: Colors;
  graph: Drawing;
  profiles: ProfileList;
  change: (graph: Drawing, group?: string) => void;
  back?: () => void;
  backTitle?: string;
  /** An ended run, or one another host started: the settings read back without controls. */
  readOnly?: boolean;
};

export function OverviewFields({c,graph,profiles,change,back,backTitle,readOnly=false}: OverviewProps) {
  const [editing,setEditing] = useState<{id:string;purpose:string}>();
  const items = graph.suggestedSubagents ?? [];
  const names = new Map(profiles.choices.map(p=>[p.id,p.name]));
  function apply(next: SuggestedSubagent[]) {
    change({...graph,suggestedSubagents:next.length?next:undefined});
    setEditing(undefined);
  }
  function toggle(profileId: string) {
    if (items.some(p=>p.profileId===profileId)) apply(items.filter(p=>p.profileId!==profileId));
    else apply([...items,{profileId}]);
  }
  function move(index: number, by: -1|1) {
    const next = items.slice();
    next.splice(index+by,0,...next.splice(index,1));
    apply(next);
  }
  function savePurpose() {
    if (!editing) return;
    apply(items.map(p=>p.profileId!==editing.id?p:{...p,purpose:editing.purpose.trim()||undefined}));
  }
  return <View testID="flow-general-settings" style={{gap:16}}>
    <SectionHeader c={c} title={tr("通用设置")} trailing={back&&
      <Button c={c} tone="ghost" size="sm" title={backTitle??tr("返回节点")} onPress={back}/>}/>
    {readOnly?<View style={{gap:8}}>
      <Text style={{color:c.foregroundMuted,fontSize:14,lineHeight:20}}>{tr("Flow 目标")}</Text>
      <Text testID="flow-goal" selectable style={{color:graph.goal?.trim()?c.foreground:c.foregroundMuted,fontSize:14,lineHeight:20}}>{graph.goal?.trim()||tr("未填写")}</Text>
    </View>:<Field c={c} title={tr("Flow 目标")} value={graph.goal??""} autoGrow minHeight={88} maxLength={4000}
      hint={tr("这张图要达成什么目标？每个节点的任务说明都从它开始。")} onChange={goal=>change({...graph,goal:goal||undefined},"goal")}/>}
    <View style={{gap:12,borderTopWidth:1,borderColor:c.border,paddingTop:16}}>
      <View style={{gap:4}}>
        <Text style={{fontSize:14,color:c.foregroundMuted}}>{tr("建议子代理")}</Text>
        <Text style={{fontSize:14,color:c.foregroundMuted}}>{tr("主 Agent 自行决定是否委派只读调查或分析。可按顺序优先选用下方预设，预设不可用时可另选。")}</Text>
      </View>
      {!readOnly&&<ProfileField c={c} profiles={profiles} multiple selected={items.map(p=>p.profileId)} choose={toggle}/>}
      {readOnly&&!items.length&&<Label c={c} muted>{tr("未选择")}</Label>}
      <View style={{gap:8}}>
        {items.map((item,i)=>{
          const id=item.profileId, name=names.get(id)??id;
          const unavailable=!names.has(id)&&!profiles.loading&&!profiles.error;
          return <View testID={"flow-suggestion-"+id} key={id} style={{gap:8,padding:8,borderRadius:8,borderWidth:1,borderColor:c.border,backgroundColor:c.surface0}}>
            <View style={{gap:4,minHeight:40,flexDirection:"row",alignItems:"center"}}>
              <View style={{flex:1,minWidth:0,gap:4}}>
                <Label c={c}>{name}</Label>
                {unavailable&&<Text style={{fontSize:12,color:c.statusWarning}}>{tr("此主机缺少该预设，仍可运行。")}</Text>}
                {editing?.id!==id&&<Label c={c} muted>{item.purpose||tr("未填写用途")}</Label>}
              </View>
              {!readOnly&&<><Button c={c} iconOnly icon="Pencil" size="sm" tone="ghost" title={tr("编辑 {name} 的用途",{name})}
                onPress={()=>setEditing({id,purpose:item.purpose??""})}/>
              {i>0&&<Button c={c} iconOnly icon="ChevronUp" size="sm" tone="ghost" title={tr("上移 {name}",{name})} onPress={()=>move(i,-1)}/>}
              {i+1<items.length&&<Button c={c} iconOnly icon="ChevronDown" size="sm" tone="ghost" title={tr("下移 {name}",{name})} onPress={()=>move(i,1)}/>}
              <Button c={c} iconOnly icon="X" size="sm" tone="ghost" title={tr("移除 {name}",{name})} onPress={()=>toggle(id)}/></>}
            </View>
            {editing?.id===id&&<>
              <Input c={c} accessibilityLabel={tr("预设用途")} value={editing.purpose} autoFocus maxLength={2000} multiline
                placeholder={tr("适合承担哪些只读工作？")} onChangeText={purpose=>setEditing({id,purpose})}
                inputStyle={{minHeight:64,maxHeight:160}}/>
              <Row><Button c={c} title={tr("取消")} tone="ghost" size="sm" onPress={()=>setEditing(undefined)}/>
                <Button c={c} title={tr("保存用途")} tone="outline" size="sm" onPress={savePurpose}/></Row>
            </>}
          </View>;
        })}
      </View>
    </View>
  </View>;
}

export function RenameFlow({c,name,close,save}:{c:Colors;name:string;close:()=>void;save:(value:string)=>void}) {
  const [value,setValue]=useState(name);
  const submit=()=>{if(value.trim()){if(value.trim()!==name)save(value.trim());close();}};
  return <Dialog c={c} title={tr("重命名 Flow")} error={!value.trim()?tr("请输入 Flow 名称。"):undefined} onClose={close}
    message={<Input c={c} accessibilityLabel={tr("Flow 名称")} value={value} onChangeText={setValue}
      placeholder={tr("输入 Flow 名称")} autoFocus selectTextOnFocus maxLength={100} returnKeyType="done" onSubmitEditing={submit}/>}
    actions={[{title:tr("取消"),onPress:close},{title:tr("保存"),tone:"primary",onPress:submit,disabled:!value.trim()}]}/>;
}
