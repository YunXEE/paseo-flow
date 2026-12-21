import { Text } from "./flow-theme";
import { useEffect, useMemo, useSyncExternalStore } from "react";
import { ScrollView, View } from "react-native";
import { useHosts, useRpc } from "@getpaseo/plugin/client";
import { homeHost } from "./owner-rpc";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  applyRunGraph, canEditPendingNode, deliveryReview, getRun, nodeSchema, profilesRpc, validateNodeSettings, type Drawing, type Run,
} from "../shared/flow";
import { FlowEditor } from "./flow-editor";
import { selectRunNode, useRunSelection } from "./flow-run-selection";
import { links } from "./flow-geometry";
import { hasRunGraphChanges, rebaseRunDraft, runGraphChanges } from "./flow-run-draft";
import { Button, Label, key, runStatusLabel, useFailure, type Colors } from "./flow-ui";
import { OverviewFields } from "./flow-overview-fields";
import { flowRoomQuery } from "./flow-room-query";
import type { ProfileList } from "./flow-node-form";
import { useFlowWorkspaces } from "./flow-workspaces";
import { tr, trText } from "./i18n";

interface Draft {
  base: Drawing;
  graph: Drawing;
  version: number;
  request: string;
}
// One unsaved edit per run on this device. The full graph and the task's node tab edit the same draft.
interface Entry { draft: Draft | null; saving: boolean; notice: string; epoch: number }
const idle: Entry = {draft:null, saving:false, notice:"", epoch:0};
const entries = new Map<string, Entry>();
const listeners = new Set<() => void>();
function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
const read = (id: string) => entries.get(id) ?? idle;
function write(id: string, patch: Partial<Entry> | ((entry: Entry) => Partial<Entry>)) {
  const previous = read(id);
  entries.set(id, {...previous, ...(typeof patch === "function" ? patch(previous) : patch)});
  listeners.forEach(listener => listener());
}

/** Drops the run's unsaved graph edit on this device. */
export function discardRunDraft(host: string, run: string) {
  const id = host + ":" + run;
  if (!read(id).saving) write(id, {draft:null, notice:""});
}

