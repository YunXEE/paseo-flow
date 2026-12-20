import { Text } from "./flow-theme";
import { Icon } from "./flow-icon";
import {useRef,useState} from "react";
import { View } from "react-native";
import { Markdown } from "@getpaseo/plugin/client/ui";
import type {PluginHostNavigationActions} from "@getpaseo/plugin/client";
import {attentionLabels,humanAction,isWaitingForJoin,reviseDelivery,type Run,type WorkNode} from "../shared/flow";
import {Button,Card,Field,Group,Label,useFailure,type Colors} from "./flow-ui";
import {Deliverables} from "./flow-deliverables";
import {SubmissionEvidence} from "./flow-node-history";
import {nodeHost,useHostRpc} from "./owner-rpc";
import {tr} from "./i18n";

type Props={c:Colors;run:Run;node:WorkNode;refresh:()=>Promise<unknown>};
function useSubmit(refresh:Props["refresh"]){
  const failure=useFailure(),lock=useRef(false),[busy,setBusy]=useState(false);
  async function submit(task:()=>Promise<unknown>){
    if(lock.current)return;
    lock.current=true;
    setBusy(true);
    try{await task();await refresh();}catch(error){failure(error);}finally{lock.current=false;setBusy(false);}
  }
  return {busy,submit};
}

export function Review({c,run,node,refresh}:Props){
  const {busy,submit}=useSubmit(refresh);
  const act=useHostRpc(humanAction,nodeHost(run,node.id));
  const state=run.states[node.id],pending=state.pendingSubmission!;
  const [note,setNote]=useState<string|null>(null);
  const base={run:run.id,node:node.id,visit:state.visit,submissionId:pending.id};
  return <>
    {note===null?<Group>
      <Button c={c} title={tr("确认交付")} tone="primary" icon="Check" grow disabled={busy}
        onPress={()=>void submit(()=>act({...base,action:"accept"}))}/>
      <Button c={c} title={tr("要求修改")} icon="Reply" grow disabled={busy} onPress={()=>setNote("")}/>
    </Group>:<>
      <Field c={c} title={tr("退回原因")} multi value={note} maxLength={4000} onChange={setNote}/>
      <Group><Button c={c} title={tr("确认退回")} tone="primary" grow disabled={busy||!note.trim()}
        onPress={()=>void submit(()=>act({...base,action:"return",suggestion:note.trim()}))}/>
      <Button c={c} title={tr("取消")} grow onPress={()=>setNote(null)}/></Group>
    </>}
  </>;
}

type Navigation={host?:string;openAgent?:PluginHostNavigationActions["openAgent"]};

function NativeQuestions({c,run,node,openAgent,host}:Omit<Props,"refresh">&Navigation) {
  const s=run.states[node.id];
  const questions=s.questions?.filter(q=>q.visit===s.visit);
  if (!questions?.length || run.status!=="active" || s.archived || !["running","waiting"].includes(s.phase)) return null;
  const destination=run.replica?.owners[node.id]??node.remote?.hostId??host;
  const agentId=s.agentId;
  return <Card c={c}>
    <Group><Icon name="MessageSquare" size={16} color={c.statusWarning}/>
      <Text accessibilityRole="header" style={{color:c.statusWarning,fontSize:14,fontWeight:"500"}}>{tr(attentionLabels.reply)}</Text></Group>
    {questions.map(q=><Text key={q.id} selectable style={{fontSize:14,color:c.foreground}}>{q.text}</Text>)}
    {openAgent&&agentId?<Button c={c} title={tr("在原会话回复")} icon="ArrowUpRight" tone="outline"
      onPress={()=>openAgent({agentId,serverId:destination})}/>:<Label c={c} muted>{tr("请在 Paseo 原会话回复")}</Label>}
  </Card>;
}

