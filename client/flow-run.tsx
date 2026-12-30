import { Text } from "./flow-theme";
import { Icon } from "./flow-icon";
import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { View } from "react-native";
import { useQuery } from "@tanstack/react-query";
import { useRpc, type PluginHostNavigationActions } from "@getpaseo/plugin/client";
import { getRun, humanAction, deliveryReview, isWaitingForJoin, profilesRpc, sendChat, type Attachment, type Message, type Run } from "../shared/flow";
import { DeliveryDetails } from "./flow-review";
import { RunCrop } from "./flow-run-crop";
import { RunOverview, actionText, runAttention, type Waiting } from "./flow-run-overview";
import { NodeInspector } from "./flow-node-inspector";
import { NodeChanges } from "./flow-node-changes";
import { RunAppendForm } from "./flow-run-append";
import { NodeHistory } from "./flow-node-history";
import { WebhookControls } from "./flow-webhook";
import { RunChat, chatAvatar } from "./flow-run-chat";
import { chatAuthorColors } from "./flow-history";
import { selectRunNode, useRunSelection } from "./flow-run-selection";
import { ChatComposer } from "./flow-chat-composer";
import { chatRecipients, prepareChatMessage } from "./flow-chat-target";
import { RunDecisions } from "./flow-run-decisions";
import { RunNavigator } from "./flow-run-navigator";
import { requestsCurrentVisit, type TaskTarget } from "./flow-task-navigation";
import { useFlowVisibility } from "./flow-delivery-visibility";
import { flowRoomQuery, useFlowUpdates } from "./flow-room-query";
import { Button, Card, Field, Group, Heading, Label, PaneBar, PaneScroll, Tabs, nodeStatusLabel, phaseTone, useFailure, type Colors } from "./flow-ui";
import { statusPalette } from "./status-colors";
import { nodeHost, useHostRpc } from "./owner-rpc";
import { RunHosts } from "./flow-run-hosts";
import { tr, trText } from "./i18n";

// What a stopped agent needs from the user, with the two ways on at the bottom of the card: 重试 sends a note to the same
// session, 重置会话 starts a new one in its workspace. A question is answered in the node's own conversation, never here.
function BlockedCard({c,tone,title,reason,cause,busy,profile,retry,reset}:{c:Colors;tone:string;title:string;reason:string;cause?:string;busy:boolean;
  profile?:string;retry:(note:string)=>void;reset?:(note?:string)=>void}) {
  const [way,choose]=useState<"retry"|"reset"|null>(null),[note,setNote]=useState("");
  const suggestion=note.trim(),resetting=way==="reset";
  return <ActionCard c={c} tone={tone} icon="CircleAlert" title={title} actions={way===null?<>
      <Button c={c} title={tr("重试本节点")} tone="primary" icon="RotateCcw" grow disabled={busy} onPress={()=>choose("retry")}/>
      {reset&&<Button c={c} title={tr("重置会话")} icon="MessageSquarePlus" grow disabled={busy} onPress={()=>choose("reset")}/>}
    </>:undefined}>
    {!!cause&&cause!==reason&&<>
      <Text selectable style={{color:c.foreground,fontSize:14,lineHeight:21}}>{cause}</Text>
      <Label c={c} muted>{tr("需要你处理")}</Label>
    </>}
    <Text selectable style={{color:c.foreground,fontSize:14,lineHeight:21}}>{reason}</Text>
    {way!==null&&<View style={{gap:8}}>
      {resetting&&<Text style={{color:c.foregroundMuted,fontSize:14,lineHeight:21}}>{
        tr("归档本节点的旧会话，在原工作区开新会话继续，已有改动都保留。新会话使用「{profile}」的最新设置，本次运行中还没开始的同预设节点也一样。新会话看不到旧对话，需要延续的决定请写在下面。",{profile:profile??"Agent Profile"})}</Text>}
      <Field c={c} title={resetting?tr("补充说明（可选）"):tr("重试说明（必填）")} hint={tr("告诉节点这次应如何继续")} multi maxLength={4000} value={note} onChange={setNote}/>
      <Group><Button c={c} title={resetting?tr("确认重置"):tr("确认重试")} tone="primary" grow disabled={busy||(!resetting&&!suggestion)}
        onPress={()=>resetting?reset?.(suggestion||undefined):retry(suggestion)}/>
        <Button c={c} title={tr("取消")} grow disabled={busy} onPress={()=>{choose(null);setNote("");}}/></Group>
    </View>}
  </ActionCard>;
}

