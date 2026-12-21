import { Text } from "./flow-theme";
import { Icon } from "./flow-icon";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Pressable, View } from "react-native";
import { useQuery } from "@tanstack/react-query";
import { useAgent, useRpc, useWorkspace, useWorkspaceLayout,
  type PluginComposerPillItemProps, type PluginComposerPillPopoverProps } from "@getpaseo/plugin/client";
import { ScrollView, useToast } from "@getpaseo/plugin/client/ui";
import { badgesRpc, type Badge } from "../shared/flow";
import { workspaceTitle } from "../shared/flow-title";
import { sidebarFlowState } from "./agents";
import { useFlowUpdates } from "./flow-room-query";
import { tokens, type Colors, type Interaction } from "./flow-ui";
import { currentRelay, relayWindow, relaySessions, showRelay } from "./relay-sessions";
import { statusPalette } from "./status-colors";
import { tr, trText, useLocale } from "./i18n";

export function RelayPill(props: PluginComposerPillItemProps) {
  const run = useAgent(props.agentId, a => a.labels["flow.run"]);
  return run ? <RelaySource {...props}/> : null;
}

/** Share the sidebar's live badges. A regular conversation never fetches a run or watches tabs. */
function RelaySource(props: PluginComposerPillItemProps) {
  const {host, workspaceId, agentId, theme, openPopover} = props;
  const read = useRpc(badgesRpc);
  const live = useFlowUpdates([host.id]).has(host.id);
  const {data, isError} = useQuery({queryKey:["flow-sidebar-badges", host.id], queryFn:() => read({}),
    refetchInterval:live ? false : 3500, retry:false, staleTime:1000});
  const sessions = useMemo(() => {
    const item = data?.find(b => b.workspace === workspaceId && b.agent === agentId);
    return data && item ? relaySessions(data, item) : [];
  }, [data,workspaceId,agentId]);
  useLocale();
  const layout = useWorkspaceLayout(workspaceId);
  const project = useWorkspace(workspaceId, w => w.projectDisplayName);
  const toast = useToast();
  if (isError || sessions.length < 2) return null;
  function select(item: Badge) {
    try { showRelay(layout,item.agent); }
    catch { toast.error(tr("无法打开此轮会话，请刷新后重试。")); }
  }
  return <RelayControl key={agentId} c={theme.colors} project={project ?? ""} sessions={sessions}
    agentId={agentId} openPopover={openPopover} select={select}/>;
}

const center = {alignItems:"center", justifyContent:"center"} as const;
const small = {fontSize:12,lineHeight:17} as const;
const normal = {fontSize:14,lineHeight:20,fontWeight:"400"} as const;
const lit = (s:Interaction) => s.pressed || s.hovered;
type ControlProps = {c:Colors; project:string; sessions:Badge[]; agentId:string;
  openPopover:PluginComposerPillItemProps["openPopover"]; select:(item:Badge)=>void};

/** Keep the numbered targets independent of the host's popover trigger. */
export function RelayControl({c,project,sessions,agentId,openPopover,select}:ControlProps) {
  const [menu,setMenu] = useState<{update:(items:Badge[])=>void} | null>(null);
  const open = !!menu;
  const [start,setStart] = useState<number>();
  const pending = useRef<string | null>(null);
  // The host mounts the menu beside the pill. Keep its rows live without reopening it.
  useLayoutEffect(() => { menu?.update(sessions); },[menu,sessions]);
  // Switching agents can freeze the old panel. Wait for Paseo to remove its overlay first.
  useEffect(() => {
    if (open || !pending.current) return;
    const target = sessions.find(item => item.agent === pending.current);
    pending.current = null;
    setStart(undefined);
    if (target && target.agent !== agentId) select(target);
  },[open,sessions,agentId,select]);
  const selected = sessions.findIndex(b => b.agent === agentId) + 1;
  if (!selected || sessions.length < 2) return null;
  const t = tokens(c);
  const muted = {...small,color:c.foregroundMuted};
  const title = tr("接力");
  const {rounds,previous,next} = relayWindow(selected,sessions.length,start);
  function openHistory() {
    if (open) return;
    openPopover(function History({close}:PluginComposerPillPopoverProps) {
      const [items,update] = useState(sessions);
      useLayoutEffect(() => {
        setMenu({update});
        return () => setMenu(null);
      },[]);
      return <RelayMenu c={c} sessions={items} project={project} agentId={agentId} jump={item => {
        if (pending.current) return;
        pending.current = item.agent;
        close();
      }}/>;
    });
  }
  const page = (to:number,label:string) => <Pressable accessibilityRole="button" accessibilityLabel={label}
    onPress={()=>setStart(to)} style={s=>({...center,width:20,height:20,borderRadius:9999,
      backgroundColor:lit(s)?c.surface2:"transparent"})}>
    <Icon name="Ellipsis" size={16} color={c.foreground}/>
  </Pressable>;
  return <View style={{flexDirection:"row",alignSelf:"flex-start"}}>
    <View testID="flow-relay-pill" style={{flexDirection:"row",alignItems:"center",gap:2,
      height:32,borderRadius:16,borderWidth:1,borderColor:t.outline,backgroundColor:c.surface0,paddingHorizontal:2}}>
      <Pressable accessibilityRole="button" accessibilityLabel={title} aria-haspopup="menu" aria-expanded={open}
        onPress={openHistory} style={s=>({...center,height:20,paddingHorizontal:4,borderRadius:9999,
          backgroundColor:open||s.pressed?t.raised:(s as Interaction).hovered?c.surface2:"transparent"})}>
        <Text style={[muted,open&&{color:c.foreground}]}>{title}</Text>
      </Pressable>
      {previous!==undefined && page(previous,tr("显示更早的轮次"))}
      {rounds.map(n => {
        const item = sessions[n-1];
        return <Pressable key={item.agent} accessibilityRole="button" aria-selected={n===selected}
          accessibilityLabel={tr("第 {v} 轮",{v:n})+" "+workspaceTitle(item.node)}
          onPress={()=>{ setStart(undefined); select(item); }}
          style={s=>({...center,minWidth:20,height:20,paddingHorizontal:2,borderRadius:9999,
            backgroundColor:n===selected?t.raised:lit(s)?c.surface2:"transparent"})}>
          <Text style={{fontSize:12,lineHeight:16,fontWeight:"500",color:n===selected?c.foreground:c.foregroundMuted}}>{n}</Text>
        </Pressable>;
      })}
      {next!==undefined && page(next,tr("显示更晚的轮次"))}
    </View>
  </View>;
}

