import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Text, View } from "react-native";
import { useRpc } from "@getpaseo/plugin/client";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  applyRunGraph, canEditPendingNode, deliveryReview, getRun, nodeSchema, profilesRpc, validateNodeSettings, type Drawing, type Run,
} from "../shared/flow";
import { FlowEditor } from "./flow-editor";
import { links } from "./flow-geometry";
import { hasRunGraphChanges, rebaseRunDraft, runGraphChanges } from "./flow-run-draft";
import { Button, key, runStatusLabel, type Colors } from "./flow-ui";
import { useFlowWorkspaces } from "./flow-workspaces";

interface Props {
  c: Colors;
  host: string;
  run: Run;
  initialNode?: string;
  onApplied: () => Promise<unknown>;
  onDirtyChange?: (dirty: boolean) => void;
  onSavingChange?: (saving: boolean) => void;
}
interface Draft {
  base: Drawing;
  graph: Drawing;
  version: number;
  request: string;
}

export function RunGraphEditor({c, host, run, initialNode, onApplied, onDirtyChange, onSavingChange}: Props) {
  const apply = useRpc(applyRunGraph), readRun = useRpc(getRun), readProfiles = useRpc(profilesRpc);
  const cache = useQueryClient();
  const readOnly = run.status === "closed" || run.status === "closing";
  const version = (run.graphEdits?.length ?? 0) + (run.extensions?.length ?? 0);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [saving, setSaving] = useState(false), [epoch, setEpoch] = useState(0);
  const [error, setError] = useState(""), [notice, setNotice] = useState("");
  const inFlight = useRef(false);
  const base = draft?.base ?? run.graph, graph = draft?.graph ?? run.graph;
  const changes = useMemo(() => runGraphChanges(base, graph), [base, graph]);
  const dirty = hasRunGraphChanges(changes);
  const hasStartedEdits = changes.updates?.some(update => !canEditPendingNode(run.states[update.node]));
  const needsProfiles = !readOnly && (changes.nodes.some(node => node.kind === "agent") ||
    run.graph.nodes.some(node => node.kind === "agent" && canEditPendingNode(run.states[node.id])));
  const workspaces = useFlowWorkspaces(host, graph.nodes.some(node => node.kind === "agent"));
  const profiles = useQuery({
    queryKey:["flow-native-profiles", host], queryFn:() => readProfiles({}), enabled:needsProfiles, staleTime:15000, retry:false,
  });
  useLayoutEffect(() => { onDirtyChange?.(dirty); }, [dirty, onDirtyChange]);
  // A response can be lost after a commit. Polling the same owner's run can acknowledge it as well.
  const acknowledged = !!draft && !!run.graphEdits?.some(edit => edit.request === draft.request);
  useEffect(() => {
    if (!acknowledged || saving) return;
    setDraft(null);
    setError("");
    setNotice("已应用到本次运行");
    setEpoch(previous => previous + 1);
  }, [acknowledged, saving]);

  const draftVersion=draft?.version;
  useEffect(()=>{
    if(!dirty && !saving && draftVersion!==undefined && draftVersion!==version) setDraft(null);
  },[dirty,saving,draftVersion,version]);

  function update(graph: Drawing) {
    if (readOnly || inFlight.current) return;
    // Keep draft rows visible while their content is still empty and produces no saved change.
    setDraft({base, graph, version:draftVersion ?? version, request:key()});
    setError("");
    setNotice("");
  }
  function mergeLatest() {
    if (!draft || inFlight.current) return;
    try {
      const merged = rebaseRunDraft(run.graph, changes, run.states);
      const remaining = runGraphChanges(run.graph, merged);
      setDraft(hasRunGraphChanges(remaining)
        ? {base:run.graph, graph:merged, version, request:key()} : null);
      setEpoch(previous => previous + 1);
      setError("");
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }
  async function save() {
    if (!draft || !dirty || readOnly || inFlight.current) return;
    inFlight.current = true;
    setSaving(true);
    onSavingChange?.(true);
    setError("");
    setNotice("");
    let committed = false;
    try {
      const nodes = changes.nodes.map(node => {
        if (!node.name.trim()) throw Error("请填写节点名");
        const checked = nodeSchema.parse(node);
        validateNodeSettings(checked, true);
        return checked;
      });
      for (const update of changes.updates ?? []) {
        const node = graph.nodes.find(candidate => candidate.id === update.node);
        if (!node?.name.trim()) throw Error("请填写节点名");
        validateNodeSettings(nodeSchema.parse(node), true, update.before);
      }
      await apply({run:run.id, request:draft.request, ...changes, nodes});
      committed = true;
      await onApplied();
      const queryKey = ["flow-room", host, run.id];
      if (!cache.getQueryData<Run>(queryKey)?.graphEdits?.some(edit => edit.request === draft.request)) {
        const fresh = await readRun({run:run.id});
        if (!fresh.graphEdits?.some(edit => edit.request === draft.request)) throw Error("尚未读到这次修改，可重试读取。");
        cache.setQueryData(queryKey, fresh);
      }
      setDraft(null);
      setEpoch(previous => previous + 1);
      setNotice("已应用到本次运行");
      void cache.invalidateQueries({queryKey:["flow-index", host]});
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      setError((committed ? "修改已写入，读取最新运行图时出错。 " : "") + message);
    } finally {
      inFlight.current = false;
      setSaving(false);
      onSavingChange?.(false);
    }
  }
  const counts = [changes.nodes.length && changes.nodes.length+" 个新节点", changes.links.length && changes.links.length+" 条新连线",
    changes.moves.length && changes.moves.length+" 处位置调整", changes.updates?.length && changes.updates.length+" 个节点设置"].filter(Boolean);
  const destinations = new Set(links(graph.nodes).map(edge => edge.target));
  const roots = changes.nodes.filter(node => !destinations.has(node.id)).length;
  const summary = readOnly ? runStatusLabel(run.status,run.graph.nodes.filter(n=>deliveryReview(run,n.id)?.archive==="manual").length) : dirty
    ? counts.join(" · ") + (roots ? "，其中 "+roots+" 个无前驱节点将在应用时启动" : "")
    : notice || "无前驱的新节点将在应用时启动";

  return <View testID="flow-run-editor" style={{flex:1, minHeight:0, minWidth:0, padding:8}}>
    <FlowEditor c={c} host={host} drawing={graph} update={update} profiles={{
      choices:profiles.data ?? [], loading:profiles.isFetching, error:profiles.error?.message, refresh:() => void profiles.refetch(),
    }} workspaces={workspaces.data ?? []}
      dirty={dirty} saving={saving} onSave={() => void save()}
      runEdit={{base, run, initialNode, readOnly, summary, historyVersion:(draft?.version ?? version)+"-"+epoch}}>
      {draft && (draft.version !== version || hasStartedEdits) && !acknowledged && !readOnly && <View style={{flexDirection:"row",flexWrap:"wrap",alignItems:"center",columnGap:8,rowGap:6}}>
      <Text style={{flexGrow:1,flexShrink:1,flexBasis:160,minWidth:0,color:c.foregroundMuted,fontSize:12,lineHeight:17}}>运行图已更新。合并时，已开始或发生冲突的节点采用最新设置和位置。</Text>
      <Button c={c} size="sm" tone="outline" icon="GitMerge" title="合并最新运行图" disabled={saving} onPress={mergeLatest}/></View>}
      {!!(error || workspaces.error) && <Text selectable style={{color:c.statusDanger}}>
        {error || workspaces.error?.message}
      </Text>}
    </FlowEditor>
  </View>;
}
