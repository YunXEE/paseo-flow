import { useEffect, useReducer } from "react";
import { skipToken, useQueries, useQueryClient } from "@tanstack/react-query";
import { useHosts, type PluginClientContext, type PluginScreenProps } from "@getpaseo/plugin/client";
import { catalogRpc, listFlows } from "../shared/flow";
import { hostRpcSources } from "./host-rpc";

export function useFlowLibraryHosts(selected: PluginScreenProps["host"], client: PluginClientContext, visible: boolean) {
  const hosts = useHosts();
  const cache = useQueryClient();
  const [, refreshOwners] = useReducer((n: number) => n + 1, 0);
  useEffect(() => {
    const stop = hostRpcSources.subscribe(id => {
      refreshOwners();
      void cache.invalidateQueries({ queryKey: ["flow-index", id, null] });
      void cache.invalidateQueries({ queryKey: ["flow-workspace-list", id] });
    });
    refreshOwners();
    return stop;
  }, [cache]);

  const known = hosts.some(h => h.serverId === selected.id) ? hosts
    : [...hosts, { serverId: selected.id, label: selected.label, status: "online" as const }];
  const sources = known.map(h => ({
    id: h.serverId, label: h.label, status: h.status,
    owner: h.status === "online" ? (h.serverId === selected.id ? client : hostRpcSources.getCommands(h.serverId)) : undefined,
  }));
  const indexes = useQueries({ queries: sources.map(({ id, owner }) => ({
    queryKey: ["flow-index", id, null], queryFn: owner ? () => owner.rpc(listFlows, {}) : skipToken,
    enabled:visible && !!owner, refetchInterval:visible ? 5000 : false, retry:false,
    notifyOnChangeProps:visible ? undefined : [] as const,
  })) });
  const directories = useQueries({ queries: sources.map(({ id, owner }) => ({
    queryKey: ["flow-workspace-list", id], queryFn: owner ? () => owner.rpc(catalogRpc, {}) : skipToken,
    enabled:visible && !!owner, staleTime:15000, retry:false,
    notifyOnChangeProps:visible ? undefined : [] as const,
  })) });

  return sources.map((s, i) => {
    const workspaces = s.owner ? directories[i].data ?? [] : [];
    return { ...s, index: s.owner ? indexes[i].data : undefined, workspaces,
      projects: new Map(workspaces.map(w => [w.project, w.projectName])),
      error: s.owner ? indexes[i].error ?? directories[i].error : null,
      loading: !!s.owner && indexes[i].isLoading,
      retry: () => { void indexes[i].refetch(); void directories[i].refetch(); },
    };
  });
}
