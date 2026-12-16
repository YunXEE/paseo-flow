import { useEffect, useRef, useState } from "react";
import { Platform, Pressable, Text, View } from "react-native";
import { checkLabels, deliveryItemSchema, newItemId, type DeliveryCheck, type DeliveryItem } from "../shared/flow";
import { Icon } from "@getpaseo/plugin/client/ui";
import { Popover } from "./popover";
import { showsFocusRing } from "./web";
import { Button, DescriptionInput, DropdownTrigger, Field, Input, Label, MenuItem, ToggleRow, key, tokens, type Colors, type Interaction } from "./flow-ui";
import { tr, trText } from "./i18n";

function parseExtensions(value:string){
  return value.split(/[\s,，]+/).filter(Boolean).map(ext=>"."+ext.replace(/^\*?\./,"").toLowerCase());
}
function Extensions({c,value,change}:{c:Colors;value:string[];change:(v:string[])=>void}){
  const [draft,setDraft]=useState(value.join(", "));
  useEffect(()=>{
    if(parseExtensions(draft).join("\n")!==value.join("\n"))setDraft(value.join(", "));
  },[draft,value]);
  return <View style={{flexDirection:"row",alignItems:"center",gap:10}}>
    <Text style={{fontSize:13,color:c.foregroundMuted}}>{tr("文件后缀")}</Text>
    <Input c={c} size="sm" style={{flex:1,minWidth:0}} accessibilityLabel={tr("允许的后缀（可选）")}
      placeholder={tr("可选，如 .md, .pdf")} value={draft}
      onChangeText={text=>{setDraft(text);change(parseExtensions(text));}}/>
  </View>;
}
const parsePaths=(value:string)=>value.split(/\r?\n/).map(line=>line.trim()).filter(Boolean);
function ScopePaths({c,value,change}:{c:Colors;value:string[];change:(v:string[]|undefined)=>void}){
  const [draft,setDraft]=useState(value.join("\n"));
  useEffect(()=>{
    if(parsePaths(draft).join("\n")!==value.join("\n"))setDraft(value.join("\n"));
  },[draft,value]);
  return <Field c={c} title={tr("允许改动的路径（可选，每行一个）")} multi hint={tr("例如 Assets/Arts/Foo\nDCC/Foo")} value={draft}
    onChange={text=>{setDraft(text);const paths=parsePaths(text);change(paths.length?paths:undefined);}}/>;
}
function JobNames({c,value,change}:{c:Colors;value:string[];change:(lines:string[])=>void}){
  const [draft,setDraft]=useState(value.join("\n"));
  return <Field c={c} title={tr("必需任务名称（每行一个）")} multi value={draft} onChange={v=>{setDraft(v);change(parsePaths(v));}}/>;
}