/** The run's unsaved graph edit, and the actions that change, merge and apply it. */
export function useRunGraphDraft(host: string, run: Run, onApplied: () => Promise<unknown>) {
  const id = host + ":" + run.id;
  const entry = useSyncExternalStore(subscribe, () => read(id), () => read(id));
  const apply = useRpc(applyRunGraph), readRun = useRpc(getRun), readProfiles = useRpc(profilesRpc);
  const cache = useQueryClient(), failure = useFailure();
  // Only the host that started a run of several hosts edits its graph.
  const home = homeHost(run), hosts = useHosts();
  const readOnly = run.status === "closed" || run.status === "closing" || !!home;
  const version = (run.graphEdits?.length ?? 0) + (run.extensions?.length ?? 0);
  const {draft, saving, notice, epoch} = entry;
  const base = draft?.base ?? run.graph, graph = draft?.graph ?? run.graph;
  const changes = useMemo(() => runGraphChanges(base, graph), [base, graph]);
  const dirty = hasRunGraphChanges(changes);
  const hasStartedEdits = !!changes.updates?.some(update => !canEditPendingNode(run.states[update.node]));
  const needsProfiles = !readOnly && (changes.nodes.some(node => node.kind === "agent") ||
    run.graph.nodes.some(node => node.kind === "agent" && canEditPendingNode(run.states[node.id])));
  const workspaces = useFlowWorkspaces(host, graph.nodes.some(node => node.kind === "agent"));
  const profileQuery = useQuery({
    queryKey:["flow-native-profiles", host], queryFn:() => readProfiles({}), enabled:needsProfiles, staleTime:15000, retry:false,
  });
  // A response can be lost after a commit. Polling the same owner's run can acknowledge it as well.
  const acknowledged = !!draft && !!run.graphEdits?.some(edit => edit.request === draft.request);
  useEffect(() => {
    if (!acknowledged || read(id).saving) return;
    write(id, previous => ({draft:null, notice:tr("已应用到本次运行"), epoch:previous.epoch + 1}));
  }, [acknowledged, saving, id]);
  const draftVersion = draft?.version;
  useEffect(() => {
    if (!dirty && !saving && draftVersion !== undefined && draftVersion !== version) write(id, {draft:null});
  }, [dirty, saving, draftVersion, version, id]);

  function update(next: Drawing) {
    if (readOnly || read(id).saving) return;
    // Keep draft rows visible while their content is still empty and produces no saved change.
    write(id, {draft:{base, graph:next, version:draftVersion ?? version, request:key()}, notice:""});
  }
  function mergeLatest() {
    if (!draft || read(id).saving) return;
    try {
      const merged = rebaseRunDraft(run.graph, changes, run.states);
      const remaining = runGraphChanges(run.graph, merged);
      write(id, previous => ({draft:hasRunGraphChanges(remaining) ? {base:run.graph, graph:merged, version, request:key()} : null,
        epoch:previous.epoch + 1}));
    } catch (e) {
      failure(e);
    }
  }
  async function save() {
    if (!draft || !dirty || readOnly || read(id).saving) return;
    write(id, {saving:true, notice:""});
    let committed = false;
    try {
      const nodes = changes.nodes.map(node => {
        if (!node.name.trim()) throw Error(tr("请填写节点名"));
        const checked = nodeSchema.parse(node);
        validateNodeSettings(checked, true);
        return checked;
      });
      for (const update of changes.updates ?? []) {
        const node = graph.nodes.find(candidate => candidate.id === update.node);
        if (!node?.name.trim()) throw Error(tr("请填写节点名"));
        validateNodeSettings(nodeSchema.parse(node), true, update.before);
      }
      await apply({run:run.id, request:draft.request, ...changes, nodes});
      committed = true;
      await onApplied();
      const queryKey = ["flow-room", host, run.id];
      if (!cache.getQueryData<Run>(queryKey)?.graphEdits?.some(edit => edit.request === draft.request)) {
        const fresh = await readRun({run:run.id});
        if (!fresh.graphEdits?.some(edit => edit.request === draft.request)) throw Error(tr("尚未读到这次修改，可重试读取。"));
        cache.setQueryData(queryKey, fresh);
      }
      write(id, previous => ({draft:null, epoch:previous.epoch + 1, notice:tr("已应用到本次运行")}));
      void cache.invalidateQueries({queryKey:["flow-index", host]});
    } catch (e) {
      const message = trText(e instanceof Error ? e.message : String(e));
      failure((committed ? tr("修改已写入，读取最新运行图时出错。 ") : "") + message);
    } finally {
      write(id, {saving:false});
    }
  }
  const counts = [changes.nodes.length && tr("{v} 个新节点",{v:changes.nodes.length}), changes.links.length && tr("{v} 条新连线",{v:changes.links.length}),
    changes.moves.length && tr("{v} 处位置调整",{v:changes.moves.length}), changes.updates?.length && tr("{v} 个节点设置",{v:changes.updates.length}),
    changes.overview && tr("通用设置有修改")].filter(Boolean);
  const destinations = new Set(links(graph.nodes).map(edge => edge.target));
  const roots = changes.nodes.filter(node => !destinations.has(node.id)).length;
  const closed = run.status === "closed" || run.status === "closing";
  const summary = home && !closed ? tr("运行图只能在发起主机 {v} 上修改",{v:(hosts.find(item => item.serverId === home)?.label || home)})
    : readOnly ? runStatusLabel(run.status,run.graph.nodes.filter(n=>deliveryReview(run,n.id)?.archive==="manual").length) : dirty
    ? counts.join(" · ") + (roots ? tr("，其中 {roots} 个无前驱节点将在应用时启动",{roots}) : "")
    : notice || tr("无前驱的新节点将在应用时启动");
  const profiles: ProfileList = {
    choices:profileQuery.data ?? [], loading:profileQuery.isFetching, error:trText(profileQuery.error?.message), refresh:() => void profileQuery.refetch(),
  };
  return {base, graph, version, draft, dirty, saving, error:trText(workspaces.error?.message) || "", notice, epoch, readOnly, summary,
    stale:!!draft && (draft.version !== version || hasStartedEdits) && !acknowledged && !readOnly,
    profiles, workspaces:workspaces.data ?? [], update, mergeLatest, save};
}
export type RunGraphDraft = ReturnType<typeof useRunGraphDraft>;

