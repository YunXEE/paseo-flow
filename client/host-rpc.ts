import type { PluginClientContext, PluginPanelLocation } from "@getpaseo/plugin/client";
import { showExplorerPanel, type LayoutClient } from "./flow-native-layout";
import { connectFlowChanges, type FlowChangeFeed } from "./flow-change-feed";
import { remoteArchiveResultRpc, remoteArchiveRpc, remotePendingRpc, remoteResultRpc, remoteWorkerRpc } from "../shared/flow-remote";
import { payloadForPeer, peerInfoRpc, replicaAckRpc, replicaPullRpc, replicaPushRpc } from "../shared/flow-replica";
import { tr } from "./i18n";
import { relayDeliveries } from "./flow-exchange-relay";

type HostRpc = PluginClientContext["rpc"];
// Flow 1.5.0 to 1.5.2 call openPanel on a peer's commands. This installation answers through the layout API and never calls it.
type PeerOpenPanel = (id: string, options: { workspaceId: string; agentId?: string; location?: PluginPanelLocation }) => void;
type HostCommands = Pick<PluginClientContext, "rpc" | "openScreen"> & LayoutClient & {exchange?:boolean; flowChanges?:FlowChangeFeed; openPanel?:PeerOpenPanel};

export function servePeerOpenPanel(client: Pick<PluginClientContext, "workspaceLayout">): PeerOpenPanel {
  return (id, { workspaceId, agentId, location }) => {
    const params = agentId ? { agentId } : undefined;
    if (location === "explorer") showExplorerPanel(client, { workspaceId, panelId: id, params });
    else client.workspaceLayout(workspaceId).open({ panelId: id, ...(params && { params }) });
  };
}

// A desktop can connect to several daemons that aren't paired with each other. Each
// installation contributes its own authenticated RPC to this renderer until it unloads.
export class HostRpcSources {
  private hosts = new Map<string, HostCommands>();
  private listeners = new Set<(host: string) => void>();
  get(host: string): HostRpc | undefined { return this.hosts.get(host)?.rpc; }
  /** The hosts whose Flow installation is connected to this renderer. */
  list(): string[] { return [...this.hosts.keys()]; }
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
/**
 * The renderer keeps one registry for every Flow installation. An older Flow, on another host or loaded before a
 * plugin reload, may have made it without methods this version calls. Its fields are the same, so it takes this
 * version's methods.
 */
export function adoptHostRpcSources(existing: HostRpcSources | undefined): HostRpcSources {
  if (!existing) return new HostRpcSources();
  const methods = Object.getOwnPropertyNames(HostRpcSources.prototype) as (keyof HostRpcSources)[];
  if (methods.some(name => typeof existing[name] !== "function")) Object.setPrototypeOf(existing, HostRpcSources.prototype);
  return existing;
}
export const hostRpcSources = renderer[registryKey] = adoptHostRpcSources(renderer[registryKey]);
/** The hosts whose Flow is connected, for `useSyncExternalStore`. */
export const subscribeHosts = (listener: () => void) => hostRpcSources.subscribe(listener);
export const connectedHosts = () => hostRpcSources.list().sort().join("\n");

function relayRemoteJobs(origin: string, rpc: HostRpc, feed?:FlowChangeFeed) {
  let disposed=false, reading=false,pending=true,changedWhileReading=false;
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
      pending=!!(jobs.length||archives.length);
      failed.delete("pending:"+origin);
      for (const job of jobs) {
        const target=hostRpcSources.get(job.target.hostId);
        const key=job.agent;
        if (!target) { warn("connect",job.target.hostId,tr("执行主机未连接"));continue; }
        failed.delete("connect:"+job.target.hostId);
        if (inFlight.has(key)) continue;
        inFlight.add(key);
        const {run,node,visit,agent}=job;
        let operation="work";
        void target(remoteWorkerRpc,job).then(result=>{
          failed.delete(operation+":"+job.target.hostId);operation="result";
          if (!disposed) return rpc(remoteResultRpc,{identity:{origin,run,node,visit,agent},hostId:job.target.hostId,result});
        }).then(()=>failed.delete(operation+":"+job.target.hostId),error=>warn(operation,job.target.hostId,error)).finally(()=>inFlight.delete(key));
      }
      for (const archive of archives) {
        const target=hostRpcSources.get(archive.hostId), key="archive:"+archive.identity.agent;
        if (!target) { warn("connect",archive.hostId,tr("执行主机未连接"));continue; }
        failed.delete("connect:"+archive.hostId);
        if (inFlight.has(key)) continue;
        inFlight.add(key);
        let operation="archive";
        void target(remoteArchiveRpc,archive).then(ok=>{
          failed.delete(operation+":"+archive.hostId);operation="archive-result";
          if (ok && !disposed) return rpc(remoteArchiveResultRpc,archive);
        }).then(()=>failed.delete(operation+":"+archive.hostId),error=>warn(operation,archive.hostId,error)).finally(()=>inFlight.delete(key));
      }
    } catch (error) { pending=true;warn("pending",origin,error); }
    finally {
      reading=false;
      if (!disposed && changedWhileReading) {changedWhileReading=false;void poll();}
    }
  }
  const stopChanges=feed?.observe(originChanged=>{
    if (!originChanged && feed.live) return;
    if (reading) changedWhileReading=true; else void poll();
  });
  // An outstanding peer can progress without writing to this host. Keep reconciling until it settles.
  const timer=setInterval(()=>{ if (pending || !feed?.live) void poll(); },3000);
  void poll();
  return ()=>{disposed=true;stopChanges?.();clearInterval(timer);};
}

