import { useQuery } from "@tanstack/react-query";
import { useRpc, type PluginClientContext, type PluginComposerPillItemProps } from "@getpaseo/plugin/client";
import { ComposerPill } from "@getpaseo/plugin/client/ui";
import { changesSummaryRpc, formatByteChange } from "../shared/changes";
import { changesPanelId, showExplorerPanel } from "./flow-native-layout";
import { useWorkspaceGitRefresh } from "./git-refresh";
import { useLocale } from "./i18n";

export { changesPanelId };
export type ChangesView = "git" | "lfs";

/** One reading per workspace, shared by the sidebar, the LFS pill and Flow 更改. */
export const changesSummaryKey = (host: string, workspace: string) => ["flow-changes-summary", host, workspace] as const;

/** What the workspace changed, Git and LFS apart, from the plugin's host, while 「Git LFS 支持」 is on there. */
export function useChangesSummary(host: string, workspaceId: string) {
  const read = useRpc(changesSummaryRpc);
  const interval = useWorkspaceGitRefresh(host, workspaceId, true, 15000);
  return useQuery({ queryKey: changesSummaryKey(host, workspaceId), queryFn: () => read({ workspaceId }),
    refetchInterval: interval, staleTime: 10000, refetchOnWindowFocus: false, retry: false });
}

/** Opens Flow 更改 on a page in the workspace's Explorer. */
export function openChanges(client: PluginClientContext, workspaceId: string, view: ChangesView) {
  try { showExplorerPanel(client, { workspaceId, panelId: changesPanelId, params: { view } }); }
  catch { /* This app can't open a panel from a plugin, so the pill only shows the counts. */ }
}

/**
 * 「LFS N · ±大小」 beside Paseo's own diff pill, while 「Git LFS 支持」 is on and the workspace changed files Git LFS
 * manages. It opens the LFS page of Flow 更改.
 */
export function LfsPill({ client, host, workspaceId }: PluginComposerPillItemProps & { client: PluginClientContext }) {
  useLocale();
  const summary = useChangesSummary(host.id, workspaceId).data;
  if (!summary?.enabled || !summary.lfs.files) return null;
  const label = "LFS " + summary.lfs.files + (summary.lfs.bytes === null ? "" : " · " + formatByteChange(summary.lfs.bytes));
  return <ComposerPill icon="Binary" label={label} onPress={() => openChanges(client, workspaceId, "lfs")}/>;
}
