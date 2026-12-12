import { useRef, useState } from "react";
import { Text, View } from "react-native";
import { useRpc } from "@getpaseo/plugin/client";
import { updateDecision, type Run } from "../shared/flow";
import { Button, Field, Label, Row, SectionHeader, shortTime, useFailure, type Colors } from "./flow-ui";
import { tr } from "./i18n";

type Decision = NonNullable<Run["decisions"]>[number];
type Edit = {id?:string; expectedText?:string; text:string};

export function RunDecisions({c,run,refresh}:{c:Colors;run:Run;refresh:()=>Promise<unknown>}) {
  const update=useRpc(updateDecision);
  const [edit,setEdit]=useState<Edit|null>(null);
  const [removing,setRemoving]=useState<Decision|null>(null);
  const [showSource,setShowSource]=useState<string>();
  const [busy,setBusy]=useState(false);
  const failure=useFailure();
  const sending=useRef(false);
  const decisions=run.decisions??[];
  const changed=!!edit?.id && decisions.find(row=>row.id===edit.id)?.text!==edit.expectedText;

  async function save(action:"add"|"update"|"delete", input:{id?:string;text?:string;expectedText?:string}) {
    if(sending.current)return;
    sending.current=true;setBusy(true);
    try{
      await update({run:run.id,action,...input});
      setEdit(null);setRemoving(null);
      await refresh();
    }catch(e){failure(e);}
    finally{sending.current=false;setBusy(false);}
  }
  function editRow(row?:Decision) {
    setRemoving(null);
    setEdit(row ? {id:row.id,expectedText:row.text,text:row.text} : {text:""});
  }
  const editor=edit&&<View style={{gap:6}}>
    <Field c={c} title={tr("决策内容")} value={edit.text} autoGrow minHeight={38} maxLength={2000} onChange={text=>setEdit({...edit,text})}/>
    {changed&&<Label c={c} muted>{tr("原记录已更新，请取消后重新编辑。")}</Label>}
    <Row><Button c={c} size="sm" tone="primary" title={tr("保存决策")} disabled={busy||changed||!edit.text.trim()||/[\r\n]/.test(edit.text)}
      onPress={()=>void save(edit.id?"update":"add",{...edit,text:edit.text.trim()})}/>
      <Button c={c} size="sm" tone="ghost" title={tr("取消")} disabled={busy} onPress={()=>setEdit(null)}/></Row>
    {/[\r\n]/.test(edit.text)&&<Label c={c} muted>{tr("每条决策填写一行。")}</Label>}
  </View>;

  return <View style={{gap:8}}>
    <SectionHeader c={c} title={tr("用户决策 · {v}",{v:decisions.length})}
      trailing={!edit&&!removing&&<Button c={c} size="sm" tone="primary" title={tr("新增决策")} icon="Plus" onPress={()=>editRow()}/>}/>
    {edit&&!edit.id&&editor}
    {!decisions.length&&!edit&&<Label c={c} muted>{tr("尚无决策。新增的决策会随下一轮 Flow 消息发给节点。")}</Label>}
    {decisions.map(row=>{
      const author=row.node ? run.graph.nodes.find(node=>node.id===row.node)?.name??row.node : tr("用户");
      const source=showSource===row.id && row.sourceSeq ? run.messages.find(m=>m.seq===row.sourceSeq&&m.actor==="user") : undefined;
      return <View testID={"flow-decision-"+row.id} key={row.id} style={{padding:14,gap:8,backgroundColor:c.surface1,borderWidth:1,borderColor:c.border,borderRadius:10}}>
        <Text selectable style={{color:c.foreground,fontSize:14,lineHeight:22}}>{row.text}</Text>
        <Label c={c} muted>{[author, row.visit ? tr("第 {visit} 次",{visit:row.visit}) : "",
          shortTime(row.at), row.updatedAt ? tr("用户已修改") : ""].filter(Boolean).join(" · ")}</Label>
        {showSource===row.id&&<Text selectable style={{color:c.foregroundMuted,fontSize:13}}>{source?.text??tr("本次运行记录中找不到这条原话。")}</Text>}
        {edit?.id===row.id ? editor : <View style={{flexDirection:"row",flexWrap:"wrap",alignItems:"center",gap:4}}>
          {!!row.sourceSeq&&<Button c={c} size="sm" tone="ghost" icon="MessageSquare" title={showSource===row.id?tr("收起原话"):tr("查看原话 #{sourceSeq}",{sourceSeq:row.sourceSeq})}
            onPress={()=>setShowSource(showSource===row.id?undefined:row.id)}/>}
          {removing?.id===row.id ? <View style={{flexDirection:"row",alignItems:"center",gap:8,marginLeft:"auto"}}>
            <Button c={c} size="sm" tone="ghost" title={tr("取消")} disabled={busy} onPress={()=>setRemoving(null)}/>
            <Button c={c} size="sm" tone="danger" title={tr("确认删除决策")} disabled={busy} onPress={()=>void save("delete",{id:row.id,expectedText:removing.text})}/>
          </View> : !edit&&!removing&&<View style={{flexDirection:"row",alignItems:"center",gap:4,marginLeft:"auto"}}>
            <Button c={c} size="sm" title={tr("编辑")} tone="ghost" icon="Pencil" onPress={()=>editRow(row)}/>
            <Button c={c} size="sm" title={tr("删除")} tone="ghost" icon="Trash2" onPress={()=>setRemoving(row)}/>
          </View>}
        </View>}
      </View>;
    })}
    {edit?.id&&!decisions.some(row=>row.id===edit.id)&&editor}
    {removing&&!decisions.some(row=>row.id===removing.id)&&<View style={{flexDirection:"row",alignItems:"center",gap:8}}>
      <Text style={{flex:1,minWidth:0,color:c.foregroundMuted,fontSize:12}}>{tr("该决策已被删除。")}</Text>
      <Button c={c} size="sm" tone="outline" title={tr("返回")} label={tr("该决策已删除 · 返回")} onPress={()=>setRemoving(null)}/>
    </View>}
  </View>;
}
