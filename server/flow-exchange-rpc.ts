import type { PluginServerContext } from "@getpaseo/plugin/server";
import { browseDeliveries, deliveryPreview, exchangeAnswer, exchangeEvents, exchangeImport, exchangePublish,
  exchangeRequests, exchangeServe, shareDelivery, sharedDeliveries } from "../shared/flow-exchange";
import type { FlowRuntime } from "./flow-runtime";
import { flowRpc } from "./flow-rpc";

export function registerExchange(server:PluginServerContext,flow:FlowRuntime) {
  const rpc=flowRpc(server,flow);
  const channel=flow.exchange.channel;
  const replicas=new Set(flow.store.current.runs.filter(r=>r.replica).map(r=>r.id));
  const stop=flow.store.subscribe(id=>{
    if (!id || replicas.has(id) || !flow.store.current.runs.some(r=>r.id===id && r.replica)) return;
    replicas.add(id);
    channel.notify(true);
  });
  server.handle(exchangeEvents,(_,{signal,push})=>new Promise<void>((resolve,reject)=>{
    if (signal.aborted) return resolve();
    const send=(publish:boolean)=>{void push({publish}).catch(finish);};
    const unsubscribe=channel.subscribe(send);
    const abort=()=>finish();
    function finish(error?:unknown) {
      unsubscribe();
      signal.removeEventListener("abort",abort);
      if (error) reject(error); else resolve();
    }
    signal.addEventListener("abort",abort,{once:true});
    send(true);
  }));
  rpc(exchangePublish,({to})=>flow.exchange.publish(to));
  rpc(exchangeImport,(packet)=>flow.exchange.receive(packet));
  rpc(exchangeRequests,({peers})=>channel.list(peers));
  rpc(exchangeServe,(message)=>flow.exchange.serve(message));
  rpc(exchangeAnswer,answer=>channel.answer(answer));
  rpc(shareDelivery,async({run,to,enabled})=>{await flow.exchange.share(run,to,enabled);return true;});
  rpc(sharedDeliveries,()=>flow.exchange.catalog());
  rpc(browseDeliveries,({host,run,keyword})=>flow.exchange.browse(host,run,keyword));
  rpc(deliveryPreview,({fileRef,offset})=>flow.exchange.preview(fileRef,offset));
  return stop;
}
