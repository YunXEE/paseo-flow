import type { PluginClientContext } from "@getpaseo/plugin/client";
import type { Query, QueryClient } from "@tanstack/react-query";
import { flowChanged } from "../shared/flow";
import { tr } from "./i18n";

/** Each installation owns one stream. A renderer can show several panels backed by the same query cache. */
export class FlowChangeFeed {
  live = false;
  private readonly caches = new Map<QueryClient,number>();
  private readonly listeners = new Set<(originChanged:boolean)=>void>();
  private readonly afterRead = new WeakSet<Query>();
  private readonly runs = new Set<string>();
  private allRuns = false;
  private timer?: ReturnType<typeof setTimeout>;
  constructor(private readonly host:string) {}

  observe(listener:(originChanged:boolean)=>void) {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  }
  attach(cache:QueryClient) {
    if (this.live && !this.caches.has(cache)) this.changed({});
    this.caches.set(cache,(this.caches.get(cache)??0)+1);
    return () => {
      const left=(this.caches.get(cache)??1)-1;
      if (left) this.caches.set(cache,left); else this.caches.delete(cache);
    };
  }
  changed(event:{run?:string;worker?:boolean}) {
    this.live=true;
    if (!event.worker) {
      if (event.run) this.runs.add(event.run); else this.allRuns=true;
    }
    this.timer ??= setTimeout(()=>this.flush(),100);
  }
  private flush() {
    this.timer=undefined;
    const originChanged=this.allRuns||this.runs.size>0;
    for (const cache of this.caches.keys()) {
      const queries=cache.getQueryCache().findAll({predicate:({queryKey:[kind,host,run]})=>host===this.host &&
        (kind==="flow-sidebar-badges" || (kind==="flow-index" && originChanged) ||
          ((kind==="flow-room" || kind==="flow-navigator-log") && (this.allRuns || this.runs.has(String(run)))))});
      for (const query of queries) this.invalidate(cache,query);
    }
    this.allRuns=false;this.runs.clear();
    for (const listener of this.listeners) listener(originChanged);
  }
  private invalidate(cache:QueryClient,query:Query) {
    // A change can arrive after the daemon has read the initial snapshot but before it reaches the client.
    const pending=query.state.fetchStatus==="fetching" && query.promise;
    const refresh=()=>{ void cache.invalidateQueries({queryKey:query.queryKey,exact:true},{cancelRefetch:false}); };
    if (!pending) { refresh(); return; }
    if (this.afterRead.has(query)) return;
    this.afterRead.add(query);
    const settled=()=>{
      this.afterRead.delete(query);
      if (this.caches.has(cache)) refresh();
    };
    void pending.then(settled,settled);
  }
  disconnected() {
    this.live=false;
    for (const listener of this.listeners) listener(false);
  }
  dispose() {
    clearTimeout(this.timer);this.disconnected();this.listeners.clear();this.caches.clear();
  }
}

export function connectFlowChanges(client:PluginClientContext,host:string) {
  if (typeof client.subscribe!=="function") return;
  const feed=new FlowChangeFeed(host);
  let retry:ReturnType<typeof setTimeout>|undefined, handle:ReturnType<PluginClientContext["subscribe"]>|undefined;
  let delay=3000,generation=0,disposed=false,warned=false;
  function connect() {
    const attempt=++generation;
    function closed(cause?:unknown) {
      if (disposed||attempt!==generation) return;
      generation++; feed.disconnected();
      if (!warned) {
        warned=true;console.warn(tr("[Flow] 状态订阅中断，已切换定时刷新"),host,cause instanceof Error?cause.message:cause);
      }
      retry=setTimeout(connect,delay);
      delay=Math.min(delay*2,60000);
    }
    try {
      handle=client.subscribe(flowChanged,{},event=>{
        if (!disposed && attempt===generation) {delay=3000;warned=false;feed.changed(event);}
      },{onClosed:({error})=>closed(error)});
      void handle.ready.catch(closed);
    } catch (error) { closed(error); }
  }
  connect();
  return {feed,dispose() {
    disposed=true;clearTimeout(retry);feed.dispose();
    void handle?.release().catch(error=>console.warn(tr("[Flow] 释放状态订阅失败"),error));
  }};
}
