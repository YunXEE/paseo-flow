import { useEffect, useReducer } from "react";
import { skipToken, useQueries, useQueryClient } from "@tanstack/react-query";
import { useHosts, type PluginClientContext, type PluginScreenProps } from "@getpaseo/plugin/client";
import { listFlows } from "../shared/flow";
import { hostRpcSources } from "./host-rpc";
import { useFlowUpdates } from "./flow-room-query";

export function useFlowLibraryHosts(selected: PluginScreenProps["host"], client: PluginClientContext, visible: boolean) {
  const hosts = useHosts();
  const cache = useQueryClient();
  const [, refreshOwners] = useReducer((n: number) => n + 1, 0);
  useEffect(() => {
    const stop = hostRpcSources.subscribe(id => {
      refreshOwners();
      void cache.invalidateQueries({ queryKey: ["flow-index", id, null] });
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
  const live=useFlowUpdates(visible?sources.filter(s=>s.owner).map(s=>s.id):[]);
  const indexes = useQueries({ queries: sources.map(({ id, owner }) => ({
    queryKey: ["flow-index", id, null], queryFn: owner ? () => owner.rpc(listFlows, {version:2}) : skipToken,
    enabled:visible && !!owner, refetchInterval:visible && !live.has(id) ? 5000 : false, retry:false,
    notifyOnChangeProps:visible ? undefined : [] as const,
  })) });
  return sources.map((s, i) => ({
      ...s, index: s.owner ? indexes[i].data : undefined,
      error: s.owner ? indexes[i].error : null,
      loading: !!s.owner && indexes[i].isLoading,
      retry: () => { void indexes[i].refetch(); },
  }));
}
