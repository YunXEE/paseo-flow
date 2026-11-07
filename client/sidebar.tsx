import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { usePaseo, useRpc, type PluginSidebarItemProps } from "@getpaseo/plugin/client";
import { sidebarRpc } from "../shared/changes";
import { adaptNativeSidebar, type SidebarBridge } from "./web";

export function NativeSidebarStats({ host, layout, theme }: PluginSidebarItemProps) {
  const paseo = usePaseo(), rpc = useRpc(sidebarRpc), bridge = useRef<SidebarBridge | null>(null);
  const [visible, setVisible] = useState<string[]>([]);
  useEffect(() => {
    bridge.current = adaptNativeSidebar(layout.platform, host.id, theme.colors, setVisible);
    return () => { bridge.current?.dispose(); bridge.current = null; };
  }, [layout.platform, host.id, theme.colors.foreground, theme.colors.foregroundMuted, theme.colors.statusSuccess, theme.colors.statusDanger]);
  const workspaces = useQuery({ queryKey: ["categorized-sidebar-workspaces", host.id], enabled: layout.platform === "web" && visible.length > 0,
    queryFn: async () => {
      const result: Array<{ id: string; name: string; cwd: string }> = []; let cursor: string | undefined;
      const seen = new Set<string>();
      do {
        const page = await paseo.workspaces.list({ page: { limit: 100, ...(cursor ? { cursor } : {}) } });
        for (const workspace of page.entries) if (workspace.projectKind === "git") result.push({ id: workspace.id, name: workspace.name, cwd: workspace.workspaceDirectory || workspace.projectRootPath });
        cursor = page.pageInfo.hasMore ? page.pageInfo.nextCursor ?? undefined : undefined;
        if (page.pageInfo.hasMore && (!cursor || seen.has(cursor))) throw new Error("Workspace 列表分页异常。");
        if (cursor) seen.add(cursor);
      } while (cursor);
      return result;
    }, staleTime: 30_000, refetchInterval: 30_000, refetchOnWindowFocus: false, retry: false });
  const items = (workspaces.data ?? []).filter((w) => visible.includes(w.id)).slice(0, 60);
  const query = useQuery({ queryKey: ["categorized-sidebar-stats", host.id, items], queryFn: () => rpc({ items }), enabled: items.length > 0,
    staleTime: 12_000, refetchInterval: 15_000, refetchOnWindowFocus: false, retry: false });
  useEffect(() => {
    if (query.data) bridge.current?.update(query.data.items.map((item) => ({ ...item, name: workspaces.data?.find((workspace) => workspace.id === item.id)?.name })));
  }, [query.data, workspaces.data, theme.colors.foreground, theme.colors.foregroundMuted, theme.colors.statusSuccess, theme.colors.statusDanger]);
  return null;
}
