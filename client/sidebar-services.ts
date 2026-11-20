import { useCallback, useEffect, useRef } from "react";
import { skipToken, useQueries, useQueryClient } from "@tanstack/react-query";
import { getPaseoClient, type PluginHostSummary } from "@getpaseo/plugin/client";
import type { PaseoWorkspace } from "@getpaseo/client";
import { watchSidebarDirectory, type HostDirectory } from "./sidebar-directory-stream";
import type { ServiceSummary } from "./sidebar-metadata";

/** Paseo shows one running service, giving an unhealthy service priority. */
export function selectRunningService(scripts: PaseoWorkspace["scripts"]): ServiceSummary | undefined {
  let first: ServiceSummary | undefined;
  for (const script of scripts) {
    if (script.lifecycle !== "running" || script.type !== "service") continue;
    const service = { name: script.scriptName, health: script.health };
    if (service.health === "unhealthy") return service;
    first ??= service;
  }
  return first;
}

const directoryKey = (id: string) => ["coco-sidebar-directory", id, "entities"] as const;

export function useSidebarDirectory(hosts: readonly PluginHostSummary[]) {
  const cache = useQueryClient();
  const streams = useRef(new Map<string, () => void>());
  const ids = JSON.stringify(hosts.filter(h => h.status === "online").map(h => h.serverId).sort());
  useEffect(() => {
    const online = new Set<string>(JSON.parse(ids));
    for (const [id, stop] of streams.current) {
      if (!online.has(id)) { stop(); streams.current.delete(id); }
    }
    for (const id of online) {
      if (!streams.current.has(id)) streams.current.set(id, watchSidebarDirectory(
        () => getPaseoClient(id), update => cache.setQueryData<HostDirectory>(directoryKey(id), update)));
    }
  }, [cache, ids]);
  useEffect(() => () => {
    for (const stop of streams.current.values()) stop();
    streams.current.clear();
  }, [cache]);
  const combine = useCallback((results: readonly { data: HostDirectory | undefined }[]) =>
    Object.fromEntries(hosts.map((h, i) => [h.serverId, results[i].data])), [hosts]);
  return useQueries<{ queryFnData: HostDirectory }[], ReturnType<typeof combine>>({ combine, queries: hosts.map(({ serverId }) => ({
    queryKey: directoryKey(serverId), queryFn: skipToken,
  })) });
}
