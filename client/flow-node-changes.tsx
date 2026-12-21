import { Text } from "./flow-theme";
import { Icon } from "./flow-icon";
import { useState, type ReactNode } from "react";
import { Pressable, ScrollView, View } from "react-native";
import { useQuery } from "@tanstack/react-query";
import { commitFilesRpc, fileDetailRpc, formatBytes, nodeChangesRpc, type ChangedFile, type DeclaredPath, type FileDetail as Detail, type NodeChanges as Changes } from "../shared/changes";
import { attentionLabels, type FlowNode, type Run } from "../shared/flow";
import { Heading, Label, PaneScroll, StatusBadge, mono, shortTime, tokens, type Colors, type Interaction, type StatusTone } from "./flow-ui";
import { useWorkspaceGitRefresh } from "./git-refresh";
import { nodeHost, useHostRpc } from "./owner-rpc";
import { tr, trText } from "./i18n";

/** Where an opened file reads its diff and history: a node's RPC in 节点更改, a workspace's in Flow 更改. */
export type DetailSource = { key: (path: string, commit: string | null) => readonly unknown[]; read: (path: string, commit: string | null) => Promise<Detail> };
export type FileScope = { c: Colors; lfs: boolean; visible: boolean; interval: number; detail: DetailSource };
type Scope = FileScope & { owner: string | undefined; rpcHost: string; workspace: string; run: string; node: string };
export type Opened = { key: string | null; toggle: (key: string) => void };

const statusWords: Record<ChangedFile["status"], string> = { added: "新增", modified: "修改", deleted: "删除@@status", renamed: "重命名@@status",
  conflict: "冲突", typechanged: "类型变化" };
const claimWords: Record<DeclaredPath["status"], { label: string; tone: StatusTone }> = {
  held: { label: "已占用", tone: "success" }, queued: { label: "被占用", tone: "needs_input" },
  revoked: { label: "已释放", tone: "failed" }, pending: { label: "待仲裁", tone: "idle" },
};
const size = (value: number | null) => value === null ? "—" : formatBytes(value);
const fileTone = (c: Colors, status: ChangedFile["status"]) =>
  status === "added" ? c.statusSuccess : status === "deleted" || status === "conflict" ? c.statusDanger : c.statusWarning;

/** 节点更改 of one Flow node, read on the host that runs it: the paths it declared, what it left uncommitted there, and the commits each delivery declared. */
export function NodeChanges({ c, host, run, node, visible }: { c: Colors; host: string; run: Run; node: FlowNode; visible: boolean }) {
  const owner = nodeHost(run, node.id), rpcHost = owner ?? host;
  const state = run.states[node.id];
  const workspace = state?.workspaceId ?? (node.kind === "agent" ? node.workspaceId : undefined) ?? "";
  const read = useHostRpc(nodeChangesRpc, owner), readDetail = useHostRpc(fileDetailRpc, owner);
  const interval = useWorkspaceGitRefresh(rpcHost, workspace, visible && !owner && !!workspace);
  const [openKey, setOpen] = useState<string | null>(null);
  const opened: Opened = { key: openKey, toggle: key => setOpen(current => current === key ? null : key) };
  const query = useQuery({ queryKey: ["flow-node-changes", rpcHost, workspace, run.id, node.id], queryFn: () => read({ run: run.id, node: node.id }),
    enabled: visible, refetchInterval: visible ? interval : false, staleTime: 0, refetchOnWindowFocus: false, retry: false });
  const data = query.data;
  if (!data) return <View style={{ padding: 16 }}><Label c={c} muted>{trText(query.error?.message) || tr("正在读取节点更改…")}</Label></View>;
  const detail: DetailSource = { key: (path, commit) => ["flow-file-detail", rpcHost, workspace, { run: run.id, node: node.id, path, commit }],
    read: (path, commit) => readDetail({ run: run.id, node: node.id, path, commit }) };
  const scope: Scope = { c, owner, rpcHost, workspace, run: run.id, node: node.id, lfs: data.lfs, visible, interval, detail };
  return <PaneScroll>
    {!!query.error && <Text selectable style={{ color: c.statusDanger, fontSize: 12, lineHeight: 17 }}>{trText(query.error.message)}</Text>}
    {!!data.error && <Text selectable style={{ color: c.foregroundMuted, fontSize: 12, lineHeight: 17 }}>{trText(data.error)}</Text>}
    {data.claims && <Declared scope={scope} data={data} opened={opened}/>}
    {data.claims && <Section c={c} title={tr("声明范围内未提交的改动 · {count}", { count: data.uncommitted.length })}>
      {data.uncommitted.length ? <Box c={c}>{data.uncommitted.map(file =>
        <FileRow key={file.path} scope={scope} file={file} commit={null} opened={opened}/>)}</Box> :
        <Label c={c} muted>{data.declared.length ? tr("声明范围内没有未提交的改动。") : tr("声明路径后，这里列出其中没提交的改动。")}</Label>}
    </Section>}
    <Rounds scope={scope} data={data} current={state?.visit ?? 0} opened={opened}/>
  </PaneScroll>;
}