/** The run's graph has moved on since the draft began. Merging takes the latest settings for started or conflicting nodes. */
export function DraftConflict({c, edit}: {c: Colors; edit: RunGraphDraft}) {
  return <View style={{flexDirection:"row",flexWrap:"wrap",alignItems:"center",columnGap:8,rowGap:6}}>
    <Text style={{flexGrow:1,flexShrink:1,flexBasis:160,minWidth:0,color:c.foregroundMuted,fontSize:12,lineHeight:17}}>{tr("运行图已更新。合并时，已开始或发生冲突的节点采用最新设置和位置。")}</Text>
    <Button c={c} size="sm" tone="outline" icon="GitMerge" title={tr("合并最新运行图")} disabled={edit.saving} onPress={edit.mergeLatest}/>
  </View>;
}

interface Props {
  c: Colors;
  host: string;
  run: Run;
  onApplied: () => Promise<unknown>;
  /** A workspace's graph tab: its view key and what a click on a node opens. */
  viewKey?: string;
  onOpenNode?: (id: string) => void;
}

/**
 * The run's graph in the middle of the window: one canvas card with the toolbar, the canvas and the zoom bar, whose end
 * holds 「应用到本次运行」. A node picked here is the one the Flow task beside it shows, and the other way round.
 */
export function RunGraphEditor({c, host, run, onApplied, viewKey, onOpenNode}: Props) {
  const edit = useRunGraphDraft(host, run, onApplied);
  const {dirty, saving} = edit;
  const selected = useRunSelection(host, run.id, () => undefined);
  return <View testID="flow-run-editor" style={{flex:1, minHeight:0, minWidth:0, padding:8}}>
    <FlowEditor c={c} host={host} drawing={edit.graph} update={edit.update} profiles={edit.profiles} workspaces={edit.workspaces}
      dirty={dirty} saving={saving} onSave={() => void edit.save()}
      runEdit={{base:edit.base, run, initialNode:selected, readOnly:edit.readOnly, summary:edit.summary, historyVersion:(edit.draft?.version ?? edit.version)+"-"+edit.epoch,
        graphOnly:true, selectedNode:selected, onSelectNode:id => selectRunNode(host, run.id, id), viewKey, onOpenNode}}>
      {edit.stale && <DraftConflict c={c} edit={edit}/>}
      {!!edit.error && <Text selectable style={{color:c.statusDanger}}>{edit.error}</Text>}
    </FlowEditor>
  </View>;
}

/**
 * A run's 通用设置 on the run page, in place of its Flow task. Changes join the run's graph draft and take effect with
 * 「应用到本次运行」: tasks that start afterwards open with the new goal, and running ones keep the brief they began with.
 */
export function RunGeneralSettings({c, host, runId, close}: {c: Colors; host: string; runId: string; close: () => void}) {
  const get = useRpc(getRun);
  const q = useQuery({...flowRoomQuery(host, runId, () => get({run:runId})), retry:false});
  return <View testID="flow-run-general" style={{flex:1, minHeight:0, minWidth:0, backgroundColor:c.surface0}}>
    {q.data ? <RunOverview c={c} host={host} run={q.data} onApplied={() => q.refetch()} close={close}/> :
      <View style={{padding:16}}><Label c={c} muted>{trText(q.error?.message) || tr("读取运行图…")}</Label></View>}
  </View>;
}

function RunOverview({c, host, run, onApplied, close}: {c: Colors; host: string; run: Run; onApplied: () => Promise<unknown>; close: () => void}) {
  const edit = useRunGraphDraft(host, run, onApplied);
  const readProfiles = useRpc(profilesRpc);
  const profiles = useQuery({
    queryKey:["flow-native-profiles", host], queryFn:() => readProfiles({}), staleTime:15000, retry:false,
  });
  return <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{padding:16, gap:16}}>
    <OverviewFields c={c} graph={edit.graph} readOnly={edit.readOnly} back={close} backTitle={tr("返回任务")} change={next => edit.update(next)}
      profiles={{choices:profiles.data ?? [], loading:profiles.isFetching, error:trText(profiles.error?.message), refresh:() => void profiles.refetch()}}/>
    <Label c={c} muted>{edit.readOnly ? edit.summary : tr("改完点运行图下方的「应用到本次运行」。之后启动的节点使用新的目标和建议，正在运行的节点不受影响。")}</Label>
  </ScrollView>;
}
