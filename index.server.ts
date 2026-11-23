import type { PluginHandlerContext, PluginServerContext } from "@getpaseo/plugin/server";
import { changesRpc, diffRpc, gitAvailableRpc, historyRpc, sidebarRpc } from "./shared/changes";
import { inGitWorkTree } from "./server/git";
import { AsyncCache } from "./server/cache";
import { diff, history, snapshot, sidebar } from "./server/changes";
import { WorkspaceOwnership } from "./server/ownership";
import { contributeFlow } from "./server/flow-plugin";
import registerPulse from "./server/pulse/register";
import { projectModeRpc } from "./shared/project-mode";
import { contributeProjectModes } from "./server/project-mode";
import { projectIconRpc } from "./shared/project-icon";
import { sidebarProjectIcon } from "./server/sidebar-project-icon";

export default function contribute(server: PluginServerContext) {
  const ownership = new WorkspaceOwnership();
  const flow = contributeFlow(server);
  const projects = contributeProjectModes(server);
  const projectMode = (paseo:PluginHandlerContext["paseo"], cwd:string, workspaceId:string) =>
    projects.modes.resolve(paseo, cwd, workspaceId, flow.ownsWorkspace(workspaceId));
  async function requireAggregate(paseo:PluginHandlerContext["paseo"], cwd:string, workspaceId:string) {
    const mode = await projectMode(paseo, cwd, workspaceId);
    if (!mode.aggregateCommits) throw new Error(mode.configError ?? "此工作区使用 Paseo 原生 diff。");
  }
  server.handle(projectIconRpc, ({ host, project }) => sidebarProjectIcon(host, project));
  const available=new AsyncCache<boolean>(15000,128);
  server.handle(gitAvailableRpc,({cwd})=>available.get(cwd,()=>inGitWorkTree(cwd)));
  server.handle(projectModeRpc, ({cwd, workspaceId}, { paseo }) => projectMode(paseo, cwd, workspaceId));
  server.handle(changesRpc, async (input, { paseo }) => {
    await requireAggregate(paseo, input.cwd, input.workspaceId);
    const task = input.scope === "agent" && input.agentId ? flow.taskChanges(input.agentId, input.workspaceId) : undefined;
    const [workspaceTitles, taskTitles] = await Promise.all([
      ownership.titles(paseo, input.workspaceId, input.fresh),
      task && input.agentId ? ownership.taskTitles(paseo, input.agentId, input.fresh) : [],
    ]);
    return snapshot(input, workspaceTitles, task && { ...task, titles: taskTitles });
  });
  server.handle(historyRpc, async (input, { paseo }) => {
    await requireAggregate(paseo, input.cwd, input.workspaceId);
    return history(input);
  });
  server.handle(diffRpc, async (input, { paseo }) => {
    await requireAggregate(paseo, input.cwd, input.workspaceId);
    return diff(input);
  });
  server.handle(sidebarRpc, async (input, { paseo }) => {
    const modes = await Promise.all(input.items.map(item => projectMode(paseo, item.cwd, item.id)));
    const items = input.items.filter((_, index) => modes[index].aggregateCommits);
    const titles = await Promise.all(items.map(async item => [item.id, await ownership.titles(paseo, item.id)] as const));
    return sidebar({items}, Object.fromEntries(titles));
  });
  const stopPulse = registerPulse(server);
  return () => { projects.dispose(); flow.dispose(); stopPulse(); };
}
