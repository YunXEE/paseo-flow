import { Text } from "./flow-theme";
import { Icon } from "./flow-icon";
import { useMemo, useState } from "react";
import { Pressable, View } from "react-native";
import { openExternalUrl } from "@getpaseo/plugin/client";
import { Markdown } from "@getpaseo/plugin/client/ui";
import { deliveryReview, itemsAt, type Artifact, type Execution, type FlowNode, type Message, type Run } from "../shared/flow";
import { canPreview, previewMime } from "../shared/flow-media";
import { DeliveryRecord } from "./flow-delivery-record";
import { DeliveryCard } from "./flow-delivery-card";
import { nodeHistory, shownAuthor, shownText } from "./flow-history";
import { Preview } from "./flow-preview";
import { nodeHost } from "./owner-rpc";
import { Button, Heading, Label, Row, useFailure, type Colors, type Interaction } from "./flow-ui";
import { statusPalette } from "./status-colors";
import { tr, trText } from "./i18n";

type Visit = ReturnType<typeof nodeHistory>["visits"][number];
function webLink(value:string){
  if(!/^https?:\/\/\S+$/i.test(value.trim()))return null;
  try{return new URL(value).href;}catch{return null;}
}
function shownEventText(message:Message, request?:Execution) {
  if (request?.phase==="blocked"&&message.actor==="system") {
    // The daemon writes the event in Chinese. i18n-ignore: compared, not shown.
    const recorded="阻断 · "+request.reason, cause=tr("阻断 · {reason}",{reason:trText(request.reason)});
    if (request.requiredAction&&message.text===recorded+"\n需要你处理："+request.requiredAction) { // i18n-ignore: daemon text
      return request.reason===request.requiredAction?tr("节点已阻断"):cause;
    }
    if (!request.requiredAction&&message.text===recorded) return tr("节点已阻断");
  }
  if (request?.phase==="waiting"&&(
    // Runs recorded before the rename say 维护者 where newer ones say 用户.
    (message.actor==="agent"&&["等用户答复 · ","等维护者答复 · "].some(prefix=>message.text===prefix+request.reason))|| // i18n-ignore: daemon text
    (message.actor==="system"&&["等待用户 · ","等待维护者 · "].some(prefix=>message.text===prefix+request.reason)) // i18n-ignore: daemon text
  )) return tr("已请求用户回复");
  return shownText(message);
}
// Events hang off a thin rail, one dot each: muted for Flow's own records, accented for people and agents.
function Events({c,events,request,visit}:{c:Colors;events:Message[];request?:Execution;visit?:number}) {
  if(!events.length)return null;
  return <View style={{gap:14,marginLeft:4,paddingLeft:16,borderLeftWidth:1,borderColor:c.border}}>{events.map(m=><View key={m.seq} style={{gap:4}}>
    <View style={{position:"absolute",left:-21.5,top:4,width:10,height:10,borderRadius:9999,borderWidth:2,borderColor:c.surface0,
      backgroundColor:m.actor==="system"?c.foregroundMuted:c.accent}}/>
    {m.actor==="system" && /^(已交付|提交待验) · /.test(m.text)
      ? <DeliveryCard c={c} title={m.by} visit={m.visit??visit} timestamp={new Date(m.at)} summary={m.text}/>
      : <>
          <Label c={c} muted>{shownAuthor(m.by)} · {new Date(m.at).toLocaleString()}</Label>
          <Text selectable style={{color:c.foreground,fontSize:14,lineHeight:22}}>{shownEventText(m,request)}</Text>
        </>}
  </View>)}</View>;
}

