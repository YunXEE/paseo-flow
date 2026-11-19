import { useMemo, useState, type ReactNode } from "react";
import { Pressable, Text, View } from "react-native";
import { openExternalUrl } from "@getpaseo/plugin/client";
import type { Artifact, Execution, FlowNode, Message, Run } from "../shared/flow";
import { nodeHistory } from "./flow-history";
import { Preview } from "./flow-preview";
import { Button, Label, Row, type Colors } from "./flow-ui";

type Visit = ReturnType<typeof nodeHistory>["visits"][number];
export type RecordedCommit=Execution["commits"][number];
function webLink(value:string){
  const target=value.match(/^\[[^\]]*\]\((.+)\)$/s)?.[1]??value;
  try{const url=new URL(target);return url.protocol==="http:"||url.protocol==="https:"?url.href:null;}catch{return null;}
}
function Events({c,events}:{c:Colors;events:Message[]}) {
  return <>{events.map(m=><View key={m.seq} style={{gap:3}}>
    <Label c={c} muted>{m.by} · {new Date(m.at).toLocaleString()}</Label>
    <Text selectable style={{color:c.foreground,fontSize:13,lineHeight:19}}>{m.text}</Text>
  </View>)}</>;
}

function VisitRecord({c,run,node,record,current,renderCommit}:{c:Colors;run:Run;node:FlowNode;record:Visit;current:boolean;
  renderCommit:(commit:RecordedCommit)=>ReactNode}) {
  const [open,setOpen]=useState<boolean>();
  const [preview,show]=useState<Artifact|null>(null),[commit,review]=useState<RecordedCommit|null>(null);
  const [error,fail]=useState("");
  const expanded=open??current, state=run.states[node.id];
  const items=node.kind==="agent"?node.deliverables??[]:[];
  const remaining=current?items.filter(item=>!record.receipts.some(r=>r.itemId===item.id)):[];
  const previewed=new Set<Artifact>();
  const showArtifact=(a:Artifact)=>{show(preview?.sha===a.sha&&preview.path===a.path?null:a);review(null);};
  return <View style={{gap:8,borderTopWidth:1,borderColor:c.border,paddingTop:9}}>
    <Pressable accessibilityRole="button" accessibilityState={{expanded}} accessibilityLabel={"第 "+record.visit+" 次记录"}
      onPress={()=>setOpen(!expanded)} style={{paddingVertical:3}}>
      <Label c={c}>{expanded?"⌄":"›"}　第 {record.visit} 次</Label>
    </Pressable>
    {expanded&&<>
      {current&&!!state.reason&&<Text selectable style={{color:c.statusWarning,fontSize:13}}>{state.reason}</Text>}
      <Events c={c} events={record.events}/>
      {current&&!!state.result&&!record.events.some(m=>m.actor==="system"&&m.text.endsWith(" · "+state.result))&&
        <Text selectable style={{color:c.foreground,fontSize:13}}>{state.result}</Text>}
      {record.receipts.map((r,i)=>{
        const item=items.find(v=>v.id===r.itemId);
        const file=record.artifacts.find(a=>a.path===r.value&&a.sha===r.sha256),url=webLink(r.value);
        if(file)previewed.add(file);
        return <View key={r.itemId+"-"+i} style={{gap:3}}><Label c={c}>{item?.name??r.itemId}</Label>
          {!!item?.des&&<Label c={c} muted>{item.des}</Label>}
          {file?<Button c={c} title={file.path} active={preview?.sha===file.sha} onPress={()=>showArtifact(file)}/>:
            url?<Text accessibilityRole="link" selectable style={{color:c.accent,fontSize:13,textDecorationLine:"underline"}}
              onPress={()=>void openExternalUrl(url).catch(e=>fail(String(e)))}>{url}</Text>:
            <Text selectable style={{color:c.foreground,fontSize:13}}>{r.value}</Text>}
        </View>;
      })}
      {remaining.map(i=><View key={i.id}><Label c={c} muted>{i.name} · 待交付</Label>{!!i.des&&<Label c={c} muted>{i.des}</Label>}</View>)}
      <Row>{record.artifacts.filter(a=>!previewed.has(a)).map((a,i)=><Button key={a.path+i} c={c} title={"预览 "+a.name}
        active={preview?.sha===a.sha} onPress={()=>showArtifact(a)}/>)}
        {record.commits.map((v,i)=><Button key={v.cwd+v.hash+i} c={c} title={"Commit "+v.hash.slice(0,10)}
          active={commit?.hash===v.hash} onPress={()=>{review(commit?.hash===v.hash?null:v);show(null);}}/>)}</Row>
      {preview&&<Preview c={c} run={run.id} a={preview}/>}
      {commit&&renderCommit(commit)}
      {!!error&&<Text style={{color:c.statusDanger}}>{error}</Text>}
    </>}
  </View>;
}

export function NodeHistory({c,run,node,renderCommit}:{c:Colors;run:Run;node:FlowNode;renderCommit:(commit:RecordedCommit)=>ReactNode}) {
  const state=run.states[node.id];
  const history=useMemo(()=>nodeHistory(state,run.messages,node.id),[state,run.messages,node.id]);
  return <>{history.visits.map(record=><VisitRecord key={record.visit} c={c} run={run} node={node} record={record}
    current={record.visit===state.visit} renderCommit={renderCommit}/>)}
    {!history.visits.length&&<Label c={c} muted>此节点尚未执行。</Label>}
    {history.timeline.length>0&&<><Label c={c}>节点时间线</Label><Events c={c} events={history.timeline}/></>}
  </>;
}
