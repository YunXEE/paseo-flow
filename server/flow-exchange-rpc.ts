import type { PluginServerContext } from "@getpaseo/plugin/server";
import { browseDeliveries, deliveryPreview, exchangeAnswer, exchangeEvents, exchangeImport, exchangePublish,
  exchangeRequests, exchangeServe, shareDelivery, sharedDeliveries } from "../shared/flow-exchange";
import type { FlowRuntime } from "./flow-runtime";
import type { PaseoApi } from "./paseo-types";

export function registerExchange(server:PluginServerContext,attach:(api:PaseoApi)=>FlowRuntime,flow:FlowRuntime) {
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
  server.handle(exchangePublish,({to},{paseo})=>attach(paseo).exchange.publish(to));
  server.handle(exchangeImport,(packet,{paseo})=>attach(paseo).exchange.receive(packet));
  server.handle(exchangeRequests,({peers})=>channel.list(peers));
  server.handle(exchangeServe,(message,{paseo})=>attach(paseo).exchange.serve(message));
  server.handle(exchangeAnswer,answer=>channel.answer(answer));
  server.handle(shareDelivery,async({run,to,enabled},{paseo})=>{await attach(paseo).exchange.share(run,to,enabled);return true;});
  server.handle(sharedDeliveries,(_,{paseo})=>attach(paseo).exchange.catalog());
  server.handle(browseDeliveries,({host,run,keyword},{paseo})=>attach(paseo).exchange.browse(host,run,keyword));
  server.handle(deliveryPreview,({fileRef,offset},{paseo})=>attach(paseo).exchange.preview(fileRef,offset));
  return stop;
}
