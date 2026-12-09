import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { ScrollView, Text, View, useWindowDimensions } from "react-native";
import { useQuery } from "@tanstack/react-query";
import { useHosts, useRpc } from "@getpaseo/plugin/client";
import { AgentChat, Icon, Markdown } from "@getpaseo/plugin/client/ui";
import { canMentionAll, getRun, humanAction, closeRun, deliveryReview, isWaitingForJoin, sendChat, setBroadcastPermission, type Attachment, type FlowNode, type Run } from "../shared/flow";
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
import { Button, Card, Chip, Field, Group, Heading, Label, Row, StatusBadge, Tabs, ToggleRow, mono, nodeStatus, nodeStatusLabel, phaseKey, phaseStatus,
  phaseTone, phaseTones, runStatus, runStatusLabel, type Colors, type PhaseKey } from "./flow-ui";
import { StatusMark } from "./status-mark";
import { statusPalette } from "./status-colors";
import { hostRpcSources } from "./host-rpc";

type Commit={hash:string;cwd:string;workspaceId:string};
// What a stopped or asking agent needs from the maintainer. The card's one action sits in its title line;
// a retry opens its note below and confirms there.
function RequestCard({c,tone,asking,title,reason,busy,reply,retry}:{c:Colors;tone:string;asking:boolean;title:string;reason:string;busy:boolean;
  reply:()=>void;retry:(note:string)=>void}) {
  const [note,setNote]=useState<string|null>(null);
  const suggestion=note?.trim()??"";
  return <ActionCard c={c} tone={tone} icon={asking?"MessageSquare":"CircleAlert"} title={title}
    action={asking?<Button c={c} size="sm" title="回复并继续" tone="primary" icon="Reply" onPress={reply}/>:
      note===null&&<Button c={c} size="sm" title="重试本节点" icon="RotateCcw" disabled={busy} onPress={()=>setNote("")}/>}>
    <Text selectable style={{color:c.foreground,fontSize:14,lineHeight:22}}>{reason}</Text>
    {!asking&&note!==null&&<View style={{gap:8}}>
      <Field c={c} title="重试说明（必填）" hint="告诉节点这次应如何继续" multi maxLength={4000} value={note} onChange={setNote}/>
      <Row><Button c={c} title="确认重试" tone="primary" disabled={busy||!suggestion} onPress={()=>retry(suggestion)}/>
        <Button c={c} title="取消" tone="ghost" disabled={busy} onPress={()=>setNote(null)}/></Row>
    </View>}
  </ActionCard>;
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
  return <View style={{gap:8}}>
    <Group><Button c={c} title="是" icon="Check" grow disabled={busy} onPress={()=>void choose("yes")}/>
      <Button c={c} title="否" icon="X" grow active={rework} disabled={busy} onPress={()=>setRework(true)}/></Group>
    {rework&&<><Field c={c} title="返工建议" multi maxLength={4000} value={suggestion} onChange={write}/>
      <Row><Button c={c} title="提交返工建议" tone="primary" disabled={busy||!suggestion.trim()} onPress={()=>void choose("no")}/>
        <Button c={c} title="取消" tone="ghost" disabled={busy} onPress={()=>{setRework(false);write("");setError("");}}/></Row></>}
    {!!error&&<Text accessibilityRole="alert" selectable style={{color:c.statusDanger}}>{error}</Text>}
  </View>;
}
// Whether the node's workspace sorts its changes by Agent. Run details also open as a top-level screen,
// outside the workspace state provider, so this reads the workspace list itself.
function useNodeChanges(host:string,workspaceId:string|undefined,visible:boolean) {
  const wanted=visible&&!!workspaceId;
  const workspaces = useFlowWorkspaces(host, wanted);
  const cwd = workspaces.data?.find(w => w.id === workspaceId)?.cwd ?? "";
  const mode = useProjectMode(host, cwd, workspaceId ?? "", wanted);
  return wanted && mode.isSuccess && mode.data.aggregateCommits;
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
  if(!enabled)return <Text selectable style={{color:c.foreground,fontFamily:mono,fontSize:12}}>{record.hash}</Text>;
  return <View style={{gap:8,padding:12,backgroundColor:c.surface0,borderWidth:1,borderColor:c.border,borderRadius:8}}>
    <Label c={c}>{q.data?.selectedCommit?.title||record.hash.slice(0,10)}</Label>
    {q.error&&<Text style={{color:c.statusDanger}}>{q.error.message}</Text>}
    {q.data&&<><Label c={c} muted>{q.data.summaries.map(s=>s.category==="code"?"代码 +"+s.added+" / −"+s.deleted:"资产 "+s.changed+" 个").join("　")}</Label>
    <Row>{q.data.files.map(f=><Button key={f.path} c={c} size="sm" tone="outline" title={f.path} icon="FileText" active={path===f.path} onPress={()=>select(f.path)}/>)}</Row>
    {(offset>0||q.data.hasMore)&&<Row>{offset>0&&<Button c={c} size="sm" title="上一页" tone="ghost" icon="ChevronLeft" onPress={()=>page(Math.max(0,offset-30))}/>}
    {q.data.hasMore&&<Button c={c} size="sm" title="下一页" tone="ghost" icon="ChevronRight" onPress={()=>page(offset+30)}/>}</Row>}</>}
    {h.data&&<Text selectable style={{color:c.foregroundMuted,fontFamily:mono,fontSize:11,lineHeight:17}}>{h.data.revisions.map(v=>v.hash.slice(0,8)+" "+v.title).join("\n")}</Text>}
    {d.data&&<Text selectable style={{color:c.foreground,fontFamily:mono,fontSize:11,lineHeight:17}}>{d.data.text}</Text>}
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
      refreshDecision={()=>{dispatchRefreshUntil.current=Date.now()+2000;return q.refetch();}}/> :
      <View style={{padding:16}}><Label c={props.c} muted>{q.error?.message||"读取运行记录…"}</Label></View>}
  </View>;
}

