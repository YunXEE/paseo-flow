import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { Pressable, Switch, Text, View } from "react-native";
import { useQuery } from "@tanstack/react-query";
import type { PluginAgentSnapshot } from "@getpaseo/plugin";
import { useAgent, useAgents, useRpc, useWorkspace, useWorkspaceLayout,
  type PluginComposerPillItemProps, type PluginWorkspaceLayout } from "@getpaseo/plugin/client";
import { Icon, useToast } from "@getpaseo/plugin/client/ui";
import { badgesRpc, type Badge } from "../shared/flow";
import { workspaceTitle } from "../shared/flow-title";
import { sidebarFlowState } from "./agents";
import { useFlowUpdates } from "./flow-room-query";
import { tokens, type Colors, type Interaction } from "./flow-ui";
import { Popover } from "./popover";
import { currentRelay, foldDelivered, relayWindow, relaySessions, restoreDelivered, showRelay, type FoldedTabs } from "./relay-sessions";
import { statusPalette } from "./status-colors";
import { tr, trText, useLocale } from "./i18n";

export function RelayPill(props: PluginComposerPillItemProps) {
  const run = useAgent(props.agentId, a => a.labels["flow.run"]);
  return run ? <RelaySource {...props}/> : null;
}

/** Share the sidebar's live badges. A regular conversation never fetches a run or watches tabs. */
function RelaySource(props: PluginComposerPillItemProps) {
  const {host, workspaceId, agentId} = props;
  const read = useRpc(badgesRpc);
  const live = useFlowUpdates([host.id]).has(host.id);
  const {data, isError} = useQuery({queryKey:["flow-sidebar-badges", host.id], queryFn:() => read({}),
    refetchInterval:live ? false : 3500, retry:false, staleTime:1000});
  const sessions = useMemo(() => {
    const item = data?.find(b => b.workspace === workspaceId && b.agent === agentId);
    return data && item ? relaySessions(data, item) : [];
  }, [data,workspaceId,agentId]);
  if (isError || sessions.length < 2) return null;
  return <WorkspaceRelay {...props} sessions={sessions}/>;
}

// Split panes and remounted composer items share a local choice. No Flow or host setting is written.
function createFoldState() {
  const listeners = new Set<() => void>();
  let enabled = false;
  return {
    tabs: new Map() as FoldedTabs,
    get: () => enabled,
    set(value:boolean) { enabled = value; for (const listener of listeners) listener(); },
    subscribe(listener:() => void) { listeners.add(listener); return () => { listeners.delete(listener); }; },
  };
}
const localFolds = new WeakMap<PluginWorkspaceLayout, Map<string,ReturnType<typeof createFoldState>>>();
function foldState(layout:PluginWorkspaceLayout, first:Badge) {
  const groups = localFolds.get(layout) ?? new Map<string,ReturnType<typeof createFoldState>>();
  localFolds.set(layout, groups);
  const key = JSON.stringify([first.originHost,first.run,first.relay?.source]);
  const state = groups.get(key) ?? createFoldState();
  groups.set(key,state);
  return state;
}

function WorkspaceRelay({host,workspaceId,agentId,layout:display,theme,sessions}: PluginComposerPillItemProps & {sessions:Badge[]}) {
  useLocale();
  const layout = useWorkspaceLayout(workspaceId);
  const focused = useWorkspaceLayout(workspaceId, state => state.tabs.find(t => t.id === state.focusedTabId)?.params.agentId);
  const project = useWorkspace(workspaceId, w => w.projectDisplayName);
  const local = foldState(layout,sessions[0]);
  const folded = useSyncExternalStore(local.subscribe,local.get);
  const toast = useToast();
  const where = useCallback((a:PluginAgentSnapshot) => a.hostId === host.id && a.workspaceId === workspaceId &&
    a.status === "idle" && !a.backgroundWork?.count && (!a.requiresAttention || a.attentionReason === "finished"), [host.id,workspaceId]);
  const idle = useAgents({where});
  useEffect(() => {
    if (!folded || focused !== agentId) return;
    try { foldDelivered(layout,sessions,new Set(idle.map(a => a.id)),local.tabs); }
    catch { local.set(false); toast.error(tr("无法整理接力标签，请重试。")); }
  }, [layout,sessions,idle,local,folded,focused,agentId,toast]);
  function toggle() {
    try {
      if (folded) restoreDelivered(layout,sessions,local.tabs);
      local.set(!folded);
    } catch { toast.error(tr("无法整理接力标签，请重试。")); }
  }
  function select(item: Badge) {
    try { showRelay(layout,item.agent); }
    catch { toast.error(tr("无法打开此轮会话，请刷新后重试。")); }
  }
  return <RelayControl key={agentId} c={theme.colors} project={project ?? ""} compact={display.compact} sessions={sessions}
    agentId={agentId} folded={folded} toggle={toggle} select={select}/>;
}