/** A titled block of a task page, styled like 执行记录 and 后续节点: its lines sit closer to its title than to the next block. */
export function Section({ c, title, children }: { c: Colors; title: string; children: ReactNode }) {
  return <View style={{ gap: 8 }}><Heading c={c}>{title}</Heading>{children}</View>;
}
/** Rows that belong together, in one card with a line between rows. */
export function Box({ c, children, inner = false }: { c: Colors; children: ReactNode[]; inner?: boolean }) {
  return <View style={inner ? { backgroundColor: c.surface0 } : { borderRadius: 8, borderWidth: 1, borderColor: c.border, backgroundColor: c.surface1, overflow: "hidden" }}>
    {children.map((row, i) => <View key={i} style={i || inner ? { borderTopWidth: 1, borderColor: c.border } : undefined}>{row}</View>)}
  </View>;
}
function LfsTag({ c }: { c: Colors }) {
  return <View style={{ paddingVertical: 2, paddingHorizontal: 4, borderRadius: 4, borderWidth: 1, borderColor: c.border }}>
    <Text style={{ color: c.foregroundMuted, fontSize: 12, lineHeight: 15 }}>LFS</Text>
  </View>;
}
function Chevron({ c, open, size = 16 }: { c: Colors; open: boolean; size?: number }) {
  return <Icon name={open ? "ChevronDown" : "ChevronRight"} size={size} color={c.foregroundMuted}/>;
}
const pressed = (c: Colors) => (state: Interaction) => state.pressed || state.hovered ? tokens(c).highlight : "transparent";

function Declared({ scope, data, opened }: { scope: Scope; data: Changes; opened: Opened }) {
  const { c } = scope;
  return <Section c={c} title={tr("声明占用 · {count}", { count: data.declared.length })}>
    {data.declared.length ? <Box c={c}>{data.declared.map(entry => <ClaimRow key={entry.path} c={c} entry={entry} lfs={data.lfs}
      open={opened.key === "claim:" + entry.path} toggle={() => opened.toggle("claim:" + entry.path)}/>)}</Box> :
      <Label c={c} muted>{tr("Agent 还没有声明要改的位置。")}</Label>}
    {!!data.lfsError && <Text selectable style={{ color: c.statusDanger, fontSize: 12, lineHeight: 17 }}>{tr("Git LFS：{error}", { error: trText(data.lfsError) })}</Text>}
  </Section>;
}

