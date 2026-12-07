import { useCallback, useMemo, useSyncExternalStore } from "react";
import { queryOptions, useQueryClient } from "@tanstack/react-query";
import type { Run } from "../shared/flow";
import { hostRpcSources } from "./host-rpc";
import type { FlowChangeFeed } from "./flow-change-feed";

/** Installs each host's feed into the active React Query cache, including feeds from another installation. */
export function useFlowUpdates(hosts:readonly string[]) {
  const cache=useQueryClient();
  const key=JSON.stringify([...new Set(hosts)].sort());
  const ids=useMemo(()=>JSON.parse(key) as string[],[key]);
  const subscribe=useCallback((notify:()=>void)=>{
    const bound=new Map<string,{feed:FlowChangeFeed;stop:()=>void}>();
    function sync() {
      for (const id of ids) {
        const feed=hostRpcSources.getCommands(id)?.flowChanges, previous=bound.get(id);
        if (feed===previous?.feed) continue;
        previous?.stop();bound.delete(id);
        if (feed) {
          const detach=feed.attach(cache),unlisten=feed.observe(notify);
          bound.set(id,{feed,stop:()=>{detach();unlisten();}});
        }
      }
      notify();
    }
    const off=hostRpcSources.subscribe(sync);
    sync();
    return ()=>{off();for(const entry of bound.values())entry.stop();};
  },[ids,cache]);
  const snapshot=useCallback(()=>ids.map(id=>hostRpcSources.getCommands(id)?.flowChanges?.live?"1":"0").join(""),[ids]);
  const status=useSyncExternalStore(subscribe,snapshot,snapshot);
  return useMemo(()=>new Set(ids.filter((_,i)=>status[i]==="1")),[ids,status]);
}

export function flowRoomQuery(host: string, run: string, read: () => Promise<Run>) {
  return queryOptions({ queryKey: ["flow-room", host, run], queryFn: read, staleTime: 1000, retry: false });
}