interface HistoryProps {
  c:Colors;host:string;run:Run;node:FlowNode;active:boolean;requestShown?:boolean;readingVisit?:number;
  onReadVisit:(visit?:number)=>void;
}
// The delivered items and files of one visit. Commits stay out of the card, as in the Flow design: 节点更改 shows them.
export function SubmissionEvidence({c,run,node,record}:Pick<HistoryProps,"c"|"run"|"node"> & {
  record:Pick<Visit,"visit"|"receipts"|"artifacts">&{requirementsVersion?:number};
}) {
  const [selected,show]=useState<Artifact|null>(null);
  // Old receipts may carry stale or mismatched metadata. A receipt always survives as text.
  const files=record.artifacts.filter(a=>canPreview(a.path,a.bytes)&&previewMime(a.path)===a.mime&&previewMime(a.name)===a.mime);
  const preview=selected&&files.find(a=>a.sha===selected.sha&&a.path===selected.path&&a.visit===selected.visit);
  const failure=useFailure();
  const remote=node.kind==="agent"?node.remote:undefined;
  const binding=run.states[node.id].remoteVisits?.find(value=>value.visit===record.visit);
  const items=node.kind==="agent"?itemsAt(run,node,record.visit,record.requirementsVersion):[];
  const previewed=new Set<Artifact>();
  const showArtifact=(a:Artifact)=>show(preview?.sha===a.sha&&preview.path===a.path?null:a);
  return <>
      {record.receipts.map((r,i)=>{
        const item=items.find(v=>v.id===r.itemId);
        const file=files.find(a=>a.path===r.value&&a.sha===r.sha256),url=webLink(r.value);
        if(file)previewed.add(file);
        return <View key={r.itemId+"-"+i} style={{gap:4,alignItems:"flex-start"}}>
          <Text style={{color:c.foreground,fontSize:14,lineHeight:20,fontWeight:"500"}}>{item?.name??r.itemId}</Text>
          {!!item?.des&&<Text selectable style={{color:c.foregroundMuted,fontSize:12,lineHeight:18}}>{item.des}</Text>}
          {r.evidence?.map((fact,j)=><View key={j} style={{alignSelf:"stretch",flexDirection:"row",flexWrap:"wrap",gap:8,alignItems:"baseline"}}>
            {!!item?.criteria?.[j]&&<Text selectable style={{flexGrow:1,flexBasis:112,color:c.foregroundMuted,fontSize:12}}>{item.criteria[j]}</Text>}
            <Text selectable accessibilityLabel={tr("已举证")+" · "+fact} style={{flexShrink:1,color:c.foreground,fontSize:14}}>{fact}</Text>
          </View>)}
          {r.ci&&<Text selectable style={{color:c.foregroundMuted,fontSize:12}}>CI · {r.ci.sha.slice(0,12)} · #{r.ci.attempt} · {r.ci.jobs.join(" / ")}</Text>}
          {r.source&&!(r.source.kind==="git"&&r.source.commit===r.ci?.sha)&&<Text selectable style={{color:c.foregroundMuted,fontSize:12}}>{r.source.kind==="git"?"Git · "+r.source.commit.slice(0,12):
            r.source.kind==="lfs"?"LFS · "+r.source.oid.slice(0,12):tr("本地快照")+" · "+r.source.sha.slice(0,12)}</Text>}
          {file?<Button c={c} size="sm" tone="outline" title={file.path} icon="FileText" active={preview===file} onPress={()=>showArtifact(file)}/>:
            url?<Text accessibilityRole="link" selectable style={{color:statusPalette(c).running,fontSize:14,textDecorationLine:"underline"}}
              onPress={()=>void openExternalUrl(url).catch(failure)}>{url}</Text>:
            item?.check?.type==="file" || item?.check?.type==="commit" ? <Text selectable style={{color:c.foreground,fontSize:14}}>{r.value}</Text> :
            <View style={{alignSelf:"stretch"}}><Markdown>{r.value}</Markdown></View>}
        </View>;
      })}
      {files.some(a=>!previewed.has(a))&&<Row>
        {files.filter(a=>!previewed.has(a)).map((a,i)=><Button key={a.path+i} c={c} size="sm" tone="outline" title={tr("预览 {name}",{name:a.name})} icon="Eye"
          active={preview===a} onPress={()=>showArtifact(a)}/>)}</Row>}
      {preview&&<Preview c={c} run={run.id} a={preview} owner={nodeHost(run,node.id)}
        remote={remote&&binding&&!run.replica?{hostId:remote.hostId,workerRun:binding.workerRun}:undefined}/>}
  </>;
}
function VisitRecord({c,host,run,node,record,current,active,requestShown,readingVisit,onReadVisit}:HistoryProps & {record:Visit;current:boolean}) {
  const [open,setOpen]=useState<boolean>();
  const expanded=open??(readingVisit!==undefined?readingVisit===record.visit:current), state=run.states[node.id];
  const latest=deliveryReview(run,node.id);
  const review=latest?.visit===record.visit?latest:undefined;
  const delivery=review?record.events.findLast(m=>m.actor==="system"&&m.text.startsWith("已交付 · ") /* i18n-ignore: daemon text */):undefined;
  const items=node.kind==="agent"?node.deliverables??[]:[];
  const remaining=current&&!state.pendingSubmission?items.filter(item=>!record.receipts.some(r=>r.itemId===item.id)):[];
  return <View style={{gap:12}}>
    <Pressable accessibilityRole="button" accessibilityState={{expanded}} accessibilityLabel={tr("第 {visit} 次记录",{visit:record.visit})}
      onPress={()=>{setOpen(!expanded);onReadVisit(!expanded&&review?record.visit:undefined);}}
      style={state=>({flexDirection:"row",alignItems:"center",gap:8,paddingVertical:4,paddingHorizontal:6,marginHorizontal:-6,borderRadius:6,
        backgroundColor:state.pressed||(state as Interaction).hovered?c.surface1:"transparent"})}>
      <Icon name={expanded?"ChevronDown":"ChevronRight"} size={14} color={c.foregroundMuted}/>
      <Text style={{color:c.foreground,fontSize:14,lineHeight:18,fontWeight:"500"}}>{tr("第 {visit} 次",{visit:record.visit})}</Text>
      {current&&<Text style={{color:c.foregroundMuted,fontSize:12}}>{tr("当前")}</Text>}
      <View style={{flex:1,height:1,marginLeft:4,backgroundColor:c.border}}/>
    </Pressable>
    {expanded&&<>
      {current&&!requestShown&&!!state.reason&&state.phase!=="waiting"&&<Text selectable style={{color:c.statusWarning,fontSize:14,lineHeight:22}}>{trText(state.reason)}</Text>}
      {review&&<DeliveryRecord c={c} host={host} owner={nodeHost(run,node.id)} run={run.id} node={node.id} review={review} active={active} selected={readingVisit===record.visit}
        onSelect={()=>onReadVisit(record.visit)} summary={delivery?.text||trText(state.result)||tr("第 {visit} 次交付已完成。",{visit:record.visit})}
        title={delivery?.by??node.name} timestamp={delivery&&new Date(delivery.at)}/>}
      <Events c={c} visit={record.visit} events={delivery?record.events.filter(m=>m!==delivery):record.events} request={current&&requestShown?state:undefined}/>
      {current&&!review&&!!state.result&&!record.events.some(m=>m.actor==="system"&&m.text.endsWith(" · "+state.result))&&
        <Text selectable style={{color:c.foreground,fontSize:14,lineHeight:22}}>{trText(state.result)}</Text>}
      <SubmissionEvidence c={c} run={run} node={node} record={record}/>
      {remaining.map(i=><View key={i.id}><Label c={c} muted>{tr("{name} · 待交付",{name:i.name})}</Label>{!!i.des&&<Label c={c} muted>{i.des}</Label>}</View>)}
    </>}
  </View>;
}

export function NodeHistory(props:HistoryProps) {
  const {c,run,node}=props;
  const state=run.states[node.id];
  const history=useMemo(()=>nodeHistory(state,run.messages,node.id),[state,run.messages,node.id]);
  return <>{history.visits.map(record=><VisitRecord key={record.visit} {...props} record={record} current={record.visit===state.visit}/>)}
    {!history.visits.length&&<Label c={c} muted>{tr("此节点尚未执行。")}</Label>}
    {history.timeline.length>0&&<><Heading c={c}>{tr("节点时间线")}</Heading><Events c={c} events={history.timeline}/></>}
  </>;
}
