import { useEffect, useState } from "react";
import { ScrollView, Text, View } from "react-native";
import { useQuery } from "@tanstack/react-query";
import { openExternalUrl, useAgent, useWorkspace, useRpc } from "@getpaseo/plugin/client";
import { getRun, humanAction, closeRun, sendChat, type Artifact } from "../shared/flow";
import { Preview } from "./flow-preview";
import { changesRpc, historyRpc, diffRpc } from "../shared/changes";
import { useProjectMode } from "./project-mode";
import { Button, Field, Label, Row, phaseLabels, runLabels, type Colors } from "./flow-ui";

type Commit={hash:string;cwd:string;workspaceId:string};
function webLink(value:string){
  const target=value.match(/^\[[^\]]*\]\((.+)\)$/s)?.[1]??value;
  try{const url=new URL(target);return url.protocol==="http:"||url.protocol==="https:"?url.href:null;}catch{return null;}
}
function NodeChangesButton({c,host,workspaceId,agentId,open}:{c:Colors;host:string;workspaceId:string;agentId:string;open:()=>void}) {
  const directory=useWorkspace(workspaceId,w=>w.directory);
  const cwd=useAgent(agentId,a=>a.cwd);
  const mode=useProjectMode(host,cwd||directory||"",workspaceId);
  return mode.isSuccess && mode.data.aggregateCommits ? <Button c={c} title="Agent 分类更改" onPress={open}/> : null;
}
function CommitReview({c,record,host}:{c:Colors;record:Commit;host:string}) {
  const rpc=useRpc(changesRpc), history=useRpc(historyRpc), diff=useRpc(diffRpc);
  const [offset,page]=useState(0),[path,select]=useState("");
  const mode=useProjectMode(host,record.cwd,record.workspaceId), enabled=mode.isSuccess&&mode.data.aggregateCommits;
  const q=useQuery({queryKey:["flow-commit",host,record,offset],enabled,queryFn:()=>rpc({cwd:record.cwd,workspaceId:record.workspaceId,scope:"repository",mode:"commit",pinned:true,commit:record.hash,offset,limit:30}),staleTime:60000});
  const file=q.data?.files.find(f=>f.path===path);
  const h=useQuery({queryKey:["flow-history",host,record,path],enabled:enabled&&!!file,queryFn:()=>history({cwd:record.cwd,workspaceId:record.workspaceId,path:file!.historyPath,ref:record.hash})});
  const d=useQuery({queryKey:["flow-diff",host,record,path],enabled:enabled&&file?.category==="code",queryFn:()=>diff({cwd:record.cwd,workspaceId:record.workspaceId,path,commit:record.hash})});
  if(!enabled)return <Text selectable style={{color:c.foreground}}>{record.hash}</Text>;
  return <View style={{gap:6,padding:10,backgroundColor:c.surface1,borderRadius:6}}>
    <Label c={c}>{q.data?.selectedCommit?.title||record.hash.slice(0,10)}</Label>
    {q.error&&<Text style={{color:c.statusDanger}}>{q.error.message}</Text>}
    {q.data&&<><Label c={c} muted>{q.data.summaries.map(s=>s.category==="code"?"代码 +"+s.added+" / −"+s.deleted:"资产 "+s.changed+" 个").join("　")}</Label>
    <Row>{q.data.files.map(f=><Button key={f.path} c={c} title={f.path} active={path===f.path} onPress={()=>select(f.path)}/>)}</Row>
    <Row>{offset>0&&<Button c={c} title="上一页" onPress={()=>page(Math.max(0,offset-30))}/>}
    {q.data.hasMore&&<Button c={c} title="下一页" onPress={()=>page(offset+30)}/>}</Row></>}
    {h.data&&<Text selectable style={{color:c.foregroundMuted,fontSize:11}}>{h.data.revisions.map(v=>v.hash.slice(0,8)+" "+v.title).join("\n")}</Text>}
    {d.data&&<Text selectable style={{color:c.foreground,fontSize:11}}>{d.data.text}</Text>}
    {(h.error||d.error)&&<Text style={{color:c.statusDanger}}>{(h.error||d.error)?.message}</Text>}
  </View>;
}
interface Props {c:Colors;runId:string;host:string;openAgent:(id:string)=>void;openChanges:(workspace:string,agent:string)=>void}
export function RunRoom({c,runId,host,openAgent,openChanges}:Props) {
  const get=useRpc(getRun),act=useRpc(humanAction),post=useRpc(sendChat),close=useRpc(closeRun);
  const q=useQuery({queryKey:["flow-room",host,runId],queryFn:()=>get({run:runId}),refetchInterval:q=>q.state.data?.status==="closed"?false:2000,retry:false});
  const r=q.data;
  const [draft,write]=useState(""),[busy,setBusy]=useState(false),[error,setError]=useState(""),[confirm,askClose]=useState(false),[record,review]=useState<Commit|null>(null);
  const [all,showAll]=useState(false),[preview,showPreview]=useState<Artifact|null>(null);
  async function command(fn:()=>Promise<unknown>){setBusy(true);setError("");try {await fn();await q.refetch();}catch(e){setError(String(e));}finally{setBusy(false);}}
  useEffect(()=>{review(null);write("");askClose(false);showAll(false);setError("");},[runId]);
  if(!r)return <Label c={c} muted>{q.error?.message||"读取运行记录…"}</Label>;
  const closed=r.status==="closed"||r.status==="closing";
  return <ScrollView contentContainerStyle={{padding:14,gap:10}}>
    <Label c={c}>{r.graph.name}　·　{runLabels[r.status]}</Label>
    <Label c={c} muted>图 v{r.graph.revision}　·　{r.graph.nodes.filter(n=>r.states[n.id].phase==="done").length}/{r.graph.nodes.length} 节点已完成</Label>
    {r.graph.nodes.map(n=>{const s=r.states[n.id];return <View key={n.id} style={{borderLeftWidth:3,borderColor:s.phase==="blocked"?c.statusWarning:s.phase==="done"?c.statusSuccess:c.border,padding:8,gap:5}}>
      <Label c={c}>{n.kind==="agent"?"":"◇ "}{n.name}　{phaseLabels[s.phase]}</Label>
      {n.kind==="agent" && r.profiles?.some(p=>p.id===n.profileId)&&<Label c={c} muted>Agent Profile · {r.profiles.find(p=>p.id===n.profileId)?.name}</Label>}
      {n.kind==="agent"&&s.agentId&&<Row><Button c={c} title={"打开 Agent · 第 "+s.turns.length+" 轮"} onPress={()=>openAgent(s.agentId!)}/>
        <NodeChangesButton c={c} host={host} workspaceId={n.workspaceId} agentId={s.agentId} open={()=>openChanges(n.workspaceId,s.agentId!)}/></Row>}
      {!!(s.reason||s.result)&&<Text selectable style={{color:s.reason?c.statusWarning:c.foregroundMuted,fontSize:12}}>{s.reason||s.result}</Text>}
      {n.kind==="agent"&&n.deliverables?.map(item=>{
        const entries=s.receipts.filter(v=>v.itemId===item.id);
        return <View key={item.id} style={{gap:2}}>
          <Label c={c}>{item.name}{entries.some(v=>v.visit===s.visit)?"":"　待交付"}</Label>
          {!!item.des && <Label c={c} muted>{item.des}</Label>}
          {entries.map(v=>{
            const url=webLink(v.value),file=s.artifacts.find(a=>a.path===v.value&&a.sha===v.sha256&&a.visit===v.visit);
            if(file)return <Button c={c} key={v.visit} title={"打开 "+file.path+" · 第 "+v.visit+" 次"} onPress={()=>showPreview(file)}/>;
            if(url)return <Text key={v.visit} accessibilityRole="link" style={{color:c.accent,fontSize:13,textDecorationLine:"underline"}}
              onPress={()=>void openExternalUrl(url).catch(e=>setError(String(e)))}>{url}　·　第 {v.visit} 次</Text>;
            return <Text selectable key={v.visit} style={{color:c.foreground,fontSize:12}}>{v.value}　·　第 {v.visit} 次</Text>;
          })}
        </View>;
      })}
      {s.phase==="blocked"&&!closed&&(n.kind==="human"?<Row>{(["yes","no"] as const).map(v=><Button key={v} c={c} disabled={busy} title={v==="yes"?"是 · 我认为 OK":"否 · 走否分支"} onPress={()=>void command(()=>act({run:runId,node:n.id,visit:s.visit,action:v}))}/>)}</Row>:
        s.visit>0&&<Row><Button c={c} title="重试本节点" disabled={busy} onPress={()=>void command(()=>act({run:runId,node:n.id,visit:s.visit,action:"retry"}))}/></Row>)}
      {s.commits.map(v=><Button key={v.visit+v.hash} c={c} title={"第 "+v.visit+" 次交付 · "+v.hash.slice(0,10)} onPress={()=>review({...v,workspaceId:n.kind==="agent"?n.workspaceId:""})}/>)}
      {s.artifacts.filter(v=>!s.receipts.some(entry=>entry.value===v.path&&entry.visit===v.visit&&entry.sha256===v.sha)).map(v=><Button key={v.visit+v.path} c={c} title={"预览 "+v.name+" · v"+v.visit} onPress={()=>showPreview(v)}/>)}
    </View>})}
    {preview&&<><Button c={c} title="收起预览" onPress={()=>showPreview(null)}/><Preview run={runId} a={preview} c={c}/></>}
    {record&&<><Button c={c} title="收起提交" onPress={()=>review(null)}/><CommitReview key={record.hash+record.cwd} c={c} record={record} host={host}/></>}
    <Label c={c}>Flow 群聊</Label>
    {r.messages.length>60&&<Button c={c} title={all?"仅看最近消息":"展开全部消息"} onPress={()=>showAll(!all)}/>}
    {(all?r.messages:r.messages.slice(-60)).map(m=><View key={m.seq} style={{padding:7,borderRadius:5,backgroundColor:m.actor==="system"?c.surface0:c.surface1,gap:3}}>
      <Label c={c} muted>{m.actor==="system"?"流程 · ":""}{m.by}　{new Date(m.at).toLocaleTimeString()}</Label>
      <Text selectable style={{color:m.actor==="system"?c.foregroundMuted:c.foreground,fontSize:13}}>{m.text}</Text>
    </View>)}
    {!closed&&<><Field c={c} title="发给这个 Flow 的所有成员" value={draft} onChange={write} multi/>
      <Row><Button c={c} title="发送消息" disabled={busy||!draft.trim()} onPress={()=>void command(async()=>{await post({run:runId,text:draft});write("");})}/>
      <Button c={c} title="手动结束 Flow" onPress={()=>askClose(true)}/></Row>
      {confirm&&<Row><Label c={c} muted>结束后归档本次节点 Agent 和子 Agent。</Label><Button c={c} title="确认结束并归档" disabled={busy} onPress={()=>void command(()=>close({run:runId}))}/><Button c={c} title="继续运行" onPress={()=>askClose(false)}/></Row>}</>}
    {!!(error||r.error||q.error)&&<Text style={{color:c.statusDanger}}>{error||r.error||q.error?.message}</Text>}
  </ScrollView>;
}
