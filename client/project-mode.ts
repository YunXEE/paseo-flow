import { useSyncExternalStore } from "react";
import { useRpc, type PluginClientContext } from "@getpaseo/plugin/client";
import { skipToken, useQuery } from "@tanstack/react-query";
import { projectModeRpc, projectSettingsChanged } from "../shared/project-mode";

const stateKey = Symbol.for("paseo-flow.project-settings.v1");
type SettingsSignal = { revisions: Map<string, string>; listeners: Set<() => void> };
const renderer = globalThis as typeof globalThis & { [stateKey]?: SettingsSignal };
const signal = renderer[stateKey] ??= { revisions: new Map(), listeners: new Set() };

function subscribe(listener: () => void) {
  signal.listeners.add(listener);
  return () => { signal.listeners.delete(listener); };
}

export function useProjectSettingsRevision(host: string) {
  return useSyncExternalStore(subscribe, () => signal.revisions.get(host));
}

export function observeProjectSettings(client: PluginClientContext, host: string, refresh: () => void) {
  function update(revision?: string) {
    if (signal.revisions.get(host) === revision) return;
    if (revision === undefined) signal.revisions.delete(host);
    else signal.revisions.set(host, revision);
    for (const listener of signal.listeners) listener();
    refresh();
  }
  const handle = client.subscribe(projectSettingsChanged, {}, ({ revision }) => update(revision), {
    onClosed: () => update(),
  });
  void handle.ready.catch(() => update());
  return () => { void handle.release().catch(() => {}); update(); };
}

export function useProjectMode(host: string, cwd: string, workspaceId: string, enabled = true, owner?: Pick<PluginClientContext, "rpc"> | null) {
  const rpc = useRpc(projectModeRpc);
  const revision = useProjectSettingsRevision(host);
  return useQuery({
    queryKey: ["coco-project-mode", host, workspaceId, cwd, revision],
    queryFn: owner === null ? skipToken : () => owner ? owner.rpc(projectModeRpc, { cwd, workspaceId }) : rpc({ cwd, workspaceId }),
    enabled: enabled && !!cwd,
    staleTime: 5000,
    refetchInterval: revision === undefined ? 15_000 : false,
    retry: false,
  });
}