function claimDetail(entry: DeclaredPath) {
  const since = entry.since ? shortTime(entry.since) : "";
  if (entry.status === "queued") return tr("「{name}」占用中{host} · 排队第 {position} 位，对方交付后转给本节点并通知 Agent",
    { name: entry.holder?.name ?? "", host: entry.holder?.host ? " · " + entry.holder.host : "", position: entry.position ?? 1 });
  if (entry.status === "revoked") return tr("排队的节点等得太久，占用已转给它；本轮不能再改这条路径。");
  if (entry.status === "pending") return tr("等发起本次运行的主机仲裁。");
  return (since ? tr("{since} 起由本节点占用，交付时释放。", { since }) : tr("由本节点占用，交付时释放。")) +
    (entry.locked ? tr("占用的 LFS 文件已加锁。") : "");
}
function ClaimRow({ c, entry, lfs, open, toggle }: { c: Colors; entry: DeclaredPath; lfs: boolean; open: boolean; toggle: () => void }) {
  const words = claimWords[entry.status];
  const detailColor = entry.status === "queued" ? c.statusWarning : entry.status === "revoked" ? c.statusDanger : c.foregroundMuted;
  return <View>
    <Pressable accessibilityRole="button" accessibilityLabel={entry.path} aria-expanded={open} onPress={toggle}
      style={state => ({ flexDirection: "row", alignItems: "center", gap: 8, minHeight: 39, paddingVertical: 8, paddingHorizontal: 12, backgroundColor: pressed(c)(state) })}>
      <Icon name={entry.directory ? "Folder" : "File"} size={16} color={c.foregroundMuted}/>
      <Text numberOfLines={1} ellipsizeMode="middle" style={{ flex: 1, minWidth: 0, color: c.foreground, fontSize: 12, lineHeight: 17, fontFamily: mono }}>{entry.path}</Text>
      {lfs && entry.lfs && <LfsTag c={c}/>}
      <StatusBadge c={c} tone={words.tone}>{tr(words.label)}</StatusBadge>
      <Chevron c={c} open={open}/>
    </Pressable>
    {open && <View style={{ paddingLeft: 32, paddingRight: 12, paddingBottom: 8 }}>
      <Text selectable style={{ color: detailColor, fontSize: 12, lineHeight: 17 }}>{claimDetail(entry)}</Text>
    </View>}
  </View>;
}

function Rounds({ scope, data, current, opened }: { scope: Scope; data: Changes; current: number; opened: Opened }) {
  const { c } = scope;
  const total = data.rounds.reduce((sum, round) => sum + round.commits.length, 0);
  const [folded, setFolded] = useState<Record<number, boolean>>({});
  return <Section c={c} title={tr("已声明的 Commit · {count}", { count: total })}>
    {!data.rounds.length && <Label c={c} muted>{tr("这个节点还没有交付 Commit。")}</Label>}
    {data.rounds.map((round, index) => {
      const open = !(folded[round.visit] ?? index > 0);
      return <View key={round.visit} style={{ gap: 8 }}>
        <Pressable accessibilityRole="button" accessibilityLabel={tr("第 {visit} 次", { visit: round.visit })} aria-expanded={open}
          onPress={() => setFolded(all => ({ ...all, [round.visit]: open }))}
          style={state => ({ flexDirection: "row", alignItems: "center", gap: 8, paddingVertical: 4, paddingHorizontal: 6, borderRadius: 6, backgroundColor: pressed(c)(state) })}>
          <Chevron c={c} open={open} size={14}/>
          <Text style={{ color: c.foreground, fontSize: 14, lineHeight: 18, fontWeight: "500" }}>{tr("第 {visit} 次", { visit: round.visit })}</Text>
          {(round.pending || round.visit === current) && <Text style={{ color: c.foregroundMuted, fontSize: 12, lineHeight: 17 }}>{round.pending ? tr(attentionLabels.delivery) : tr("当前")}</Text>}
          <View style={{ flex: 1, height: 1, backgroundColor: c.border }}/>
        </Pressable>
        {open && round.commits.map(commit => <CommitCard key={commit.hash} scope={scope} commit={commit} opened={opened}/>)}
      </View>;
    })}
  </Section>;
}

