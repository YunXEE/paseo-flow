import type { PluginClientContext } from "@getpaseo/plugin/client";
import { supportsTaskParams, type LayoutClient } from "./flow-native-layout";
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
  const failed=new Set<string>();
  function warn(operation:string, host:string, error:unknown) {
    const key=operation+":"+host;
    if (disposed || failed.has(key)) return;
    failed.add(key);
    console.warn("[Flow relay]",{origin,host,operation},error instanceof Error ? error.message : error);
  }
  async function poll() {
    if (disposed || reading) return;
    reading=true;
    try {
      const {jobs,archives}=await rpc(remotePendingRpc,{origin});
      if (disposed) return;
      failed.delete("pending:"+origin);
      for (const job of jobs) {
        const target=hostRpcSources.get(job.target.hostId);
        const key=job.agent;
        if (!target) { warn("connect",job.target.hostId,"执行主机未连接");continue; }
        failed.delete("connect:"+job.target.hostId);
        if (inFlight.has(key)) continue;
        inFlight.add(key);
        const {run,node,visit,agent}=job;
        void target(remoteWorkerRpc,job).then(result=>{
          if (!disposed) return rpc(remoteResultRpc,{identity:{origin,run,node,visit,agent},hostId:job.target.hostId,result});
        }).then(()=>failed.delete("work:"+job.target.hostId),error=>warn("work",job.target.hostId,error)).finally(()=>inFlight.delete(key));
      }
      for (const archive of archives) {
        const target=hostRpcSources.get(archive.hostId), key="archive:"+archive.identity.agent;
        if (!target) { warn("connect",archive.hostId,"执行主机未连接");continue; }
        failed.delete("connect:"+archive.hostId);
        if (inFlight.has(key)) continue;
        inFlight.add(key);
        void target(remoteArchiveRpc,archive).then(ok=>{
          if (ok && !disposed) return rpc(remoteArchiveResultRpc,archive);
        }).then(()=>failed.delete("archive:"+archive.hostId),error=>warn("archive",archive.hostId,error)).finally(()=>inFlight.delete(key));
      }
    } catch (error) { warn("pending",origin,error); }
    finally { reading=false; }
  }
  const timer=setInterval(()=>void poll(),3000);
  void poll();
  return ()=>{disposed=true;clearInterval(timer);};
}

export function contributeHostRpc(client: PluginClientContext, onHostReady?:(host:string)=>void) {
  let disposed = false, remove: (() => void) | undefined, stopRelay: (() => void) | undefined;
  let retry:ReturnType<typeof setTimeout>|undefined, delay=3000;
  async function connect() {
    const self=await client.paseo.hosts.list().then(result=>result.self,error=>{
      if (!disposed) {
        if (delay===3000) console.warn("[Flow relay] 读取主机身份失败，将重新连接",error instanceof Error?error.message:error);
        retry=setTimeout(()=>void connect(),delay);
        delay=Math.min(30000,delay*2);
      }
      return null;
    });
    if (disposed || !self) return;
    const rpc=client.rpc.bind(client);
    remove=hostRpcSources.register(self.serverId,{
      rpc,openPanel:client.openPanel.bind(client),openScreen:client.openScreen.bind(client),
      workspaceLayout:client.workspaceLayout?.bind(client),taskPanelParams:supportsTaskParams(client),
    });
    stopRelay=relayRemoteJobs(self.serverId,rpc);
    onHostReady?.(self.serverId);
  }
  void connect();
  return () => { disposed=true;clearTimeout(retry);stopRelay?.();remove?.(); };
}