type CheckType=DeliveryCheck["type"];
const checkIcons:Record<CheckType,string>={file:"FileText",url:"Globe","github-pr":"GitPullRequest","github-actions":"Zap",commit:"GitCommit",command:"SquareTerminal"};
function checkTitle(check?:DeliveryCheck) {
  return !check?tr("无@@delivery"):check.type==="github-pr"?"GitHub PR":tr(checkLabels[check.type]);
}
function checkHelp(type:CheckType){
  switch(type){
    case "file":return tr("检查工作区里的实际文件。提交相对路径或 Markdown 文件链接，多个后缀用逗号分隔。");
    case "url":return tr("检查 HTTP(S) 地址格式和后缀。需要核对网页内容时可选命令行。");
    case "github-pr":return tr("只检查 GitHub PR 链接格式，不检查合并状态。");
    case "github-actions":return tr("提交 Actions 运行链接。核对当前 HEAD 和同一次运行中每个必需任务的结果。");
    case "command":return tr("在节点 Workspace 运行。命令从标准输入读取含 value 的 JSON，退出码 0 表示通过。");
    case "commit":return tr("在节点的 Git 仓库中核实提交哈希，可填多个。填写允许路径后，提交只能改动这些仓库相对路径内的文件，同名 .meta 自动允许；越界的提交、合并提交和不在当前分支上的提交会被拒收。");
  }
}
function CheckFields({c,check,change}:{c:Colors;check?:DeliveryCheck;change:(rule?:DeliveryCheck)=>void}){
  const [open,setOpen]=useState(false),anchor=useRef<View>(null);
  function choose(type?:CheckType){
    setOpen(false);
    if(type===check?.type)return;
    if(type==="github-actions")change({type,repo:"",workflow:".github/workflows/ci.yml",jobs:[]});
    else if(type==="command")change({type,program:"",args:[]});
    else change(type?{type}:undefined);
  }
  const [narrow,setNarrow]=useState(false);
  const value=checkTitle(check);
  return <>
    <View onLayout={e=>setNarrow(e.nativeEvent.layout.width<236)} style={{flexDirection:"row",alignItems:"center",gap:5,zIndex:2}}>
      <Icon name="ShieldCheck" size={17} color={c.foregroundMuted}/>
      <Text style={{fontSize:13,lineHeight:18,fontWeight:"500",color:c.foreground}}>{tr("程序校验")}</Text>
      {check&&<FormHint key={check.type} c={c} text={checkHelp(check.type)} label={tr("校验说明")}/>}
      <DropdownTrigger c={c} compact anchor={anchor} title={narrow&&check?.type==="github-actions"?"Actions":value}
        label={tr("选择校验方式，当前为{value}",{value})} open={open} onPress={()=>setOpen(!open)} style={{marginLeft:"auto",flexShrink:1}}/>
      <Popover c={c} anchor={anchor} open={open} onClose={()=>setOpen(false)} align="end" flip width={204} label={tr("校验方式")}>
        <MenuItem c={c} leading="ClipboardCheck" title={tr("仅要求提交")} selected={!check} onPress={()=>choose()}/>
        {(Object.keys(checkLabels) as CheckType[]).map(type=><MenuItem key={type} c={c} leading={checkIcons[type]}
          title={tr(checkLabels[type])} selected={check?.type===type} onPress={()=>choose(type)}/>)}
      </Popover>
    </View>
    {check&&check.type!=="github-pr"&&<>
      {(check.type==="file"||check.type==="url")&&<>
        <Extensions c={c} value={check.extensions??[]} change={extensions=>change({...check,extensions})}/>
        {check.type==="file"&&<ToggleRow c={c} muted title={tr("要求文本内容")} value={!!check.text} onChange={text=>change({...check,text})}/>}
      </>}
      {check.type==="github-actions"&&<>
        <Field c={c} title={tr("GitHub 仓库")} hint="owner/repo" value={check.repo} onChange={repo=>change({...check,repo})}/>
        <Field c={c} title={tr("工作流文件路径")} value={check.workflow} onChange={workflow=>change({...check,workflow})}/>
        <JobNames c={c} value={check.jobs} change={jobs=>change({...check,jobs})}/>
      </>}
      {check.type==="command"&&<>
        <Field c={c} title={tr("可执行程序")} value={check.program} hint={tr("例如 node")} onChange={program=>change({...check,program})}/>
        <Field c={c} title={tr("参数（每行一个）")} value={check.args.join("\n")} multi hint={tr("例如 tools/check-delivery.mjs")} onChange={v=>change({...check,args:v?v.split("\n"):[]})}/>
      </>}
      {check.type==="commit"&&<ScopePaths c={c} value={check.paths??[]} change={paths=>change(paths?{...check,paths}:{type:"commit"})}/>}
      <View style={{height:1,backgroundColor:c.border}}/>
    </>}
  </>;
}

function Action({c,icon,title,onPress,disabled=false,muted=false,iconOnly=false}:{c:Colors;icon:string;title:string;onPress:()=>void;disabled?:boolean;muted?:boolean;iconOnly?:boolean}){
  const color=muted||iconOnly?c.foregroundMuted:c.foreground;
  return <Pressable accessibilityRole="button" accessibilityLabel={title} disabled={disabled} onPress={onPress} hitSlop={3}
    style={s=>({flexDirection:"row",alignItems:"center",justifyContent:"center",gap:5,minHeight:iconOnly?20:24,
      minWidth:20,borderRadius:5,opacity:disabled?.5:1,backgroundColor:(s as Interaction).hovered||s.pressed?tokens(c).highlight:"transparent"})}>
    <Icon name={icon} size={iconOnly?18:16} color={color}/>
    {!iconOnly&&<Text style={{fontSize:muted?12:13,fontWeight:muted?"400":"500",color}}>{title}</Text>}
  </Pressable>;
}

