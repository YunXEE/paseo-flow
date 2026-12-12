import { useCallback } from "react";
import { useRpc } from "@getpaseo/plugin/client";
import type { PluginRpcContract } from "@getpaseo/plugin";
import type { ZodType, input as ZodInput, output as ZodOutput } from "zod";
import type { Run } from "../shared/flow";
import { hostRpcSources } from "./host-rpc";
import { tr } from "./i18n";

type Copy = Pick<Run, "replica"> | undefined;

/** The host that runs a node of a run shared by several hosts, when that isn't the host this copy is on. */
export function nodeHost(run: Copy, node: string | undefined): string | undefined {
  const replica = run?.replica, owner = node ? replica?.owners[node] : undefined;
  return owner && owner !== replica!.self ? owner : undefined;
}

/** The host that started a run shared by several hosts, when this copy is on another host. Only it edits the graph. */
export function homeHost(run: Copy): string | undefined {
  const replica = run?.replica;
  return replica && replica.home !== replica.self ? replica.home : undefined;
}

/** A plugin RPC on the selected host, or on another connected host with Flow when `host` names one. */
export function useHostRpc<Input extends ZodType, Output extends ZodType>(contract: PluginRpcContract<Input, Output>, host?: string) {
  const local = useRpc(contract);
  return useCallback(async (input: ZodInput<Input>): Promise<ZodOutput<Output>> => {
    if (!host) return local(input as never);
    const rpc = hostRpcSources.get(host);
    if (!rpc) throw Error(tr("主机 {host} 未连接或没有运行 Flow，连接后再操作",{host}));
    return await rpc(contract, input as never) as ZodOutput<Output>;
  }, [local, host, contract]);
}
