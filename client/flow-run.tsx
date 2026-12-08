import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { ScrollView, Text, View, useWindowDimensions } from "react-native";
import { useQuery } from "@tanstack/react-query";
import { useHosts, useRpc } from "@getpaseo/plugin/client";
import { AgentChat, Markdown } from "@getpaseo/plugin/client/ui";
import { canMentionAll, getRun, humanAction, closeRun, deliveryReview, isWaitingForJoin, sendChat, setBroadcastPermission, type Attachment, type Run } from "../shared/flow";
import { RunDiagram } from "./flow-run-diagram";
import { RunAppendForm } from "./flow-run-append";
import { FullRunGraph } from "./flow-run-fullscreen";
import { NodeHistory, SubmissionEvidence, type RecordedCommit } from "./flow-node-history";
import { WebhookControls } from "./flow-webhook";
import { RunChat } from "./flow-run-chat";
import { ChatComposer } from "./flow-chat-composer";
import { chatRecipients, prepareChatMessage } from "./flow-chat-target";
import { RunDecisions } from "./flow-run-decisions";
import { requestsCurrentVisit, type TaskTarget } from "./flow-task-navigation";
import { changesRpc, historyRpc, diffRpc } from "../shared/changes";
import { useProjectMode } from "./project-mode";
import { useFlowWorkspaces } from "./flow-workspaces";
import { useFlowVisibility } from "./flow-delivery-visibility";
import { flowRoomQuery, useFlowUpdates } from "./flow-room-query";
import { Button, Field, Label, Row, nodePhaseLabel, runStatusLabel, type Colors } from "./flow-ui";
import { hostRpcSources } from "./host-rpc";

type Commit={hash:string;cwd:string;workspaceId:string};
function NodeRetry({c,busy,retry}:{c:Colors;busy:boolean;retry:(note:string)=>void}) {
  const [note,setNote]=useState<string|null>(null);
  if(note===null)return <Row><Button c={c} title="重试本节点" disabled={busy} onPress={()=>setNote("")}/></Row>;
  const suggestion=note.trim();
  return <View style={{gap:7}}>
    <Field c={c} title="重试说明（必填）" hint="告诉节点这次应如何继续" multi maxLength={4000} value={note} onChange={setNote}/>
    <Row><Button c={c} title="确认重试" disabled={busy||!suggestion} onPress={()=>retry(suggestion)}/>
      <Button c={c} title="取消" disabled={busy} onPress={()=>setNote(null)}/></Row>
  </View>;
}

