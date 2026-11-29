import { getSidebarHostClient, type SidebarHostClient } from "./host-appearance";

export interface SidebarProjectTarget {
  hostId: string;
  projectId: string;
  label: string;
}

type GetClient = (hostId: string) => SidebarHostClient | null;

export async function removeSidebarProject(targets: readonly SidebarProjectTarget[], getClient: GetClient = getSidebarHostClient) {
  // Resolve every confirmed placement before sending any destructive request.
  const connections: { target: SidebarProjectTarget; client: SidebarHostClient }[] = [];
  const issues: string[] = [];
  const seen = new Set<string>();
  if (!targets.length) issues.push("找不到要移除的项目。");
  for (const target of targets) {
    const key = JSON.stringify([target.hostId, target.projectId]);
    if (seen.has(key)) continue;
    seen.add(key);
    const client = getClient(target.hostId);
    const info = client?.getLastServerInfoMessage?.();
    if (!client?.isConnected || info?.serverId !== target.hostId) {
      issues.push(`请先连接主机「${target.label}」。`);
    } else if (!info.features?.projectRemove || typeof client.removeProject !== "function") {
      issues.push(`主机「${target.label}」不支持移除项目，请更新 Paseo。`);
    } else {
      connections.push({ target, client });
    }
  }
  if (issues.length) throw Error(issues.join(" "));
  const results = await Promise.allSettled(connections.map(async ({ target, client }) => client.removeProject(target.projectId)));
  const succeeded: string[] = [], failed: string[] = [];
  results.forEach((result, index) => {
    const label = connections[index].target.label;
    if (result.status === "fulfilled") succeeded.push(label);
    else failed.push(label + (result.reason instanceof Error ? `（${result.reason.message}）` : ""));
  });
  if (failed.length) {
    const removed = succeeded.length ? `已移除：${succeeded.join("、")}。 ` : "";
    throw Error(`${removed}未确认移除：${failed.join("、")}。`);
  }
}
