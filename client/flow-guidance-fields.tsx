import { useEffect, useRef, useState } from "react";
import { Platform, Pressable, ScrollView, Text, TextInput, View, type TextInputProps } from "react-native";
import { guidanceValueLimits, maxGuidanceItems, readNodeGuidance, type NodeGuidance, type WorkNode } from "../shared/flow";
import { useWorkspaceSkills } from "./flow-skill-catalog";
import { Button, Label, Row, type Colors } from "./flow-ui";

const groups = { constraints:"约束", encouragements:"鼓励" } as const;
type Group = keyof typeof groups;
type Draft = { value:string; original?:NodeGuidance };
type Props = {
  c:Colors; node:WorkNode; hostId:string; cwd?:string; provider?:string; edit?:(patch:Partial<WorkNode>)=>void;
};
const empty:Draft = {value:""};
const same = (a:NodeGuidance, b:NodeGuidance) => a.kind === b.kind && a.value === b.value;
const display = (item:NodeGuidance) => item.kind === "skill" && !item.value.startsWith("/") ? "/" + item.value : item.value;
function matchingSkills(skills:{name:string;description:string}[], query:string) {
  if (!query) return skills;
  const ranked:(typeof skills)[] = [[],[],[],[]];
  for (const skill of skills) {
    const name = skill.name.toLowerCase();
    if (name === query) ranked[0].push(skill);
    else if (name.startsWith(query)) ranked[1].push(skill);
    else if (name.includes(query)) ranked[2].push(skill);
    else if (skill.description.toLowerCase().includes(query)) ranked[3].push(skill);
  }
  return ranked.flat();
}

