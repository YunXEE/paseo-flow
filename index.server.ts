import type { PluginServerContext } from "@getpaseo/plugin/server";
import { changesRpc, diffRpc, historyRpc, sidebarRpc } from "./shared/changes";
import { diff, history, snapshot, sidebar } from "./server/changes";
import { WorkspaceOwnership } from "./server/ownership";

export default function contribute(server: PluginServerContext) {
  const ownership = new WorkspaceOwnership();
  server.handle(changesRpc, async (input, { paseo }) => snapshot(input, await ownership.titles(paseo, input.workspaceId, input.cwd, input.fresh)));
  server.handle(historyRpc, history);
  server.handle(diffRpc, diff);
  server.handle(sidebarRpc, async (input, { paseo }) => {
    const titles = await Promise.all(input.items.map(async (item) => [item.id, await ownership.titles(paseo, item.id, item.cwd)] as const));
    return sidebar(input, Object.fromEntries(titles));
  });
  return () => {};
}