function HumanDecision({c,run,node,visit,owner,refresh}:{c:Colors;run:string;node:string;visit:number;owner?:string;refresh:()=>Promise<unknown>}) {
  const act=useHostRpc(humanAction,owner),sending=useRef(false);
  const [rework,setRework]=useState(false),[suggestion,write]=useState(""),[busy,setBusy]=useState(false);
  const failure=useFailure();
  async function choose(action:"yes"|"no"){
    if(sending.current||(action==="no"&&!suggestion.trim()))return;
    sending.current=true;setBusy(true);
    try {
      const ok=await act({run,node,visit,action,waitForDispatch:false,...(action==="no"?{suggestion:suggestion.trim()}:{})});
      await refresh();
      if(!ok)throw Error(tr("本轮判断已处理，请查看最新记录。"));
    } catch(e){failure(e);}
    finally{sending.current=false;setBusy(false);}
  }
  return <View style={{gap:12}}>
    <Text style={{color:c.foreground,fontSize:14,lineHeight:22}}>{tr("选「是」走「是」分支；选「否」要写返工建议，节点按建议返工。")}</Text>
    <Group><Button c={c} title={tr("是")} tone="primary" icon="Check" grow disabled={busy} onPress={()=>void choose("yes")}/>
      <Button c={c} title={tr("否")} icon="X" grow active={rework} disabled={busy} onPress={()=>setRework(true)}/></Group>
    {rework&&<><Field c={c} title={tr("返工建议")} multi maxLength={4000} value={suggestion} onChange={write}/>
      <Group><Button c={c} title={tr("提交返工建议")} tone="primary" grow disabled={busy||!suggestion.trim()} onPress={()=>void choose("no")}/>
        <Button c={c} title={tr("取消")} grow disabled={busy} onPress={()=>{setRework(false);write("");}}/></Group></>}
  </View>;
}
interface Props {
  c:Colors; runId:string; host:string; taskWorkspace?:string; initialAgent?:string; initialView?:TaskTarget["view"]; request?:TaskTarget;
  compact?:boolean; openAgent?:PluginHostNavigationActions["openAgent"];
  // The run page shows the whole graph beside the task, so the node's preview starts folded there.
  graphBeside?:boolean;
  // Takes a panel beside a session on to the one that replaced it.
  follow?:(agent:string)=>void;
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
      queryError={trText(q.error?.message)} refresh={()=>q.refetch()}
      refreshDecision={()=>{dispatchRefreshUntil.current=Date.now()+2000;return q.refetch();}}/> :
      <View style={{padding:16}}><Label c={props.c} muted>{trText(q.error?.message)||tr("读取运行记录…")}</Label></View>}
  </View>;
}

// A titled card for something the user has to act on. The icon and title take the urgency's color,
// and its actions share one row at the bottom.
function ActionCard({c,tone,icon,title,actions,children}:{c:Colors;tone:string;icon:string;title:string;actions?:ReactNode;children:ReactNode}) {
  return <Card c={c}>
    <View style={{flexDirection:"row",alignItems:"center",gap:8}}>
      <Icon name={icon} size={16} color={tone}/>
      <Text accessibilityRole="header" style={{flex:1,minWidth:0,color:tone,fontSize:14,lineHeight:20,fontWeight:"500"}}>{title}</Text>
    </View>
    {children}
    {!!actions&&<Group>{actions}</Group>}
  </Card>;
}
type View_="records"|"inspector"|"changes"|"chat"|"decisions"|"navigator";
const nodePages:readonly View_[]=["records","inspector","changes"];
const firstLine=(text:string)=>text.split(/\r?\n/).find(line=>line.trim())?.trim()??text;

