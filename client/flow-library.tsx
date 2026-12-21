import { Text } from "./flow-theme";
import { Icon } from "./flow-icon";
import { useRef, useState, type ReactNode } from "react";
import { ScrollView, View } from "react-native";
import { useQueryClient } from "@tanstack/react-query";
import type { RpcOutput } from "@getpaseo/plugin";
import type { PluginClientContext, PluginScreenProps } from "@getpaseo/plugin/client";
import { closeRun, deleteFlow, type Drawing, type listFlows, type RunSummary } from "../shared/flow";
import { useFlowLibraryHosts } from "./flow-library-hosts";
import { DeliveryBrowser, ReceivedPackages, ShareDialog, type DeliveryTarget } from "./flow-shared";
import { hostRpcSources } from "./host-rpc";
import { useFlowVisibility } from "./flow-delivery-visibility";
import { openLibraryEntry } from "./flow-task-navigation";
import { Button, Confirm, Disclosure, DropdownTrigger, Label, ListCard, ListRow, MenuItem, SectionHeader, runStatus, runStatusLabel, shortTime, useFailure, type Colors } from "./flow-ui";
import { StatusMark } from "./status-mark";
import { Popover } from "./popover";
import { runProgress } from "./run-labels";
import { draftKey, forgetDraft, type FlowDraft } from "./flow-drafts";
import { useFlowDrafts } from "./flow-draft-storage";
import { tr, trText } from "./i18n";

type LibraryHost = ReturnType<typeof useFlowLibraryHosts>[number];
type TemplateTarget = Pick<Drawing, "id" | "name" | "revision"> & { hostId: string; draft: boolean };
type Entry = { source: LibraryHost; run: RunSummary };

// Every row's leading mark sits in the same slot, so titles line up across cards.
const lead = (child: ReactNode) => <View style={{ width: 16, alignItems: "center" }}>{child}</View>;
const entryKey = ({ source, run }: Entry) => JSON.stringify([source.id, run.id]);
const draftDetail = (draft: FlowDraft) => tr("仅存于这台设备 · 保存于 {v}",{v:shortTime(draft.savedAt)});


/**
 * A run shared by several hosts has a copy on each of them. The library lists it once, the same whichever host is
 * selected: the starting host's copy, else the first connected copy.
 */
function sharedOnce(entries: Entry[]): Entry[] {
  const rank = ({ source, run }: Entry) => source.id === run.replica?.home ? 0 : 1;
  const best = new Map<string, Entry>();
  for (const entry of entries) {
    if (!entry.run.replica) continue;
    const known = best.get(entry.run.id);
    if (!known || rank(entry) < rank(known)) best.set(entry.run.id, entry);
  }
  return entries.filter(entry => !entry.run.replica || best.get(entry.run.id) === entry);
}

function RunMenuItems({c,touch,onOpen,onEnd,onBrowse,onShare}:{c:Colors;touch:boolean;onOpen:()=>void;
  onEnd?:()=>void;onBrowse?:()=>void;onShare?:()=>void}) {
  return <>
    <MenuItem c={c} leading="Route" title={tr("打开运行图")} touch={touch} onPress={onOpen}/>
    {onBrowse&&<MenuItem c={c} leading="Package" title={tr("交付记录")} touch={touch} onPress={onBrowse}/>}
    {onShare&&<MenuItem c={c} leading="Share2" title={tr("共享交付物")} touch={touch} onPress={onShare}/>}
    {onEnd&&<MenuItem c={c} leading="Square" title={tr("结束运行")} detail={tr("先确认；所有会话和工作区会一起归档")} touch={touch} onPress={onEnd}/>}
  </>;
}

/**
 * The connected hosts whose Flow answers. Paseo's header keeps its host picker, but the library reads every host and
 * shows the same rows whichever one is picked.
 */
function ActiveHosts({ c, compact, hosts }: { c: Colors; compact: boolean; hosts: readonly LibraryHost[] }) {
  const [open, setOpen] = useState(false);
  const anchor = useRef<View>(null);
  return <>
    <DropdownTrigger c={c} anchor={anchor} title={tr("活跃主机：{v}",{v:hosts.length})} open={open} onPress={() => setOpen(!open)} testID="flow-active-hosts"/>
    <Popover c={c} open={open} onClose={() => setOpen(false)} anchor={anchor} align="end" width={240} sheet={compact} dim={compact}
      label={tr("活跃主机")} testID="flow-active-hosts-menu">
      {hosts.map(host => <MenuItem key={host.id} c={c} touch={compact} title={host.label} onPress={() => setOpen(false)}
        leading={<Icon name="Server" size={14} color={c.foregroundMuted}/>}/>)}
    </Popover>
  </>;
}

