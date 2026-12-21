import type { PluginServerContext } from "@getpaseo/plugin/server";
import { devLatestRpc, devStatusRpc, devUpdateRpc } from "../shared/flow-developer";
import { DevUpdates } from "./flow-developer";
import type { FlowRuntime } from "./flow-runtime";
import type { PaseoApi } from "./paseo-types";

/**
 * The development channel of a managed Git installation: its RPCs and the Git update runner. The release package
 * replaces this module with one that adds nothing, so an npm or offline install has no 开发者 page.
 */
export function contributeDeveloper(server: PluginServerContext, flow: FlowRuntime, attach: (api: PaseoApi) => FlowRuntime) {
  const dev = new DevUpdates();
  flow.useDevelopment(async () => !!(await dev.revision().catch(() => undefined)));
  server.handle(devStatusRpc, async (_, {paseo}) => ({...await attach(paseo).peerInfo(), ...await dev.status()}));
  server.handle(devLatestRpc, () => dev.latest());
  server.handle(devUpdateRpc, input => dev.queue(input));
}
