import type { PluginRpcContract, RpcInput, RpcOutput } from "@getpaseo/plugin";
import type { PluginServerContext } from "@getpaseo/plugin/server";
import type { FlowRuntime } from "./flow-runtime";
import type { PaseoApi } from "./paseo-types";

// The SDK widens a top-level binary output to accept any Uint8Array.
type Wire<T> = T extends Uint8Array ? Uint8Array : T;

/** Preserve the caller's permissions and message attribution throughout each Flow RPC. */
export function flowRpc(server: PluginServerContext, flow: FlowRuntime) {
  return function register<C extends PluginRpcContract>(contract: C,
    handler: (input: RpcInput<C>, api: PaseoApi) => Wire<RpcOutput<C>> | Promise<Wire<RpcOutput<C>>>) {
    server.handle<C["input"], C["output"]>(contract, (input, {paseo}) => flow.asCaller(paseo, () => handler(input, paseo)));
  };
}