function FormHint({c,text,label=text,hint}:{c:Colors;text:string;label?:string;hint?:string}){
  const [show,setShow]=useState<"hover"|"focus"|"tap"|null>(null);
  useEffect(()=>{
    if(show!=="tap")return;
    const timer=setTimeout(()=>setShow(null),text.length>24?10000:3000);
    return ()=>clearTimeout(timer);
  },[show,text]);
  return <>
    <Pressable accessibilityRole="button" accessibilityLabel={label} accessibilityHint={hint??text}
      aria-expanded={!!show} hitSlop={4} onHoverIn={()=>setShow("hover")} onHoverOut={()=>setShow(null)}
      onFocus={e=>{if(showsFocusRing(Platform.OS,e.currentTarget))setShow("focus");}} onBlur={()=>setShow(null)}
      onPress={()=>setShow(current=>current==="hover"?current:current==="tap"?null:"tap")}
      style={{width:20,height:20,alignItems:"center",justifyContent:"center"}}>
      <Icon name="Info" size={17} color={c.foregroundMuted}/>
    </Pressable>
    {show&&<View pointerEvents="none" style={{position:"absolute",bottom:"100%",marginBottom:4,left:0,maxWidth:"100%",
      borderRadius:6,paddingHorizontal:8,paddingVertical:4,borderWidth:1,borderColor:tokens(c).outline,backgroundColor:c.surface1}}>
      <Text style={{fontSize:12,lineHeight:17,color:c.foreground}}>{text}</Text>
    </View>}
  </>;
}

type Criterion={id:string;text:string};
const criterion=(text:string):Criterion=>({id:key(),text});
const values=(rows:Criterion[])=>rows.map(row=>row.text.trim()).filter(Boolean);
function Criteria({c,criteria,change}:{c:Colors;criteria?:string[];change:(v?:string[])=>void}){
  // Keep empty drafts and stable input keys locally. Only non-blank requirements belong to the graph.
  const [rows,setRows]=useState(()=>criteria?.map(criterion)??[]);
  const focus=useRef<string|null>(null);
  useEffect(()=>{
    setRows(current=>{
      const content=values(current);
      if(content.length===(criteria?.length??0)&&content.every((v,i)=>v===criteria?.[i]))return current;
      return criteria?.map(criterion)??[];
    });
  },[criteria]);
  function edit(next:Criterion[]){
    setRows(next);
    const content=values(next);
    if(content.length!==(criteria?.length??0)||content.some((v,i)=>v!==criteria?.[i]))change(content.length?content:undefined);
  }
  function add(){
    const row=criterion("");
    focus.current=row.id;
    setRows([...rows,row]);
  }
  return <View style={{gap:6}}>
    <View style={{flexDirection:"row",alignItems:"center",gap:5,minHeight:24,zIndex:1}}>
      <Text style={{fontWeight:"500",fontSize:14,lineHeight:20,color:c.foreground}}>{tr("验收标准")}</Text>
      <FormHint c={c} text={tr("Agent 逐条举证")} hint={tr("Agent 必须逐条举证，最多 16 条，每条 1000 字。")}/>
    </View>
    {rows.map((row,i)=><View key={row.id} style={{flexDirection:"row",alignItems:"center",minHeight:36,paddingHorizontal:10,paddingVertical:8,gap:9,borderRadius:7,backgroundColor:c.surface2}}>
      <Text style={{fontSize:12,lineHeight:17,fontWeight:"500",color:c.foregroundMuted}}>{i+1}</Text>
      <View style={{flex:1,minWidth:0}}>
        <DescriptionInput accessibilityLabel={tr("验收标准 {n}",{n:i+1})} value={row.text} placeholder={tr("例如，列出四节标题和各节字数")}
          placeholderTextColor={c.foregroundMuted} maxLength={1000} autoFocus={focus.current===row.id} lineHeight={18}
          style={{color:c.foreground,fontSize:13,padding:0,minHeight:18,outlineWidth:0}}
          onChangeText={text=>edit(rows.map(r=>r===row?{...r,text}:r))}/>
      </View>
      <Pressable accessibilityRole="button" accessibilityLabel={tr("移除标准 {n}",{n:i+1})} hitSlop={6}
        onPress={()=>edit(rows.filter(r=>r!==row))}><Icon name="X" size={14} color={c.foregroundMuted}/></Pressable>
    </View>)}
    <View style={{alignSelf:"flex-start"}}><Action c={c} icon="Plus" title={rows.length>=16?tr("最多 16 条标准"):tr("添加标准")}
      disabled={rows.length>=16} onPress={add}/></View>
  </View>;
}