export function FlowLibrary({ host, theme, client, layout }: Pick<PluginScreenProps, "host" | "theme" | "layout"> & { client: PluginClientContext }) {
  const c = theme.colors;
  const compact = layout.compact;
  const { ref, visible } = useFlowVisibility<ScrollView>();
  const sources = useFlowLibraryHosts(host, client, visible);
  const selected = sources.find(s => s.id === host.id)!;
  const cache = useQueryClient();
  const [history, expandHistory] = useState(false);
  const [target, setTarget] = useState<TemplateTarget | null>(null);
  const [deleting, setDeleting] = useState(false);
  const failure = useFailure();
  const drafts = useFlowDrafts(host.id);
  const [discarding, setDiscarding] = useState<FlowDraft | null>(null);
  // The running row whose menu is open, and the run waiting for the user to confirm its end.
  const [menu, setMenu] = useState<string | null>(null);
  const [deliveries, showDeliveries] = useState<DeliveryTarget | null>(null);
  const [ending, setEnding] = useState<Entry | null>(null);
  const [closing, setClosing] = useState(false), [closeError, setCloseError] = useState("");
  // The open row's ⋯, which its menu hangs from on a wide screen.
  const menuAnchor = useRef<View>(null);
  const runs = sharedOnce(sources.flatMap(source => (source.index?.runs ?? []).map(run => ({ source, run }))))
    .sort((a, b) => b.run.started.localeCompare(a.run.started));
  const live = runs.filter(({ run }) => run.status !== "closed");
  const previous = runs.filter(({ run }) => run.status === "closed");
  const drawings = sources.flatMap(source => (source.index?.drawings ?? []).map(drawing => ({ source, drawing })));
  const complete = sources.every(s => s.index && !s.error);
  // Drafts of templates that were never saved. A host is checked only after its library loaded.
  const unsaved = drafts.drafts.flatMap(draft => {
    const source = sources.find(s => s.id === draft.host);
    return source?.owner && source.index && !source.index.drawings.some(d => d.id === draft.flow) ? [{ source, draft }] : [];
  });
  const opened = runs.find(entry => entryKey(entry) === menu);
  function chooseDeliveries(entry:Entry,sharing=false) {
    setMenu(null);
    showDeliveries({viewer:entry.source.id,host:entry.source.id,run:entry.run.id,name:entry.run.name,sharing});
  }
  function menuTrigger({source,run}:Entry) {
    const key=entryKey({source,run});
    return <View ref={menu===key?menuAnchor:undefined} collapsable={false}>
      <Button c={c} tone="ghost" iconOnly icon="EllipsisVertical" title={tr("运行菜单 {name}",{name:run.name})} held={menu===key}
        disabled={!source.owner} onPress={()=>setMenu(menu===key?null:key)}/>
    </View>;
  }

  function open(source: LibraryHost, parameters: Record<string, string>) {
    openLibraryEntry(host.id, client, source.id, parameters);
  }
  // Every row names its host.
  function detail(source: LibraryHost, parts: (string | false | undefined)[]) {
    const text = parts.filter(Boolean).join(" · ");
    return <><Text style={{ color: c.foregroundMuted }}>{source.label}</Text>{text && " · " + text}</>;
  }
  async function remove(source: LibraryHost, template: TemplateTarget) {
    if (deleting || !source.owner || source.id !== template.hostId) return;
    setDeleting(true);
    const queryKey = ["flow-index", source.id];
    try {
      await source.owner.rpc(deleteFlow, { flow: template.id, revision: template.revision });
      if (template.draft) forgetDraft(source.id, template.id);
      await cache.cancelQueries({ queryKey });
      cache.setQueriesData<RpcOutput<typeof listFlows>>({ queryKey }, index => index && {
        ...index, drawings: index.drawings.filter(drawing => drawing.id !== template.id),
      });
    } catch (cause) {
      failure(cause);
    } finally {
      setTarget(null);
      setDeleting(false);
      void cache.invalidateQueries({ queryKey });
    }
  }
  async function end({ source, run }: Entry) {
    if (closing || !source.owner) return;
    setClosing(true);
    setCloseError("");
    try {
      await source.owner.rpc(closeRun, { run: run.id });
      setEnding(null);
    } catch (cause) {
      setCloseError(trText(cause instanceof Error ? cause.message : String(cause)));
    } finally {
      setClosing(false);
      void cache.invalidateQueries({ queryKey: ["flow-index", source.id] });
    }
  }
  function chooseEnd(entry: Entry) {
    setMenu(null);
    setCloseError("");
    setEnding(entry);
  }

  function liveRow(entry: Entry) {
    const { source, run } = entry, key = entryKey(entry);
    return <ListRow key={key} c={c} title={run.name} leading={lead(<Icon name="Route" size={16} color={c.foregroundMuted}/>)}
      label={[run.name, source.label, runProgress(run)].join(" · ")}
      detail={detail(source, [tr("第 {v} 轮",{v:(run.round ?? 1)}), run.completed + "/" + run.total, runProgress(run), run.replica && tr("{v} 台主机",{v:run.replica.hosts.length})])}
      onPress={() => open(source, { run: run.id })}
      trailing={menuTrigger(entry)}/>;
  }
  // A closed run is read back on its run page.
  function historyRow({ source, run }: Entry) {
    const state = runStatusLabel(run.status, run.pendingArchive);
    return <ListRow key={JSON.stringify([source.id, run.id])} c={c} title={run.name}
      label={[run.name, source.label, state].join(" · ")}
      leading={lead(<StatusMark c={c} tone={runStatus(run.status, run.decisions, run.pendingArchive)}/>)}
      detail={detail(source, [state, tr("{completed}/{total} 节点已完成",{completed:run.completed,total:run.total}), run.replica && tr("{v} 台主机",{v:run.replica.hosts.length}), shortTime(run.started)])}
      onPress={() => open(source, { run: run.id })} trailing={run.shareable?menuTrigger({source,run}):undefined}/>;
  }
  const removing = target && sources.find(s => s.id === target.hostId);
  return <ScrollView ref={ref} testID="flow-library" style={{ flex: 1, backgroundColor: c.surface0 }}
    contentContainerStyle={{ paddingTop: compact ? 12 : 16, paddingHorizontal: 16, paddingBottom: 16, gap: 24, width: "100%", maxWidth: 720, alignSelf: "center" }}>
    <View style={{ gap: 8 }}>
      <SectionHeader c={c} title={tr("正在运行")} detail={complete || live.length ? String(live.length) : undefined}
        trailing={<ActiveHosts c={c} compact={compact} hosts={sources.filter(s => s.owner)}/>}/>
      {sources.map(s => {
        if (s.error) return <View key={s.id} style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
          <Text selectable style={{ flex: 1, minWidth: 0, color: c.statusDanger, fontSize: 12, lineHeight: 17 }}>{s.label} · {trText(s.error.message)}</Text>
          <Button c={c} size="sm" tone="outline" title={tr("重新读取 {label}",{label:s.label})} icon="RotateCw" onPress={s.retry}/></View>;
        if (!s.owner) return <Label key={s.id} c={c} muted>{s.label} · {s.status === "online" ? tr("工作台未连接") :
          s.status === "connecting" ? tr("正在连接…") : tr("主机未连接")}</Label>;
        return null;
      })}
      {sources.some(s => s.loading) && <Label c={c} muted>{tr("正在读取运行记录…")}</Label>}
      {live.length > 0 && <ListCard c={c}>{live.map(liveRow)}</ListCard>}
      {complete && !live.length && <Label c={c} muted>{tr("当前没有运行中的 Flow")}</Label>}
    </View>
    {/* A phone opens the same menu as a bottom sheet, as the sidebar's display menu does. */}
    <Popover c={c} open={!!opened} onClose={() => setMenu(null)} anchor={menuAnchor} align="end" width={240} sheet={compact} dim={compact}
      label={opened ? tr("运行菜单 {name}",{name:opened.run.name}) : undefined} testID="flow-run-menu">
      {!!opened && <RunMenuItems c={c} touch={compact} onOpen={() => { setMenu(null); open(opened.source, { run: opened.run.id }); }}
        onEnd={opened.run.status!=="closed"?()=>chooseEnd(opened):undefined}
        onBrowse={opened.run.shareable?()=>chooseDeliveries(opened):undefined}
        onShare={opened.run.shareable&&hostRpcSources.getCommands(opened.source.id)?.exchange?()=>chooseDeliveries(opened,true):undefined}/>}
    </Popover>
    <View style={{ gap: 8 }}>
      <SectionHeader c={c} title={tr("Flow 库")} trailing={<Button c={c} title={tr("新建 Flow")} tone="primary" icon="Plus" disabled={!selected.owner}
        onPress={() => open(selected, { create: "1" })}/>}/>
      {drawings.length > 0 && <ListCard c={c}>{drawings.map(({ source, drawing }) => {
        const draft = !!drafts.find(source.id, drawing.id);
        return <ListRow key={JSON.stringify([source.id, drawing.id])} c={c} title={drawing.name}
          leading={lead(<Icon name="Route" size={16} color={c.foregroundMuted}/>)}
          detail={detail(source, ["v" + drawing.revision, tr("{v} 个节点",{v:drawing.nodes.length}), draft && tr("这台设备上有未保存的修改")])}
          onPress={() => open(source, { drawing: drawing.id })}
          trailing={<Button c={c} tone="ghost" icon="Trash2" iconOnly title={tr("删除模板 {name}",{name:drawing.name})} disabled={deleting}
            onPress={() => { setTarget({ hostId: source.id, id: drawing.id, name: drawing.name, revision: drawing.revision, draft }); }}/>}/>;
      })}</ListCard>}
      {complete && !drawings.length && !unsaved.length && <Label c={c} muted>{tr("还没有保存的 Flow")}</Label>}
    </View>
    {unsaved.length > 0 && <View style={{ gap: 8 }}><SectionHeader c={c} title={tr("未保存的草稿")}/>
      <ListCard c={c}>{unsaved.map(({ source, draft }) => <ListRow key={draftKey(draft.host, draft.flow)} c={c} title={draft.name.trim() || tr("未命名 Flow")}
        leading={lead(<Icon name="FilePen" size={16} color={c.foregroundMuted}/>)} detail={detail(source, [draftDetail(draft)])}
        onPress={() => open(source, { drawing: draft.flow })}
        trailing={<Button c={c} tone="ghost" icon="Trash2" iconOnly title={tr("丢弃草稿 {name}",{name:draft.name})} onPress={() => setDiscarding(draft)}/>}/>)}
      </ListCard>
    </View>}
    <ReceivedPackages c={c} visible={visible} sources={sources} open={showDeliveries}/>
    {previous.length > 0 && <ListCard c={c}>
      <Disclosure c={c} title={tr("运行历史")} detail={String(previous.length)} open={history} onToggle={() => expandHistory(!history)}/>
      {history && previous.map(historyRow)}
    </ListCard>}
    {deliveries&&(deliveries.sharing?<ShareDialog c={c} sources={sources} target={deliveries} close={()=>showDeliveries(null)}/>:
      <DeliveryBrowser c={c} sources={sources} target={deliveries} close={()=>showDeliveries(null)}/>)}
    {ending && <Confirm c={c} title={tr("结束运行「{name}」？",{name:ending.run.name})} action={closing ? tr("正在结束…") : tr("结束运行")} busy={closing}
      error={closeError} message={tr("结束后，这次运行所有节点的会话和工作区会一起归档，不管有没有交付、看没看过，也不再检查没提交的改动。运行图、群聊和交付物都能在 Flow 库「运行历史」里回看。")}
      onConfirm={() => void end(ending)} onCancel={() => setEnding(null)}/>}
    {target && <Confirm c={c} title={tr("删除模板")} action={deleting ? tr("正在删除…") : tr("删除模板")} busy={deleting}
      message={tr("删除 {v} 上的模板「{name}」？运行历史和群聊会保留{v2}。",{v:(removing?.label ?? ""),name:target.name,v2:(target.draft ? tr("，这台设备上未保存的修改会一起丢弃") : "")})}
      onConfirm={() => { if (removing) void remove(removing, target); }} onCancel={() => setTarget(null)}/>}
    {discarding && <Confirm c={c} title={tr("丢弃草稿")} action={tr("丢弃草稿")} message={tr("丢弃这份还没有保存到库中的草稿？")}
      onConfirm={() => { forgetDraft(discarding.host, discarding.flow); setDiscarding(null); }} onCancel={() => setDiscarding(null)}/>}
  </ScrollView>;
}