/**
 * Carries this host's copies of replicated runs to the other connected hosts. Daemons don't call each other's
 * plugin RPCs, so each connected client relays. Another client relaying the same copy is harmless.
 */
export function relayReplicas(host: string, rpc: HostRpc, feed?:FlowChangeFeed, sources:HostRpcSources=hostRpcSources) {
  let disposed=false, reading=false, again=false, pending=true;
  const failed=new Set<string>();
  function warn(operation:string, peer:string, error:unknown) {
    const key=operation+":"+peer;
    if (disposed || failed.has(key)) return;
    failed.add(key);
    console.warn("[Flow replica]",{host,peer,operation},error instanceof Error ? error.message : error);
  }
  async function poll() {
    if (disposed) return;
    if (reading) { again=true; return; }
    reading=true;
    try {
      for (let round=0; round<20 && !disposed; round++) {
        const peers=sources.list().filter(peer=>peer!==host);
        if (!peers.length) { pending=false; break; }
        const updates=await rpc(replicaPullRpc,{peers});
        failed.delete("pull:"+host);
        pending=updates.length>0;
        let moved=false;
        for (const update of updates) {
          const target=sources.get(update.peer);
          if (!target || disposed) continue;
          try {
            let payload=update.payload;
            const peer=await target(peerInfoRpc,{});
            if(peer.host!==update.peer)throw Error("Flow peer identity mismatch");
            if(peer.version!==payload.version || peer.protocol!==payload.protocol){
              const local=await rpc(peerInfoRpc,{});
              if(local.host!==host)throw Error("Flow source identity mismatch");
              payload=payloadForPeer(payload,peer,local.development===true);
            }
            if (!await target(replicaPushRpc,payload)) continue;
            await rpc(replicaAckRpc,{run:update.run,peer:update.peer,hash:update.hash,journal:update.journal});
            failed.delete("push:"+update.peer);
            moved=true;
          } catch (error) { warn("push",update.peer,error); }
        }
        if (!moved) break;
      }
    } catch (error) { pending=true; warn("pull",host,error); }
    finally {
      reading=false;
      if (again && !disposed) { again=false; void poll(); }
    }
  }
  const stopChanges=feed?.observe(originChanged=>{ if (originChanged || !feed.live) void poll(); });
  const stopHosts=sources.subscribe(()=>void poll());
  // A peer that was offline or not ready takes the copy on a later round.
  const timer=setInterval(()=>{ if (pending || !feed?.live) void poll(); },3000);
  void poll();
  return ()=>{disposed=true;stopChanges?.();stopHosts();clearInterval(timer);};
}

export function contributeHostRpc(client: PluginClientContext, onHostReady?:(host:string)=>void) {
  let disposed = false, remove: (() => void) | undefined, stopRelay: (() => void) | undefined, stopReplicas: (() => void) | undefined, stopExchange:(()=>void)|undefined, stopChanges:(()=>void)|undefined;
  let retry:ReturnType<typeof setTimeout>|undefined, delay=3000;
  async function connect() {
    let host:string;
    try {
      const {self}=await client.paseo.hosts.list();
      if (!self?.serverId) throw Error(tr("宿主尚未提供本机身份"));
      host=self.serverId;
    } catch (error) {
      if (!disposed) {
        if (delay===3000) console.warn(tr("[Flow relay] 读取主机身份失败，将重新连接"),error instanceof Error?error.message:error);
        retry=setTimeout(()=>void connect(),delay);
        delay=Math.min(30000,delay*2);
      }
      return;
    }
    if (disposed) return;
    const rpc=client.rpc.bind(client);
    const updates=connectFlowChanges(client,host);
    stopChanges=updates?.dispose;
    remove=hostRpcSources.register(host,{
      rpc,exchange:true,openPanel:servePeerOpenPanel(client),openScreen:client.openScreen.bind(client),
      workspaceLayout:client.workspaceLayout.bind(client),taskPanelParams:true,flowChanges:updates?.feed,
    });
    stopRelay=relayRemoteJobs(host,rpc,updates?.feed);
    stopReplicas=relayReplicas(host,rpc,updates?.feed);
    stopExchange=relayDeliveries(host,rpc,hostRpcSources,client.subscribe?.bind(client));
    onHostReady?.(host);
  }
  void connect();
  return () => { disposed=true;clearTimeout(retry);stopRelay?.();stopReplicas?.();stopExchange?.();remove?.();stopChanges?.(); };
}
