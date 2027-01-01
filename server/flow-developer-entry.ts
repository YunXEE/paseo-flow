import type { PluginServerContext } from "@getpaseo/plugin/server";
import { devLatestRpc, devStatusRpc, devUpdateRpc } from "../shared/flow-developer";
import { DevUpdates } from "./flow-developer";
import type { FlowRuntime } from "./flow-runtime";
import { flowRpc } from "./flow-rpc";

/**
 * The development channel of a managed Git installation: its RPCs and the Git update runner. The release package
 * replaces this module with one that adds nothing, so an npm or offline install has no 开发者 page.
 */
export function contributeDeveloper(server: PluginServerContext, flow: FlowRuntime) {
  const dev = new DevUpdates();
  flow.useDevelopment(async () => !!(await dev.revision().catch(() => undefined)));
  const rpc = flowRpc(server,flow);
  rpc(devStatusRpc, async () => ({...await flow.peerInfo(), ...await dev.status()}));
  server.handle(devLatestRpc, () => dev.latest());
  server.handle(devUpdateRpc, input => dev.queue(input));
}
