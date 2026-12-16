import { useEffect, useState } from "react";
import { Pressable, Text, View } from "react-native";
import { checkLabels, deliveryItemSchema, newItemId, type DeliveryCheck, type DeliveryItem } from "../shared/flow";
import { AddRow, Button, Field, Label, Row, SectionHeader, ToggleRow, type Colors } from "./flow-ui";
import { tr, trText } from "./i18n";

function parseExtensions(value:string){
  return value.split(/[\s,，]+/).filter(Boolean).map(ext=>"."+ext.replace(/^\*?\./,"").toLowerCase());
}
function Extensions({c,value,change}:{c:Colors;value:string[];change:(v:string[])=>void}){
  const [draft,setDraft]=useState(value.join(", "));
  useEffect(()=>{
    if(parseExtensions(draft).join("\n")!==value.join("\n"))setDraft(value.join(", "));
  },[draft,value]);
  return <Field c={c} title={tr("允许的后缀（可选）")} hint={tr("例如 .md，多个用逗号分隔")} value={draft}
    onChange={text=>{setDraft(text);change(parseExtensions(text));}}/>;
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
function CheckFields({c,check,change}:{c:Colors;check?:DeliveryCheck;change:(rule?:DeliveryCheck)=>void}){
  function choose(type:DeliveryCheck["type"]|undefined){
    if(type!==check?.type)change(type==="github-actions"?{type,repo:"",workflow:".github/workflows/ci.yml",jobs:[]}:type==="command"?{type,program:"",args:[]}:type?{type}:undefined);
  }
  return <View style={{gap:7}}>
    <Label c={c} muted>{tr("校验方式")}</Label>
    <Row><Button c={c} size="sm" tone="outline" title={tr("仅要求提交")} active={!check} onPress={()=>choose(undefined)}/>
      {(Object.keys(checkLabels) as DeliveryCheck["type"][]).map(type=><Button key={type} c={c} size="sm" tone="outline" title={tr(checkLabels[type])} active={check?.type===type} onPress={()=>choose(type)}/>)}</Row>
    {(check?.type==="file"||check?.type==="url")&&<>
      <Extensions c={c} value={check.extensions??[]} change={extensions=>change({...check,extensions})}/>
      {check.type==="file"&&<ToggleRow c={c} title={tr("要求文本内容")} value={!!check.text} onChange={text=>change({...check,text})}/>}
      <Label c={c} muted>{check.type==="file"?tr("检查 Workspace 内的实际文件。可提交相对路径或 Markdown 文件链接。"):tr("检查 HTTP(S) 地址格式和后缀。需要核对网页内容时可选命令行。")}</Label>
    </>}
    {check?.type==="github-actions"&&<>
      <Field c={c} title={tr("GitHub 仓库")} hint="owner/repo" value={check.repo} onChange={repo=>change({...check,repo})}/>
      <Field c={c} title={tr("工作流文件路径")} value={check.workflow} onChange={workflow=>change({...check,workflow})}/>
      <JobNames c={c} value={check.jobs} change={jobs=>change({...check,jobs})}/>
      <Label c={c} muted>{tr("提交 Actions 运行链接。核对当前 HEAD 和同一次运行中每个必需任务的结果。")}</Label>
    </>}
    {check?.type==="command"&&<>
      <Field c={c} title={tr("可执行程序")} value={check.program} hint={tr("例如 node")} onChange={program=>change({...check,program})}/>
      <Field c={c} title={tr("参数（每行一个）")} value={check.args.join("\n")} multi hint={tr("例如 tools/check-delivery.mjs")} onChange={v=>change({...check,args:v?v.split("\n"):[]})}/>
      <Label c={c} muted>{tr("在节点 Workspace 运行。命令从标准输入读取含 value 的 JSON，退出码 0 表示通过。")}</Label>
    </>}
    {check?.type==="commit"&&<>
      <ScopePaths c={c} value={check.paths??[]} change={paths=>change(paths?{...check,paths}:{type:"commit"})}/>
      <Label c={c} muted>{tr("在节点的 Git 仓库中核实提交哈希，可填多个。填写允许路径后，提交只能改动这些仓库相对路径内的文件，同名 .meta 自动允许；越界的提交、合并提交和不在当前分支上的提交会被拒收。")}</Label>
    </>}
  </View>;
}

function Criteria({item,c,update}:{item:DeliveryItem;c:Colors;update:(patch:Partial<DeliveryItem>)=>void}){
  const [draft,setDraft]=useState(item.criteria?.join("\n")??"");
  return <>
    <Field c={c} title={tr("验收标准（每行一条）")} hint={tr("例如，列出四节标题和各节字数")} multi value={draft}
      onChange={text=>{setDraft(text);const lines=parsePaths(text);update({criteria:lines.length?lines:undefined});}}/>
    <Label c={c} muted>{tr("Agent 必须逐条举证，最多 16 条，每条 1000 字。")}</Label>
    <ToggleRow c={c} title={tr("需要人工验收")} value={item.manualReview??!item.check} onChange={manualReview=>update({manualReview})}/>
    <Label c={c} muted>{item.manualReview===undefined?tr("沿用旧规则，未校验的交付由人工或后续判断节点确认。"):
      item.manualReview?tr("程序检查通过后，仍需本人勾选这一项。"):tr("提交满足标准且通过已配置的检查后自动流转。")}</Label>
  </>;
}

export function Deliverables({c,items,change}:{c:Colors;items:DeliveryItem[];change:(v:DeliveryItem[])=>void}){
  const [editing,edit]=useState<string|null>(null),[json,setJson]=useState<string|null>(null),[error,setError]=useState("");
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
  return <View style={{gap:8}}>
    <SectionHeader c={c} title={tr("交付内容")} detail={items.length?tr("{v} 项必交",{v:items.length}):tr("按项添加")}
      trailing={<Button c={c} size="sm" tone="ghost" icon="Braces" title={tr("从 JSON 添加")} active={json!==null} onPress={()=>{setJson(json===null?"":null);setError("");edit(null);}}/>}/>
    {json!==null&&<><Field c={c} title={tr("交付项 JSON")} value={json} multi hint={tr("{\"name\":\"文档\",\"des\":\"请提交一份 Markdown 文档链接\"}")} onChange={v=>{setJson(v);setError("");}}
        trailing={<Button c={c} size="sm" tone="outline" title={tr("加入清单")} disabled={!json.trim()} onPress={appendJson}/>}/>
      {!!error&&<Text selectable style={{color:c.statusDanger,fontSize:12}}>{error}</Text>}</>}
    {items.map((item,index)=>{
      const active=editing===item.id;
      return <View key={item.id} style={{borderWidth:1,borderColor:active?c.accent:c.border,backgroundColor:c.surface0,borderRadius:10}}>
        <View style={{flexDirection:"row",alignItems:"center",gap:2,paddingRight:4}}>
          <Pressable accessibilityRole="button" accessibilityLabel={tr("编辑交付项 {v}",{v:(index+1)})} accessibilityState={{expanded:active}}
            onPress={()=>edit(active?null:item.id)} style={{flex:1,minWidth:0,flexDirection:"row",alignItems:"center",gap:8,paddingVertical:10,paddingLeft:12}}>
            <View style={{flex:1,minWidth:0,gap:3}}>
              <Text style={{color:c.foreground,fontWeight:"500",fontSize:13}}>{item.name||tr("未命名交付项")}</Text>
              {!active&&!!item.des&&<Text numberOfLines={2} style={{color:c.foregroundMuted,fontSize:12}}>{item.des}</Text>}
            </View>
            {!active&&item.manualReview&&<Label c={c} muted>{tr("人工验收")}</Label>}
            {!active&&item.check&&<View style={{paddingHorizontal:8,borderRadius:999,borderWidth:1,borderColor:c.border}}>
              <Text numberOfLines={1} style={{color:c.foregroundMuted,fontSize:11,lineHeight:18}}>{tr(checkLabels[item.check.type])}</Text></View>}
          </Pressable>
          {active&&<Button c={c} size="sm" tone="ghost" iconOnly icon="Trash2" title={tr("移除交付项 {v}",{v:(index+1)})}
            onPress={()=>{change(items.filter(v=>v.id!==item.id));edit(null);}}/>}
          <Button c={c} size="sm" tone="ghost" iconOnly icon={active?"ChevronUp":"ChevronDown"} title={(active?tr("收起交付项 "):tr("展开交付项 "))+(index+1)}
            onPress={()=>edit(active?null:item.id)}/>
        </View>
        {active&&<View style={{gap:8,paddingHorizontal:12,paddingBottom:12}}>
          <Field c={c} title={tr("交付项名称")} maxLength={160} value={item.name} hint={tr("例如：文档、演示录像或设计稿链接")} onChange={name=>update(item.id,{name})}/>
          <Field c={c} title={tr("交付说明")} maxLength={4000} value={item.des} autoGrow hint={tr("告诉 Agent 应该交什么、以什么形式提交")} onChange={des=>update(item.id,{des})}/>
          <Criteria c={c} item={item} update={patch=>update(item.id,patch)}/>
          <CheckFields c={c} check={item.check} change={check=>update(item.id,{check})}/>
        </View>}
      </View>;
    })}
    <AddRow c={c} title={tr("添加交付项")} disabled={items.length>=64} onPress={()=>{
      const item={id:newItemId(),name:"",des:"",manualReview:false};change([...items,item]);edit(item.id);setJson(null);setError("");
    }}/>
  </View>;
}
