import { useEffect, useMemo, useState } from "react";
import { ScrollView, Text, View } from "react-native";
import { useQuery } from "@tanstack/react-query";
import { useRpc } from "@getpaseo/plugin/client";
import { getRun, humanAction, closeRun, isWaitingForJoin, sendChat, type Attachment, type Message, type Run } from "../shared/flow";
import { RunDiagram } from "./flow-run-diagram";
import { RunAppendForm } from "./flow-run-append";
import { FullRunGraph } from "./flow-run-fullscreen";
import { NodeHistory } from "./flow-node-history";
import { WebhookControls } from "./flow-webhook";
import { chatAuthorColors, formatChatTime } from "./flow-history";
import { statusPalette } from "./status-colors";
import type { TaskTarget } from "./flow-task-navigation";
import { changesRpc, historyRpc, diffRpc } from "../shared/changes";
import { useProjectMode } from "./project-mode";
import { useFlowWorkspaces } from "./flow-workspaces";
import { Button, Field, Label, Row, phaseLabels, runLabels, type Colors } from "./flow-ui";

type Commit={hash:string;cwd:string;workspaceId:string};
function ChatMessages({ c, messages, all }: { c: Colors; messages: Message[]; all: boolean }) {
  const dark = statusPalette(c).dim;
  const colorFor = useMemo(() => chatAuthorColors(messages, dark), [messages, dark]);
  const [today, setToday] = useState(() => new Date());
  useEffect(() => {
    const midnight = new Date(today);
    midnight.setHours(24, 0, 0, 0);
    const timer = setTimeout(() => setToday(new Date()), Math.max(0, midnight.getTime() - Date.now()));
    return () => clearTimeout(timer);
  }, [today]);
  return <>{(all ? messages : messages.slice(-60)).map(m => {
    const system = m.actor === "system";
    return <View key={m.seq} style={{ padding: 7, borderRadius: 5, backgroundColor: system ? c.surface0 : c.surface1, gap: 3 }}>
      <Label c={c} muted><Text testID="flow-chat-author" style={{ color: colorFor(m) ?? c.foregroundMuted }}>{system ? "流程 · " : ""}{m.by}</Text>
        {"　"}<Text testID="flow-chat-time">{formatChatTime(m.at, today)}</Text></Label>
      <Text selectable style={{ color: system ? c.foregroundMuted : c.foreground, fontSize: 13 }}>{m.text}</Text>
    </View>;
  })}</>;
}
function NodeChangesButton({c,host,workspaceId,open}:{c:Colors;host:string;workspaceId:string;open:()=>void}) {
  const workspaces = useFlowWorkspaces(host);
  const workspace = workspaces.data?.find(w => w.id === workspaceId);
  const mode = useProjectMode(host, workspace?.cwd ?? "", workspaceId);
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
interface Props {
  c:Colors; runId:string; host:string; initialAgent?:string; initialView?:TaskTarget["view"]; request?:TaskTarget;
  openAgent:(id:string)=>void; openChanges:(workspace:string,agent:string)=>void;
}
export function RunRoom(props:Props) {
  const get=useRpc(getRun);
  const q=useQuery({queryKey:["flow-room",props.host,props.runId],queryFn:()=>get({run:props.runId}),
    refetchInterval:q=>q.state.data?.status==="closed"?false:2000,retry:false});
  if(!q.data)return <Label c={props.c} muted>{q.error?.message||"读取运行记录…"}</Label>;
  return <RunView key={props.runId} {...props} run={q.data} queryError={q.error?.message} refresh={()=>q.refetch()}/>;
}

function RunView({c,run:r,host,initialAgent,initialView,request,openAgent,openChanges,queryError,refresh}:Props & {
  run:Run; queryError?:string; refresh:()=>Promise<unknown>;
}) {
  const act=useRpc(humanAction),post=useRpc(sendChat),close=useRpc(closeRun);
  const bound=initialAgent?r.graph.nodes.find(n=>r.states[n.id]?.agentId===initialAgent):undefined;
  const [nodeId,select]=useState(()=>bound?.id??r.graph.nodes.find(n=>r.states[n.id]?.phase==="blocked")?.id??r.graph.entry);
  const [view,switchView]=useState<TaskTarget["view"]>(initialView??"records");
  const [draft,write]=useState(""),[busy,setBusy]=useState(false),[error,setError]=useState(""),[confirm,askClose]=useState(false);
  const [all,showAll]=useState(false);
  const [attachment,setAttachment]=useState<Attachment|null>(null);
  const [fullGraph,setFullGraph]=useState(false);
  useEffect(() => {
    if (request && bound) { select(bound.id); switchView(request.view); setAttachment(null); }
  }, [request,bound?.id]);
  const n=r.graph.nodes.find(n=>n.id===nodeId);
  const s=n?r.states[n.id]:undefined;
  const waitingForAction=s?.phase==="blocked"&&!isWaitingForJoin(s);
  const closed=r.status==="closed"||r.status==="closing";
  function selectNode(id:string){select(id);switchView("records");setAttachment(null);setError("");}
  function pickView(next:TaskTarget["view"]){setAttachment(null);switchView(next);setError("");}
  async function command<T,>(fn:()=>Promise<T>,after?:(value:T)=>void){
    if(busy)return;setBusy(true);setError("");
    try{const result=await fn();await refresh();after?.(result);}catch(e){setError(String(e));}finally{setBusy(false);}
  }
  return <View style={{flex:1,minWidth:0,minHeight:0,backgroundColor:c.surface0}}>
    <View style={{paddingHorizontal:12,paddingVertical:8,gap:3}}>
      <Label c={c}>{r.graph.name} · {runLabels[r.status]}</Label>
      <Label c={c} muted>{r.graph.nodes.filter(n=>r.states[n.id]?.phase==="done").length}/{r.graph.nodes.length} 节点已完成</Label>
      {!!(error||queryError||r.error)&&<Text selectable style={{color:c.statusDanger}}>{error||queryError||r.error}</Text>}
    </View>
    {n&&<RunDiagram c={c} run={r} nodeId={n.id} select={selectNode} onExpand={()=>setFullGraph(true)} onAppend={at=>{
      if(busy)return;
      selectNode(at.source);setAttachment(at);askClose(false);
    }}/>}
    <View style={{paddingHorizontal:10,paddingVertical:5,borderBottomWidth:1,borderColor:c.border}}>
      <Row><Button c={c} title="节点记录" active={view==="records"&&!attachment} onPress={()=>pickView("records")}/>
        <Button c={c} title="Flow 群聊" active={view==="chat"&&!attachment} onPress={()=>pickView("chat")}/>
        {r.status==="ready"&&<Button c={c} title="结束运行" onPress={()=>{pickView("chat");askClose(true);}}/>}
      </Row>
    </View>
    <ScrollView key={attachment?attachment.source+":"+attachment.port:view==="records"?nodeId:"chat"} style={{flex:1,minHeight:0}} keyboardShouldPersistTaps="handled" contentContainerStyle={{padding:12,gap:10}}>
      {attachment&&n&&!closed?<RunAppendForm c={c} host={host} run={r} source={n} port={attachment.port} busy={busy}
        cancel={()=>setAttachment(null)} submit={fn=>void command(fn,selectNode)}/>:
        view==="records"&&n&&s?<><Label c={c}>{n.name} · {phaseLabels[s.phase]}</Label>
        {initialAgent&&!bound&&<Label c={c} muted>本次运行中找不到这个 Agent 的节点。</Label>}
        {n.kind==="agent"&&r.profiles?.some(p=>p.id===n.profileId)&&<Label c={c} muted>Agent Profile · {r.profiles.find(p=>p.id===n.profileId)?.name}</Label>}
        {n.kind==="agent"&&s.agentId&&<Row><Button c={c} title={"打开 Agent · 第 "+s.turns.length+" 轮"} onPress={()=>openAgent(s.agentId!)}/>
          <NodeChangesButton c={c} host={host} workspaceId={n.workspaceId} open={()=>openChanges(n.workspaceId,s.agentId!)}/></Row>}
        {n.kind==="webhook"&&<WebhookControls key={host+":"+r.id+":"+n.id+":"+s.visit} c={c} host={host}
          run={r.id} node={n} visit={s.visit} waiting={waitingForAction&&s.visit>0&&r.status==="active"} refresh={refresh}/>}
        {waitingForAction&&!closed&&n.kind!=="webhook"&&(n.kind==="human"?<Row>{(["yes","no"] as const).map(v=><Button key={v} c={c} disabled={busy}
          title={v==="yes"?"是":"否"} onPress={()=>void command(()=>act({run:r.id,node:n.id,visit:s.visit,action:v}))}/>)}</Row>:
          s.visit>0&&<Row><Button c={c} title="重试本节点" disabled={busy} onPress={()=>void command(()=>act({run:r.id,node:n.id,visit:s.visit,action:"retry"}))}/></Row>)}
        <NodeHistory key={n.id} c={c} run={r} node={n} renderCommit={v=><CommitReview key={v.cwd+v.hash} c={c} host={host}
          record={{hash:v.hash,cwd:v.cwd,workspaceId:n.kind==="agent"?n.workspaceId:r.workspaceId}}/>}/>
      </>:view==="records"?<Label c={c} muted>此运行没有节点记录。</Label>:<>
        {!closed&&r.status==="ready"&&<Label c={c} muted>本次路径已完成，等待你手动结束。</Label>}
        {confirm&&!closed&&<Row><Label c={c} muted>结束后归档本次节点 Agent 和子 Agent。</Label>
          <Button c={c} title="确认结束并归档" disabled={busy} onPress={()=>void command(()=>close({run:r.id}))}/>
          <Button c={c} title="继续运行" onPress={()=>askClose(false)}/></Row>}
        {r.messages.length>60&&<Button c={c} title={all?"仅看最近消息":"展开全部消息"} onPress={()=>showAll(!all)}/>}
        <ChatMessages c={c} messages={r.messages} all={all}/>
        {!closed&&<><Field c={c} title="发给这个 Flow 的所有成员" value={draft} onChange={write} multi/>
          <Row><Button c={c} title="发送消息" disabled={busy||!draft.trim()} onPress={()=>void command(async()=>{await post({run:r.id,text:draft});write("");})}/>
            {!confirm&&<Button c={c} title="手动结束 Flow" onPress={()=>askClose(true)}/>}</Row></>}
      </>}
    </ScrollView>
    {fullGraph&&<FullRunGraph c={c} host={host} run={r} nodeId={n?.id} refresh={refresh} onClose={()=>setFullGraph(false)}/>}
  </View>;
}