function ItemEditor({c,item,index,update,remove,collapse}:{c:Colors;item:DeliveryItem;index:number;
  update:(patch:Partial<DeliveryItem>)=>void;remove:()=>void;collapse:()=>void}){
  const [naming,rename]=useState(!item.name),[open,setOpen]=useState(false),anchor=useRef<View>(null);
  const title=item.name||tr("未命名交付项");
  const divider={height:1,backgroundColor:c.border};
  return <View style={{gap:12,padding:14}}>
    <View style={{gap:6}}>
      <View style={{flexDirection:"row",alignItems:"center",gap:8}}>
        {naming?<Input c={c} flush autoFocus accessibilityLabel={tr("交付项名称")} maxLength={160} value={item.name}
          placeholder={tr("例如：文档、演示录像或设计稿链接")} onChangeText={name=>update({name})} onBlur={()=>rename(false)}
          onSubmitEditing={()=>rename(false)} style={{flex:1,minWidth:0}} inputStyle={{fontSize:16,fontWeight:"500",lineHeight:23,padding:0}}/>:
          <Pressable accessibilityRole="button" accessibilityLabel={tr("编辑交付项 {v}",{v:index+1})} onPress={()=>rename(true)}
            style={{flexDirection:"row",alignItems:"center",flex:1,minWidth:0,gap:8}}>
            <Text style={{color:c.foreground,fontWeight:"500",fontSize:16,lineHeight:23,flexShrink:1}}>{title}</Text>
            <Icon name="PencilLine" size={14} color={c.foregroundMuted}/>
          </Pressable>}
        <View ref={anchor} collapsable={false}>
          <Action c={c} iconOnly icon="Ellipsis" title={tr("{name}更多操作",{name:title})} onPress={()=>setOpen(true)}/>
        </View>
        <Popover c={c} open={open} anchor={anchor} align="end" flip width={194} onClose={()=>setOpen(false)} label={tr("{name}更多操作",{name:title})}>
          <MenuItem c={c} leading="PencilLine" title={tr("重命名")} onPress={()=>{setOpen(false);rename(true);}}/>
          <MenuItem c={c} leading="Trash2" destructive title={tr("移除交付项")} onPress={remove}/>
        </Popover>
        <Action c={c} iconOnly icon="ChevronUp" title={tr("收起交付项 ")+(index+1)} onPress={collapse}/>
      </View>
      <DescriptionInput accessibilityLabel={tr("交付说明")} maxLength={4000} value={item.des} lineHeight={22}
        onChangeText={des=>update({des})} placeholder={tr("告诉 Agent 应该交什么、以什么形式提交")} placeholderTextColor={c.foregroundMuted}
        style={{padding:0,fontSize:14,minHeight:22,color:c.foreground,outlineWidth:0}}/>
    </View>
    <View style={divider}/>
    <Criteria c={c} criteria={item.criteria} change={criteria=>update({criteria})}/>
    <View style={divider}/>
    <View style={{gap:10}}>
      <CheckFields c={c} check={item.check} change={check=>update({check})}/>
      <ToggleRow c={c} icon="Users" title={tr("人工验收")} value={item.manualReview??!item.check} onChange={manualReview=>update({manualReview})}/>
      {item.manualReview===undefined&&!item.check&&<Label c={c} muted>{tr("沿用旧规则，未校验的交付由人工或后续判断节点确认。")}</Label>}
    </View>
  </View>;
}