const center = {alignItems:"center", justifyContent:"center"} as const;
const small = {fontSize:12,lineHeight:17} as const;
const normal = {fontSize:14,lineHeight:20,fontWeight:"400"} as const;
const lit = (s:Interaction & {focused?:boolean}) => s.pressed || s.hovered || s.focused;
type ControlProps = {c:Colors; project:string; compact:boolean; sessions:Badge[]; agentId:string;
  folded:boolean; toggle:()=>void; select:(item:Badge)=>void};

/** The stock ComposerPill has one press target. Each number here opens its own native conversation. */
export function RelayControl({c,project,compact,sessions,agentId,folded,toggle,select}:ControlProps) {
  const [open,setOpen] = useState(false);
  const [start,setStart] = useState<number>();
  const anchor = useRef<View>(null);
  const selected = sessions.findIndex(b => b.agent === agentId) + 1;
  const current = currentRelay(sessions);
  if (!current || !selected || sessions.length < 2) return null;
  const history = sessions.filter(s => s !== current).reverse();
  const t = tokens(c);
  const muted = {...small,color:c.foregroundMuted};
  const title = tr("接力");
  const {rounds,previous,next} = relayWindow(selected,sessions.length,start);
  function jump(item: Badge) { setOpen(false); setStart(undefined); select(item); }
  const page = (to:number,label:string) => <Pressable accessibilityRole="button" accessibilityLabel={label}
    onPress={()=>setStart(to)} style={s=>({...center,width:20,height:20,borderRadius:10,
      backgroundColor:lit(s)?c.surface2:"transparent"})}>
    <Icon name="Ellipsis" size={16} color={c.foreground}/>
  </Pressable>;
  const row = (item: Badge) => <RelayRow key={item.agent} c={c} item={item} current={item===current} jump={jump}/>;
  return <View style={{flexDirection:"row",alignSelf:"flex-start"}}>
    <View ref={anchor} collapsable={false} testID="flow-relay-pill" style={{flexDirection:"row",alignItems:"center",gap:2,
      height:32,borderRadius:16,borderWidth:1,borderColor:t.outline,backgroundColor:c.surface0,paddingHorizontal:2}}>
      <Pressable accessibilityRole="button" accessibilityLabel={title} aria-haspopup="menu" aria-expanded={open}
        onPress={()=>setOpen(!open)} style={s=>({...center,height:20,paddingHorizontal:5,borderRadius:10,
          backgroundColor:open||s.pressed?t.raised:(s as Interaction).hovered?c.surface2:"transparent"})}>
        <Text style={[muted,open&&{color:c.foreground}]}>{title}</Text>
      </Pressable>
      {previous!==undefined && page(previous,tr("显示更早的轮次"))}
      {rounds.map(n => {
        const item = sessions[n-1];
        return <Pressable key={item.agent} accessibilityRole="button" aria-selected={n===selected}
          accessibilityLabel={tr("第 {v} 轮",{v:n})+" "+workspaceTitle(item.node)}
          onPress={()=>jump(item)}
          style={s=>({...center,minWidth:20,height:20,paddingHorizontal:2,borderRadius:10,
            backgroundColor:n===selected?t.raised:lit(s)?c.surface2:"transparent"})}>
          <Text style={{fontSize:12,lineHeight:16,fontWeight:"500",color:n===selected?c.foreground:c.foregroundMuted}}>{n}</Text>
        </Pressable>;
      })}
      {next!==undefined && page(next,tr("显示更晚的轮次"))}
    </View>
    <Popover c={c} anchor={anchor} open={open} onClose={()=>setOpen(false)} side="top" align="start" offset={6}
      width={374} radius={11} maxHeight={504} sheet={compact} label={title} testID="flow-relay-menu"
      footer={<View style={{marginHorizontal:16,borderTopWidth:1,borderColor:c.border}}>
        <Pressable accessibilityRole="switch" accessibilityLabel={tr("收起已交付标签")} aria-checked={folded}
          onPress={toggle} style={{flexDirection:"row",alignItems:"center",gap:10,minHeight:68,paddingVertical:8,marginBottom:5}}>
          <View style={{flex:1,minWidth:0,gap:4}}>
            <Text style={{...normal,color:c.foreground}}>{tr("收起已交付标签")}</Text>
            <Text style={muted}>{tr("仅影响本机，原会话可从这里重新打开。")}</Text>
          </View>
          <View pointerEvents="none" aria-hidden>
            <Switch value={folded} focusable={false} accessible={false} style={{width:38,height:20}}
              trackColor={{false:t.raised,true:c.accent}} thumbColor={folded?c.accentForeground:c.surface0}
              {...{activeTrackColor:c.accent,activeThumbColor:c.accentForeground} as object}/>
          </View>
        </Pressable>
      </View>}>
      <View style={{paddingHorizontal:5,paddingTop:1,paddingBottom:1}}>
        <View style={{flexDirection:"row",alignItems:"center",gap:8,height:34,paddingHorizontal:11}}>
          <Text style={{...muted,fontWeight:"500"}}>{tr("当前轮次")}</Text>
          <Text numberOfLines={1} style={{...muted,marginLeft:"auto",flexShrink:1}}>{project}</Text>
        </View>
        {row(current)}
        <View style={{justifyContent:"center",height:34,paddingHorizontal:11}}>
          <Text style={{...muted,fontWeight:"500"}}>{tr("历史轮次 · {n}",{n:history.length})}</Text>
        </View>
        {history.map(row)}
      </View>
    </Popover>
  </View>;
}

