import { useMemo, useState, type ReactNode } from "react";
import { Pressable, Text, View } from "react-native";
import { openExternalUrl } from "@getpaseo/plugin/client";
import { Icon, Markdown } from "@getpaseo/plugin/client/ui";
import { deliveryReview, type Artifact, type Execution, type FlowNode, type Message, type Run } from "../shared/flow";
import { DeliveryRecord } from "./flow-delivery-record";
import { deliveryMarkdown, nodeHistory } from "./flow-history";
import { Preview } from "./flow-preview";
import { Button, Label, Row, type Colors } from "./flow-ui";

type Visit = ReturnType<typeof nodeHistory>["visits"][number];
export type RecordedCommit=Execution["commits"][number];
function webLink(value:string){
  if(!/^https?:\/\/\S+$/i.test(value.trim()))return null;
  try{return new URL(value).href;}catch{return null;}
}
function shownEventText(message:Message, request?:Execution) {
  if (request?.phase==="blocked"&&message.actor==="system") {
    const cause="阻断 · "+request.reason;
    if (request.requiredAction&&message.text===cause+"\n需要你处理："+request.requiredAction) {
      return request.reason===request.requiredAction?"节点已阻断":cause;
    }
    if (!request.requiredAction&&message.text===cause) return "节点已阻断";
  }
  if (request?.phase==="waiting"&&(
    (message.actor==="agent"&&message.text==="等维护者答复 · "+request.reason)||
    (message.actor==="system"&&message.text==="等待维护者 · "+request.reason)
  )) return "已请求维护者答复";
  return message.text;
}
function Events({c,events,request}:{c:Colors;events:Message[];request?:Execution}) {
  return <>{events.map(m=><View key={m.seq} style={{gap:3}}>
    <Label c={c} muted>{m.by} · {new Date(m.at).toLocaleString()}</Label>
    {m.actor==="system" && /^(已交付|提交待验) · /.test(m.text)
      ? <Markdown>{deliveryMarkdown(m.text)}</Markdown>
      : <Text selectable style={{color:c.foreground,fontSize:13,lineHeight:19}}>{shownEventText(m,request)}</Text>}
  </View>)}</>;
}