function HumanDecision({c,run,node,visit,refresh}:{c:Colors;run:string;node:string;visit:number;refresh:()=>Promise<unknown>}) {
  const act=useRpc(humanAction),sending=useRef(false);
  const [rework,setRework]=useState(false),[suggestion,write]=useState(""),[busy,setBusy]=useState(false),[error,setError]=useState("");
  async function choose(action:"yes"|"no"){
    if(sending.current||(action==="no"&&!suggestion.trim()))return;
    sending.current=true;setBusy(true);setError("");
    try {
      const ok=await act({run,node,visit,action,waitForDispatch:false,...(action==="no"?{suggestion:suggestion.trim()}:{})});
      await refresh();
      if(!ok)throw Error("本轮判断已处理，请查看最新记录。");
    } catch(e){setError(e instanceof Error?e.message:String(e));}
    finally{sending.current=false;setBusy(false);}
  }
  return <View style={{gap:7}}>
    <Row><Button c={c} title="是" disabled={busy} onPress={()=>void choose("yes")}/>
      <Button c={c} title="否" active={rework} disabled={busy} onPress={()=>setRework(true)}/></Row>
    {rework&&<><Field c={c} title="返工建议" multi maxLength={4000} value={suggestion} onChange={write}/>
      <Row><Button c={c} title="提交返工建议" disabled={busy||!suggestion.trim()} onPress={()=>void choose("no")}/>
        <Button c={c} title="取消" disabled={busy} onPress={()=>{setRework(false);write("");setError("");}}/></Row></>}
    {!!error&&<Text accessibilityRole="alert" selectable style={{color:c.statusDanger}}>{error}</Text>}
  </View>;
}
function NodeChangesButton({c,host,workspaceId,visible,open}:{c:Colors;host:string;workspaceId:string;visible:boolean;open:()=>void}) {
  // Run details also open as a top-level screen, outside the workspace state provider.
  const workspaces = useFlowWorkspaces(host, visible);
  const cwd = workspaces.data?.find(w => w.id === workspaceId)?.cwd ?? "";
  const mode = useProjectMode(host, cwd, workspaceId, visible);
  return mode.isSuccess && mode.data.aggregateCommits ? <Button c={c} title="Agent 分类更改" onPress={open}/> : null;
}
function CommitReview({c,record,host,visible,remote}:{c:Colors;record:Commit;host:string;visible:boolean;remote?:boolean}) {
  const rpc=useRpc(changesRpc), history=useRpc(historyRpc), diff=useRpc(diffRpc);
  const [offset,page]=useState(0),[path,select]=useState("");
  const owner=remote?hostRpcSources.getCommands(host)??null:undefined;
  const mode=useProjectMode(host,record.cwd,record.workspaceId,visible,owner), enabled=visible&&owner!==null&&mode.isSuccess&&mode.data.aggregateCommits;
  const q=useQuery({queryKey:["flow-commit",host,record,offset],enabled,queryFn:()=>{
    const request={cwd:record.cwd,workspaceId:record.workspaceId,scope:"repository",mode:"commit",pinned:true,commit:record.hash,offset,limit:30} as const;
    return owner?owner.rpc(changesRpc,request):rpc(request);
  },staleTime:60000});
  const file=q.data?.files.find(f=>f.path===path);
  const h=useQuery({queryKey:["flow-history",host,record,path],enabled:enabled&&!!file,queryFn:()=>{
    const request={cwd:record.cwd,workspaceId:record.workspaceId,path:file!.historyPath,ref:record.hash};
    return owner?owner.rpc(historyRpc,request):history(request);
  }});
  const d=useQuery({queryKey:["flow-diff",host,record,path],enabled:enabled&&file?.category==="code",queryFn:()=>{
    const request={cwd:record.cwd,workspaceId:record.workspaceId,path,commit:record.hash};
    return owner?owner.rpc(diffRpc,request):diff(request);
  }});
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
  c:Colors; runId:string; host:string; taskWorkspace?:string; initialAgent?:string; initialView?:TaskTarget["view"]; request?:TaskTarget;
  setTabTitle?:(title:string|null)=>void;
  openAgent:(id:string,serverId?:string)=>void; openChanges:(workspace:string,agent:string)=>void;
}
export function RunRoom(props:Props) {
  const get=useRpc(getRun);
  const {ref,visible}=useFlowVisibility();
  const live=useFlowUpdates(visible?[props.host]:[]).has(props.host);
  const dispatchRefreshUntil=useRef(0);
  const q=useQuery({...flowRoomQuery(props.host,props.runId,()=>get({run:props.runId})),
    enabled:visible, notifyOnChangeProps:visible?undefined:[],
    refetchInterval:visible&&!live?q=>{
      const run=q.state.data;
      if(run?.status==="active" && Date.now()<dispatchRefreshUntil.current &&
        Object.values(run.states).some(s=>s.phase==="running" && s.launch!=="none")) return 350;
      return run?.status==="closed"&&!chatRecipients(run).length&&!run.graph.nodes.some(n=>{const archive=deliveryReview(run,n.id)?.archive;return archive==="manual"||archive==="queued";})?false:2000;
    }:false,retry:false});
  return <View ref={ref} collapsable={false} style={{flex:1,minWidth:0,minHeight:0}}>
    {q.data ? <RunView key={JSON.stringify([props.host,props.runId])} {...props} run={q.data} visible={visible}
      queryError={q.error?.message} refresh={()=>q.refetch()}
      refreshDecision={()=>{dispatchRefreshUntil.current=Date.now()+2000;return q.refetch();}}/> : <Label c={props.c} muted>{q.error?.message||"读取运行记录…"}</Label>}
  </View>;
}