function RunView({c,run:r,host,taskWorkspace,initialAgent,initialView,request,queryError,refresh,refreshDecision,visible,graphBeside=false,follow}:Props & {
  run:Run; visible:boolean; queryError?:string; refresh:()=>Promise<{data?:Run}>; refreshDecision:()=>Promise<unknown>;
}) {
  const post=useRpc(sendChat),readProfiles=useRpc(profilesRpc);
  const bound=initialAgent?r.graph.nodes.find(n=>n.kind==="agent"&&(r.states[n.id]?.workspaceId??n.workspaceId)===taskWorkspace&&r.states[n.id]?.agentId===initialAgent):undefined;
  const manual=r.graph.nodes.filter(n=>deliveryReview(r,n.id)?.archive==="manual");
  const nodeId=useRunSelection(host,r.id,()=>bound?.id??r.graph.nodes.find(n=>r.states[n.id]?.phase==="waiting")?.id??manual[0]?.id??
    r.graph.nodes.find(n=>r.states[n.id]?.phase==="blocked")?.id??r.graph.entry??undefined);
  const select=(id:string)=>selectRunNode(host,r.id,id);
  // The task beside a node's own conversation starts on that node.
  useLayoutEffect(()=>{if(bound)select(bound.id);},[bound?.id]);
  const [reading,read]=useState<{node:string;visit:number}|null>(null);
  const [view,switchView]=useState<View_>(initialView??"records");
  const [draft,write]=useState(""),[busy,setBusy]=useState(false);
  const failure=useFailure();
  const [target,setTarget]=useState<string>();
  const sending=useRef(false);
  const [all,showAll]=useState(false);
  const [chatVisit,setChatVisit]=useState(0);
  const [attachment,setAttachment]=useState<Attachment|null>(null);
  const [finding,setFinding]=useState(false);
  const [jump,setJump]=useState<Waiting|null>(null);
  const [showCrop,setShowCrop]=useState(!graphBeside);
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
    setAttachment(null);setFinding(false);setJump(null);
  }, [request,r.id,initialAgent,boundId,boundVisit]);
  const n=r.graph.nodes.find(n=>n.id===nodeId);
  const s=n?r.states[n.id]:undefined;
  // In a run shared by several hosts, a node's actions go to the host that runs it.
  const owner=nodeHost(r,n?.id);
  const act=useHostRpc(humanAction,owner);
  // A node added in the graph lives in the run's draft until it is applied. It has no records or changes yet, so picking it opens its settings.
  const pending=!!nodeId&&!n;
  useLayoutEffect(()=>{if(pending&&(view==="records"||view==="changes"))switchView("inspector");},[nodeId,pending]);
  const waitingForAction=s?.phase==="blocked"&&!isWaitingForJoin(s);
  const closed=r.status==="closed"||r.status==="closing";
  const agentBlocked=n?.kind==="agent"&&s&&waitingForAction&&s.visit>0;
  const showRequest=!closed&&!!agentBlocked;
  const recipients=chatRecipients(r);
  const attention=runAttention(r);
  // The chat draws each agent with its profile's icon and color. The live profile wins over the run's snapshot.
  const liveProfiles=useQuery({queryKey:["flow-native-profiles",host],queryFn:()=>readProfiles({}),enabled:visible&&view==="chat",staleTime:60000,retry:false});
  const chatProfiles=[...(liveProfiles.data??[]),...(r.profiles??[])];
  const palette=statusPalette(c);
  const authorColor=chatAuthorColors(r.messages,palette.dim);
  function readingTarget(id:string){return deliveryReview(r,id)?.visit??Math.max(1,r.states[id].visit);}
  // Choosing a node keeps the tab, except the chat, the decisions and the log, which belong to the whole run.
  function selectNode(id:string){select(id);pickView(nodePages.includes(view)?view:"records",id);}
  function pickView(next:View_,selected=nodeId,canRead=true){
    if(next==="chat") setChatVisit(visit=>visit+1);
    read(canRead&&next==="records"&&selected&&r.states[selected]?{node:selected,visit:readingTarget(selected)}:null);
    setAttachment(null);switchView(next);setFinding(false);setJump(null);
  }
  async function command<T,>(fn:()=>Promise<T>,after?:(value:T,run?:Run)=>void){
    if(sending.current)return;sending.current=true;setBusy(true);
    try{const result=await fn(),{data}=await refresh();after?.(result,data);}catch(e){failure(e);}finally{sending.current=false;setBusy(false);}
  }
  function resetSession(id:string,visit:number,suggestion?:string){
    void command(()=>act({run:r.id,node:id,visit,action:"reset",suggestion}),(_,run)=>{
      const session=run?.states[id];
      if(id===bound?.id&&session?.phase==="running"&&session.agentId)follow?.(session.agentId);
    });
  }

  const tabs=[{key:"records",title:tr("节点记录"),short:tr("记录")},{key:"inspector",title:tr("节点说明"),short:tr("说明")},
    {key:"changes",title:tr("节点更改"),short:tr("更改")},{key:"chat",title:tr("Flow 群聊"),short:tr("群聊")},{key:"decisions",title:tr("用户决策"),short:tr("决策")},
    ...(r.navigator||r.options?.navigator?[{key:"navigator",title:tr("领航日志"),short:tr("领航")}]:[])];
  // The node follows the selection in the run graph. Its pages share the bar above that names it, so the records start with what happened.
  const records=n&&s?<>
    {initialAgent&&!bound&&<Label c={c} muted>{tr("本次运行中找不到这个 Agent 的节点。")}</Label>}
    {n.kind==="agent"&&<DeliveryDetails key={JSON.stringify([r.id,n.id,s.visit,s.requirementsVersion,s.pendingSubmission?.id])} c={c} run={r} node={n} refresh={refresh}/>}
    {showRequest&&<BlockedCard key={JSON.stringify([host,r.id,n.id,s.visit])} c={c} tone={phaseTone(c,s,n.kind)} title={nodeStatusLabel(s,n.kind)}
      cause={s.requiredAction?trText(s.reason):undefined} reason={actionText(n,s)} busy={busy} profile={r.profiles?.find(p=>p.id===n.profileId)?.name}
      retry={suggestion=>void command(()=>act({run:r.id,node:n.id,visit:s.visit,action:"retry",suggestion}))}
      // An older run's node on another host gets a new session there at every retry.
      reset={n.remote&&!r.replica?undefined:suggestion=>resetSession(n.id,s.visit,suggestion)}/>}
    {n.kind==="webhook"&&<WebhookControls key={host+":"+r.id+":"+n.id+":"+s.visit} c={c} host={host} remote={owner}
      run={r.id} node={n} visit={s.visit} tracking={s.pullRequest} waiting={waitingForAction&&s.visit>0&&r.status==="active"} refresh={refresh}/>}
    {waitingForAction&&!closed&&n.kind==="human"&&<ActionCard c={c} tone={c.statusWarning} icon="Scale" title={nodeStatusLabel(s,n.kind)}>
      <HumanDecision key={JSON.stringify([host,r.id,n.id,s.visit])} c={c} run={r.id} node={n.id} visit={s.visit} owner={owner} refresh={refreshDecision}/>
    </ActionCard>}
    <View style={{gap:8}}>
      <Heading c={c}>{tr("执行记录")}</Heading>
      <NodeHistory key={n.id} c={c} host={host} run={r} node={n} active={visible} requestShown={showRequest} readingVisit={reading?.node===n.id?reading.visit:undefined}
        onReadVisit={visit=>read(visit?{node:n.id,visit}:null)}/>
    </View>
  </>:<Label c={c} muted>{pending?tr("这个节点应用到本次运行后才有记录。"):tr("此运行没有节点记录。")}</Label>;
  // A node's changes are read on the host that runs it.
  const showChanges=n?.kind==="agent"&&!!s&&(s.visit>0||!!s.agentId);
  const changesNote=pending?tr("这个节点应用到本次运行并启动后，这里显示它的更改。"):!n?"":n.kind!=="agent"?tr("人工判断和 Webhook 节点没有自己的更改。"):
    tr("节点启动后，这里显示它的更改。");
  const appending=!!attachment&&!!n&&!closed;
  const content=appending&&attachment&&n?<PaneScroll key={attachment.source+":"+attachment.port}>
      <RunAppendForm c={c} host={host} run={r} source={n} port={attachment.port} busy={busy}
        cancel={()=>setAttachment(null)} submit={fn=>void command(fn,selectNode)}/>
    </PaneScroll>:
    view==="inspector"?nodeId?<NodeInspector key={nodeId} c={c} host={host} run={r} nodeId={nodeId} select={selectNode} refresh={refresh}/>:records:
    view==="changes"?showChanges&&n?<NodeChanges key={host+":"+r.id+":"+n.id} c={c} host={host} run={r} node={n} visible={visible}/>:
      <View style={{padding:16}}><Label c={c} muted>{changesNote}</Label></View>:
    view==="chat"?<><PaneBar c={c} testID="flow-run-bar" leading={<Icon name="Route" size={16} color={c.foregroundMuted}/>} title={tr("本次运行")}
      detail={tr("{n} 条消息",{n:r.messages.length})} trailing={<Button c={c} size="sm" tone="ghost" iconOnly icon="Search" title={tr("搜索群聊")}
        active={finding} onPress={()=>setFinding(!finding)}/>}/>
    <RunChat key={host+":"+r.id+":"+chatVisit} c={c} messages={r.messages} states={r.states} profiles={chatProfiles} nodes={r.graph.nodes} all={all} showAll={showAll}
      finding={finding} closeSearch={()=>setFinding(false)} header={<>
      {!closed&&r.status==="ready"&&<Label c={c} muted>{tr("本次路径已完成，等待你手动结束。")}</Label>}
    </>}>{afterSend=>r.status!=="closing"&&(!closed||!!recipients.length)&&<ChatComposer c={c} draft={draft} write={write} target={target} select={setTarget} recipients={recipients}
      avatar={id=>chatAvatar(c,r.graph.nodes.find(node=>node.id===id),chatProfiles,palette.dim,authorColor({actor:"agent",node:id,by:""} as Message)??c.foregroundMuted)}
      busy={busy} closed={closed} send={()=>void command(async()=>{
        const message=prepareChatMessage(draft,target,recipients);
        await post({run:r.id,...message});
        write(current=>current===draft?"":current);
        setTarget(undefined);afterSend();
      })}/>}</RunChat></>:
    view==="decisions"?<RunDecisions c={c} run={r} refresh={refresh}/>:
    view==="navigator"?<RunNavigator key={host+":"+r.id} c={c} host={host} run={r} visible={visible} select={selectNode}/>:
    <PaneScroll key={nodeId}>{records}</PaneScroll>;
  // A node's pages open on the bar that names it, with its place in the graph below; the chat, the decisions and the log cover the whole run.
  const nodePage=!appending&&nodePages.includes(view);
  return <View style={{flex:1,minWidth:0,minHeight:0,backgroundColor:c.surface0}}>
    <View testID="flow-task-column" style={{flex:1,minWidth:0,minHeight:0}}>
      <RunOverview c={c} run={r} attention={attention} open={jump} toggle={kind=>setJump(jump===kind?null:kind)} close={()=>setJump(null)}
        select={selectNode} error={queryError||r.error}/>
      {r.replica&&<RunHosts c={c} run={r} node={n?.id}/>}
      <Tabs c={c} items={tabs} active={attachment?null:view} onSelect={key=>pickView(key as View_)}/>
      {nodePage&&n&&s&&<>
        {/* The thumbnail and the cards below already show the node's state, so the bar names the node only. */}
        <PaneBar c={c} testID="flow-node-bar" title={firstLine(n.name)}
          toggle={{label:tr("缩略流程图"),open:showCrop,onPress:()=>setShowCrop(value=>!value)}}/>
        {showCrop&&<RunCrop c={c} run={r} nodeId={n.id} select={selectNode}/>}
      </>}
      <View style={{flex:1,minHeight:0}}>{content}</View>
    </View>
  </View>;
}
