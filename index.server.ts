import type { PluginServerContext } from "@getpaseo/plugin/server";
import { changesRpc, diffRpc, gitAvailableRpc, historyRpc, sidebarRpc } from "./shared/changes";
import { inGitWorkTree } from "./server/git";
import { AsyncCache } from "./server/cache";
import { diff, history, snapshot, sidebar } from "./server/changes";
import { WorkspaceOwnership } from "./server/ownership";
import { contributeFlow } from "./server/flow-plugin";
import { boardSettingsDefinition } from "./shared/board";
import { registerHandlers } from "./server/board/handlers";
import registerPulse from "./server/pulse/register";

export default function contribute(server: PluginServerContext) {
  const ownership = new WorkspaceOwnership();
  const available=new AsyncCache<boolean>(15000,128);
  server.handle(gitAvailableRpc,({cwd})=>available.get(cwd,()=>inGitWorkTree(cwd)));
  server.handle(changesRpc, async (input, { paseo }) => snapshot(input, await ownership.titles(paseo, input.workspaceId, input.fresh)));
  server.handle(historyRpc, history);
  server.handle(diffRpc, diff);
  server.handle(sidebarRpc, async (input, { paseo }) => {
    const titles = await Promise.all(input.items.map(async (item) => [item.id, await ownership.titles(paseo, item.id)] as const));
    return sidebar(input, Object.fromEntries(titles));
  });
  registerHandlers(server, server.registerSettings(boardSettingsDefinition));
  const stopPulse = registerPulse(server);
  const stopFlow = contributeFlow(server);
  return () => { stopFlow(); stopPulse(); };
}
