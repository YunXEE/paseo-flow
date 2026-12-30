import type { Badge } from "./flow";
import { navigatorName } from "./flow-navigator";

/**
 * The title Flow gives a workspace it creates for a node: the first line of the node's name that isn't blank, without
 * the spaces around it. The node and its task keep the whole name.
 */
export function workspaceTitle(node: string) {
  return node.split(/\r\n|\r|\n/).map(line => line.trim()).find(Boolean) ?? node;
}

/** The title Flow gives the workspace of a run's 领航员. In the run's own group it shows as 领航员 alone. */
export function navigatorTitle(run: string) { return navigatorName + " · " + workspaceTitle(run); }

/**
 * The title a workspace shows in its Flow group. Before 1.7.1 Flow titled a workspace it created 「Flow 名 · 完整节点名」,
 * and a host that ran a task for another host titled it with the full node name. Only those exact titles, on a workspace
 * Flow created, show as the node's first line. Any other title, such as one the user gave, shows as it is. Nothing is
 * renamed.
 */
export function shownWorkspaceTitle(title: string, badge?: Pick<Badge, "tag" | "node" | "originHost" | "ownWorkspace" | "createdFor">) {
  if (!badge) return title;
  // A host before 1.7.1 doesn't name the node a workspace was created for. Its badge's own node then stands in, on the
  // node's own workspace or on a task run for another host.
  const node = badge.createdFor ?? (badge.ownWorkspace || badge.originHost ? badge.node : undefined);
  if (node === undefined) return title;
  const legacy = title === badge.tag + " · " + node || (!!badge.originHost && title === node);
  return legacy ? workspaceTitle(node) : title;
}
