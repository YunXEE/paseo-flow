import { useEffect, useRef } from "react";
import { useQueryClient, type QueryClient, type QueryKey } from "@tanstack/react-query";
import { useWorkspace, type WorkspaceRef } from "@getpaseo/plugin/client";
import type { PluginWorkspaceSnapshot } from "@getpaseo/plugin";
import { gitSnapshotCacheMs } from "../shared/changes";

function gitSignature(w:PluginWorkspaceSnapshot) {
  if (w.projectKind!=="git" || (!w.branch && !w.diffStat)) return null;
  return JSON.stringify([w.branch,w.diffStat?.additions,w.diffStat?.deletions]);
}
// A delivered commit never changes, so only what reads the working tree goes stale.
function belongsToWorkspace(key:QueryKey,host:string,workspace:string) {
  if (key[1]!==host || key[2]!==workspace) return false;
  if (key[0]==="flow-file-detail") return (key[3] as {commit?:string|null}|undefined)?.commit===null;
  return key[0]==="flow-node-changes" || key[0]==="flow-changes-summary" || key[0]==="flow-workspace-changes";
}

type Observation = {users:number;signature?:string;timer?:ReturnType<typeof setTimeout>};
const observations=new WeakMap<QueryClient,Map<string,Observation>>();

/** The sidebar, composer and Explorer share one cache invalidation for each visible workspace. */
export function observeWorkspaceGit(cache:QueryClient,host:string,workspace:string) {
  const key=JSON.stringify([host,workspace]);
  const entries=observations.get(cache)??new Map<string,Observation>();
  observations.set(cache,entries);
  const entry=entries.get(key)??{users:0};
  entries.set(key,entry);entry.users++;
  return {
    sample(signature:string|null) {
      if (signature===null || signature===entry.signature) return;
      const initial=entry.signature===undefined;
      entry.signature=signature;
      if (initial || entry.timer!==undefined) return;
      // The daemon shares Git snapshots for eight seconds. Let that snapshot expire before reading again.
      entry.timer=setTimeout(()=>{
        entry.timer=undefined;
        void cache.invalidateQueries({predicate:q=>belongsToWorkspace(q.queryKey,host,workspace)},{cancelRefetch:false});
      },gitSnapshotCacheMs+100);
    },
    dispose() {
      if (--entry.users===0) {clearTimeout(entry.timer);entries.delete(key);}
    },
  };
}

export function useWorkspaceGitRefresh(host:string,workspace:string|WorkspaceRef,enabled:boolean,fallbackMs=10000) {
  const cache=useQueryClient(), signature=useWorkspace(workspace,gitSignature);
  const id=typeof workspace==="string"?workspace:workspace.id;
  const observation=useRef<ReturnType<typeof observeWorkspaceGit>|undefined>(undefined);
  useEffect(()=>{
    if (!enabled) return;
    const source=observeWorkspaceGit(cache,host,id);
    observation.current=source;
    return ()=>{source.dispose();observation.current=undefined;};
  },[cache,host,id,enabled]);
  useEffect(()=>{observation.current?.sample(signature);},[cache,host,id,enabled,signature]);
  // A push, binary edit or same-size change can leave native line counts unchanged.
  return enabled && signature!==null ? 60000 : fallbackMs;
}
