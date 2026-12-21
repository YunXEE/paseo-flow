import { Text } from "./flow-theme";
import { Icon } from "./flow-icon";
import { useEffect, useState } from "react";
import { ScrollView, View } from "react-native";
import { useQuery } from "@tanstack/react-query";
import { useRpc, type PluginWorkspacePanelProps } from "@getpaseo/plugin/client";
import { z } from "zod";
import { formatByteChange, workspaceChangesRpc, workspaceFileDetailRpc, type ChangesSummary } from "../shared/changes";
import { useChangesSummary, type ChangesView } from "./lfs-pill";
import { Box, FileRow, type DetailSource, type FileScope, type Opened } from "./flow-node-changes";
import { Label, Segmented, mono, type Colors } from "./flow-ui";
import { useWorkspaceGitRefresh } from "./git-refresh";
import { tr, trText, useLocale } from "./i18n";
import { compactCount } from "./pill-model";

/** Flow 更改 opens on a page; a panel without one isn't offered where Paseo lists panels to open. */
export const changesParams = z.object({ view: z.enum(["git", "lfs"]) });

type GitCounts = ChangesSummary["git"];
const hasGitChanges = (git: GitCounts) => !!(git.added || git.deleted || git.files.added || git.files.deleted || git.files.edited);
/** 「Git +N −N，文件新增 N，删除 N，编辑 N」 for assistive tech. */
function gitLabel(git: GitCounts) {
  const { files } = git;
  return [tr("Git +{added} −{deleted}", { added: git.added, deleted: git.deleted }),
    files.added || files.deleted || files.edited ? tr("文件新增 {added}，删除 {deleted}，编辑 {edited}", files) : ""].filter(Boolean).join(tr("，"));
}

/**
 * Flow 更改: what the workspace changed since the base Paseo counts from (see workspaceBase), untracked files included, split
 * by whether Git LFS manages each file. Git lists the rest, binaries Git LFS doesn't manage among them, with their text
 * diffs; LFS lists the files it manages, with their sizes.
 */
export function ChangesPanel({ theme, host, workspaceId, params, revision }: PluginWorkspacePanelProps<Partial<z.infer<typeof changesParams>>>) {
  useLocale();
  const c = theme.colors;
  const [view, setView] = useState<ChangesView>(params.view ?? "lfs");
  // Each pill press retargets the open tab, also to the page it already shows.
  useEffect(() => { if (params.view) setView(params.view); }, [params.view, revision]);
  const summary = useChangesSummary(host.id, workspaceId).data;
  const list = useRpc(workspaceChangesRpc), readDetail = useRpc(workspaceFileDetailRpc);
  const interval = useWorkspaceGitRefresh(host.id, workspaceId, true, 15000);
  const changes = useQuery({ queryKey: ["flow-workspace-changes", host.id, workspaceId], queryFn: () => list({ workspaceId }),
    refetchInterval: interval, staleTime: 0, refetchOnWindowFocus: false, retry: false });
  const [openKey, setOpen] = useState<string | null>(null);
  const opened: Opened = { key: openKey, toggle: key => setOpen(current => current === key ? null : key) };
  const detail: DetailSource = { key: path => ["flow-file-detail", host.id, workspaceId, { path, commit: null }], read: path => readDetail({ workspaceId, path }) };
  const scope: FileScope = { c, lfs: true, visible: true, interval, detail };
  const data = changes.data;
  const counted = summary?.enabled ? summary : undefined;
  const gitCount = counted ? counted.git.files.added + counted.git.files.deleted + counted.git.files.edited : data?.git.length ?? 0;
  const lfsCount = counted ? counted.lfs.files : data?.lfs.length ?? 0;
  const files = view === "git" ? data?.git : data?.lfs;
  return <View style={{ flex: 1, minHeight: 0, backgroundColor: c.surface0 }}>
    <View style={{ gap: 8, paddingTop: 12, paddingBottom: 12, paddingHorizontal: 16, borderBottomWidth: 1, borderColor: c.border }}>
      {!!data && <View style={{ flexDirection: "row", alignItems: "center", gap: 6, minWidth: 0 }}>
        <Icon name="GitBranch" size={14} color={c.foregroundMuted}/>
        <Text numberOfLines={1} style={{ flexShrink: 1, color: c.foreground, fontSize: 12, lineHeight: 17, fontFamily: mono }}>{data.branch ?? tr("分离的 HEAD")}</Text>
        <Text numberOfLines={1} style={{ flexShrink: 2, color: c.foregroundMuted, fontSize: 12, lineHeight: 17 }}>
          {data.upstream ? tr("对比 {upstream}", { upstream: data.upstream }) : tr("只看未提交的改动")}</Text>
      </View>}
      <Segmented c={c} size="sm" value={view} onChange={setView} items={[
        { key: "git", title: tr("Git · {count}", { count: compactCount(gitCount) }) },
        { key: "lfs", title: tr("LFS · {count}", { count: compactCount(lfsCount) }) },
      ]}/>
      {!!counted && (view === "git" ? hasGitChanges(counted.git) && <GitCountsRow c={c} git={counted.git}/> :
        !!counted.lfs.files && <Text style={{ color: c.foregroundMuted, fontSize: 12, lineHeight: 17 }}>
          {tr("{count} 个 LFS 文件", { count: counted.lfs.files })}{counted.lfs.bytes === null ? "" : " · " + formatByteChange(counted.lfs.bytes)}</Text>)}
    </View>
    <ScrollView style={{ flex: 1, minHeight: 0 }} contentContainerStyle={{ paddingVertical: 12, paddingHorizontal: 16, gap: 12 }}>
      {!!changes.error && <Text selectable style={{ color: c.statusDanger, fontSize: 12, lineHeight: 17 }}>{trText(changes.error.message)}</Text>}
      {!data ? !changes.error && <Label c={c} muted>{tr("正在读取更改…")}</Label> : <>
        {files?.length ? <Box c={c}>{files.map(file => <FileRow key={file.path} scope={scope} file={file} commit={null} opened={opened} prefix={view}/>)}</Box> :
          <Label c={c} muted>{view === "git" ? tr("LFS 以外没有改动。") : tr("没有 LFS 文件改动。")}</Label>}
        {data.truncated && <Label c={c} muted>{tr("文件太多，只列出前 500 个（共 {total} 个）。", { total: data.total })}</Label>}
      </>}
    </ScrollView>
  </View>;
}

function GitCountsRow({ c, git }: { c: Colors; git: GitCounts }) {
  const { files } = git, text = { fontSize: 12, lineHeight: 17, fontVariant: ["tabular-nums" as const] };
  return <View accessible accessibilityLabel={gitLabel(git)} style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", columnGap: 6 }}>
    <Text style={{ ...text, color: c.statusSuccess }}>+{compactCount(git.added)}</Text>
    <Text style={{ ...text, color: c.statusDanger }}>−{compactCount(git.deleted)}</Text>
    {!!files.added && <Text style={{ ...text, color: c.statusSuccess }}>A {compactCount(files.added)}</Text>}
    {!!files.deleted && <Text style={{ ...text, color: c.statusDanger }}>D {compactCount(files.deleted)}</Text>}
    {!!files.edited && <Text style={{ ...text, color: c.statusWarning }}>E {compactCount(files.edited)}</Text>}
  </View>;
}