interface HistoryProps {
  c:Colors;host:string;run:Run;node:FlowNode;active:boolean;requestShown?:boolean;readingVisit?:number;
  onReadVisit:(visit?:number)=>void;renderCommit:(commit:RecordedCommit)=>ReactNode;
}
export function SubmissionEvidence({c,run,node,record,renderCommit}:Pick<HistoryProps,"c"|"run"|"node"|"renderCommit"> & {
  record:Pick<Visit,"visit"|"receipts"|"commits"|"artifacts">;
}) {
  const [preview,show]=useState<Artifact|null>(null),[commit,showCommit]=useState<RecordedCommit|null>(null);
  const [error,fail]=useState("");
  const remote=node.kind==="agent"?node.remote:undefined;
  const binding=run.states[node.id].remoteVisits?.find(value=>value.visit===record.visit);
  const items=node.kind==="agent"?node.deliverables??[]:[];
  const previewed=new Set<Artifact>();
  const showArtifact=(a:Artifact)=>{show(preview?.sha===a.sha&&preview.path===a.path?null:a);showCommit(null);};
  return <>
      {record.receipts.map((r,i)=>{
        const item=items.find(v=>v.id===r.itemId);
        const file=record.artifacts.find(a=>a.path===r.value&&a.sha===r.sha256),url=webLink(r.value);
        if(file)previewed.add(file);
        return <View key={r.itemId+"-"+i} style={{gap:3}}><Label c={c}>{item?.name??r.itemId}</Label>
          {!!item?.des&&<Label c={c} muted>{item.des}</Label>}
          {file?<Button c={c} title={file.path} active={preview?.sha===file.sha} onPress={()=>showArtifact(file)}/>:
            url?<Text accessibilityRole="link" selectable style={{color:c.accent,fontSize:13,textDecorationLine:"underline"}}
              onPress={()=>void openExternalUrl(url).catch(e=>fail(String(e)))}>{url}</Text>:
            item?.check?.type==="file" || item?.check?.type==="commit" ? <Text selectable style={{color:c.foreground,fontSize:13}}>{r.value}</Text> :
            <Markdown>{r.value}</Markdown>}
        </View>;
      })}
      <Row>{record.artifacts.filter(a=>!previewed.has(a)).map((a,i)=><Button key={a.path+i} c={c} title={"预览 "+a.name}
        active={preview?.sha===a.sha} onPress={()=>showArtifact(a)}/>)}
        {record.commits.map((v,i)=><Button key={v.cwd+v.hash+i} c={c} title={"Commit "+v.hash.slice(0,10)}
          active={commit?.hash===v.hash} onPress={()=>{showCommit(commit?.hash===v.hash?null:v);show(null);}}/>)}</Row>
      {preview&&<Preview c={c} run={run.id} a={preview} remote={remote&&binding?{hostId:remote.hostId,workerRun:binding.workerRun}:undefined}/>}
      {commit&&renderCommit(commit)}
      {!!error&&<Text style={{color:c.statusDanger}}>{error}</Text>}
  </>;
}
function VisitRecord({c,host,run,node,record,current,active,requestShown,readingVisit,onReadVisit,renderCommit}:HistoryProps & {record:Visit;current:boolean}) {
  const [open,setOpen]=useState<boolean>();
  const expanded=open??(readingVisit!==undefined?readingVisit===record.visit:current), state=run.states[node.id];
  const latest=deliveryReview(run,node.id);
  const review=latest?.visit===record.visit?latest:undefined;
  const delivery=review?record.events.findLast(m=>m.actor==="system"&&m.text.startsWith("已交付 · ")):undefined;
  const items=node.kind==="agent"?node.deliverables??[]:[];
  const remaining=current&&!state.pendingSubmission?items.filter(item=>!record.receipts.some(r=>r.itemId===item.id)):[];
  return <View style={{gap:8,borderTopWidth:1,borderColor:c.border,paddingTop:9}}>
    <Pressable accessibilityRole="button" accessibilityState={{expanded}} accessibilityLabel={"第 "+record.visit+" 次记录"}
      onPress={()=>{setOpen(!expanded);onReadVisit(!expanded&&review?record.visit:undefined);}}
      style={{flexDirection:"row",alignItems:"center",gap:7,paddingVertical:3}}>
      <Icon name={expanded?"ChevronDown":"ChevronRight"} size={14} color={c.foregroundMuted}/>
      <Label c={c}>第 {record.visit} 次</Label>
    </Pressable>
    {expanded&&<>
      {current&&!requestShown&&!!state.reason&&state.phase!=="waiting"&&<Text selectable style={{color:c.statusWarning,fontSize:13}}>{state.reason}</Text>}
      {review&&<DeliveryRecord c={c} host={host} run={run.id} node={node.id} review={review} active={active} selected={readingVisit===record.visit}
        onSelect={()=>onReadVisit(record.visit)} summary={delivery?.text||state.result||"第 "+record.visit+" 次交付已完成。"}
        author={delivery&&delivery.by+" · "+new Date(delivery.at).toLocaleString()}/>}
      <Events c={c} events={delivery?record.events.filter(m=>m!==delivery):record.events} request={current&&requestShown?state:undefined}/>
      {current&&!review&&!!state.result&&!record.events.some(m=>m.actor==="system"&&m.text.endsWith(" · "+state.result))&&
        <Text selectable style={{color:c.foreground,fontSize:13}}>{state.result}</Text>}
      <SubmissionEvidence c={c} run={run} node={node} record={record} renderCommit={renderCommit}/>
      {remaining.map(i=><View key={i.id}><Label c={c} muted>{i.name} · 待交付</Label>{!!i.des&&<Label c={c} muted>{i.des}</Label>}</View>)}
    </>}
  </View>;
}

export function NodeHistory(props:HistoryProps) {
  const {c,run,node}=props;
  const state=run.states[node.id];
  const history=useMemo(()=>nodeHistory(state,run.messages,node.id),[state,run.messages,node.id]);
  return <>{history.visits.map(record=><VisitRecord key={record.visit} {...props} record={record} current={record.visit===state.visit}/>)}
    {!history.visits.length&&<Label c={c} muted>此节点尚未执行。</Label>}
    {history.timeline.length>0&&<><Label c={c}>节点时间线</Label><Events c={c} events={history.timeline}/></>}
  </>;
}
