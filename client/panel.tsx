import { useEffect, useMemo, useRef, useState } from "react";
import { Pressable, ScrollView, Text, View } from "react-native";
import { useQuery } from "@tanstack/react-query";
import { useAgent, usePaseo, useRpc, useTabState, useWorkspace, type PluginAgentPanelProps, type PluginWorkspacePanelProps } from "@getpaseo/plugin/client";
import { z } from "zod";
import { categoryLabels, categoryFilterSchema, changesRpc, diffRpc, formatBytes, historyRpc, type Category, type ChangedFile, type ChangesRequest } from "../shared/changes";
import { listWorkspaceAgents } from "./agents";
import { sameDataset, selectionKey } from "./view-state";
import { useProjectMode } from "./project-mode";
import { useFlowVisibility } from "./flow-delivery-visibility";
import { Input } from "./flow-ui";
import { useWorkspaceGitRefresh } from "./git-refresh";
import { tr, trText } from "./i18n";

const stateSchema = z.object({ cwd: z.string(), scope: z.enum(["agent", "workspace", "repository"]), mode: z.enum(["working", "commit", "pending"]), overviewVersion: z.number().default(0),
  includeUnchanged: z.boolean(), category: categoryFilterSchema, lfsOnly: z.boolean().default(false) });
const statusLabels: Record<ChangedFile["status"], string> = { added: "新增", modified: "已更改", deleted: "删除@@status", renamed: "移动 / 重命名", unchanged: "未更改", conflict: "冲突", typechanged: "类型变化" };
type Surface = Pick<PluginWorkspacePanelProps, "theme" | "layout" | "workspaceId" | "tab" | "host">;
type Context = { name: string; cwd: string; agentTitle: string; agentId: string | null };