function RunView({c,run:r,host,taskWorkspace,initialAgent,initialView,request,openAgent,openChanges,queryError,refresh,refreshDecision,visible,setTabTitle}:Props & {
  run:Run; visible:boolean; queryError?:string; refresh:()=>Promise<unknown>; refreshDecision:()=>Promise<unknown>;
}) {
  const act=useRpc(humanAction),post=useRpc(sendChat),close=useRpc(closeRun),grant=useRpc(setBroadcastPermission);
  const hosts=useHosts();
  const bound=initialAgent?r.graph.nodes.find(n=>n.kind==="agent"&&(r.states[n.id]?.workspaceId??n.workspaceId)===taskWorkspace&&r.states[n.id]?.agentId===initialAgent):undefined;
  const manual=r.graph.nodes.filter(n=>deliveryReview(r,n.id)?.archive==="manual");
  const [nodeId,select]=useState(()=>bound?.id??r.graph.nodes.find(n=>r.states[n.id]?.phase==="waiting")?.id??manual[0]?.id??r.graph.nodes.find(n=>r.states[n.id]?.phase==="blocked")?.id??r.graph.entry);
  const [reading,read]=useState<{node:string;visit:number}|null>(null);
  const [selectedView,switchView]=useState<TaskTarget["view"]|"decisions"|"agent">(initialView??"records");
  const [draft,write]=useState(""),[busy,setBusy]=useState(false),[error,setError]=useState(""),[confirm,askClose]=useState(false);
  const [target,setTarget]=useState<string>();
  const sending=useRef(false);
  const [all,showAll]=useState(false);
  const [chatVisit,setChatVisit]=useState(0);
  const [attachment,setAttachment]=useState<Attachment|null>(null);
  const [fullGraph,setFullGraph]=useState(false);
  const handledRequest=useRef<TaskTarget|undefined>(undefined);
  const boundId=bound?.id;
  const boundVisit=boundId ? deliveryReview(r,boundId)?.visit ?? r.states[boundId]?.visit : undefined;
  useLayoutEffect(() => {
    if (!request || request.run!==r.id || request.agent!==initialAgent) {
      handledRequest.current=undefined;
      if(initialAgent) read(null);
      return;
    }
    if (!boundId || boundVisit===undefined || handledRequest.current===request) return;
    handledRequest.current=request;
    select(boundId);
    switchView(request.view);
    if (request.view==="chat") setChatVisit(visit=>visit+1);
    read(requestsCurrentVisit(request,boundId,boundVisit) ? {node:boundId,visit:Math.max(1,boundVisit)} : null);
    setAttachment(null);askClose(false);setError("");
  }, [request,r.id,initialAgent,boundId,boundVisit]);
  const n=r.graph.nodes.find(n=>n.id===nodeId);
  const s=n?r.states[n.id]:undefined;
  const nodeName=n?.name;
  useEffect(()=>{
    if (!setTabTitle) return;
    setTabTitle(nodeName ? "Flow 任务 · "+nodeName : null);
    return ()=>setTabTitle(null);
  },[setTabTitle,nodeName]);
  const session=n?.kind==="agent" && s?.agentId && (!n.remote || s.remoteVisits?.some(binding=>binding.visit===s.visit))
    ? {agentId:s.agentId,hostId:n.remote?.hostId??host} : null;
  const view=selectedView==="agent" && (!AgentChat || !session || s?.launch!=="none") ? "records" : selectedView;
  const chatting=view==="agent" && !!session && !attachment;
  const window=useWindowDimensions();
  const waitingForAction=s?.phase==="blocked"&&!isWaitingForJoin(s);
  const closed=r.status==="closed"||r.status==="closing";
  const agentBlocked=n?.kind==="agent"&&s&&waitingForAction&&s.visit>0;
  const agentWaiting=n?.kind==="agent"&&s?.phase==="waiting"&&!s.pendingSubmission;
  const showRequest=!closed&&(agentBlocked||agentWaiting);
  const recipients=chatRecipients(r);
  const attention=closed?[]:r.graph.nodes.filter(node=>{
    const state=r.states[node.id];
    return node.kind==="agent"&&(state.phase==="waiting"||(state.phase==="blocked"&&state.visit>0&&!isWaitingForJoin(state)));
  });
  function readingTarget(id:string){return deliveryReview(r,id)?.visit??Math.max(1,r.states[id].visit);}
  function selectNode(id:string){select(id);pickView("records",id);}
  function pickView(next:typeof view,selected=nodeId,canRead=true){
    if(next==="chat") setChatVisit(visit=>visit+1);
    read(canRead&&next==="records"&&selected&&r.states[selected]?{node:selected,visit:readingTarget(selected)}:null);
    setAttachment(null);switchView(next);askClose(false);setError("");
  }
  async function command<T,>(fn:()=>Promise<T>,after?:(value:T)=>void){
    if(sending.current)return;sending.current=true;setBusy(true);setError("");
    try{const result=await fn();await refresh();after?.(result);}catch(e){setError(e instanceof Error?e.message:String(e));}finally{sending.current=false;setBusy(false);}
  }
  function address(node:string) {setTarget(node);pickView("chat");}
  function renderCommit(v:RecordedCommit) {
    if(!n||!s)return null;
    const remote=n.kind==="agent"?n.remote:undefined;
    const workspaceId=remote?s.remoteVisits?.find(record=>record.visit===v.visit)?.workspaceId??"":n.kind==="agent"?s.workspaceId??n.workspaceId:r.workspaceId??"";
    return <CommitReview key={v.cwd+v.hash} c={c} host={remote?.hostId??host} remote={!!remote} visible={visible} record={{hash:v.hash,cwd:v.cwd,workspaceId}}/>;
  }
  return <View style={{flex:1,minWidth:0,minHeight:0,backgroundColor:c.surface0}}>
    <View style={{paddingHorizontal:12,paddingVertical:8,gap:3}}>
      <Label c={c}>{r.graph.name} · {runStatusLabel(r.status,manual.length)}</Label>
      <Label c={c} muted>{r.graph.nodes.filter(n=>r.states[n.id]?.phase==="done").length}/{r.graph.nodes.length} 节点已完成</Label>
      {attention.length>0&&<ScrollView horizontal style={{flexGrow:0}} contentContainerStyle={{gap:6}} keyboardShouldPersistTaps="handled">
        {attention.map(node=>{
          const state=r.states[node.id];
          const status=state.phase==="blocked"?"阻断":state.pendingSubmission?"待验收":"待回复";
          return <Button c={c} key={node.id} title={status+" · "+node.name} onPress={()=>selectNode(node.id)}/>;
        })}
      </ScrollView>}
      {!!(error||queryError||r.error)&&<Text selectable style={{color:c.statusDanger}}>{error||queryError||r.error}</Text>}
    </View>
    {n&&!(chatting&&(window.width<700||window.height<550))&&<RunDiagram c={c} run={r} nodeId={n.id} select={selectNode} onExpand={()=>setFullGraph(true)} onAppend={at=>{
      if(busy)return;
      selectNode(at.source);setAttachment(at);
    }}/>}
    <View style={{paddingHorizontal:10,paddingVertical:5,borderBottomWidth:1,borderColor:c.border}}>
      <Row><Button c={c} title="节点记录" active={view==="records"&&!attachment} onPress={()=>pickView("records")}/>
        {!!AgentChat&&session&&<Button c={c} title="节点对话" active={chatting} disabled={s?.launch!=="none"} onPress={()=>pickView("agent")}/>}
        <Button c={c} title="Flow 群聊" active={view==="chat"&&!attachment} onPress={()=>pickView("chat")}/>
        <Button c={c} title="维护者判据" active={view==="decisions"&&!attachment} onPress={()=>pickView("decisions")}/>
        {r.status==="ready"&&<Button c={c} title="结束运行" onPress={()=>{pickView("chat");askClose(true);}}/>}
      </Row>
    </View>
    {chatting?<View style={{flex:1,minHeight:0}}>
      <Label c={c}>{nodeName}</Label>
      {visible&&!fullGraph&&<AgentChat key={JSON.stringify([session.hostId,session.agentId])} {...session}
        testID="flow-node-agent-chat" composer={s?.archived ? false : {controls:"none"}}/>}
    </View>:view==="chat"&&!attachment?<RunChat key={host+":"+r.id+":"+chatVisit} c={c} messages={r.messages} nodes={r.graph.nodes.filter(node=>node.kind==="agent")} all={all} showAll={showAll} confirming={confirm&&!closed} header={<>
      {!closed&&r.status==="ready"&&<Label c={c} muted>本次路径已完成，等待你手动结束。</Label>}
      {confirm&&!closed&&<Row><Label c={c} muted>结束时会归档已查看的交付会话，未查看的保留到手动归档。</Label>
        <Button c={c} title="确认结束" disabled={busy} onPress={()=>void command(()=>close({run:r.id}))}/>
        <Button c={c} title="继续运行" onPress={()=>askClose(false)}/></Row>}
    </>}>{afterSend=>r.status!=="closing"&&(!closed||!!recipients.length)&&<ChatComposer c={c} draft={draft} write={write} target={target} select={setTarget} recipients={recipients}
      busy={busy} closed={closed} close={closed||confirm?undefined:()=>askClose(true)} send={()=>void command(async()=>{
        const message=prepareChatMessage(draft,target,recipients);
        await post({run:r.id,...message});
        write(current=>current===draft?"":current);
        setTarget(undefined);afterSend();
      })}/>}</RunChat>:<ScrollView key={attachment?attachment.source+":"+attachment.port:view==="decisions"?"decisions":nodeId} style={{flex:1,minHeight:0}} keyboardShouldPersistTaps="handled" contentContainerStyle={{padding:12,gap:10}}>
      {attachment&&n&&!closed?<RunAppendForm c={c} host={host} run={r} source={n} port={attachment.port} busy={busy}
        cancel={()=>setAttachment(null)} submit={fn=>void command(fn,selectNode)}/>:
        view==="decisions"?<RunDecisions c={c} run={r} refresh={refresh}/>:
        view==="records"&&n&&s?<><Label c={c}>{n.name} · {s.phase==="waiting"&&s.pendingSubmission?"待验收":nodePhaseLabel(s)}</Label>
        {showRequest&&<View style={{padding:10,gap:8,borderLeftWidth:3,borderColor:agentBlocked?c.statusWarning:c.accent,backgroundColor:c.surface1,borderRadius:6}}>
          <Label c={c}>{agentWaiting?"需要你回答":s.requiredAction?"需要你处理":"阻断原因"}</Label>
          <Text selectable style={{color:c.foreground,fontSize:14,lineHeight:21}}>{(agentBlocked&&s.requiredAction)||s.reason||"本轮没有记录说明。"}</Text>
          {agentWaiting?<Row><Button c={c} title="回复并继续" onPress={()=>address(n.id)}/></Row>:
            <NodeRetry key={JSON.stringify([host,r.id,n.id,s.visit])} c={c} busy={busy}
              retry={suggestion=>void command(()=>act({run:r.id,node:n.id,visit:s.visit,action:"retry",suggestion}))}/>}
        </View>}
        {initialAgent&&!bound&&<Label c={c} muted>本次运行中找不到这个 Agent 的节点。</Label>}
        {n.kind==="agent"&&r.profiles?.some(p=>p.id===n.profileId)&&<Label c={c} muted>Agent Profile · {r.profiles.find(p=>p.id===n.profileId)?.name}</Label>}
        {n.kind==="agent"&&!closed&&<Row><Button c={c} title={canMentionAll(n)?"@全员 已开启":"@全员 已关闭"} active={canMentionAll(n)} disabled={busy}
          onPress={()=>void command(()=>grant({run:r.id,node:n.id,allowed:!canMentionAll(n)}))}/></Row>}
        {n.kind==="agent"&&s.phase==="waiting"&&s.pendingSubmission&&!closed&&<View style={{padding:9,gap:7,backgroundColor:c.surface1,borderRadius:6}}>
          <Label c={c}>交付待确认</Label>
          <Markdown>{s.pendingSubmission.summary}</Markdown>
          <SubmissionEvidence key={s.pendingSubmission.id} c={c} run={r} node={n}
            record={{visit:s.pendingSubmission.visit, receipts:s.pendingSubmission.receipts??[], commits:s.pendingSubmission.commits??[],
              artifacts:s.pendingSubmission.artifacts??[]}} renderCommit={renderCommit}/>
          <Row><Button c={c} title="确认交付" disabled={busy}
            onPress={()=>void command(()=>act({run:r.id,node:n.id,visit:s.visit,action:"accept",submissionId:s.pendingSubmission!.id}))}/>
            <Button c={c} title="要求修改" onPress={()=>address(n.id)}/></Row>
        </View>}
        {n.kind==="agent"&&n.remote&&<Label c={c} muted>{hosts.find(target=>target.serverId===n.remote!.hostId)?.label??n.remote.hostId}
          {s.phase==="running"&&!s.remoteVisits?.some(record=>record.visit===s.visit)?" · 等待执行主机接单":""}</Label>}
        {n.kind==="agent"&&session&&<Row>
          <Button c={c} title={"打开 Agent · 第 "+s.turns.length+" 轮"} disabled={s.launch!=="none"} onPress={()=>openAgent(session.agentId,session.hostId)}/>
          {!n.remote&&<NodeChangesButton c={c} host={host} workspaceId={s.workspaceId??n.workspaceId} visible={visible} open={()=>{
            setError("");
            try{openChanges(s.workspaceId??n.workspaceId,session.agentId);}catch(e){setError(e instanceof Error?e.message:String(e));}
          }}/>}</Row>}
        {n.kind==="webhook"&&<WebhookControls key={host+":"+r.id+":"+n.id+":"+s.visit} c={c} host={host}
          run={r.id} node={n} visit={s.visit} tracking={s.pullRequest} waiting={waitingForAction&&s.visit>0&&r.status==="active"} refresh={refresh}/>}
        {waitingForAction&&!closed&&n.kind==="human"&&<HumanDecision key={JSON.stringify([host,r.id,n.id,s.visit])}
          c={c} run={r.id} node={n.id} visit={s.visit} refresh={refreshDecision}/>}
        <NodeHistory key={n.id} c={c} host={host} run={r} node={n} active={visible&&!fullGraph} requestShown={showRequest} readingVisit={reading?.node===n.id?reading.visit:undefined}
          onReadVisit={visit=>read(visit?{node:n.id,visit}:null)} renderCommit={renderCommit}/>
      </>:<Label c={c} muted>此运行没有节点记录。</Label>}
    </ScrollView>}
    {fullGraph&&<FullRunGraph c={c} host={host} run={r} nodeId={n?.id} refresh={refresh} onClose={()=>setFullGraph(false)}/>}
  </View>;
}