function CommitCard({ scope, commit, opened }: { scope: Scope; commit: Changes["rounds"][number]["commits"][number]; opened: Opened }) {
  const { c } = scope, key = "commit:" + commit.hash;
  const [open, setOpen] = useState(false);
  const list = useHostRpc(commitFilesRpc, scope.owner);
  const files = useQuery({ queryKey: ["flow-commit-files", scope.rpcHost, scope.run, scope.node, commit.hash],
    queryFn: () => list({ run: scope.run, node: scope.node, hash: commit.hash }), enabled: scope.visible && open && !commit.missing,
    staleTime: Infinity, refetchOnWindowFocus: false, retry: false });
  const count = files.data ? tr("{count} 个文件", { count: files.data.files.length + (files.data.truncated ? "+" : "") }) : "";
  const info = [commit.hash.slice(0, 8), commit.date ? shortTime(commit.date) : "", count].filter(Boolean).join(" · ");
  return <View style={{ borderRadius: 8, borderWidth: 1, borderColor: c.border, backgroundColor: c.surface1, overflow: "hidden" }}>
    <Pressable accessibilityRole="button" accessibilityLabel={commit.title || commit.hash} aria-expanded={open} onPress={() => setOpen(!open)}
      style={state => ({ flexDirection: "row", alignItems: "center", gap: 8, paddingVertical: 12, paddingHorizontal: 14, backgroundColor: pressed(c)(state) })}>
      <Icon name="GitCommitHorizontal" size={16} color={c.foregroundMuted}/>
      <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
        <Text numberOfLines={2} style={{ color: commit.missing ? c.foregroundMuted : c.foreground, fontSize: 14, lineHeight: 20 }}>
          {commit.missing ? tr("本机检出里找不到这个提交") : commit.title}</Text>
        <Text numberOfLines={1} style={{ color: c.foregroundMuted, fontSize: 12, lineHeight: 17 }}>{info}</Text>
      </View>
      {!commit.missing && <Chevron c={c} open={open}/>}
    </Pressable>
    {open && !commit.missing && (files.data ? <Box c={c} inner>{[
      ...files.data.files.map(file => <FileRow key={file.path} scope={scope} file={file} commit={commit.hash} opened={opened} prefix={key}/>),
      ...(files.data.truncated ? [<Text key="more" style={{ padding: 12, color: c.foregroundMuted, fontSize: 12 }}>{tr("文件太多，只列出前 300 个。")}</Text>] : []),
      ...(!files.data.files.length ? [<Text key="none" style={{ padding: 12, color: c.foregroundMuted, fontSize: 12 }}>{tr("这个提交没有改动文件。")}</Text>] : []),
    ]}</Box> : <View style={{ borderTopWidth: 1, borderColor: c.border, padding: 12, backgroundColor: c.surface0 }}>
      <Text style={{ color: files.error ? c.statusDanger : c.foregroundMuted, fontSize: 12 }}>{files.error ? trText(files.error.message) : tr("正在读取文件…")}</Text>
    </View>)}
  </View>;
}

export function FileRow({ scope, file, commit, opened, prefix = "uncommitted" }: { scope: FileScope; file: ChangedFile; commit: string | null; opened: Opened; prefix?: string }) {
  const { c } = scope, key = prefix + ":" + file.path, open = opened.key === key;
  return <View>
    <Pressable accessibilityRole="button" accessibilityLabel={file.path} aria-expanded={open} onPress={() => opened.toggle(key)}
      style={state => ({ flexDirection: "row", alignItems: "center", gap: 8, minHeight: 34, paddingVertical: 8, paddingHorizontal: 12, backgroundColor: pressed(c)(state) })}>
      <Text style={{ color: fileTone(c, file.status), fontSize: 12, lineHeight: 17, fontWeight: "500" }}>{tr(statusWords[file.status])}</Text>
      <PathText c={c} path={file.path}/>
      {file.lfs ? scope.lfs && <>
        <Text numberOfLines={1} style={{ color: c.foregroundMuted, fontSize: 12, lineHeight: 17 }}>{size(file.beforeBytes)} → {size(file.afterBytes)}</Text>
        <LfsTag c={c}/>
      </> : file.added !== null && <>
        <Text style={{ color: c.statusSuccess, fontSize: 12, lineHeight: 17 }}>+{file.added}</Text>
        <Text style={{ color: c.statusDanger, fontSize: 12, lineHeight: 17 }}>−{file.deleted ?? 0}</Text>
      </>}
      <Chevron c={c} open={open}/>
    </Pressable>
    {open && <FileDetail scope={scope} file={file} commit={commit}/>}
  </View>;
}