function RelayRow({c,item,current,jump}:{c:Colors;item:Badge;current:boolean;jump:(item:Badge)=>void}) {
  const delivered = item.phase === "done" && !item.waitingFor;
  const state = sidebarFlowState({...item,pendingArchive:false,unviewed:false});
  const colors = statusPalette(c);
  const color = state.status === "failed" || state.status === "needs_input" || state.status === "running" ?
    colors[state.status] : c.foregroundMuted;
  const muted = {...small,color:c.foregroundMuted};
  const summary = item.relay?.summary || item.action;
  return <Pressable accessibilityRole="menuitem" onPress={()=>jump(item)}
    style={s=>({flexDirection:"row",alignItems:"center",height:58,paddingHorizontal:11,gap:10,
      borderRadius:6,backgroundColor:current||lit(s)?c.surface2:"transparent"})}>
    <Text numberOfLines={1} style={{...muted,minWidth:44}}>{tr("第 {v} 轮",{v:item.relay?.position})}</Text>
    <View style={{flex:1,minWidth:0,gap:3}}>
      <View style={{flexDirection:"row",alignItems:"center",gap:8}}>
        <Text numberOfLines={1} style={{...normal,color:c.foreground,flex:1}}>{workspaceTitle(item.node)}</Text>
        <Text style={{...small,color}}>{delivered?tr("已交付"):state.state}</Text>
      </View>
      {!!summary && <Text numberOfLines={1} style={muted}>{trText(summary)}</Text>}
    </View>
  </Pressable>;
}