export function Deliverables({c,items,change}:{c:Colors;items:DeliveryItem[];change:(v:DeliveryItem[])=>void}){
  const [editing,edit]=useState<string|null>(items[0]?.id??null),[json,setJson]=useState<string|null>(null),[error,setError]=useState("");
  const update=(id:string,patch:Partial<DeliveryItem>)=>change(items.map(item=>item.id===id?{...item,...patch}:item));
  function appendJson(){
    try{
      const raw=JSON.parse(json??"");
      const list=Array.isArray(raw)?raw:[raw];
      const parsed=list.map(v=>deliveryItemSchema.parse(v));
      if(!parsed.length || parsed.some(v=>!v.name.trim()))throw Error(tr("请为每个交付项填写 name"));
      const result=[...items,...parsed];
      if(result.length>64)throw Error(tr("每个节点最多 64 项交付内容"));
      if(new Set(result.map(v=>v.id)).size!==result.length)throw Error(tr("交付项 ID 重复。省略 id 可自动生成"));
      change(result);edit(null);setJson(null);setError("");
    }catch(cause){setError(trText(cause instanceof Error?cause.message:String(cause)));}
  }
  function add(){
    const item={id:newItemId(),name:"",des:"",manualReview:false};
    change([...items,item]);edit(item.id);setJson(null);setError("");
  }
  return <View style={{gap:10}}>
    {items.map((item,index)=>{
      const active=editing===item.id;
      const summary=item.check?checkTitle(item.check):item.criteria?.length?tr("{n} 条标准",{n:item.criteria.length}):"";
      return <View key={item.id} style={{borderWidth:1,borderColor:tokens(c).outline,borderRadius:active?12:10}}>
        {active?<ItemEditor c={c} item={item} index={index} update={patch=>update(item.id,patch)} collapse={()=>edit(null)}
          remove={()=>{change(items.filter(v=>v.id!==item.id));edit(null);}}/>:
          <Pressable accessibilityRole="button" accessibilityLabel={tr("展开交付项 ")+(index+1)} accessibilityState={{expanded:false}}
            onPress={()=>edit(item.id)} style={{flexDirection:"row",alignItems:"center",gap:8,paddingHorizontal:14,paddingVertical:12}}>
            <Text style={{flex:1,minWidth:0,color:c.foreground,fontSize:14,lineHeight:20,fontWeight:"500"}}>{item.name||tr("未命名交付项")}</Text>
            {!!item.manualReview&&<Icon name="Users" size={15} color={c.foregroundMuted}/>}
            {!!summary&&<Text numberOfLines={1} style={{maxWidth:"50%",color:c.foregroundMuted,fontSize:12,lineHeight:17}}>{summary}</Text>}
            <Icon name="ChevronDown" size={17} color={c.foregroundMuted}/>
          </Pressable>}
      </View>;
    })}
    <View style={{flexDirection:"row",flexWrap:"wrap",alignItems:"center",justifyContent:"space-between",gap:6,paddingVertical:2}}>
      <Action c={c} icon="Plus" title={tr("添加交付项")} disabled={items.length>=64} onPress={add}/>
      <Action c={c} icon="Braces" title={tr("从 JSON 添加")} muted onPress={()=>{setJson(json===null?"":null);setError("");edit(null);}}/>
    </View>
    {json!==null&&<><Field c={c} title={tr("交付项 JSON")} value={json} multi hint={tr("{\"name\":\"文档\",\"des\":\"请提交一份 Markdown 文档链接\"}")} onChange={v=>{setJson(v);setError("");}}
        trailing={<Button c={c} size="sm" tone="outline" title={tr("加入清单")} disabled={!json.trim()} onPress={appendJson}/>}/>
      {!!error&&<Text selectable style={{color:c.statusDanger,fontSize:12}}>{error}</Text>}</>}
  </View>;
}
