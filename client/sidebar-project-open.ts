import { skipToken, useQuery } from "@tanstack/react-query";

type DesktopTarget = { id: string; kind: string };
type DesktopBridge = {
  invoke?: (command: "desktop_daemon_status") => Promise<{ serverId?: string }>;
  window?: { openNew?: (options: { pendingOpenProjectPath: string }) => Promise<void> };
  editor?: {
    listTargets?: (input: Record<string, never>) => Promise<DesktopTarget[]>;
    openTarget?: (input: { editorId: string; workspacePath: string }) => Promise<void>;
  };
};

export type SidebarProjectOpenActions = {
  openInNewWindow?: () => Promise<void>;
  openInFileManager?: () => Promise<void>;
};

// The native project row only passes a path belonging to the desktop's own daemon.
export function desktopProjectOpenActions(bridge: DesktopBridge | undefined, localHostId: string | undefined,
  fileManagerId: string | undefined, localRootFor: (hostId: string) => string): SidebarProjectOpenActions {
  if (!bridge || !localHostId) return {};
  const path = localRootFor(localHostId).trim();
  if (!path) return {};
  const actions: SidebarProjectOpenActions = {};
  const openWindow = bridge.window?.openNew;
  if (openWindow) actions.openInNewWindow = () => openWindow({ pendingOpenProjectPath: path });
  const openTarget = bridge.editor?.openTarget;
  if (fileManagerId && openTarget) {
    actions.openInFileManager = () => openTarget({ editorId: fileManagerId, workspacePath: path });
  }
  return actions;
}

export function useSidebarProjectOpenActions() {
  const bridge = typeof window === "undefined" ? undefined : (window as Window & { paseoDesktop?: DesktopBridge }).paseoDesktop;
  const invoke = bridge?.invoke;
  const listTargets = bridge?.editor?.openTarget && bridge.editor.listTargets;
  const daemon = useQuery({
    queryKey: ["flow-project-menu-desktop-daemon"],
    queryFn: invoke ? async () => (await invoke("desktop_daemon_status")).serverId?.trim() || null : skipToken,
    staleTime: Infinity, refetchInterval: query => query.state.data ? false : 1000, retry: false,
  });
  const fileManager = useQuery({
    queryKey: ["flow-project-menu-desktop-file-manager"],
    queryFn: listTargets ? async () => (await listTargets({})).find(item => item.kind === "file-manager")?.id ?? null : skipToken,
    staleTime: 60_000, retry: false,
  });
  return (localRootFor: (hostId: string) => string) =>
    desktopProjectOpenActions(bridge, daemon.data ?? undefined, fileManager.data ?? undefined, localRootFor);
}
