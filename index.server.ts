import type { PluginServerContext } from "@getpaseo/plugin/server";
import { changesRpc, diffRpc, historyRpc, sidebarRpc } from "./shared/changes";
import { diff, history, snapshot, sidebar } from "./server/changes";

export default function contribute(server: PluginServerContext) {
  server.handle(changesRpc, snapshot);
  server.handle(historyRpc, history);
  server.handle(diffRpc, diff);
  server.handle(sidebarRpc, sidebar);
  return () => {};
}