export function GuidanceFields({c,node,hostId,cwd,provider,edit}:Props) {
  const items = readNodeGuidance(node);
  const [group,setGroup] = useState<Group>(()=>!edit&&!items.constraints.length?"encouragements":"constraints");
  const [drafts,setDrafts] = useState<Record<Group,Draft>>({constraints:empty,encouragements:empty});
  const [index,setIndex] = useState(0), [dismissed,setDismissed] = useState(false), [error,setError] = useState("");
  const input = useRef<TextInput>(null), list = useRef<ScrollView>(null);
  const draft = drafts[group], entries = items[group], label = groups[group];
  const original = draft.original;
  const editing = original ? entries.findIndex(item=>same(item,original)) : -1;
  const raw = draft.value.trim(), slash = raw.startsWith("/"), showSkills = !!edit && slash && !dismissed;
  const catalog = useWorkspaceSkills({hostId,workspaceId:node.workspaceId,cwd,provider,profileId:node.profileId,enabled:showSkills,remote:!!node.remote});
  const query = raw.slice(1).trim().toLowerCase();
  const matches = showSkills ? matchingSkills(catalog.skills,query) : [];
  const selected = Math.min(index, matches.length - 1);

  function resetList() {
    setError("");
    setDismissed(false);
    setIndex(0);
    list.current?.scrollTo({y:0,animated:false});
  }
  useEffect(resetList,[hostId,node.workspaceId,node.profileId,cwd,provider]);
  function writeDraft(next:Draft) {
    setDrafts(previous=>({...previous,[group]:next}));
    resetList();
  }
  function writeEntries(next:NodeGuidance[]) {
    edit?.({...items,[group]:next,skill:""});
  }
  function commit(item:NodeGuidance) {
    if (!edit || !item.value.trim()) return;
    if (item.value.length>guidanceValueLimits[item.kind]) {
      setError("这项内容最多可填写 " + guidanceValueLimits[item.kind] + " 个字符。");
      return;
    }
    if (editing < 0 && entries.length >= maxGuidanceItems) {
      setError("每栏最多可添加 " + maxGuidanceItems + " 项。");
      return;
    }
    const alreadyRequired = group==="encouragements" && items.constraints.some(old=>same(old,item));
    if (alreadyRequired || entries.some((old,i)=>i!==editing&&same(old,item))) {
      setError(alreadyRequired?"这项已列为约束。":"本栏已有这一项。");
      return;
    }
    writeEntries(editing < 0 ? [...entries,item] : entries.map((old,i)=>i===editing?item:old));
    writeDraft(empty);
  }
  function submit() {
    if (slash) {
      const skill = matches[selected];
      if (skill) commit({kind:"skill",value:skill.name});
    } else commit({kind:"text",value:raw});
  }
  const onKeyPress:TextInputProps["onKeyPress"] = event => {
    const key = event.nativeEvent as typeof event.nativeEvent & {isComposing?:boolean;keyCode?:number;shiftKey?:boolean};
    if (key.isComposing || key.keyCode===229) return;
    if (matches.length && (key.key==="ArrowDown" || key.key==="ArrowUp")) {
      event.preventDefault();
      const next=(selected+(key.key==="ArrowDown"?1:matches.length-1))%matches.length;
      setIndex(next);
      list.current?.scrollTo({y:Math.max(0,(next-1)*42),animated:false});
    } else if (key.key==="Escape" && showSkills) {
      event.preventDefault();setDismissed(true);
    } else if (Platform.OS==="web" && key.key==="Enter" && !key.shiftKey) {
      event.preventDefault();submit();
    }
  };
  if (!edit && !items.constraints.length && !items.encouragements.length) return null;
  return <View testID="flow-node-guidance" style={{gap:8,minWidth:0}}>
    <View accessibilityRole="tablist" style={{flexDirection:"row",alignSelf:"flex-start",padding:2,gap:2,borderRadius:7,backgroundColor:c.surface0}}>
      {(Object.keys(groups) as Group[]).map(key=><Pressable key={key} accessibilityRole="tab" accessibilityLabel={groups[key]}
        aria-selected={group===key} accessibilityState={{selected:group===key}} onPress={()=>{setGroup(key);resetList();}}
        style={{paddingVertical:7,paddingHorizontal:14,borderRadius:5,backgroundColor:group===key?c.surface2:"transparent"}}>
        <Text style={{fontSize:13,color:group===key?c.foreground:c.foregroundMuted,fontWeight:group===key?"600":"400"}}>{groups[key]}</Text>
      </Pressable>)}
    </View>
    {entries.map((item,i)=><View key={JSON.stringify([item.kind,item.value])} style={{flexDirection:"row",alignItems:"flex-start",minWidth:0,gap:6}}>
      <View accessible={false} style={{width:5,height:5,marginTop:12,backgroundColor:c.foregroundMuted,borderRadius:3}}/>
      <Text selectable={!edit} style={{flex:1,minWidth:0,fontSize:13,lineHeight:19,paddingVertical:5,color:item.kind==="skill"?c.accent:c.foreground}}>{display(item)}</Text>
      {edit&&<>
        <Pressable accessibilityRole="button" accessibilityLabel={"编辑"+label+" "+(i+1)} onPress={()=>{writeDraft({original:item,value:display(item)});input.current?.focus();}} style={{padding:5}}>
          <Text style={{fontSize:12,color:c.foregroundMuted}}>编辑</Text>
        </Pressable>
        <Pressable accessibilityRole="button" accessibilityLabel={"移除"+label+" "+(i+1)} onPress={()=>{writeEntries(entries.filter((_,j)=>i!==j));if(editing===i)writeDraft(empty);}} style={{padding:5}}>
          <Text style={{fontSize:12,color:c.foregroundMuted}}>移除</Text>
        </Pressable>
      </>}
    </View>)}
    {edit&&<>
      <TextInput ref={input} accessibilityLabel={editing<0?"新增"+label:"编辑第 "+(editing+1)+" 条"+label} value={draft.value}
        placeholder={"填写"+label+"，或输入 / 选择 Skill"} placeholderTextColor={c.foregroundMuted} multiline
        maxLength={guidanceValueLimits.text} onChangeText={value=>writeDraft({...draft,value})} onKeyPress={onKeyPress}
        returnKeyType="done" submitBehavior="submit" onSubmitEditing={Platform.OS==="web"?undefined:submit}
        style={{minHeight:38,maxHeight:100,backgroundColor:c.surface0,borderWidth:1,borderRadius:6,borderColor:c.border,padding:8,
          fontSize:13,lineHeight:19,color:c.foreground,textAlignVertical:"top"}}/>
      {showSkills&&<View style={{minWidth:0,borderWidth:1,borderColor:c.border,borderRadius:6,backgroundColor:c.surface0}}>
        {matches.length ? <ScrollView ref={list} keyboardShouldPersistTaps="always" nestedScrollEnabled style={{maxHeight:168}}>
          {matches.map((skill,i)=><Pressable key={skill.name} accessibilityRole="button" accessibilityLabel={"选择 Skill "+skill.name}
            accessibilityState={{selected:selected===i}} onPress={()=>commit({kind:"skill",value:skill.name})}
            style={{height:42,paddingHorizontal:8,justifyContent:"center",backgroundColor:selected===i?c.surface2:"transparent"}}>
            <Text numberOfLines={1} style={{fontSize:13,color:c.foreground}}>{skill.name}</Text>
            {!!skill.description&&<Text numberOfLines={1} style={{fontSize:11,color:c.foregroundMuted}}>{skill.description}</Text>}
          </Pressable>)}
        </ScrollView> : <View style={{padding:8,gap:5}}>
          <Label c={c} muted>{!cwd?"选择 Workspace 后可查找 Skill。":catalog.needsProfile?"为此节点选择 Agent Profile 后可查找 Skill。":
            catalog.isLoading?"正在读取 Workspace Skill…":catalog.error??(query?"没有匹配的 Skill。":"当前 Workspace 没有可用的 Skill。")}</Label>
          {!!catalog.error&&<Row><Button c={c} title="重新读取 Skill" onPress={catalog.retry}/></Row>}
        </View>}
      </View>}
      <Row><Button c={c} title={editing<0?"添加"+label:"保存此项"} disabled={!raw||(slash&&selected<0)} onPress={submit}/>
        {slash&&<Button c={c} title="作为文字保存" onPress={()=>commit({kind:"text",value:raw})}/>}
        {editing>=0&&<Button c={c} title="取消编辑" onPress={()=>writeDraft(empty)}/>}
      </Row>
      {!!error&&<Text accessibilityRole="alert" style={{color:c.statusWarning,fontSize:12}}>{error}</Text>}
    </>}
  </View>;
}
