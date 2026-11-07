import type { PluginServerContext } from "@getpaseo/plugin/server";
import { changesRpc, diffRpc, historyRpc } from "./shared/changes";
import { diff, history, snapshot } from "./server/changes";

export default function contribute(server: PluginServerContext) {
  server.handle(changesRpc, snapshot);
  server.handle(historyRpc, history);
  server.handle(diffRpc, diff);
  return () => {};
}