/** A path whose folders give way before its file name does, since the web can't cut text in the middle. */
function PathText({ c, path }: { c: Colors; path: string }) {
  const cut = path.lastIndexOf("/") + 1, text = { fontSize: 12, lineHeight: 17, fontFamily: mono };
  return <View accessible accessibilityLabel={path} style={{ flex: 1, minWidth: 0, flexDirection: "row" }}>
    {cut > 0 && <Text numberOfLines={1} style={{ ...text, flexShrink: 1, color: c.foregroundMuted }}>{path.slice(0, cut)}</Text>}
    <Text numberOfLines={1} style={{ ...text, flexShrink: 0, maxWidth: "100%", color: c.foreground }}>{path.slice(cut)}</Text>
  </View>;
}

const shownHistory = 20, shownLines = 3000;
function FileDetail({ scope, file, commit }: { scope: FileScope; file: ChangedFile; commit: string | null }) {
  const { c } = scope;
  const detail = useQuery({ queryKey: scope.detail.key(file.path, commit), queryFn: () => scope.detail.read(file.path, commit), enabled: scope.visible,
    refetchInterval: scope.visible && !commit ? scope.interval : false, staleTime: commit ? Infinity : 0, refetchOnWindowFocus: false, retry: false });
  const data = detail.data, muted = { color: c.foregroundMuted, fontSize: 12, lineHeight: 17 };
  const lines = data?.text ? data.text.replace(/\n$/, "").split("\n") : [];
  return <View style={{ gap: 8, paddingHorizontal: 12, paddingBottom: 12 }}>
    {!!file.oldPath && <Text style={muted}>{tr("原路径 · {oldPath}", { oldPath: file.oldPath })}</Text>}
    {detail.error ? <Text style={{ ...muted, color: c.statusDanger }}>{trText(detail.error.message)}</Text> : !data ? <Text style={muted}>{tr("正在读取差异…")}</Text> : <>
      {data.lfs || data.text === null ? <Text style={muted}>{data.lfs && scope.lfs ? tr("LFS 文件 · {before} → {after}", { before: size(file.beforeBytes), after: size(file.afterBytes) }) :
        tr("二进制文件，不显示文本差异。")}</Text> :
        !lines.join("").trim() ? <Text style={muted}>{tr("没有文本差异。")}</Text> :
        <ScrollView horizontal style={{ borderRadius: 6, backgroundColor: c.surface2 }} contentContainerStyle={{ padding: 8 }}>
          <Text selectable style={{ color: c.foreground, fontSize: 12, lineHeight: 16, fontFamily: mono }}>
            {lines.slice(0, shownLines).map((line, i) => <Text key={i} style={{ fontFamily: mono, fontSize: 12, lineHeight: 16, color: line.startsWith("+") && !line.startsWith("+++") ? c.statusSuccess :
              line.startsWith("-") && !line.startsWith("---") ? c.statusDanger : line.startsWith("@@") ? c.foregroundMuted : c.foreground }}>{i ? "\n" + line : line}</Text>)}
            {lines.length > shownLines || data.truncated ? "\n" + tr("…差异较长，只显示开头一部分。") : ""}
          </Text>
        </ScrollView>}
      <Text style={{ color: c.foreground, fontSize: 12, lineHeight: 17, fontWeight: "500" }}>{tr("版本历史 · {total}", { total: data.total })}</Text>
      {data.history.slice(0, shownHistory).map(version => <View key={version.hash} style={{ gap: 2 }}>
        <Text numberOfLines={1} style={{ color: c.foreground, fontSize: 12, lineHeight: 17 }}>r{version.revision} · {version.title}</Text>
        <Text style={muted}>{version.hash.slice(0, 8)} · {shortTime(version.date)}</Text>
      </View>)}
      {data.total > shownHistory && <Text style={muted}>{tr("显示最近 {shown} 个版本，共 {total} 个。", { shown: shownHistory, total: data.total })}</Text>}
    </>}
  </View>;
}
