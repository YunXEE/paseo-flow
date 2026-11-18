import { useEffect, useState } from "react";
import { Pressable, Text, View } from "react-native";
import { checkLabels, deliveryItemSchema, newItemId, type DeliveryCheck, type DeliveryItem } from "../shared/flow";
import { Button, Field, Label, Row, type Colors } from "./flow-ui";

function parseExtensions(value:string){
  return value.split(/[\s,，]+/).filter(Boolean).map(ext=>"."+ext.replace(/^\*?\./,"").toLowerCase());
}
function Extensions({c,value,change}:{c:Colors;value:string[];change:(v:string[])=>void}){
  const [draft,setDraft]=useState(value.join(", "));
  useEffect(()=>{
    if(parseExtensions(draft).join("\n")!==value.join("\n"))setDraft(value.join(", "));
  },[draft,value]);
  return <Field c={c} title="允许的后缀（可选）" hint="例如 .md，多个用逗号分隔" value={draft}
    onChange={text=>{setDraft(text);change(parseExtensions(text));}}/>;
}
function CheckFields({c,check,change}:{c:Colors;check?:DeliveryCheck;change:(rule?:DeliveryCheck)=>void}){
  const [open,toggle]=useState(false);
  function choose(type:DeliveryCheck["type"]|undefined){
    if(type!==check?.type)change(type==="command"?{type,program:"",args:[]}:type?{type}:undefined);
    toggle(false);
  }
  return <View style={{gap:7}}>
    <Row><Button c={c} title={"校验 · "+(check?checkLabels[check.type]:"仅要求提交")} onPress={()=>toggle(!open)}/></Row>
    {open&&<Row><Button c={c} title="仅要求提交" active={!check} onPress={()=>choose(undefined)}/>
      {(Object.keys(checkLabels) as DeliveryCheck["type"][]).map(type=><Button key={type} c={c} title={checkLabels[type]} active={check?.type===type} onPress={()=>choose(type)}/>)}</Row>}
    {(check?.type==="file"||check?.type==="url")&&<>
      <Extensions c={c} value={check.extensions??[]} change={extensions=>change({...check,extensions})}/>
      {check.type==="file"&&<Row><Button c={c} title="要求文本内容" active={!!check.text} onPress={()=>change({...check,text:!check.text})}/></Row>}
      <Label c={c} muted>{check.type==="file"?"检查 Workspace 内的实际文件。可提交相对路径或 Markdown 文件链接。":"检查 HTTP(S) 地址格式和后缀。需要核对网页内容时可选命令行。"}</Label>
    </>}
    {check?.type==="command"&&<>
      <Field c={c} title="可执行程序" value={check.program} hint="例如 node" onChange={program=>change({...check,program})}/>
      <Field c={c} title="参数（每行一个）" value={check.args.join("\n")} multi hint="例如 tools/check-delivery.mjs" onChange={v=>change({...check,args:v?v.split("\n"):[]})}/>
      <Label c={c} muted>在节点 Workspace 运行。命令从标准输入读取含 value 的 JSON，退出码 0 表示通过。</Label>
    </>}
    {check?.type==="commit"&&<Label c={c} muted>在节点的 Git 仓库中核实提交哈希。</Label>}
  </View>;
}

