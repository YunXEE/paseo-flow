import { useEffect } from "react";
import { useQueries, useQueryClient } from "@tanstack/react-query";
import { getPaseoClient, type PluginHostSummary } from "@getpaseo/plugin/client";
import type { PaseoWorkspace } from "@getpaseo/client";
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

async function readDirectory(hostId: string) {
  const { projects, workspaces } = getPaseoClient(hostId);
  const rows = new Map<string, PaseoWorkspace>();
  const [catalog, first] = await Promise.all([projects.list(), workspaces.list({ page: { limit: 200 } })]);
  let page = first;
  for (;;) {
    for (const workspace of page.entries) rows.set(workspace.id, workspace);
    const cursor = page.pageInfo.nextCursor;
    if (!cursor) break;
    page = await workspaces.list({ page: { limit: 200, cursor } });
  }
  return { rows, projects: new Map(catalog.projects.map(p => [p.projectId, p])) };
}

export function useSidebarDirectory(hosts: readonly PluginHostSummary[]) {
  const cache = useQueryClient();
  const online = hosts.filter(h => h.status === "online");
  const ids = JSON.stringify(online.map(h => h.serverId).sort());
  useEffect(() => {
    const disposers = (JSON.parse(ids) as string[]).map(id => {
      const api = getPaseoClient(id);
      let pending: ReturnType<typeof setTimeout> | undefined;
      const changed = () => {
        if (pending) return;
        pending = setTimeout(() => { pending = undefined; void cache.invalidateQueries({ queryKey: ["coco-sidebar-directory", id] }); }, 250);
      };
      const project = api.projects.subscribe(changed), workspace = api.workspaces.subscribe(changed);
      return () => { clearTimeout(pending); project(); workspace(); };
    });
    return () => disposers.forEach(unsubscribe => unsubscribe());
  }, [cache, ids]);
  const results = useQueries({ queries: hosts.map(({ serverId, status }) => ({
    queryKey: ["coco-sidebar-directory", serverId], queryFn: () => readDirectory(serverId),
    enabled: status === "online", staleTime: 15000, refetchInterval: 15000, retry: false,
  })) });
  return new Map(hosts.map((h, i) => [h.serverId, results[i].data]));
}
