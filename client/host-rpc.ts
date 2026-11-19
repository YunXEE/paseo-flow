import type { PluginClientContext } from "@getpaseo/plugin/client";

type HostRpc = PluginClientContext["rpc"];
type HostCommands = Pick<PluginClientContext, "rpc" | "openPanel" | "openScreen">;

// A desktop can connect to several daemons that aren't paired with each other. Each
// installation contributes its own authenticated RPC to this renderer until it unloads.
export class HostRpcSources {
  private hosts = new Map<string, HostCommands>();
  private listeners = new Set<(host: string) => void>();
  get(host: string): HostRpc | undefined { return this.hosts.get(host)?.rpc; }
  getCommands(host: string) { return this.hosts.get(host); }
  subscribe(listener: (host: string) => void) {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  }
  register(host: string, commands: HostCommands) {
    this.hosts.set(host, commands);
    for (const listener of this.listeners) listener(host);
    return () => {
      if (this.hosts.get(host) !== commands) return;
      this.hosts.delete(host);
      for (const listener of this.listeners) listener(host);
    };
  }
}

const registryKey = Symbol.for("paseo-flow.host-rpc.v1");
const renderer = globalThis as typeof globalThis & { [registryKey]?: HostRpcSources };
export const hostRpcSources = renderer[registryKey] ??= new HostRpcSources();

export function contributeHostRpc(client: PluginClientContext) {
  let disposed = false, remove: (() => void) | undefined;
  void client.paseo.hosts.list().then(({ self }) => {
    if (!disposed) remove = hostRpcSources.register(self.serverId, {
      rpc: client.rpc.bind(client), openPanel: client.openPanel.bind(client), openScreen: client.openScreen.bind(client),
    });
  }, () => {});
  return () => { disposed = true; remove?.(); };
}