// The progress bar runs from finished work to the states that still hold the run.
const progressOrder=["done","running","waiting","joining","blocked"] as const;
const progressNames={running:"运行中",waiting:"待处理",joining:"等待汇合",blocked:"阻断"} as const;
function RunHeader({c,run:r,manual,attention,select,error,wrap}:{c:Colors;run:Run;manual:number;attention:FlowNode[];select:(id:string)=>void;error?:string;wrap:boolean}) {
  const tones=phaseTones(c);
  const counts:Record<PhaseKey,number>={pending:0,running:0,waiting:0,joining:0,blocked:0,done:0};
  for(const node of r.graph.nodes)counts[phaseKey(r.states[node.id],node.kind)]++;
  const total=r.graph.nodes.length;
  return <View style={{paddingHorizontal:16,paddingVertical:12,gap:10,borderBottomWidth:1,borderColor:c.border}}>
    <View style={{flexDirection:"row",flexWrap:"wrap",alignItems:"center",columnGap:10,rowGap:6}}>
      <Text accessibilityRole="header" style={{color:c.foreground,fontSize:16,lineHeight:22,fontWeight:"500",flexShrink:1}}>{r.graph.name}</Text>
      <StatusBadge c={c} tone={runStatus(r.status)}>{runStatusLabel(r.status,manual)}</StatusBadge>
    </View>
    <View style={{flexDirection:"row",flexWrap:"wrap",alignItems:"center",columnGap:14,rowGap:6}}>
      <View accessibilityRole="progressbar" accessibilityValue={{min:0,max:total,now:counts.done}}
        style={{flexDirection:"row",width:220,maxWidth:"100%",height:6,borderRadius:3,overflow:"hidden",backgroundColor:c.surface2}}>
        {progressOrder.map(key=>counts[key]>0&&<View key={key} style={{width:`${counts[key]/Math.max(1,total)*100}%`,backgroundColor:tones[key]}}/>)}
      </View>
      <Text style={{color:c.foreground,fontSize:12,fontWeight:"500"}}>{counts.done}/{total} 节点已完成</Text>
      {(["running","waiting","joining","blocked"] as const).filter(key=>counts[key]>0).map(key=>
        <View key={key} style={{flexDirection:"row",alignItems:"center",gap:4}}>
          <StatusMark c={c} tone={phaseStatus(key)}/>
          <Text style={{color:c.foregroundMuted,fontSize:12}}>{progressNames[key]} {counts[key]}</Text>
        </View>)}
    </View>
    {attention.length>0&&(()=>{
      const chips=[<Text key="label" style={{color:c.foregroundMuted,fontSize:12}}>待你处理</Text>,...attention.map(node=>{
        const state=r.states[node.id];
        const status=node.kind==="human"?"待判断":state.phase==="blocked"?"阻断":state.pendingSubmission?"待验收":"待回复";
        return <Chip key={node.id} c={c} tone={nodeStatus(state,node.kind)} title={status+" · "+node.name} onPress={()=>select(node.id)}/>;
      })];
      // A narrow panel keeps the requests on one scrolling line, so they do not push the graph off screen.
      return wrap?<View style={{flexDirection:"row",flexWrap:"wrap",alignItems:"center",gap:8}}>{chips}</View>:
        <ScrollView horizontal style={{flexGrow:0,marginHorizontal:-16}} contentContainerStyle={{alignItems:"center",gap:8,paddingHorizontal:16}}
          keyboardShouldPersistTaps="handled">{chips}</ScrollView>;
    })()}
    {!!error&&<Text selectable style={{color:c.statusDanger,fontSize:13}}>{error}</Text>}
  </View>;
}
// A titled card for something the maintainer has to act on. The colored edge says how urgent it is,
// and a card with a single action keeps it in the title line.
function ActionCard({c,tone,icon,title,action,children}:{c:Colors;tone:string;icon:string;title:string;action?:ReactNode;children:ReactNode}) {
  return <Card c={c} style={{borderLeftWidth:3,borderLeftColor:tone}}>
    <View style={{flexDirection:"row",alignItems:"center",gap:8}}>
      <Icon name={icon} size={16} color={tone}/>
      <View style={{flex:1,minWidth:0}}><Heading c={c}>{title}</Heading></View>
      {action||null}
    </View>
    {children}
  </Card>;
}
// Wide windows show the graph and the inspector side by side. Narrow ones stack them.
const splitWidth=1000;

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
  const [width,setWidth]=useState(0);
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
  const changesWorkspace=n?.kind==="agent"&&session&&!n.remote?s?.workspaceId??n.workspaceId:undefined;
  const sortsChanges=useNodeChanges(host,changesWorkspace,visible);
  const view=selectedView==="agent" && (!AgentChat || !session || s?.launch!=="none") ? "records" : selectedView;
  const chatting=view==="agent" && !!session && !attachment;
  const window=useWindowDimensions();
  const wide=width>=splitWidth;
  const showDiagram=!!n&&(wide||!(chatting&&(window.width<700||window.height<550)));
  const waitingForAction=s?.phase==="blocked"&&!isWaitingForJoin(s);
  const closed=r.status==="closed"||r.status==="closing";
  const agentBlocked=n?.kind==="agent"&&s&&waitingForAction&&s.visit>0;
  const agentWaiting=n?.kind==="agent"&&s?.phase==="waiting"&&!s.pendingSubmission;
  const showRequest=!closed&&(agentBlocked||agentWaiting);
  const recipients=chatRecipients(r);
  const attention=closed?[]:r.graph.nodes.filter(node=>{
    const state=r.states[node.id], stopped=state.phase==="blocked"&&state.visit>0&&!isWaitingForJoin(state);
    return node.kind==="agent"?state.phase==="waiting"||stopped:node.kind==="human"&&stopped;
  });
  const palette=statusPalette(c);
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
  const phaseText=n&&s?nodeStatusLabel(s,n.kind):"";
  const profile=n?.kind==="agent"?r.profiles?.find(p=>p.id===n.profileId)?.name:undefined;
  const remoteHost=n?.kind==="agent"&&n.remote&&s?(hosts.find(target=>target.serverId===n.remote!.hostId)?.label??n.remote.hostId)+
    (s.phase==="running"&&!s.remoteVisits?.some(record=>record.visit===s.visit)?" · 等待执行主机接单":""):undefined;
  const tabs=[{key:"records",title:"节点记录"},
    ...(AgentChat&&session?[{key:"agent",title:"节点对话",disabled:s?.launch!=="none"}]:[]),
    {key:"chat",title:"Flow 群聊"},{key:"decisions",title:"维护者判据"}];
  // One action sits at the end of the node's details; two share a line in equal halves.
  const actions=session?1+(sortsChanges?1:0):0;
  const meta=[profile&&"Agent Profile · "+profile,session&&s&&"第 "+s.turns.length+" 轮",remoteHost].filter(Boolean).join(" · ");
  const openSession=session&&s&&<Button c={c} title="打开 Agent" icon="Bot" grow={actions>1} size={actions>1?"md":"sm"} disabled={s.launch!=="none"}
    onPress={()=>openAgent(session.agentId,session.hostId)}/>;
  const records=view==="records"&&n&&s?<>
    <View style={{gap:10}}>
      <View style={{flexDirection:"row",flexWrap:"wrap",alignItems:"center",columnGap:10,rowGap:6}}>
        <Heading c={c} size={16}>{n.name}</Heading>
        <StatusBadge c={c} tone={nodeStatus(s,n.kind)}>{phaseText}</StatusBadge>
      </View>
      {!!meta&&<View style={{flexDirection:"row",alignItems:"center",gap:12}}>
        <Text style={{flex:1,minWidth:0,color:c.foregroundMuted,fontSize:12,lineHeight:17}}>{meta}</Text>
        {actions===1&&openSession}
      </View>}
      {actions>1&&<Group>{openSession}
        <Button c={c} title="分类更改" icon="GitCompareArrows" grow onPress={()=>{
          setError("");
          try{openChanges(changesWorkspace!,session!.agentId);}catch(e){setError(e instanceof Error?e.message:String(e));}
        }}/></Group>}
      {n.kind==="agent"&&!closed&&<ToggleRow c={c} title="允许本节点 @全员" value={canMentionAll(n)} disabled={busy}
        onChange={allowed=>void command(()=>grant({run:r.id,node:n.id,allowed}))}/>}
    </View>
    {initialAgent&&!bound&&<Label c={c} muted>本次运行中找不到这个 Agent 的节点。</Label>}
    {showRequest&&<RequestCard key={JSON.stringify([host,r.id,n.id,s.visit])} c={c} tone={agentBlocked?phaseTone(c,s,n.kind):palette.needs_input}
      asking={!!agentWaiting} title={agentWaiting?"需要你回答":s.requiredAction?"需要你处理":"阻断原因"}
      reason={(agentBlocked&&s.requiredAction)||s.reason||"本轮没有记录说明。"} busy={busy} reply={()=>address(n.id)}
      retry={suggestion=>void command(()=>act({run:r.id,node:n.id,visit:s.visit,action:"retry",suggestion}))}/>}
    {n.kind==="agent"&&s.phase==="waiting"&&s.pendingSubmission&&!closed&&<ActionCard c={c} tone={palette.needs_input} icon="ClipboardCheck" title="交付待确认">
      <Markdown>{s.pendingSubmission.summary}</Markdown>
      <SubmissionEvidence key={s.pendingSubmission.id} c={c} run={r} node={n}
        record={{visit:s.pendingSubmission.visit, receipts:s.pendingSubmission.receipts??[], commits:s.pendingSubmission.commits??[],
          artifacts:s.pendingSubmission.artifacts??[]}} renderCommit={renderCommit}/>
      <View style={{flexDirection:"row",gap:8,paddingTop:12,borderTopWidth:1,borderColor:c.border}}>
        <Button c={c} title="确认交付" tone="primary" icon="Check" grow disabled={busy}
          onPress={()=>void command(()=>act({run:r.id,node:n.id,visit:s.visit,action:"accept",submissionId:s.pendingSubmission!.id}))}/>
        <Button c={c} title="要求修改" icon="Reply" grow onPress={()=>address(n.id)}/>
      </View>
    </ActionCard>}
    {n.kind==="webhook"&&<WebhookControls key={host+":"+r.id+":"+n.id+":"+s.visit} c={c} host={host}
      run={r.id} node={n} visit={s.visit} tracking={s.pullRequest} waiting={waitingForAction&&s.visit>0&&r.status==="active"} refresh={refresh}/>}
    {waitingForAction&&!closed&&n.kind==="human"&&<ActionCard c={c} tone={palette.needs_input} icon="Scale" title="需要你判断">
      <HumanDecision key={JSON.stringify([host,r.id,n.id,s.visit])} c={c} run={r.id} node={n.id} visit={s.visit} refresh={refreshDecision}/>
    </ActionCard>}
    <View style={{gap:12}}>
      <Heading c={c}>执行记录</Heading>
      <NodeHistory key={n.id} c={c} host={host} run={r} node={n} active={visible&&!fullGraph} requestShown={showRequest} readingVisit={reading?.node===n.id?reading.visit:undefined}
        onReadVisit={visit=>read(visit?{node:n.id,visit}:null)} renderCommit={renderCommit}/>
    </View>
  </>:<Label c={c} muted>此运行没有节点记录。</Label>;
  return <View onLayout={event=>{const next=event.nativeEvent.layout.width;setWidth(old=>Math.abs(old-next)<1?old:next);}}
    style={{flex:1,minWidth:0,minHeight:0,backgroundColor:c.surface0}}>
    <RunHeader c={c} run={r} manual={manual.length} attention={attention} select={selectNode} error={error||queryError||r.error} wrap={width>=640}/>
    <View style={{flex:1,minWidth:0,minHeight:0,flexDirection:wide?"row":"column"}}>
      {n&&showDiagram&&<RunDiagram c={c} run={r} nodeId={n.id} fill={wide} select={selectNode} onExpand={()=>setFullGraph(true)} onAppend={at=>{
        if(busy)return;
        selectNode(at.source);setAttachment(at);
      }}/>}
      <View style={wide&&showDiagram?{width:Math.round(Math.min(600,Math.max(420,width*.36))),minHeight:0,borderLeftWidth:1,borderColor:c.border}:{flex:1,minWidth:0,minHeight:0}}>
        <Tabs c={c} items={tabs} active={attachment?null:view} onSelect={key=>pickView(key as typeof view)}
          trailing={r.status==="ready"&&<Button c={c} size="sm" title="结束运行" tone="primary" onPress={()=>{pickView("chat");askClose(true);}}/>}/>
        {chatting?<View style={{flex:1,minHeight:0}}>
          <View style={{flexDirection:"row",flexWrap:"wrap",alignItems:"center",columnGap:10,rowGap:4,paddingHorizontal:16,paddingVertical:10,borderBottomWidth:1,borderColor:c.border}}>
            <Heading c={c}>{nodeName}</Heading>
            {s&&<StatusBadge c={c} tone={nodeStatus(s,n?.kind)}>{phaseText}</StatusBadge>}
          </View>
          {visible&&!fullGraph&&<AgentChat key={JSON.stringify([session.hostId,session.agentId])} {...session}
            testID="flow-node-agent-chat" composer={s?.archived ? false : {controls:"none"}}/>}
        </View>:view==="chat"&&!attachment?<RunChat key={host+":"+r.id+":"+chatVisit} c={c} messages={r.messages} nodes={r.graph.nodes.filter(node=>node.kind==="agent")} all={all} showAll={showAll} confirming={confirm&&!closed} header={<>
          {!closed&&r.status==="ready"&&<Label c={c} muted>本次路径已完成，等待你手动结束。</Label>}
          {confirm&&!closed&&<Row><Label c={c} muted>结束时会归档已查看的交付会话，未查看的保留到手动归档。</Label>
            <Button c={c} title="确认结束" tone="primary" disabled={busy} onPress={()=>void command(()=>close({run:r.id}))}/>
            <Button c={c} title="继续运行" tone="ghost" onPress={()=>askClose(false)}/></Row>}
        </>}>{afterSend=>r.status!=="closing"&&(!closed||!!recipients.length)&&<ChatComposer c={c} draft={draft} write={write} target={target} select={setTarget} recipients={recipients}
          busy={busy} closed={closed} close={closed||confirm?undefined:()=>askClose(true)} send={()=>void command(async()=>{
            const message=prepareChatMessage(draft,target,recipients);
            await post({run:r.id,...message});
            write(current=>current===draft?"":current);
            setTarget(undefined);afterSend();
          })}/>}</RunChat>:<ScrollView key={attachment?attachment.source+":"+attachment.port:view==="decisions"?"decisions":nodeId} style={{flex:1,minHeight:0}}
          keyboardShouldPersistTaps="handled" contentContainerStyle={{padding:16,gap:16}}>
          {attachment&&n&&!closed?<RunAppendForm c={c} host={host} run={r} source={n} port={attachment.port} busy={busy}
            cancel={()=>setAttachment(null)} submit={fn=>void command(fn,selectNode)}/>:
            view==="decisions"?<RunDecisions c={c} run={r} refresh={refresh}/>:records}
        </ScrollView>}
      </View>
    </View>
    {fullGraph&&<FullRunGraph c={c} host={host} run={r} nodeId={n?.id} refresh={refresh} onClose={()=>setFullGraph(false)}/>}
  </View>;
}
