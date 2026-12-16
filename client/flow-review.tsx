import {useState} from "react";
import {Text,View} from "react-native";
import {attentionLabels,humanAction,reviseDelivery,type Run,type WorkNode} from "../shared/flow";
import {Button,Field,Group,Label,ToggleRow,phaseTones,useFailure,type Colors} from "./flow-ui";
import {Deliverables} from "./flow-deliverables";
import {SubmissionEvidence} from "./flow-node-history";
import {nodeHost,useHostRpc} from "./owner-rpc";
import {tr} from "./i18n";

type Props={c:Colors;run:Run;node:WorkNode;refresh:()=>Promise<unknown>};
function useSubmit(refresh:Props["refresh"]){
  const failure=useFailure(),[busy,setBusy]=useState(false);
  async function submit(task:()=>Promise<unknown>){
    if(busy)return;
    setBusy(true);
    try{await task();await refresh();}catch(error){failure(error);}finally{setBusy(false);}
  }
  return {busy,submit};
}
function KeyField({c,value,change}:{c:Colors;value:string;change:(value:string)=>void}){
  return <Field c={c} title={tr("维护者密钥")} secure hint={tr("执行主机上的 review.key，仅用于本次操作")} maxLength={128} value={value} onChange={change}/>;
}

export function Review({c,run,node,refresh}:Props){
  const {busy,submit}=useSubmit(refresh);
  const act=useHostRpc(humanAction,nodeHost(run,node.id));
  const state=run.states[node.id],pending=state.pendingSubmission!;
  const [items,setItems]=useState<string[]>([]),[note,setNote]=useState<string|null>(null),[key,setKey]=useState("");
  const required=(node.deliverables??[]).filter(i=>i.manualReview);
  const base={run:run.id,node:node.id,visit:state.visit,submissionId:pending.id};
  return <>
    {required.map(i=><ToggleRow key={i.id} c={c} title={tr("验收 · {name}",{name:i.name})} value={items.includes(i.id)}
      onChange={on=>setItems(on?[...items,i.id]:items.filter(id=>id!==i.id))}/>)}
    {required.length>0&&note===null&&<KeyField c={c} value={key} change={setKey}/>}
    {note===null?<Group>
      <Button c={c} title={tr("确认交付")} tone="primary" icon="Check" grow disabled={busy||required.length!==items.length||!!required.length&&!key.trim()}
        onPress={()=>void submit(()=>act({...base,action:"accept",reviewed:items,ownerKey:key.trim()||undefined}))}/>
      <Button c={c} title={tr("要求修改")} icon="Reply" grow disabled={busy} onPress={()=>setNote("")}/>
    </Group>:<>
      <Field c={c} title={tr("退回原因")} multi value={note} maxLength={4000} onChange={setNote}/>
      <Group><Button c={c} title={tr("退回原执行者")} tone="primary" grow disabled={busy||!note.trim()}
        onPress={()=>void submit(()=>act({...base,action:"return",suggestion:note.trim()}))}/>
      <Button c={c} title={tr("取消")} grow onPress={()=>setNote(null)}/></Group>
    </>}
  </>;
}

export function DeliveryDetails({c,run,node,refresh}:Props) {
  const s=run.states[node.id],version=s.requirementsVersion??1;
  const revise=useHostRpc(reviseDelivery,nodeHost(run,node.id));
  const {busy,submit}=useSubmit(refresh);
  const [items,change]=useState(node.deliverables??[]),[editing,edit]=useState(false);
  const [key,setKey]=useState(""),[reason,setReason]=useState(""),[preview,show]=useState(false);
  const round=s.rounds?.find(v=>v.visit===s.visit);
  const possible=run.status==="active"&&!run.replica&&!node.remote&&s.visit>0&&["running","waiting","blocked"].includes(s.phase)&&!s.archived;
  const next=node.next.map(id=>run.graph.nodes.find(n=>n.id===id)?.name).join(" · ");
  return <View style={{gap:8}}>
    {!!round&&<Label c={c} muted>{tr("工作区第 {n} 轮 · 交付要求 v{version}",{n:round.round,version})}</Label>}
    {(s.phase==="running"||s.phase==="waiting")&&!!s.questions?.length&&<View style={{gap:4}}>
      <Label c={c}><Text style={{color:phaseTones(c).waiting}}>{tr(attentionLabels.reply)}</Text> · {tr("请在 Paseo 原会话回复")}</Label>
      {s.questions.map(q=><Text key={q.id} selectable style={{color:c.foreground}}>{q.text}</Text>)}
    </View>}
    {s.returned?.map(({candidate,note})=><Returned key={candidate.id} c={c} run={run} node={node} candidate={candidate} note={note}/>)}
    {possible&&(!editing?<Button c={c} size="sm" tone="outline" title={tr("修改本次交付要求")} onPress={()=>edit(true)}/>:
      <View style={{gap:10,padding:12,borderRadius:10,borderWidth:1,borderColor:c.border}}>
        <Label c={c}>{tr("只影响本次运行，待验收的交付会退回。阻断节点仍需重试。")}</Label>
        {!!next&&<Label c={c} muted>{tr("直接下游 · {next}",{next})}</Label>}
        {!preview?<><Deliverables c={c} items={items} change={change}/>
          <Field c={c} title={tr("修改原因")} value={reason} onChange={setReason} maxLength={2000} multi/>
          <Button c={c} title={tr("预览变更")} disabled={!reason.trim()||!items.length||JSON.stringify(items)===JSON.stringify(node.deliverables??[])} onPress={()=>show(true)}/>
        </>:<>
          <Label c={c}>{tr("变更前")} · v{version}</Label>
          <Text selectable style={{color:c.foregroundMuted}}>{JSON.stringify(node.deliverables??[],null,2)}</Text>
          <Label c={c}>{tr("变更后")} · v{version+1}</Label>
          <Text selectable style={{color:c.foreground}}>{JSON.stringify(items,null,2)}</Text>
          <Label c={c}>{reason}</Label>
          <KeyField c={c} value={key} change={setKey}/>
          <Button c={c} title={tr("确认修改本次要求")} tone="primary" disabled={busy||!key.trim()} onPress={()=>void submit(()=>revise({
            run:run.id,node:node.id,visit:s.visit,version,candidate:s.pendingSubmission?.id,items,reason,ownerKey:key.trim()
          }))}/>
          <Button c={c} title={tr("继续编辑")} onPress={()=>show(false)}/>
        </>}
        <Button c={c} title={tr("取消")} onPress={()=>{edit(false);show(false);change(node.deliverables??[]);setReason("");setKey("");}}/>
      </View>)}
  </View>;
}
function Returned({c,run,node,candidate,note}:Pick<Props,"c"|"run"|"node">&{
  candidate:NonNullable<Run["states"][string]["pendingSubmission"]>;note:string;
}){
  const [open,toggle]=useState(false);
  return <>
    <Button c={c} size="sm" tone="ghost" title={tr("退回稿 · {note}",{note})} icon={open?"ChevronUp":"ChevronDown"} onPress={()=>toggle(!open)}/>
    {open&&<><Text selectable style={{color:c.foregroundMuted}}>{candidate.summary}</Text>
      <SubmissionEvidence c={c} run={run} node={node} record={{visit:candidate.visit,receipts:candidate.receipts??[],artifacts:candidate.artifacts??[]}}/></>}
  </>;
}