export function AgentChangesPanel(props: PluginAgentPanelProps) {
  const workspace = useWorkspace(props.workspaceId, ({ name, directory }) => ({ name, directory }));
  const agent = useAgent(props.params.agentId, ({ title, cwd }) => ({ title, cwd }));
  return <ChangesPanel {...props} context={{ name: workspace?.name ?? "", cwd: agent?.cwd || workspace?.directory || "",
    agentTitle: agent?.title ?? "", agentId: props.params.agentId }} />;
}
export function WorkspaceChangesPanel(props: PluginWorkspacePanelProps) {
  const workspace = useWorkspace(props.workspaceId, ({ name, directory }) => ({ name, directory }));
  return <ChangesPanel {...props} context={{ name: workspace?.name ?? "", cwd: workspace?.directory ?? "", agentTitle: "", agentId: null }} />;
}
export function ChangesPanel({ theme, layout, tab, context, workspaceId, host }: Surface & { context: Context }) {
  const c = theme.colors;
  const {ref,visible}=useFlowVisibility();
  const paseo = usePaseo();
  const [chosenAgentId, chooseAgent] = useState<string | null>(context.agentId), [showAgents, setShowAgents] = useState(false);
  useEffect(() => { chooseAgent(context.agentId); }, [context.agentId]);
  const [stored, save] = useTabState(tab, stateSchema, { cwd: "", scope: context.agentId ? "agent" : "workspace",
    mode: "pending", overviewVersion: 1, includeUnchanged: false, category: null, lfsOnly: false });
  const settings = useMemo(() => stored.overviewVersion === 1 ? stored : { ...stored, mode: "pending" as const, overviewVersion: 1 }, [stored]);
  useEffect(() => { if (stored.overviewVersion !== 1) save(settings); }, [stored.overviewVersion, settings, save]);
  const [pathDraft, setPathDraft] = useState(settings.cwd || context.cwd), [editingPath, setEditingPath] = useState(false);
  const [searchDraft, setSearchDraft] = useState(""), [search, setSearch] = useState("");
  const [offset, setOffset] = useState(0), [selectedCommit, selectCommit] = useState<{ key: string; hash: string } | null>(null);
  const [file, selectFile] = useState<string | null>(null), [showCommits, setShowCommits] = useState(false);
  const rpc = useRpc(changesRpc);
  const cwd = settings.cwd || context.cwd;
  const mode = useProjectMode(host.id, cwd, workspaceId,visible);
  const aggregate = mode.isSuccess && mode.data.aggregateCommits;
  const gitInterval=useWorkspaceGitRefresh(host.id,workspaceId,visible && aggregate && cwd===context.cwd);
  const forceReload = useRef(false);
  const agents = useQuery({ queryKey: ["changes-workspace-agents", host.id,workspaceId], queryFn: () => listWorkspaceAgents((options) => paseo.agents.list(options), workspaceId),
    enabled: visible && aggregate && (showAgents || settings.scope === "agent"), refetchInterval: visible ? 15_000 : false, staleTime: 30_000, refetchOnWindowFocus: false, retry: false });
  const cachedAgent = useAgent(chosenAgentId ?? "", ({ title, cwd }) => ({ title, cwd }));
  const listedAgent = agents.data?.find((a) => a.id === chosenAgentId);
  const agentTitle = cachedAgent?.title || listedAgent?.title || (chosenAgentId === context.agentId ? context.agentTitle : "");
  useEffect(() => { const timer = setTimeout(() => { setSearch(searchDraft); setOffset(0); }, 300); return () => clearTimeout(timer); }, [searchDraft]);
  useEffect(() => { setOffset(0); selectFile(null); selectCommit(null); }, [workspaceId, settings.scope, settings.cwd, chosenAgentId, agentTitle]);
  useEffect(() => { setOffset(0); selectFile(null); }, [settings.mode]);
  const agentId = settings.scope === "agent" ? chosenAgentId ?? undefined : undefined;
  const datasetKey = selectionKey(cwd, settings.scope, "commit", context.name, agentTitle, workspaceId, agentId);
  const input: ChangesRequest = useMemo(() => ({ cwd, workspaceId, scope: settings.scope, mode: settings.mode, workspaceName: context.name, agentTitle, agentId,
    commit: settings.mode === "commit" && selectedCommit?.key === datasetKey ? selectedCommit.hash : null, fresh: false, includeUnchanged: settings.mode === "working" && settings.includeUnchanged, category: settings.category, lfsOnly: settings.lfsOnly, search, offset, limit: 60 }), [cwd, workspaceId, settings, context.name, agentTitle, agentId, selectedCommit, datasetKey, search, offset]);
  const query = useQuery({ queryKey: ["categorized-changes", host.id,input], queryFn: () => { const fresh = forceReload.current; forceReload.current = false; return rpc({ ...input, fresh }); },
    enabled: visible && aggregate && (settings.scope !== "agent" || !!agentTitle), refetchInterval: visible ? gitInterval : false, staleTime:0, refetchOnWindowFocus: false, retry: false,
    placeholderData: (previous, previousQuery) => previousQuery?.queryKey[1]===host.id && sameDataset(previousQuery.queryKey[2] as ChangesRequest, input) ? previous : undefined });
  const data = query.data;
  const text = { color: c.foreground, fontSize: 12 };
  const muted = { color: c.foregroundMuted, fontSize: 11 };
  const box = { borderWidth: 1, borderColor: c.border, borderRadius: 7, padding: 9, gap: 5 };
  function button(label: string, action: () => void, active = false, disabled = false, key = label) {
    return <Pressable key={key} accessibilityRole="button" accessibilityLabel={label} accessibilityState={{disabled,selected:active}} disabled={disabled} onPress={action}
      style={{ borderRadius: 5, paddingHorizontal: 9, paddingVertical: 6, opacity: disabled ? 0.4 : 1, backgroundColor: active ? c.surface2 : c.surface1 }}>
      <Text style={{ ...text, color: active ? c.accent : c.foreground }}>{label}</Text>
    </Pressable>;
  }
  function changeScope(scope: ChangesRequest["scope"]) { setOffset(0); selectCommit(null); selectFile(null); save({ ...settings, scope }); if (scope === "agent") setShowAgents(true); }
  const selected = data?.files.find((f) => f.path === file);
  if (!aggregate) return <View ref={ref} collapsable={false} style={{ padding: 12, gap: 6 }}>
    <Text style={muted}>{mode.isLoading ? tr("正在读取项目配置…") : mode.data?.configError ?? tr("此工作区使用 Paseo 原生 diff。")}</Text>
    {!!settings.cwd && button(tr("返回工作区目录"), () => save({ ...settings, cwd: "" }))}
  </View>;
  return <View ref={ref} collapsable={false} style={{ flex: 1, minWidth: 0, backgroundColor: c.surface0 }}>
    <ScrollView contentContainerStyle={{ padding: layout.compact ? 10 : 12, gap: 10 }}>
      <View style={{ gap: 5 }}>
        <Text style={{ ...text, fontSize: 15, fontWeight: "700" }}>{tr("分类更改")}</Text>
        <Text style={muted}>Workspace · {context.name || tr("等待上下文")}</Text>
        {data?.taskName ? <Text style={muted}>{tr("Flow 任务 · {taskName}（含子代理）",{taskName:data.taskName})}</Text> : chosenAgentId ? <Text style={muted}>Agent · {agentTitle || chosenAgentId}</Text> : null}
        <Pressable accessibilityRole="button" onPress={() => { setPathDraft(cwd); setEditingPath(!editingPath); }}>
          <Text style={{ ...muted, color: c.accent }}>{data?.root ?? (cwd || tr("选择仓库"))}</Text>
        </Pressable>
        {data ? <Text style={muted}>{data.branch} · {data.head.slice(0, 8)} · {data.baseline}</Text> : null}
        {data ? <Text style={{ ...text, fontWeight: "600" }}>{tr("Workspace 未 Push · {v}　仓库 · {repositoryUnpushedCount}",{v:data.workspaceUnpushedCount ?? tr("未关联"),repositoryUnpushedCount:data.repositoryUnpushedCount})}</Text> : null}
        {data ? <Text style={muted}>{tr("Push 对比 · {v}",{v:data.pushBase || tr("尚无远端跟踪记录")})}</Text> : null}
      </View>
      {editingPath ? <View style={box}>
        <Text style={muted}>{tr("仓库目录")}</Text>
        <Input c={c} size="sm" value={pathDraft} onChangeText={setPathDraft} accessibilityLabel={tr("仓库目录")} placeholder={tr("绝对路径")} />
        {button(tr("应用目录"), () => { save({ ...settings, cwd: pathDraft.trim() }); setEditingPath(false); })}
      </View> : null}
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 5 }}>
        {button("Agent", () => changeScope("agent"), settings.scope === "agent")}
        {button("Workspace", () => changeScope("workspace"), settings.scope === "workspace", !workspaceId)}
        {button(tr("整个仓库"), () => changeScope("repository"), settings.scope === "repository")}
      </View>
      {settings.scope === "agent" && (showAgents || !chosenAgentId) ? <View style={box}>
        <Text style={{ ...text, fontWeight: "600" }}>{tr("选择当前 workspace 的 Agent")}</Text>
        {agents.isLoading ? <Text style={muted}>{tr("正在读取 Agent…")}</Text> : null}
        {agents.error ? <Text style={{ ...muted, color: c.statusDanger }}>{trText(agents.error.message)}</Text> : null}
        {agents.data?.map((a) => <Pressable key={a.id} accessibilityRole="button" accessibilityLabel={tr("选择 Agent {title}",{title:a.title})}
          onPress={() => { chooseAgent(a.id); setShowAgents(false); }} style={{ padding: 8, gap: 3, borderRadius: 4, backgroundColor: a.id === chosenAgentId ? c.surface2 : c.surface0 }}>
          <Text style={text}>{a.title}</Text><Text style={muted}>{a.id.slice(0, 8)} · {a.status === "running" ? tr("运行中") : tr("空闲")}</Text>
        </Pressable>)}
        {agents.data?.length === 0 ? <Text style={muted}>{tr("当前 workspace 暂无 Agent。")}</Text> : null}
        {button(tr("刷新 Agent"), () => { void agents.refetch(); }, false, agents.isFetching)}
      </View> : null}
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 5 }}>
        {button(tr("待 Push 总览"), () => save({ ...settings, mode: "pending" }), settings.mode === "pending")}
        {button(tr("未提交修改"), () => save({ ...settings, mode: "working" }), settings.mode === "working")}
        {button(tr("单条提交"), () => { selectCommit(null); save({ ...settings, mode: "commit" }); }, settings.mode === "commit")}
        {button(tr("刷新"), () => { forceReload.current = true; void query.refetch(); }, false, query.isFetching)}
      </View>
      <Text style={muted}>{settings.mode === "pending" ? settings.scope === "workspace" ? tr("与左侧相同：当前 Workspace 未 Push 提交与未提交修改的净变化。") : tr("当前范围未 Push 提交与未提交修改的净变化。左侧显示 Workspace 范围。") : settings.mode === "working" ? tr("仅尚未 Commit 的文件修改，包含暂存和新文件。") : tr("仅选中的一条未 Push 提交；查看全部变化请返回「待 Push 总览」。")}</Text>
      {query.error ? <View style={box}><Text style={{ ...text, color: c.statusDanger }}>{String(trText(query.error.message))}</Text>
        {data ? <Text style={muted}>{tr("下面保留上次成功的结果。")}</Text> : null}
        {button(tr("选择仓库目录"), () => { setPathDraft(cwd); setEditingPath(true); })}</View> : null}
      {query.isLoading ? <Text style={muted}>{tr("正在读取文件状态与版本历史…")}</Text> : null}
      {data ? <>
        {settings.mode !== "working" ? <View style={box}>
          <Pressable accessibilityRole="button" onPress={() => setShowCommits(!showCommits)}>
            <Text style={{ ...text, fontWeight: "600" }}>{tr("{v} 未 Push Commit · {unpushedCount}",{v:showCommits ? "▾" : "▸",unpushedCount:data.unpushedCount})}</Text>
          </Pressable>
          {data.selectedCommit ? <Text style={text}>{data.selectedCommit.title}</Text> : <Text style={muted}>{data.unpushedCount ? tr("汇总以上全部提交，展开可查看单条。") : tr("当前范围没有未 Push 的提交")}</Text>}
          {showCommits ? data.commits.map((commit) => <Pressable key={commit.hash} accessibilityRole="button" onPress={() => { selectCommit({ key: datasetKey, hash: commit.hash }); save({ ...settings, mode: "commit" }); setOffset(0); selectFile(null); }}
            style={{ padding: 8, gap: 3, borderRadius: 5, backgroundColor: data.selectedCommit?.hash === commit.hash ? c.surface2 : c.surface0 }}>
            <Text style={text}>{commit.title}</Text><Text style={muted}>{commit.hash.slice(0, 8)} · {commit.date}</Text>
          </Pressable>) : null}
          {data.missingTitles.map((title) => <Text key={title} style={muted}>{tr("待提交 · {title}",{title})}</Text>)}
        </View> : null}
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
          {data.summaries.map((s) => <Pressable key={s.category} accessibilityRole="button"
            accessibilityLabel={tr("查看{v}",{v:categoryLabels[s.category]})}
            onPress={() => { const active = settings.category === s.category && !settings.lfsOnly; save({ ...settings, category: active ? null : s.category, lfsOnly: false }); setOffset(0); selectFile(null); }}
            style={{ ...box, minWidth: 105, flexGrow: 1, backgroundColor: settings.category === s.category && !settings.lfsOnly ? c.surface2 : c.surface1 }}>
            <Text style={muted}>{categoryLabels[s.category]}</Text>
            <Text style={{ ...text, fontSize: 16, fontWeight: "600" }}>{s.changed} <Text style={muted}>{tr("个更改")}</Text></Text>
            {s.category === "code" ? <Text style={{ ...text, color: c.statusSuccess }}>+{s.added} <Text style={{ color: c.statusDanger }}>−{s.deleted}</Text>{tr(" 行")}</Text> : null}
            {s.category === "binary" ? <>
              <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 7 }}>
                <Text style={{ ...muted, color: c.statusSuccess }}>A {s.addedFiles}</Text>
                <Text style={{ ...muted, color: c.statusDanger }}>D {s.deletedFiles}</Text>
                <Text style={{ ...muted, color: "#F59E0B" }}>E {s.editedFiles}</Text>
              </View>
              <Text style={muted}>{formatBytes(s.beforeBytes)} → {formatBytes(s.afterBytes)}</Text>
              <Text style={muted}>{tr("净体积 {v}{v2}",{v:s.beforeBytes !== null && s.afterBytes !== null ? formatBytes(s.afterBytes - s.beforeBytes) : tr("未知"),v2:s.measuredFiles < s.changed ? tr(" · 已测 {measuredFiles}/{changed}",{measuredFiles:s.measuredFiles,changed:s.changed}) : ""})}</Text></> : null}
            {s.category === "binary" && data.lfsSummary ? <Pressable accessibilityRole="button" accessibilityLabel={tr("仅查看 LFS 二进制文件")}
              onPress={(event) => { event.stopPropagation(); const active = settings.category === "binary" && settings.lfsOnly; save({ ...settings, category: active ? null : "binary", lfsOnly: !active }); setOffset(0); selectFile(null); }}>
              <Text style={{ ...muted, color: settings.lfsOnly ? c.accent : c.foregroundMuted }}>{tr("其中 LFS · {changed} 个",{changed:data.lfsSummary.changed})}</Text>
            </Pressable> : null}
          </Pressable>)}
        </View>
        <Input c={c} size="sm" value={searchDraft} onChangeText={setSearchDraft} placeholder={tr("搜索文件或路径")} accessibilityLabel={tr("搜索文件或路径")} />
        <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 5 }}>
          {settings.mode === "working" ? button(settings.includeUnchanged ? tr("☑ 显示未更改") : tr("☐ 显示未更改"), () => { save({ ...settings, includeUnchanged: !settings.includeUnchanged }); setOffset(0); }) : null}
          {settings.category ? button(`${settings.lfsOnly ? "LFS" : categoryLabels[settings.category]} ×`, () => { save({ ...settings, category: null, lfsOnly: false }); setOffset(0); }) : null}
          <Text style={muted}>{tr("{totalFiles} 个文件",{totalFiles:data.totalFiles})}</Text>
        </View>
        {data.notices.map((notice) => <Text key={notice} style={muted}>{notice}</Text>)}
        {!data.files.length ? <Text style={{ ...muted, paddingVertical: 12 }}>{tr("当前筛选下没有文件。")}</Text> : null}
        {data.files.map((f) => <View key={f.path} style={{ borderBottomWidth: 1, borderBottomColor: c.border, paddingVertical: 8, gap: 5 }}>
          <Pressable accessibilityRole="button" accessibilityLabel={tr("查看 {path} 的版本",{path:f.path})} onPress={() => selectFile(file === f.path ? null : f.path)} style={{ gap: 5 }}>
            <View style={{ flexDirection: "row", justifyContent: "space-between", gap: 6 }}>
              <Text style={{ ...muted, color: f.status === "unchanged" ? c.foregroundMuted : f.status === "deleted" || f.status === "conflict" ? c.statusDanger : c.statusWarning }}>{tr(statusLabels[f.status])}</Text>
              <Text style={muted}>{categoryLabels[f.category]} · {f.revisions ? tr("r{revisions} · {revisions} 个修订",{revisions:f.revisions}) : tr("尚无版本")}</Text>
            </View>
            <Text style={text}>{f.path}</Text>
            {f.oldPath ? <Text style={muted}>{tr("原路径 · {oldPath}",{oldPath:f.oldPath})}</Text> : null}
            {f.category === "code" && f.added !== null ? <Text style={{ ...muted, color: c.statusSuccess }}>+{f.added} <Text style={{ color: c.statusDanger }}>−{f.deleted}</Text>{tr(" 行")}</Text> : null}
            {f.category === "binary" ? <Text style={muted}>{formatBytes(f.beforeBytes)} → {formatBytes(f.afterBytes)}{f.lfs ? " · LFS" : ""}</Text> : null}
            <Text style={muted}>{settings.mode === "commit" ? tr("当前文件：{v}",{v:f.workingChanged ? tr("另有未提交修改") : tr("无未提交修改")}) : settings.mode === "pending" ? f.workingChanged ? tr("待 Push 净变化 · 含未提交修改") : tr("待 Push 净变化 · 已提交") : f.status === "unchanged" ? tr("与最后一次 Commit 一致") : tr("未提交修改")}{f.staged ? tr(" · 含暂存") : ""}{f.untracked ? tr(" · 新文件") : ""} · {file === f.path ? tr("收起") : tr("版本历史 ▸")}</Text>
          </Pressable>
          {selected?.path === f.path ? <FileDetails key={`${f.path}:${data.baseRef}:${data.selectedCommit?.hash ?? ""}`} host={host.id} visible={visible} interval={gitInterval} theme={theme} cwd={data.root} workspaceId={workspaceId} file={f} reference={data.selectedCommit?.hash ?? data.head} commit={data.selectedCommit?.hash ?? null} base={data.baseRef} /> : null}
        </View>)}
        <View style={{ flexDirection: "row", gap: 6 }}>
          {offset > 0 ? button(tr("上一页"), () => { setOffset(Math.max(0, offset - 60)); selectFile(null); }) : null}
          {data.hasMore ? button(tr("下一页"), () => { setOffset(offset + 60); selectFile(null); }) : null}
        </View>
        <Text style={muted}>{tr("采样 · {v} UTC{v2}",{v:data.sampledAt.replace("T", " ").slice(0, 19),v2:query.isFetching ? tr(" · 更新中") : ""})}</Text>
        <Text style={muted}>{tr("rN 表示当前查看版本之前的文件提交历史数，跟随重命名；未提交修改不增加版本。体积变化表示文件大小差。")}</Text>
      </> : null}
    </ScrollView>
  </View>;
}

