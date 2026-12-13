import type { PluginServerContext } from "@getpaseo/plugin/server";
import { contributeFlow } from "./server/flow-plugin";

export default function contribute(server: PluginServerContext) {
  const flow = contributeFlow(server);
  return () => { flow.dispose(); };
}
