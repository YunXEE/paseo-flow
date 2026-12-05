import type { PluginClientContext } from "@getpaseo/plugin/client";
import type { LayoutClient } from "./flow-native-layout";
import { remoteArchiveResultRpc, remoteArchiveRpc, remotePendingRpc, remoteResultRpc, remoteWorkerRpc } from "../shared/flow-remote";

type HostRpc = PluginClientContext["rpc"];
type HostCommands = Pick<PluginClientContext, "rpc" | "openPanel" | "openScreen"> & LayoutClient;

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

function relayRemoteJobs(origin: string, rpc: HostRpc) {
  let disposed=false, reading=false;
  const inFlight=new Set<string>();
  async function poll() {
    if (disposed || reading) return;
    reading=true;
    try {
      const {jobs,archives}=await rpc(remotePendingRpc,{origin});
      if (disposed) return;
      for (const job of jobs) {
        const target=hostRpcSources.get(job.target.hostId);
        const key=job.agent;
        if (!target || inFlight.has(key)) continue;
        inFlight.add(key);
        const {run,node,visit,agent}=job;
        void target(remoteWorkerRpc,job).then(result=>{
          if (!disposed) return rpc(remoteResultRpc,{identity:{origin,run,node,visit,agent},hostId:job.target.hostId,result});
        }).catch(()=>{/* The next poll resumes this same visit after reconnect. */}).finally(()=>inFlight.delete(key));
      }
      for (const archive of archives) {
        const target=hostRpcSources.get(archive.hostId), key="archive:"+archive.identity.agent;
        if (!target || inFlight.has(key)) continue;
        inFlight.add(key);
        void target(remoteArchiveRpc,archive).then(ok=>{
          if (ok && !disposed) return rpc(remoteArchiveResultRpc,archive);
        }).catch(()=>{/* The next poll resumes this same archive after reconnect. */}).finally(()=>inFlight.delete(key));
      }
    } catch { /* An older or disconnected origin can recover on the next poll. */ }
    finally { reading=false; }
  }
  const timer=setInterval(()=>void poll(),3000);
  void poll();
  return ()=>{disposed=true;clearInterval(timer);};
}

export function contributeHostRpc(client: PluginClientContext) {
  let disposed = false, remove: (() => void) | undefined, stopRelay: (() => void) | undefined;
  void client.paseo.hosts.list().then(({ self }) => {
    if (!disposed) {
      const rpc=client.rpc.bind(client);
      remove=hostRpcSources.register(self.serverId,{
        rpc,openPanel:client.openPanel.bind(client),openScreen:client.openScreen.bind(client),
        workspaceLayout:client.workspaceLayout?.bind(client),
      });
      stopRelay=relayRemoteJobs(self.serverId,rpc);
    }
  }, () => {});
  return () => { disposed = true; stopRelay?.(); remove?.(); };
}