function FileDetails({ theme, host, visible, interval, cwd, workspaceId, file, reference, commit, base }: { theme: Surface["theme"]; host:string; visible:boolean; interval:number; cwd: string; workspaceId: string; file: ChangedFile; reference: string; commit: string | null; base: string }) {
  const history = useRpc(historyRpc), diff = useRpc(diffRpc), c = theme.colors;
  const [showDiff, setShowDiff] = useState(false);
  const versions = useQuery({ queryKey: ["change-history", host,workspaceId,cwd,reference,file.historyPath], queryFn: () => history({ cwd, workspaceId, path: file.historyPath, ref: reference }), enabled:visible,retry: false });
  const patch = useQuery({ queryKey: ["change-diff",host,workspaceId,{cwd,path:file.path,reference,commit,base}], queryFn: () => diff({ cwd, workspaceId, path: file.path, commit, base }), enabled: visible && showDiff && file.category === "code", retry: false, staleTime: 0, refetchInterval: visible&&!commit ? interval : false });
  const muted = { color: c.foregroundMuted, fontSize: 11 };
  return <View style={{ backgroundColor: c.surface1, borderRadius: 5, padding: 9, gap: 8 }}>
    <Text style={{ color: c.foreground, fontSize: 12, fontWeight: "600" }}>{tr("版本历史 · {v}",{v:versions.data?.total ?? tr("读取中")})}</Text>
    {versions.error ? <Text style={{ ...muted, color: c.statusDanger }}>{trText(versions.error.message)}</Text> : null}
    {versions.data?.revisions.map((version) => <View key={version.hash} style={{ gap: 2 }}>
      <Text style={{ color: c.foreground, fontSize: 11 }}>r{version.revision} · {version.title}</Text>
      <Text style={muted}>{version.hash.slice(0, 8)} · {version.date}</Text>
    </View>)}
    {versions.data && versions.data.total > versions.data.revisions.length ? <Text style={muted}>{tr("显示最近 {v} 个版本，共 {total} 个。",{v:versions.data.revisions.length,total:versions.data.total})}</Text> : null}
    {file.category === "code" ? <Pressable accessibilityRole="button" onPress={() => setShowDiff(!showDiff)}>
      <Text style={{ ...muted, color: c.accent }}>{showDiff ? tr("收起文本差异") : tr("查看文本差异")}</Text>
    </Pressable> : null}
    {file.category === "code" && showDiff && patch.error ? <Text style={{ ...muted, color: c.statusDanger }}>{trText(patch.error.message)}</Text> : null}
    {file.category === "code" && showDiff && patch.data ? <ScrollView horizontal><Text selectable style={{ color: c.foreground, fontSize: 10, fontFamily: "monospace" }}>{patch.data.text}{patch.data.truncated ? tr("\n…差异较长，仅显示前 80,000 字符。") : ""}</Text></ScrollView> : null}
  </View>;
}