export function Deliverables({c,items,change}:{c:Colors;items:DeliveryItem[];change:(v:DeliveryItem[])=>void}){
  const [editing,edit]=useState<string|null>(null),[json,setJson]=useState<string|null>(null),[error,setError]=useState("");
  const update=(id:string,patch:Partial<DeliveryItem>)=>change(items.map(item=>item.id===id?{...item,...patch}:item));
  function appendJson(){
    try{
      const raw=JSON.parse(json??"");
      const list=Array.isArray(raw)?raw:[raw];
      const parsed=list.map(v=>deliveryItemSchema.parse(v));
      if(!parsed.length || parsed.some(v=>!v.name.trim()))throw Error("请为每个交付项填写 name");
      const result=[...items,...parsed];
      if(result.length>64)throw Error("每个节点最多 64 项交付内容");
      if(new Set(result.map(v=>v.id)).size!==result.length)throw Error("交付项 ID 重复。省略 id 可自动生成");
      change(result);edit(null);setJson(null);setError("");
    }catch(cause){setError(cause instanceof Error?cause.message:String(cause));}
  }
  return <View style={{gap:8}}>
    <View style={{flexDirection:"row",justifyContent:"space-between",alignItems:"center"}}>
      <Label c={c}>交付内容</Label><Label c={c} muted>{items.length?items.length+" 项必交":"按项添加"}</Label>
    </View>
    {items.map((item,index)=>{
      const active=editing===item.id;
      return <View key={item.id} style={{borderWidth:1,borderColor:active?c.accent:c.border,backgroundColor:c.surface0,borderRadius:7,padding:10,gap:6}}>
        <View style={{flexDirection:"row",alignItems:"center",gap:8}}>
          <Pressable accessibilityRole="button" accessibilityLabel={"编辑交付项 "+(index+1)} accessibilityState={{expanded:active}}
            onPress={()=>edit(active?null:item.id)} style={{flex:1,minWidth:0,gap:3}}>
            <Text style={{color:c.foreground,fontWeight:"600",fontSize:13}}>{item.name||"未命名交付项"}</Text>
            {!active&&!!item.des&&<Text numberOfLines={2} style={{color:c.foregroundMuted,fontSize:12}}>{item.des}</Text>}
          </Pressable>
          {!active&&item.check&&<Text style={{color:c.accent,fontSize:11}}>{checkLabels[item.check.type]}</Text>}
          {active?<Button c={c} title="收起" onPress={()=>edit(null)}/>:<Pressable accessibilityRole="button" accessibilityLabel={"展开交付项 "+(index+1)}
            hitSlop={5} onPress={()=>edit(item.id)}><Text style={{color:c.foregroundMuted,paddingHorizontal:4}}>▾</Text></Pressable>}
        </View>
        {active&&<>
          <Field c={c} title="交付项名称" maxLength={160} value={item.name} hint="例如：文档、演示录像或设计稿链接" onChange={name=>update(item.id,{name})}/>
          <Field c={c} title="交付说明" maxLength={4000} value={item.des} autoGrow hint="告诉 Agent 应该交什么、以什么形式提交" onChange={des=>update(item.id,{des})}/>
          <View style={{flexDirection:"row",alignItems:"flex-start",gap:7}}>
            <View style={{flex:1,minWidth:0}}><CheckFields c={c} check={item.check} change={check=>update(item.id,{check})}/></View>
            <Pressable accessibilityRole="button" accessibilityLabel={"移除交付项 "+(index+1)} hitSlop={4}
              onPress={()=>{change(items.filter(v=>v.id!==item.id));edit(null);}}>
              <Text style={{color:c.foregroundMuted,fontSize:12,paddingVertical:7}}>移除</Text></Pressable>
          </View>
        </>}
      </View>;
    })}
    <Row><Button c={c} title="＋ 添加交付项" disabled={items.length>=64} onPress={()=>{
      const item={id:newItemId(),name:"",des:""};change([...items,item]);edit(item.id);setJson(null);setError("");
    }}/><Button c={c} title="从 JSON 添加" active={json!==null} onPress={()=>{setJson(json===null?"":null);setError("");edit(null);}}/></Row>
    {json!==null&&<><Field c={c} title="交付项 JSON" value={json} multi hint={'{"name":"文档","des":"请提交一份 Markdown 文档链接"}'} onChange={v=>{setJson(v);setError("");}}/>
      <Row><Button c={c} title="加入清单" disabled={!json.trim()} onPress={appendJson}/></Row>
      {!!error&&<Text selectable style={{color:c.statusDanger,fontSize:12}}>{error}</Text>}</>}
  </View>;
}