export function DeliveryDetails({c,run,node,refresh,host,openAgent}:Props&Navigation) {
  const s=run.states[node.id],version=s.requirementsVersion??1;
  const revise=useHostRpc(reviseDelivery,nodeHost(run,node.id));
  const {busy,submit}=useSubmit(refresh);
  const [items,change]=useState(node.deliverables??[]),[editing,edit]=useState(false);
  const round=s.rounds?.find(v=>v.visit===s.visit);
  const current=run.status==="active" && !s.archived && s.visit>0 && !isWaitingForJoin(s);
  const possible=current&&(!node.remote||!!run.replica)&&!run.remoteSource&&["running","waiting","blocked"].includes(s.phase);
  const candidate=current&&s.phase==="waiting"?s.pendingSubmission:undefined;
  const next=node.next.map(id=>run.graph.nodes.find(n=>n.id===id)?.name).filter(Boolean).join(" · ");
  const changeRequirements=possible&&<Button c={c} size="sm" tone="outline" label={tr("修改本次交付要求")}
    title={tr("修改要求")} onPress={()=>{change(node.deliverables??[]);edit(true);}}/>;
  const context=<Label c={c} muted>{round?tr("第 {n} 轮 · 交付要求 v{version}",{n:round.round,version}):tr("交付要求 v{version}",{version})}</Label>;
  return <>
    <NativeQuestions c={c} run={run} node={node} host={host} openAgent={openAgent}/>
    {possible&&editing?<Card c={c}>
      <Group><Label c={c}>{tr("修改本次交付要求")}</Label>{context}</Group>
      <Label c={c} muted>{tr("只影响本次运行，待验收的交付会退回。阻断节点仍需重试。")}</Label>
      {!!next&&<Label c={c} muted>{tr("直接下游 · {next}",{next})}</Label>}
      <Deliverables c={c} items={items} change={change}/>
      <Group>
        <Button c={c} title={tr("取消")} grow disabled={busy} onPress={()=>{edit(false);change(node.deliverables??[]);}}/>
        <Button c={c} title={tr("应用到本次运行")} tone="primary" grow
          disabled={busy||!items.length||JSON.stringify(items)===JSON.stringify(node.deliverables??[])}
          onPress={()=>void submit(async()=>{
            await revise({run:run.id,node:node.id,visit:s.visit,version,candidate:s.pendingSubmission?.id,items});
            edit(false);
          })}/>
      </Group>
    </Card>:candidate?<Card c={c}>
      <Group>
        <View style={{flexGrow:1,flexBasis:144,flexDirection:"row",alignItems:"center",flexWrap:"wrap",columnGap:8,rowGap:4}}>
          <Group><Icon name="ClipboardCheck" size={16} color={c.statusWarning}/>
            <Text accessibilityRole="header" style={{fontSize:14,fontWeight:"500",color:c.statusWarning}}>{tr("待验收")}</Text></Group>
          {context}
        </View>
        {changeRequirements}
      </Group>
      <Markdown>{candidate.summary}</Markdown>
      <SubmissionEvidence key={"evidence-"+candidate.id} c={c} run={run} node={node} record={{
        visit:candidate.visit,requirementsVersion:candidate.requirementsVersion,
        receipts:candidate.receipts??[],artifacts:candidate.artifacts??[]}}/>
      <Review key={"review-"+candidate.id} c={c} run={run} node={node} refresh={refresh}/>
    </Card>:(possible||!!round)&&<Group><View style={{flexGrow:1}}>{context}</View>{changeRequirements}</Group>}
    {s.returned?.map(({candidate,note},i)=><Returned key={candidate.id??i} c={c} run={run} node={node} candidate={candidate} note={note}/>)}
  </>;
}
function Returned({c,run,node,candidate,note}:Pick<Props,"c"|"run"|"node">&{
  candidate:NonNullable<Run["states"][string]["pendingSubmission"]>;note:string;
}){
  const [open,toggle]=useState(false);
  return <>
    <Button c={c} size="sm" tone="ghost" title={tr("退回稿 · {note}",{note})} icon={open?"ChevronUp":"ChevronDown"} onPress={()=>toggle(!open)}/>
    {open&&<><Text selectable style={{color:c.foregroundMuted}}>{candidate.summary}</Text>
      <SubmissionEvidence c={c} run={run} node={node} record={{visit:candidate.visit,requirementsVersion:candidate.requirementsVersion,receipts:candidate.receipts??[],artifacts:candidate.artifacts??[]}}/></>}
  </>;
}
