import { Text, useFlowTheme } from "./flow-theme";
import { useEffect, useMemo, useRef, useState } from "react";
import { Platform, Pressable, ScrollView, View, type TextInputProps } from "react-native";
import { guidanceValueLimits, maxGuidanceItems, readNodeGuidance, type NodeGuidance, type WorkNode } from "../shared/flow";
import { useWorkspaceSkills } from "./flow-skill-catalog";
import { Popover } from "./popover";
import { AddRow, Button, Input, MenuItem, Row, Segmented, ToggleRow, mono, type Colors } from "./flow-ui";
import { tr } from "./i18n";

const groups = { constraints:"约束", encouragements:"鼓励" } as const;
export type GuidanceGroup = keyof typeof groups;
type Group = GuidanceGroup;
// `only` shows one list, chosen by a tab outside, in place of the lists' own switch.
type Props = {
  c:Colors; node:WorkNode; hostId:string; cwd?:string; provider?:string; edit?:(patch:Partial<WorkNode>)=>void; only?:Group;
};
const same = (a:NodeGuidance, b:NodeGuidance) => a.kind === b.kind && a.value.trim() === b.value.trim();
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

export function GuidanceFields({c,node,hostId,cwd,provider,edit,only}:Props) {
  const editable = !!edit;
  const {skill,constraints,encouragements}=node;
  const items=useMemo(()=>!editable||skill
    ? readNodeGuidance({skill,constraints,encouragements})
    : {constraints:constraints??[],encouragements:encouragements??[]},[editable,skill,constraints,encouragements]);
  const [chosen,setGroup] = useState<Group>(()=>!edit&&!items.constraints.length?"encouragements":"constraints");
  const group = only ?? chosen;
  const [active,setActive] = useState<NodeGuidance|null>(null);
  const [index,setIndex] = useState(0), [dismissed,setDismissed] = useState(false), [error,setError] = useState("");
  const list = useRef<ScrollView>(null);
  const anchor=useRef<View>(null),{touch}=useFlowTheme();
  const [menu,setMenu]=useState<NodeGuidance|null>(null);
  const entries = items[group], label = tr(groups[group]);
  const menuIndex=menu&&editable?entries.indexOf(menu):-1;
  const editing = active ? entries.indexOf(active) : -1;
  const item = entries[editing];
  const raw = item?.value.trim()??"";
  const showSkills = editable && item?.kind==="text" && raw.startsWith("/") && !dismissed;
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
  function openItem(next:NodeGuidance|null) {
    setMenu(null);
    setActive(next);
    resetList();
  }
  function writeEntries(next:NodeGuidance[]) {
    edit?.({...items,[group]:next,skill:""});
  }
  function addItem() {
    if (!edit || entries.length>=maxGuidanceItems) return;
    const next:NodeGuidance={kind:"text",value:""};
    writeEntries([...entries,next]);
    openItem(next);
  }
  function duplicateMessage(next:NodeGuidance) {
    if (!next.value.trim()) return "";
    if (group==="encouragements" && items.constraints.some(old=>same(old,next))) return tr("这项已列为约束。");
    return entries.some((old,i)=>i!==editing&&same(old,next))?tr("本栏已有这一项。"):"";
  }
  function updateItem(next:NodeGuidance, keepOpen=true) {
    writeEntries(entries.map((old,i)=>i===editing?next:old));
    openItem(keepOpen?next:null);
  }
  function chooseSkill(value:string) {
    const next:NodeGuidance={kind:"skill",value};
    const notice = value.length>guidanceValueLimits.skill?tr("这项 Skill 名称过长。"):duplicateMessage(next);
    if (notice) {setError(notice);return;}
    updateItem(next,false);
  }
  function removeItem(i:number) {
    writeEntries(entries.filter((_,j)=>i!==j));
    if(editing===i)openItem(null);
  }
  const onKeyPress:TextInputProps["onKeyPress"] = event => {
    const key = event.nativeEvent as typeof event.nativeEvent & {isComposing?:boolean;keyCode?:number;shiftKey?:boolean};
    if (key.isComposing || key.keyCode===229) return;
    if (matches.length && (key.key==="ArrowDown" || key.key==="ArrowUp")) {
      event.preventDefault();
      const next=(selected+(key.key==="ArrowDown"?1:matches.length-1))%matches.length;
      setIndex(next);
      list.current?.scrollTo({y:Math.max(0,(next-1)*44),animated:false});
    } else if (key.key==="Escape" && showSkills) {
      event.preventDefault();setDismissed(true);
    } else if (Platform.OS==="web" && key.key==="Enter" && !key.shiftKey && selected>=0) {
      event.preventDefault();chooseSkill(matches[selected].name);
    }
  };
  if (!edit && !items.constraints.length && !items.encouragements.length && !node.encourageSubagents) return null;
  const notice=error || (item && duplicateMessage(item));
  return <View testID="flow-node-guidance" style={{gap:8,minWidth:0}}>
    {!only&&<Segmented<Group> c={c} size="sm" value={group} onChange={key=>{if(group!==key){setGroup(key);openItem(null);}}}
      items={(Object.keys(groups) as Group[]).map(key=>({key,title:tr(groups[key])}))}/>}
    {group==="encouragements"&&<View style={{paddingVertical:6}}>
      <ToggleRow c={c} title={tr("鼓励使用子代理")} value={!!node.encourageSubagents} disabled={!edit}
        onChange={on=>edit?.({encourageSubagents:on||undefined})}/>
    </View>}
    {entries.map((entry,i)=>i===editing?<View key={i} style={{gap:6}}>
      <Input c={c} autoFocus accessibilityLabel={tr("编辑第 {v} 条{label}",{v:(i+1),label})} value={display(entry)}
        placeholder={tr("填写{label}，或输入 / 选择 Skill",{label})} multiline
        maxLength={guidanceValueLimits.text} onChangeText={value=>updateItem({kind:"text",value})} onKeyPress={onKeyPress}
        inputStyle={{minHeight:46,maxHeight:120}}/>
      {showSkills&&<View style={{minWidth:0,borderWidth:1,borderColor:c.border,borderRadius:6,backgroundColor:c.surface0}}>
        {matches.length ? <ScrollView ref={list} keyboardShouldPersistTaps="always" nestedScrollEnabled style={{maxHeight:168}}>
          {matches.map((skill,j)=><Pressable key={skill.name} accessibilityRole="button" accessibilityLabel={tr("选择 Skill {name}",{name:skill.name})}
            accessibilityState={{selected:selected===j}} onPress={()=>chooseSkill(skill.name)}
            style={{minHeight:44,paddingHorizontal:8,justifyContent:"center",backgroundColor:selected===j?c.surface2:"transparent"}}>
            <Text numberOfLines={1} style={{fontSize:14,color:c.foreground}}>{skill.name}</Text>
            {!!skill.description&&<Text numberOfLines={1} style={{fontSize:12,color:c.foregroundMuted}}>{skill.description}</Text>}
          </Pressable>)}
        </ScrollView> : <View style={{padding:8,gap:4}}>
          <View style={{flexDirection:"row",alignItems:"center",gap:8}}>
            <Text style={{flex:1,minWidth:0,color:c.foregroundMuted,fontSize:12,lineHeight:17}}>{!cwd?tr("选择 Workspace 后可查找 Skill。"):catalog.noConversation?tr("Skill 要从这个 Workspace 里已有的 Agent 会话读取，目前还没有可用的会话。"):
              catalog.isLoading?tr("正在读取 Workspace Skill…"):catalog.error??(query?tr("没有匹配的 Skill。"):tr("当前 Workspace 没有可用的 Skill。"))}</Text>
            {!!catalog.error&&<Button c={c} size="sm" tone="ghost" icon="RotateCw" title={tr("重新读取 Skill")} onPress={catalog.retry}/>}
          </View>
        </View>}
      </View>}
      <Row><Button c={c} size="sm" title={tr("收起此项")} onPress={()=>openItem(null)}/>
        <Button c={c} size="sm" tone="ghost" icon="Trash2" title={tr("移除此项{label}",{label})} onPress={()=>removeItem(i)}/></Row>
      {!!notice&&<Text accessibilityRole="alert" style={{color:c.statusWarning,fontSize:12}}>{notice}</Text>}
    </View>:<View key={i} style={{flexDirection:"row",alignItems:"flex-start",minWidth:0,gap:6}}>
      <View accessible={false} style={{width:6,height:6,marginTop:12,backgroundColor:c.foregroundMuted,borderRadius:9999}}/>
      <Text selectable={!edit} style={{flex:1,minWidth:0,fontSize:14,lineHeight:19,paddingVertical:4,color:c.foreground,
        fontFamily:entry.kind==="skill"?mono:undefined}}>{display(entry).trim()?display(entry):tr("空白{label}",{label})}</Text>
      {edit&&<View ref={menuIndex===i?anchor:undefined} collapsable={false}>
        <Button c={c} size="sm" tone="ghost" iconOnly icon="EllipsisVertical" title={tr("{label} {v} 的操作",{label,v:i+1})}
          held={menuIndex===i} onPress={()=>setMenu(menuIndex===i?null:entry)}/>
      </View>}
    </View>)}
    {edit&&<Popover c={c} anchor={anchor} open={menuIndex>=0} onClose={()=>setMenu(null)}
      align="end" width={200} sheet={touch} dim={touch} label={tr("{label} {v} 的操作",{label,v:menuIndex+1})}>
      {menuIndex>=0&&<>
        <MenuItem c={c} leading="Pencil" title={tr("编辑{label} {v}",{label,v:menuIndex+1})} onPress={()=>openItem(menu)}/>
        <MenuItem c={c} leading="Trash2" title={tr("移除{label} {v}",{label,v:menuIndex+1})}
          onPress={()=>{setMenu(null);removeItem(menuIndex);}}/>
      </>}
    </Popover>}
    {edit&&<AddRow c={c} title={tr("添加{label}",{label})} disabled={entries.length>=maxGuidanceItems} onPress={addItem}/>}
  </View>;
}
