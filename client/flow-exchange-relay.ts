import type { PluginClientContext } from "@getpaseo/plugin/client";
import { exchangeAnswer, exchangeEvents, exchangeImport, exchangePublish, exchangeRequests, exchangeServe } from "../shared/flow-exchange";
import { flowVersion, peerInfoRpc, replicaProtocol } from "../shared/flow-replica";
import type { HostRpcSources } from "./host-rpc";

type Rpc=PluginClientContext["rpc"];

/** Connect only installations contributed by authenticated Paseo clients in this renderer. */
export function relayDeliveries(host:string,rpc:Rpc,sources:HostRpcSources,subscribe?:PluginClientContext["subscribe"]) {
  let disposed=false,publishing=false,republish=false,reading=false,again=false;
  let subscription:ReturnType<PluginClientContext["subscribe"]>|undefined;
  const live=new Map<string,Rpc>(),inFlight=new Set<string>();
  function installed(peer:string,target:Rpc) {
    return !disposed && sources.get(host)===rpc && sources.get(peer)===target && sources.getCommands(peer)?.exchange;
  }
  async function identity(id:string,call:Rpc) {
    const info=await call(peerInfoRpc,{});
    return info.host===id && info.version===flowVersion && info.protocol===replicaProtocol;
  }
  async function publish() {
    if (disposed) return;
    if (publishing) {republish=true;return;}
    publishing=true;
    try {
      for (const [id,call] of live) if (!installed(id,call)) live.delete(id);
      const peers=sources.list().filter(id=>id!==host && sources.getCommands(id)?.exchange);
      if (!peers.length || !await identity(host,rpc)) {live.clear();return;}
      await Promise.all(peers.map(async peer=>{
        const target=sources.get(peer);
        if (!target || !installed(peer,target)) return;
        try {
          if (!await identity(peer,target)) {live.delete(peer);return;}
          const packet=await rpc(exchangePublish,{to:peer});
          if (packet.host!==host || packet.to!==peer || !installed(peer,target)) {live.delete(peer);return;}
          await target(exchangeImport,packet);
          if (installed(peer,target)) live.set(peer,target);
        } catch {live.delete(peer);}
      }));
      void poll();
    } catch {live.clear();}
    finally {
      publishing=false;
      if (republish && !disposed) {republish=false;void publish();}
    }
  }
  async function poll() {
    if (disposed || !live.size) return;
    if (reading) {again=true;return;}
    reading=true;
    try {
      const requests=await rpc(exchangeRequests,{peers:[...live.keys()]});
      for (const message of requests) {
        const target=live.get(message.to);
        if (!target || message.from!==host || !installed(message.to,target) || inFlight.has(message.id)) continue;
        inFlight.add(message.id);
        void target(exchangeServe,message).then(async answer=>{
          if (!installed(message.to,target) || answer.id!==message.id || answer.from!==message.to || answer.to!==host) return;
          await rpc(exchangeAnswer,answer);
        }).catch(()=>{/* Retry pending nonces until the source returns or the daemon expires them. */})
          .finally(()=>inFlight.delete(message.id));
      }
    } catch {/* The next heartbeat or connection change retries. */}
    finally {
      reading=false;
      if (again && !disposed) {again=false;void poll();}
    }
  }
  function listen() {
    if (disposed || !subscribe || subscription) return;
    try {
      const handle=subscribe(exchangeEvents,{},event=>{if (event.publish) void publish();else void poll();},
        {onClosed:()=>{if (subscription===handle) subscription=undefined;}});
      subscription=handle;
      void handle.ready.catch(()=>{if (subscription===handle) subscription=undefined;});
    } catch {/* Older hosts poll instead. */}
  }
  const stop=sources.subscribe(()=>void publish());
  const heartbeat=setInterval(()=>{listen();void publish();},10000);
  const fallback=setInterval(()=>{if (!subscription || inFlight.size) void poll();},1200);
  listen();void publish();
  return ()=>{
    disposed=true;
    clearInterval(heartbeat);clearInterval(fallback);stop();live.clear();
    void subscription?.release().catch(()=>{});
  };
}