function RelayMenu({c,project,sessions,agentId,jump}:Pick<ControlProps,"c"|"project"|"sessions"|"agentId"> & {jump:(item:Badge)=>void}) {
  const current = currentRelay(sessions);
  if (!current) return null;
  const history = sessions.filter(s => s !== current).reverse();
  const muted = {...small,color:c.foregroundMuted};
  const row = (item: Badge) => <RelayRow key={item.agent} c={c} item={item} selected={item.agent===agentId} jump={jump}/>;
  return <ScrollView testID="flow-relay-menu" style={{width:374,maxWidth:"100%",minHeight:0,flexShrink:1}}
    keyboardShouldPersistTaps="handled" contentContainerStyle={{paddingHorizontal:4,paddingVertical:4}}>
    <View style={{flexDirection:"row",alignItems:"center",gap:8,height:34,paddingHorizontal:12}}>
      <Text style={{...muted,fontWeight:"500"}}>{tr("当前轮次")}</Text>
      <Text numberOfLines={1} style={{...muted,marginLeft:"auto",flexShrink:1}}>{project}</Text>
    </View>
    {row(current)}
    <View style={{justifyContent:"center",height:34,paddingHorizontal:12}}>
      <Text style={{...muted,fontWeight:"500"}}>{tr("历史轮次 · {n}",{n:history.length})}</Text>
    </View>
    {history.map(row)}
  </ScrollView>;
}

function RelayRow({c,item,selected,jump}:{c:Colors;item:Badge;selected:boolean;jump:(item:Badge)=>void}) {
  const delivered = item.phase === "done" && !item.waitingFor;
  const state = sidebarFlowState({...item,pendingArchive:false,unviewed:false});
  const colors = statusPalette(c);
  const color = state.status === "failed" || state.status === "needs_input" || state.status === "running" ?
    colors[state.status] : c.foregroundMuted;
  const muted = {...small,color:c.foregroundMuted};
  const summary = item.relay?.summary || item.action;
  return <Pressable accessibilityRole="menuitem" aria-selected={selected} onPress={()=>jump(item)}
    style={s=>({flexDirection:"row",alignItems:"center",height:58,paddingHorizontal:12,gap:8,
      borderRadius:6,backgroundColor:selected?c.surface2:lit(s)?tokens(c).highlight:"transparent"})}>
    <Text numberOfLines={1} style={{...muted,minWidth:44}}>{tr("第 {v} 轮",{v:item.relay?.position})}</Text>
    <View style={{flex:1,minWidth:0,gap:4}}>
      <View style={{flexDirection:"row",alignItems:"center",gap:8}}>
        <Text numberOfLines={1} style={{...normal,color:c.foreground,flex:1}}>{workspaceTitle(item.node)}</Text>
        <Text style={{...small,color}}>{delivered?tr("已交付"):state.state}</Text>
      </View>
      {!!summary && <Text numberOfLines={1} style={muted}>{trText(summary)}</Text>}
    </View>
  </Pressable>;
}
